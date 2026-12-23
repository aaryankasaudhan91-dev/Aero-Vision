"""Weather forecast service. Forecasts come from Open-Meteo or NOAA; NVIDIA and Gemini only write the commentary."""

import asyncio
import time
from datetime import datetime, date, timedelta
from typing import List, Dict, Any, Optional, Tuple
from app.data_status import note_data_date
from app.services import weather_feed
from app.database import supabase
from app.services.ai_client import AIUnavailable, ask_ai, unsupported_numbers
from loguru import logger

class FourCastNetService:
    """Service to refresh and retrieve weather forecasts."""

    _cache: Dict[str, Tuple[float, List[Dict[str, Any]], str]] = {}
    CACHE_TTL = 900.0  # 15 minutes in-memory cache

    async def trigger_forecast(self, start_date_str: str) -> Dict[str, Any]:
        """Fetch a new 7-day forecast, unless the stored one is still recent."""
        try:
            stored = await asyncio.to_thread(weather_feed.refresh)
        except Exception as e:
            logger.error(f"Weather refresh failed: {e}")
            return {"status": "error", "message": "The weather source could not be reached."}
        if stored:
            self._cache.clear()
        return {"status": "success", "rows_stored": stored}

    async def _get_raw_records(self, target_date_str: str) -> List[Dict[str, Any]]:
        """Fetch raw gridded records with non-blocking threads and 15-minute in-memory caching."""
        now = time.time()
        target_date = date.fromisoformat(target_date_str)
        cached = self._cache.get(target_date_str)
        if cached and cached[1] and now - cached[0] < self.CACHE_TTL:
            note_data_date(target_date, cached[2])
            return cached[1]

        columns = "latitude, longitude, temperature_2m, relative_humidity, wind_speed_10m, wind_direction, pbl_height, surface_pressure"

        def fetch(day: str):
            return supabase.table("meteorological_data").select(columns).in_(
                "source", weather_feed.SOURCES).eq("observed_date", day).limit(1000).execute().data or []

        def fetch_latest_date():
            res = supabase.table("meteorological_data").select("observed_date").in_(
                "source", weather_feed.SOURCES).order("observed_date", desc=True).limit(1).execute()
            return res.data[0]["observed_date"] if res.data else None

        data_date = target_date_str
        data = await asyncio.to_thread(fetch, data_date)
        if not data:
            latest = await asyncio.to_thread(fetch_latest_date)
            if latest:
                data_date = latest
                data = await asyncio.to_thread(fetch, data_date)
                note_data_date(target_date, data_date)

        data = [r for r in data if (r["latitude"], r["longitude"]) in weather_feed.INDIA_POINTS]
        self._cache[target_date_str] = (now, data, data_date)
        return data

    async def get_forecast(self, target_date_str: str, variable: str = "temperature_2m") -> List[Dict[str, Any]]:
        """Retrieve the gridded weather forecast from FourCastNet for a specific date and format for 3D Map."""
        logger.info(f"Retrieving FourCastNet forecast for {target_date_str}, variable: {variable}")
        data = await self._get_raw_records(target_date_str)
        
        formatted_points = []

        for r in data:
            lat = r["latitude"]
            lon = r["longitude"]
            val = r.get(variable)
            
            if val is None:
                continue

            if variable == "temperature_2m" and val > 150:
                val = val - 273.15

            color = "#10b981"
            if variable == "temperature_2m":
                if val < 15: color = "#3b82f6"
                elif val < 25: color = "#60a5fa"
                elif val < 30: color = "#fbbf24"
                elif val < 35: color = "#f97316"
                else: color = "#ef4444"
            elif variable == "wind_speed_10m":
                if val < 3: color = "#22d3ee"
                elif val < 6: color = "#06b6d4"
                elif val < 9: color = "#0d9488"
                else: color = "#2563eb"
            elif variable == "pbl_height":
                if val < 800: color = "#c084fc"
                elif val < 1500: color = "#8b5cf6"
                else: color = "#4f46e5"
            elif variable == "relative_humidity":
                if val < 40: color = "#a3e635"
                elif val < 70: color = "#14b8a6"
                else: color = "#0284c7"

            val = round(val, 2)
            
            units = {
                "temperature_2m": "°C",
                "wind_speed_10m": "m/s",
                "relative_humidity": "%",
                "pbl_height": "m",
                "surface_pressure": "hPa"
            }
            unit = units.get(variable, "")
            label = f"Forecast at ({lat}, {lon}): {val} {unit}"
            if variable == "wind_speed_10m":
                deg = r.get("wind_direction") or 0
                directions = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
                dir_label = directions[round(((deg % 360) / 45)) % 8]
                label += f" ({dir_label} @ {round(deg, 1)}°)"

            temp_c = r.get("temperature_2m")
            if temp_c is not None and temp_c > 150:
                temp_c = temp_c - 273.15
            if temp_c is not None:
                temp_c = round(temp_c, 2)

            ws = r.get("wind_speed_10m")
            if ws is not None:
                ws = round(ws, 2)

            rh = r.get("relative_humidity")
            if rh is not None:
                rh = round(rh, 2)

            pbl = r.get("pbl_height")
            if pbl is not None:
                pbl = round(pbl, 1)

            sp = r.get("surface_pressure")
            if sp is not None:
                sp = round(sp, 1)

            formatted_points.append({
                "latitude": lat,
                "longitude": lon,
                "value": val,
                "label": label,
                "state": "Weather model forecast",
                "color": color,
                "wind_direction": r.get("wind_direction"),
                "wind_speed": ws if ws is not None else r.get("wind_speed_10m"),
                "temperature_2m": temp_c,
                "wind_speed_10m": ws,
                "relative_humidity": rh,
                "pbl_height": pbl,
                "surface_pressure": sp,
            })
            
        return formatted_points

    async def get_forecast_trends(
        self, start_date_str: str, end_date_str: str, variable: str = "temperature_2m"
    ) -> List[Dict[str, Any]]:
        """Compute 7-day regional forecast trajectories for key cities and national mean in a single efficient query."""
        logger.info(f"Retrieving forecast trends from {start_date_str} to {end_date_str} for {variable}")

        start = date.fromisoformat(start_date_str)
        end = date.fromisoformat(end_date_str)

        def fetch_range():
            rows = []
            while True:  # the database returns 1,000 rows at most
                batch = (
                    supabase.table("meteorological_data")
                    .select("observed_date, latitude, longitude, temperature_2m, relative_humidity, wind_speed_10m, pbl_height, surface_pressure")
                    .in_("source", weather_feed.SOURCES)
                    .gte("observed_date", str(start))
                    .lte("observed_date", str(end))
                    .order("id")
                    .range(len(rows), len(rows) + 999)
                    .execute()
                ).data or []
                rows += batch
                if len(batch) < 1000:
                    return [r for r in rows if (r["latitude"], r["longitude"]) in weather_feed.INDIA_POINTS]

        records = await asyncio.to_thread(fetch_range)

        grouped: Dict[str, List[Dict[str, Any]]] = {}
        for r in records:
            d = str(r.get("observed_date"))
            if d not in grouped:
                grouped[d] = []
            grouped[d].append(r)

        cities = {
            "Delhi": (28.61, 77.20),
            "Mumbai": (19.07, 72.87),
            "Bengaluru": (12.97, 77.59),
        }

        results = []
        cur = start
        delta = timedelta(days=1)

        while cur <= end:
            cur_str = str(cur)
            date_pts = grouped.get(cur_str)
            if not date_pts:
                cur += delta
                continue

            def extract_val(item):
                v = item.get(variable)
                if variable == "temperature_2m" and v is not None and v > 150:
                    v = v - 273.15
                return v

            valid_vals = [extract_val(p) for p in date_pts if extract_val(p) is not None]
            if not valid_vals:
                cur += delta
                continue
            day_avg = sum(valid_vals) / len(valid_vals)

            entry = {
                "date": f"{cur.month:02d}/{cur.day:02d}",
                "full_date": cur_str,
                "Mean": round(day_avg, 1),
            }

            for city_name, (clat, clon) in cities.items():
                nearest = min(date_pts, key=lambda p: (p["latitude"] - clat) ** 2 + (p["longitude"] - clon) ** 2)
                c_val = extract_val(nearest)
                entry[city_name] = round(c_val, 1) if c_val is not None else None

            results.append(entry)
            cur += delta

        return results

    async def get_forecast_commentary(self, target_date_str: str, variable: str = "temperature_2m") -> Dict[str, Any]:
        """Generate a scientific meteorological commentary using NVIDIA NIM LLM and/or Google Gemini AI."""
        logger.info(f"Generating meteorological commentary for {target_date_str}, variable: {variable}")

        data = await self._get_raw_records(target_date_str)

        vals = [r[variable] for r in data if r.get(variable) is not None]
        if variable == "temperature_2m":
            vals = [v - 273.15 if v > 150 else v for v in vals]

        if not vals:
            return {"commentary": "Data unavailable: there is no real forecast data for this date.", "source": ""}

        mean_val, min_val, max_val = sum(vals) / len(vals), min(vals), max(vals)
            
        var_name = variable.replace("_", " ").title()
        
        facts = f"{target_date_str} Mean: {mean_val:.1f}, Min: {min_val:.1f}, Max: {max_val:.1f}."
        try:
            text, source = await ask_ai(
                f"Write a clear 2-sentence comment, under 60 words, on {var_name} over India for {target_date_str}, "
                f"based only on these statistics: {facts} Say what they can mean for how pollution spreads. "
                "Use no other numbers and no introduction."
            )
            if not unsupported_numbers(text, facts):
                return {"commentary": text, "source": source}
        except AIUnavailable:
            pass

        # No AI available: state the real statistics only
        return {
            "commentary": f"{var_name} over India: mean {mean_val:.1f}, minimum {min_val:.1f}, maximum {max_val:.1f}.",
            "source": "Stored forecast statistics",
        }

"""HCHO Service — Formaldehyde hotspot detection and analysis."""

import asyncio
from datetime import date, datetime, timedelta, timezone
from typing import Optional, List, Dict, Any
from loguru import logger
from app.database import supabase
from app.geospatial.india import in_india
from app.services.utils import find_nearest_date, latest_window


def fetch_readings(start: date, end: date) -> List[Dict]:
    """Every HCHO reading inside India between two dates."""
    rows = []
    while True:  # the database returns 1,000 rows at most
        batch = supabase.table("tropomi_products").select("observed_date, latitude, longitude, column_value").eq(
            "product_type", "HCHO").gte("observed_date", str(start)).lte("observed_date", str(end)).order("id").range(
            len(rows), len(rows) + 999).execute().data or []
        rows += batch
        if len(batch) < 1000:
            return [r for r in rows if r["column_value"] is not None and in_india(r["latitude"], r["longitude"])]


def _inside_india(hotspots: Optional[List[Dict]]) -> List[Dict]:
    return [h for h in hotspots or [] if in_india(h.get("centroid_lat"), h.get("centroid_lon"))]


class HCHOService:
    """Service layer for HCHO concentration and hotspot analysis."""

    # Shared by all instances, so two of them never store the same day twice
    _hotspot_lock = asyncio.Lock()
    _computed_dates: set = set()

    async def _compute_hotspots(self, day: str, season: str) -> None:
        """Detect hotspots once per date, off the event loop so other requests keep working."""
        from app.ml.hcho_hotspot import HCHOHotspotDetector

        async with self._hotspot_lock:
            if day in self._computed_dates:
                return
            logger.info(f"Computing HCHO hotspots for {day}")
            await asyncio.to_thread(lambda: asyncio.run(HCHOHotspotDetector().detect_hotspots(day, day, season)))
            self._computed_dates.add(day)

    async def get_readings(self, date: Optional[date] = None) -> List[Dict]:
        """Every HCHO reading inside India on the nearest date with data."""
        day = find_nearest_date("tropomi_products", "observed_date", date or datetime.now(timezone.utc).date(),
                                {"product_type": "HCHO"})

        return await asyncio.to_thread(fetch_readings, day, day)

    async def get_overview(
        self, date: Optional[date] = None, state: Optional[str] = None,
        season: Optional[str] = None
    ) -> Dict[str, Any]:
        """Get HCHO overview with hotspot summary."""
        target_date = date or datetime.now(timezone.utc).date()

        current_query_date = find_nearest_date("tropomi_products", "observed_date", target_date, {"product_type": "HCHO"})

        readings = await asyncio.to_thread(fetch_readings, current_query_date, current_query_date)
        hcho_vals = [r["column_value"] for r in readings]
        avg_hcho = sum(hcho_vals) / len(hcho_vals) if hcho_vals else None

        hotspots_data = []
        hotspot_query_date = current_query_date
        
        # Dynamic check and calculation to ensure no static mock data is used
        hq_total = supabase.table("hcho_hotspots").select("id", count="exact").eq("hotspot_date", str(hotspot_query_date))
        h_total_res = await asyncio.to_thread(hq_total.limit(1).execute)
        if (h_total_res.count or 0) == 0:
            try:
                await self._compute_hotspots(str(hotspot_query_date), season or "annual")
            except Exception as e:
                logger.error(f"Error computing dynamic HCHO hotspots: {e}")

        hq = supabase.table("hcho_hotspots").select("*", count="exact").eq("hotspot_date", str(hotspot_query_date))
        if state:
            hq = hq.eq("state", state)
        if season:
            hq = hq.eq("season", season)
        h_res = await asyncio.to_thread(hq.limit(1000).execute)
        hotspots_data = _inside_india(h_res.data)
        total_hotspots = len(hotspots_data)

        regions = {}
        for h in hotspots_data:
            r = h.get("region_name", "Unknown")
            if r not in regions:
                regions[r] = {"count": 0, "mean_hcho": []}
            regions[r]["count"] += 1
            if h.get("mean_hcho"):
                regions[r]["mean_hcho"].append(h["mean_hcho"])

        region_summary = {}
        for r, v in regions.items():
            avg = sum(v["mean_hcho"]) / len(v["mean_hcho"]) if v["mean_hcho"] else 0
            region_summary[r] = {"hotspot_count": v["count"], "avg_hcho": round(avg, 6)}

        highest_region = "N/A"
        if region_summary:
            highest_region = max(region_summary.keys(), key=lambda r: region_summary[r]["avg_hcho"])

        return {
            "date": str(current_query_date),
            "total_hotspots": total_hotspots,
            "region_summary": region_summary,
            "hotspots": hotspots_data[:500],
            "avg_hcho": avg_hcho,
            "hotspot_count": total_hotspots,
            "highest_region": highest_region,
        }

    async def get_concentrations(
        self, start_date: Optional[date] = None, end_date: Optional[date] = None,
        state: Optional[str] = None, lat: Optional[float] = None,
        lon: Optional[float] = None, radius_km: float = 50.0, limit: int = 500
    ) -> List[Dict]:
        """Get raw HCHO TROPOMI data."""
        query = supabase.table("tropomi_products").select("*").eq("product_type", "HCHO")
        if start_date:
            query = query.gte("observed_date", str(start_date))
        if end_date:
            query = query.lte("observed_date", str(end_date))
        result = await asyncio.to_thread(query.order("observed_date", desc=True).limit(limit).execute)
        data = result.data or []

        if lat is not None and lon is not None:
            from app.geospatial.utils import haversine_filter
            data = haversine_filter(data, lat, lon, radius_km)

        return data

    async def get_hotspots(
        self, start_date: Optional[date] = None, end_date: Optional[date] = None,
        method: Optional[str] = None, season: Optional[str] = None,
        state: Optional[str] = None, period_type: Optional[str] = None,
        min_hcho: Optional[float] = None, limit: int = 1000
    ) -> List[Dict]:
        """Get detected HCHO hotspots with filtering."""
        target_date = start_date or datetime.now(timezone.utc).date()

        if start_date and end_date and start_date == end_date:
            current_query_date = find_nearest_date("tropomi_products", "observed_date", start_date, {"product_type": "HCHO"})
            
            # Dynamic check and calculation to ensure no static mock data is used
            hq_total = supabase.table("hcho_hotspots").select("id", count="exact").eq("hotspot_date", str(current_query_date))
            h_total_res = await asyncio.to_thread(hq_total.limit(1).execute)
            if (h_total_res.count or 0) == 0:
                try:
                    await self._compute_hotspots(str(current_query_date), season or "annual")
                except Exception as e:
                    logger.error(f"Error computing dynamic HCHO hotspots in get_hotspots: {e}")
            
            query = supabase.table("hcho_hotspots").select("*").eq("hotspot_date", str(current_query_date))
        else:
            query = supabase.table("hcho_hotspots").select("*")
            if start_date:
                query = query.gte("hotspot_date", str(start_date))
            if end_date:
                query = query.lte("hotspot_date", str(end_date))


        if method:
            query = query.eq("detection_method", method)
        if season:
            query = query.eq("season", season)
        if state:
            query = query.eq("state", state)
        if period_type:
            query = query.eq("period_type", period_type)
        if min_hcho:
            query = query.gte("mean_hcho", min_hcho)

        result = await asyncio.to_thread(query.order("mean_hcho", desc=True).limit(limit).execute)
        return _inside_india(result.data)

    async def get_hotspot_regions(self) -> List[Dict]:
        """Get aggregated hotspot region summary."""
        result = await asyncio.to_thread(
            supabase.table("hcho_hotspots").select(
                "region_name, state, season, mean_hcho, max_hcho, area_sq_km, "
                "detection_method, centroid_lat, centroid_lon"
            ).execute
        )
        data = _inside_india(result.data)

        regions = {}
        for h in data:
            key = h.get("region_name", "Unknown")
            if key not in regions:
                regions[key] = {
                    "region_name": key,
                    "state": h.get("state"),
                    "hotspot_count": 0,
                    "avg_hcho": [],
                    "max_hcho": 0,
                    "total_area_sq_km": 0,
                    "centroid_lat": h.get("centroid_lat"),
                    "centroid_lon": h.get("centroid_lon"),
                    "seasons": set(),
                }
            regions[key]["hotspot_count"] += 1
            if h.get("mean_hcho"):
                regions[key]["avg_hcho"].append(h["mean_hcho"])
            if h.get("max_hcho") and h["max_hcho"] > regions[key]["max_hcho"]:
                regions[key]["max_hcho"] = h["max_hcho"]
            if h.get("area_sq_km"):
                regions[key]["total_area_sq_km"] += h["area_sq_km"]
            if h.get("season"):
                regions[key]["seasons"].add(h["season"])

        result_list = []
        for r in regions.values():
            avg = sum(r["avg_hcho"]) / len(r["avg_hcho"]) if r["avg_hcho"] else 0
            result_list.append({
                "region_name": r["region_name"],
                "state": r["state"],
                "hotspot_count": r["hotspot_count"],
                "avg_hcho": round(avg, 6),
                "max_hcho": r["max_hcho"],
                "total_area_sq_km": round(r["total_area_sq_km"], 1),
                "centroid_lat": r["centroid_lat"],
                "centroid_lon": r["centroid_lon"],
                "seasons": list(r["seasons"]),
            })
        return sorted(result_list, key=lambda x: x["hotspot_count"], reverse=True)

    async def get_seasonal_hotspots(self, season: str, year: Optional[int] = None) -> List[Dict]:
        """Get seasonal aggregated hotspots."""
        query = supabase.table("hcho_hotspots").select("*").eq("season", season)
        if year:
            query = query.gte("period_start", f"{year}-01-01").lte("period_end", f"{year}-12-31")
        result = await asyncio.to_thread(query.order("mean_hcho", desc=True).limit(200).execute)
        return _inside_india(result.data)

    async def get_trends(
        self, start_date: date, end_date: date,
        state: Optional[str] = None, region: Optional[str] = None
    ) -> List[Dict]:
        """Get HCHO time-series trends."""
        start_date, end_date = latest_window(
            "tropomi_products", "observed_date", start_date, end_date, {"product_type": "HCHO"}
        )
        data = await asyncio.to_thread(fetch_readings, start_date, end_date)

        # Aggregate to daily means
        daily = {}
        for row in data:
            d = row["observed_date"]
            if d not in daily:
                daily[d] = {"date": d, "values": []}
            if row.get("column_value"):
                daily[d]["values"].append(row["column_value"])

        trends = []
        for d, v in sorted(daily.items()):
            vals = v["values"]
            trends.append({
                "date": d,
                "mean_hcho": round(sum(vals) / len(vals), 6) if vals else None,
                "max_hcho": round(max(vals), 6) if vals else None,
                "count": len(vals),
            })
        return trends

    async def get_climatology(self, state: Optional[str] = None) -> Dict:
        """Get multi-year HCHO climatology statistics."""
        query = supabase.table("tropomi_products").select(
            "observed_date, column_value"
        ).eq("product_type", "HCHO")
        result = await asyncio.to_thread(query.limit(10000).execute)
        data = result.data or []

        # Monthly climatology
        monthly = {i: [] for i in range(1, 13)}
        for row in data:
            if row.get("column_value") and row.get("observed_date"):
                month = int(row["observed_date"][5:7])
                monthly[month].append(row["column_value"])

        climatology = {}
        import numpy as np
        for month, vals in monthly.items():
            if vals:
                arr = np.array(vals)
                climatology[month] = {
                    "mean": round(float(np.mean(arr)), 6),
                    "std": round(float(np.std(arr)), 6),
                    "p50": round(float(np.percentile(arr, 50)), 6),
                    "p90": round(float(np.percentile(arr, 90)), 6),
                    "p95": round(float(np.percentile(arr, 95)), 6),
                    "count": len(vals),
                }
        return {"monthly_climatology": climatology}

    async def get_live_feed(self, state: Optional[str] = None) -> Dict[str, Any]:
        """Get live real-time Sentinel-5P TROPOMI satellite telemetry feed."""
        today = datetime.now(timezone.utc).date()
        current_query_date = find_nearest_date("tropomi_products", "observed_date", today, {"product_type": "HCHO"})

        readings = await asyncio.to_thread(fetch_readings, current_query_date, current_query_date)
        hcho_vals = [r["column_value"] for r in readings]
        avg_hcho = sum(hcho_vals) / len(hcho_vals) if hcho_vals else None

        # Fetch active hotspots for this date
        hq = supabase.table("hcho_hotspots").select("*").eq("hotspot_date", str(current_query_date))
        if state:
            hq = hq.eq("state", state)
        h_res = await asyncio.to_thread(hq.limit(1000).execute)
        hotspots = _inside_india(h_res.data)

        # Recent live events log
        events = []
        for h in hotspots[:8]:
            events.append({
                "id": h.get("id"),
                "time": str(h.get("hotspot_date") or current_query_date),
                "type": "HOTSPOT_ALERT",
                "region": h.get("region_name") or "Unknown region",
                "state": h.get("state", ""),
                "value": round((h.get("mean_hcho") or 0) * 1e5, 2),
                "method": (h.get("detection_method") or "unknown").upper(),
                "severity": "CRITICAL" if (h.get("mean_hcho") or 0) > 3.5e-4 else "WARNING",
            })

        region_names = [h.get("region_name") for h in hotspots if h.get("region_name")]
        highest_reg = max(set(region_names), key=region_names.count) if region_names else None

        return {
            "is_live": bool(hcho_vals) and (today - current_query_date).days <= 2,
            "satellite": "Sentinel-5P (TROPOMI)",
            "sensor": "Tropospheric Emission Spectrometer",
            "orbit_mode": "NRTI Near Real-Time Level-3",
            "observation_date": str(current_query_date),
            "synced_at": datetime.now(timezone.utc).isoformat(),
            "avg_hcho": avg_hcho,
            "hotspot_count": len(hotspots),
            "highest_region": highest_reg,
            "hotspots": hotspots,
            "live_events": events,
        }


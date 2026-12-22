"""AQI Service — Business logic for Air Quality Index operations."""

import asyncio
from datetime import date, datetime, timedelta, timezone
from typing import Optional, List, Dict, Any
from loguru import logger
from app.database import supabase
from app.services.utils import find_nearest_date, latest_window


def latest_per_station(rows: List[Dict]) -> List[Dict]:
    """Keep each station's newest reading. Rows must be sorted newest first."""
    seen = {}
    for row in rows:
        seen.setdefault(row["station_id"], row)
    return list(seen.values())


class AQIService:
    """Service layer for AQI data retrieval and processing."""

    async def get_aqi_overview(
        self, date: Optional[date] = None, state: Optional[str] = None, city: Optional[str] = None
    ) -> Dict[str, Any]:
        """Get AQI overview with latest data."""
        target_date = date or datetime.now(timezone.utc).date()
        
        # Build filter dictionary if state/city are given
        filters = {}
        if state:
            filters["cpcb_stations.state"] = state
        if city:
            filters["cpcb_stations.city"] = city
            
        current_query_date = find_nearest_date("cpcb_observations", "observed_at", target_date, filters)

        query = supabase.table("cpcb_observations").select(
            "*, cpcb_stations!inner(station_name, city, state, latitude, longitude)"
        ).gte("observed_at", f"{current_query_date}T00:00:00").lte("observed_at", f"{current_query_date}T23:59:59")

        if state:
            query = query.eq("cpcb_stations.state", state)
        if city:
            query = query.eq("cpcb_stations.city", city)

        result = await asyncio.to_thread(query.order("observed_at", desc=True).limit(2000).execute)
        observations = latest_per_station(result.data or [])

        # Compute summary statistics
        aqi_values = [o["aqi"] for o in observations if o.get("aqi")]
        category_counts = {}
        for o in observations:
            cat = o.get("aqi_category") or "Unknown"
            category_counts[cat] = category_counts.get(cat, 0) + 1

        avg_aqi = sum(aqi_values) / len(aqi_values) if aqi_values else None
        avg_category = None
        if avg_aqi is not None:
            from app.ml.aqi_engine import AQI_CATEGORIES
            for (lo, hi), cat in AQI_CATEGORIES.items():
                if lo <= avg_aqi <= hi:
                    avg_category = cat
                    break
            if avg_aqi > 500:
                avg_category = "Severe"

        return {
            "date": str(current_query_date),
            "total_observations": len(observations),
            "avg_aqi": round(avg_aqi, 1) if avg_aqi is not None else None,
            "max_aqi": max(aqi_values) if aqi_values else None,
            "min_aqi": min(aqi_values) if aqi_values else None,
            "aqi_category": avg_category,
            "category_distribution": category_counts,
            "observations": observations[:1500],
        }

    async def get_stations(
        self, state: Optional[str] = None, city: Optional[str] = None, is_active: bool = True
    ) -> List[Dict]:
        """Get CPCB monitoring stations."""
        query = supabase.table("cpcb_stations").select("*").eq("is_active", is_active)
        if state:
            query = query.eq("state", state)
        if city:
            query = query.eq("city", city)
        result = await asyncio.to_thread(query.order("state").execute)
        return result.data if result.data else []

    async def get_observations(
        self, station_id: Optional[str] = None,
        start_date: Optional[date] = None, end_date: Optional[date] = None,
        state: Optional[str] = None, city: Optional[str] = None, limit: int = 100
    ) -> List[Dict]:
        """Get CPCB ground observations."""
        if start_date and end_date and start_date == end_date:
            filters = {}
            if station_id:
                filters["station_id"] = station_id
            if state:
                filters["cpcb_stations.state"] = state
            if city:
                filters["cpcb_stations.city"] = city
                
            current_query_date = find_nearest_date("cpcb_observations", "observed_at", start_date, filters)

            query = supabase.table("cpcb_observations").select(
                "*, cpcb_stations!inner(station_name, city, state, latitude, longitude)"
            ).gte("observed_at", f"{current_query_date}T00:00:00").lte("observed_at", f"{current_query_date}T23:59:59")
            
            if station_id:
                query = query.eq("station_id", station_id)
            if state:
                query = query.eq("cpcb_stations.state", state)
            if city:
                query = query.eq("cpcb_stations.city", city)

            result = await asyncio.to_thread(query.order("observed_at", desc=True).limit(1000).execute)
            return latest_per_station(result.data or [])[:limit]

        query = supabase.table("cpcb_observations").select(
            "*, cpcb_stations!inner(station_name, city, state, latitude, longitude)"
        )
        if station_id:
            query = query.eq("station_id", station_id)
        if start_date:
            query = query.gte("observed_at", f"{start_date}T00:00:00")
        if end_date:
            query = query.lte("observed_at", f"{end_date}T23:59:59")
        if state:
            query = query.eq("cpcb_stations.state", state)
        if city:
            query = query.eq("cpcb_stations.city", city)

        result = await asyncio.to_thread(query.order("observed_at", desc=True).limit(limit).execute)
        return result.data if result.data else []

    async def get_predictions(
        self, date: Optional[date] = None,
        start_date: Optional[date] = None, end_date: Optional[date] = None,
        model_name: Optional[str] = None, state: Optional[str] = None,
        lat: Optional[float] = None, lon: Optional[float] = None,
        radius_km: float = 50.0, limit: int = 500
    ) -> Dict[str, Any]:
        """Get ML model predictions."""
        query = supabase.table("model_predictions").select("*")

        if date:
            query = query.eq("prediction_date", str(date))
        if start_date:
            query = query.gte("prediction_date", str(start_date))
        if end_date:
            query = query.lte("prediction_date", str(end_date))
        if model_name:
            query = query.eq("model_name", model_name)

        result = await asyncio.to_thread(query.order("prediction_date", desc=True).limit(limit).execute)
        predictions = result.data if result.data else []

        # Filter by radius if coordinates provided
        if lat is not None and lon is not None:
            from app.geospatial.utils import haversine_filter
            predictions = haversine_filter(predictions, lat, lon, radius_km)

        return {
            "total": len(predictions),
            "predictions": predictions,
        }

    async def get_aqi_maps(
        self, map_type: str = "daily", date: Optional[date] = None,
        region_type: str = "india", region_name: Optional[str] = None,
    ) -> List[Dict]:
        """Get pre-computed AQI maps."""
        query = supabase.table("aqi_maps").select("*").eq("map_type", map_type).eq("region_type", region_type)
        if date:
            query = query.eq("map_date", str(date))
        if region_name:
            query = query.eq("region_name", region_name)
        result = await asyncio.to_thread(query.order("map_date", desc=True).limit(50).execute)
        return result.data if result.data else []

    async def get_trends(
        self, start_date: date, end_date: date,
        state: Optional[str] = None, city: Optional[str] = None,
        pollutant: Optional[str] = None
    ) -> List[Dict]:
        """Get AQI time-series trends for charting."""
        filters = {}
        if state:
            filters["cpcb_stations.state"] = state
        if city:
            filters["cpcb_stations.city"] = city
        start_date, end_date = latest_window("cpcb_observations", "observed_at", start_date, end_date, filters)

        # AQI is already a 24-hour average, so each station's last reading represents its day
        def day_rows(day: str) -> List[Dict]:
            query = supabase.table("cpcb_observations").select(
                "station_id, observed_at, pm25, no2, so2, co, o3, aqi, "
                "cpcb_stations!inner(station_name, city, state)"
            ).gte("observed_at", f"{day}T00:00:00").lte("observed_at", f"{day}T23:59:59")
            if state:
                query = query.eq("cpcb_stations.state", state)
            if city:
                query = query.eq("cpcb_stations.city", city)
            return latest_per_station(query.order("observed_at", desc=True).limit(1000).execute().data or [])

        limit = asyncio.Semaphore(8)

        async def fetch(day: str) -> List[Dict]:
            async with limit:
                return await asyncio.to_thread(day_rows, day)

        days = [str(start_date + timedelta(days=i)) for i in range((end_date - start_date).days + 1)]
        data = [row for rows in await asyncio.gather(*map(fetch, days)) for row in rows]

        # Aggregate to daily means
        daily = {}
        for row in data:
            d = row["observed_at"][:10]
            if d not in daily:
                daily[d] = {"date": d, "pm25": [], "no2": [], "so2": [], "co": [], "o3": [], "aqi": []}
            for key in ["pm25", "no2", "so2", "co", "o3", "aqi"]:
                if row.get(key) is not None:
                    daily[d][key].append(row[key])

        trends = []
        for d, vals in sorted(daily.items()):
            entry = {"date": d}
            for key in ["pm25", "no2", "so2", "co", "o3", "aqi"]:
                arr = vals[key]
                entry[key] = round(sum(arr) / len(arr), 2) if arr else None
            trends.append(entry)

        return trends

    async def get_pollutant_map(self, pollutant: str, date: Optional[date] = None) -> Dict:
        """Get individual pollutant concentration map data."""
        target_date = date or datetime.now(timezone.utc).date()

        # Get from model predictions
        query = supabase.table("model_predictions").select(
            "latitude, longitude, pm25_predicted, no2_predicted, "
            "so2_predicted, co_predicted, o3_predicted, prediction_date, model_name"
        ).eq("prediction_date", str(target_date)).limit(2000)
        result = await asyncio.to_thread(query.execute)

        field_map = {
            "PM2.5": "pm25_predicted", "NO2": "no2_predicted",
            "SO2": "so2_predicted", "CO": "co_predicted", "O3": "o3_predicted"
        }
        field = field_map.get(pollutant, "pm25_predicted")
        data = result.data if result.data else []
        points = [
            {"lat": r["latitude"], "lon": r["longitude"], "value": r.get(field)}
            for r in data if r.get(field) is not None
        ]

        return {"pollutant": pollutant, "date": str(target_date), "points": points}

    async def get_model_evaluations(self) -> List[Dict]:
        """Get model performance comparison."""
        query = supabase.table("model_metadata").select("*").order("r_squared", desc=True)
        result = await asyncio.to_thread(query.execute)
        return result.data if result.data else []

    async def get_dashboard_summary(self) -> Dict[str, Any]:
        """Get aggregated summary for dashboard header."""
        query_stations = supabase.table("cpcb_stations").select("id", count="exact").eq("is_active", True)
        query_models = supabase.table("model_metadata").select("*").eq("is_active", True)

        stations = await asyncio.to_thread(query_stations.execute)
        models = await asyncio.to_thread(query_models.execute)

        best_model = None
        best_r2 = None
        if models.data:
            best = max(models.data, key=lambda m: m.get("r_squared", 0) or 0)
            best_model = best.get("model_name")
            best_r2 = best.get("r_squared")

        today = datetime.now(timezone.utc).date()
        query_obs = supabase.table("cpcb_observations").select(
            "aqi", count="exact"
        ).gte("observed_at", f"{today}T00:00:00")
        obs_today = await asyncio.to_thread(query_obs.execute)

        aqi_values = [o["aqi"] for o in (obs_today.data or []) if o.get("aqi")]

        query_hotspots = supabase.table("hcho_hotspots").select("id", count="exact")
        hotspots = await asyncio.to_thread(query_hotspots.execute)

        query_fires = supabase.table("fire_records").select(
            "id", count="exact"
        ).eq("detected_date", str(today))
        fires = await asyncio.to_thread(query_fires.execute)

        return {
            "total_stations": stations.count or 0,
            "active_stations": stations.count or 0,
            "latest_aqi_date": str(today),
            "avg_aqi_today": round(sum(aqi_values) / len(aqi_values), 1) if aqi_values else None,
            "hotspot_count": hotspots.count or 0,
            "fire_count_today": fires.count or 0,
            "models_trained": len(models.data) if models.data else 0,
            "best_model": best_model,
            "best_model_r2": best_r2,
        }

"""Real wind and weather from Open-Meteo (free, no API key; data licensed CC BY 4.0), with NOAA (public domain) as backup."""

import math
import threading
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional

import requests
from loguru import logger

from app.data_status import DataUnavailable
from app.database import supabase

FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
NOAA_URL = "https://nomads.ncep.noaa.gov/cgi-bin/filter_gfs_1p00.pl"
SOURCE = "Open-Meteo"
NOAA_SOURCE = "NOAA GFS"
SOURCES = [SOURCE, NOAA_SOURCE]
REFRESH_AFTER = timedelta(hours=6)
HOURLY = [
    "temperature_2m", "relative_humidity_2m", "surface_pressure", "boundary_layer_height", "precipitation",
    "wind_speed_10m", "wind_direction_10m", "wind_speed_850hPa", "wind_direction_850hPa",
]

# 2-degree grid covering India and the air around it, which back-trajectories need
GRID = [(lat, lon) for lat in range(8, 37, 2) for lon in range(68, 99, 2)]
# The grid points inside India's boundary, used for "over India" figures
_INDIA_LONGITUDES = {
    10: [78], 12: [76, 78], 14: [76, 78, 80], 16: [74, 76, 78, 80], 18: [74, 76, 78, 80, 82],
    20: [74, 76, 78, 80, 82, 84, 86], 22: list(range(70, 89, 2)), 24: [*range(70, 89, 2), 92, 94],
    26: list(range(72, 95, 2)), 28: [72, 74, 76, 78, 80, 94, 96], 30: [74, 76, 78, 80], 32: [76, 78],
    34: [74, 76, 78], 36: [74, 76],
}
INDIA_POINTS = {(lat, lon) for lat, lons in _INDIA_LONGITUDES.items() for lon in lons}

_lock = threading.Lock()

# Wider, coarser grid for the live wind arrows, reaching past India's borders
LIVE_STEP = 3
LIVE_GRID = [(lat, lon) for lat in range(1, 41, LIVE_STEP) for lon in range(60, 103, LIVE_STEP)]
LIVE_FOR = timedelta(hours=1)
RETRY_LIVE_AFTER = timedelta(minutes=5)
_live_lock = threading.Lock()
_live: Dict = {}


def _open_meteo_wind() -> Dict:
    response = requests.get(FORECAST_URL, timeout=20, params={
        "latitude": ",".join(str(lat) for lat, _ in LIVE_GRID),
        "longitude": ",".join(str(lon) for _, lon in LIVE_GRID),
        "current": "wind_speed_10m,wind_direction_10m",
        "wind_speed_unit": "ms",
        "timezone": "UTC",
    })
    response.raise_for_status()
    locations = response.json()
    cells = []
    for (lat, lon), location in zip(LIVE_GRID, locations):
        current = location["current"]
        u, v = _wind_parts([current["wind_speed_10m"]], [current["wind_direction_10m"]])
        if u is not None:
            cells.append({"lat": lat, "lon": lon, "u": u, "v": v})
    return {"observed_at": locations[0]["current"]["time"] + ":00Z", "source": SOURCE, "step": LIVE_STEP, "cells": cells}


def _noaa_wind() -> Dict:
    """The same wind from NOAA's GFS model: one small file, no key. Its hours come in steps of three."""
    from rasterio.io import MemoryFile

    now = datetime.now(timezone.utc)
    # A run starts every 6 hours and is published about 5 hours later
    run = now - timedelta(hours=5)
    run = run.replace(hour=run.hour // 6 * 6, minute=0, second=0, microsecond=0)
    for start in (run, run - timedelta(hours=6)):
        hour = int((now - start).total_seconds() // 10800) * 3
        response = requests.get(NOAA_URL, timeout=20, params={
            "dir": f"/gfs.{start:%Y%m%d}/{start:%H}/atmos",
            "file": f"gfs.t{start:%H}z.pgrb2.1p00.f{hour:03d}",
            "var_UGRD": "on", "var_VGRD": "on", "lev_10_m_above_ground": "on", "subregion": "",
            "leftlon": LIVE_GRID[0][1], "rightlon": LIVE_GRID[-1][1],
            "bottomlat": LIVE_GRID[0][0], "toplat": LIVE_GRID[-1][0],
        })
        if response.status_code == 200 and response.content[:4] == b"GRIB":
            break
    else:
        raise ValueError(f"NOAA has no wind file yet (status {response.status_code})")

    with MemoryFile(response.content) as file, file.open() as data:
        bands = {data.tags(i)["GRIB_ELEMENT"]: i for i in data.indexes}
        points = data.sample([(lon, lat) for lat, lon in LIVE_GRID], indexes=[bands["UGRD"], bands["VGRD"]])
        cells = [{"lat": lat, "lon": lon, "u": round(float(u), 3), "v": round(float(v), 3)}
                 for (lat, lon), (u, v) in zip(LIVE_GRID, points)]
    return {"observed_at": f"{start + timedelta(hours=hour):%Y-%m-%dT%H:%M}:00Z", "source": NOAA_SOURCE,
            "step": LIVE_STEP, "cells": cells}


def live_wind() -> Dict:
    """Wind right now at 10 m, fetched at most once an hour. NOAA steps in when Open-Meteo refuses us."""
    with _live_lock:
        now = datetime.now(timezone.utc)
        if _live.get("body") and now - _live["fetched"] < LIVE_FOR:
            return _live["body"]
        if _live.get("failed") and now - _live["failed"] < RETRY_LIVE_AFTER:
            raise DataUnavailable("Live wind could not be read moments ago")
        for read in (_open_meteo_wind, _noaa_wind):
            try:
                body = read()
            except Exception as e:
                logger.warning(f"Live wind: {read.__name__} failed: {str(e)[:150]}")
                continue
            _live.update(fetched=now, body=body, failed=None)
            return body
        _live["failed"] = now
        raise DataUnavailable("Live wind could not be read")


def _mean(values: List[Optional[float]], digits: int = 2) -> Optional[float]:
    real = [v for v in values if v is not None]
    return round(sum(real) / len(real), digits) if real else None


def _wind_parts(speeds: List[Optional[float]], directions: List[Optional[float]]) -> tuple:
    """Average wind as eastward (u) and northward (v) parts. Direction is where wind comes from."""
    pairs = [(s, math.radians(d)) for s, d in zip(speeds, directions) if s is not None and d is not None]
    if not pairs:
        return None, None
    return (_mean([-s * math.sin(d) for s, d in pairs], 3), _mean([-s * math.cos(d) for s, d in pairs], 3))


def parse_forecast(locations: List[Dict], source: str = SOURCE) -> List[Dict]:
    """Turn hourly forecasts, given in GRID order, into one daily-average row per place and date."""
    rows = []
    for (lat, lon), location in zip(GRID, locations):
        hourly = location["hourly"]
        hours_by_day = defaultdict(list)
        for i, moment in enumerate(hourly["time"]):
            hours_by_day[moment[:10]].append(i)
        for day, hours in hours_by_day.items():
            v = {name: [hourly[name][i] for i in hours] for name in HOURLY}
            u10, v10 = _wind_parts(v["wind_speed_10m"], v["wind_direction_10m"])
            u850, v850 = _wind_parts(v["wind_speed_850hPa"], v["wind_direction_850hPa"])
            if u10 is None:
                continue
            rain = [x for x in v["precipitation"] if x is not None]
            rows.append({
                "source": source,
                "observed_date": day,
                "latitude": lat,
                "longitude": lon,
                "temperature_2m": _mean(v["temperature_2m"]),
                "relative_humidity": _mean(v["relative_humidity_2m"]),
                "surface_pressure": _mean(v["surface_pressure"]),
                "pbl_height": _mean(v["boundary_layer_height"]),
                "total_precipitation": round(sum(rain), 2) if rain else None,
                "wind_speed_10m": _mean(v["wind_speed_10m"]),
                "wind_direction": round((math.degrees(math.atan2(-u10, -v10)) + 360) % 360, 1),
                "u_wind_10m": u10,
                "v_wind_10m": v10,
                "u_wind_850hpa": u850,
                "v_wind_850hpa": v850,
            })
    return rows


def _stored(columns: str, first_day: str) -> List[Dict]:
    """Read our own rows from first_day on, a page at a time (the database returns 1,000 at most)."""
    rows, page = [], 1000
    while True:
        batch = supabase.table("meteorological_data").select(columns).in_("source", SOURCES).gte(
            "observed_date", first_day).order("id").range(len(rows), len(rows) + page - 1).execute().data or []
        rows += batch
        if len(batch) < page:
            return rows


def _open_meteo_forecast() -> List[Dict]:
    response = requests.get(FORECAST_URL, timeout=60, params={
        "latitude": ",".join(str(lat) for lat, _ in GRID),
        "longitude": ",".join(str(lon) for _, lon in GRID),
        "hourly": ",".join(HOURLY),
        "wind_speed_unit": "ms",
        "timezone": "UTC",
        "forecast_days": 7,
    })
    response.raise_for_status()
    return parse_forecast(response.json())


def _noaa_step(run: datetime, moment: datetime) -> Dict[str, List[float]]:
    """All NOAA values at one time, each in GRID order."""
    from rasterio.io import MemoryFile

    hour = int((moment - run).total_seconds() // 3600)
    response = requests.get(NOAA_URL, timeout=30, params={
        "dir": f"/gfs.{run:%Y%m%d}/{run:%H}/atmos",
        "file": f"gfs.t{run:%H}z.pgrb2.1p00.f{hour:03d}",
        **{f"var_{name}": "on" for name in ("UGRD", "VGRD", "TMP", "RH", "PRES", "HPBL", "APCP")},
        **{f"lev_{level}": "on" for level in ("2_m_above_ground", "10_m_above_ground", "surface", "850_mb")},
        "subregion": "", "leftlon": GRID[0][1], "rightlon": GRID[-1][1], "bottomlat": GRID[0][0], "toplat": GRID[-1][0],
    })
    if response.status_code != 200 or response.content[:4] != b"GRIB":
        raise ValueError(f"NOAA has no forecast file for hour {hour} (status {response.status_code})")
    with MemoryFile(response.content) as file, file.open() as data:
        bands: Dict[str, int] = {}
        for i in data.indexes:
            tags = data.tags(i)
            bands.setdefault(f"{tags['GRIB_ELEMENT']} {tags['GRIB_SHORT_NAME']}", i)
        samples = list(data.sample([(lon, lat) for lat, lon in GRID]))
    return {name: [float(s[i - 1]) for s in samples] for name, i in bands.items()}


def _noaa_forecast() -> List[Dict]:
    """The same 7 days from NOAA's GFS model, in 3-hour steps, averaged per day like Open-Meteo's hours."""
    now = datetime.now(timezone.utc)
    today = now.replace(hour=0, minute=0, second=0, microsecond=0)
    # Midnight's run covers the whole of today, but is only published about 5 hours later
    run = today if now.hour >= 5 else today - timedelta(hours=6)
    moments = [today + timedelta(hours=h) for h in range(0, 7 * 24 + 1, 3)]
    with ThreadPoolExecutor(3) as pool:
        steps = dict(zip(moments, pool.map(lambda m: _noaa_step(run, m), moments)))

    locations = []
    for i in range(len(GRID)):
        hourly: Dict[str, List] = {name: [] for name in ("time", *HOURLY)}
        for moment in moments[:-1]:
            step = steps[moment]
            hourly["time"].append(f"{moment:%Y-%m-%dT%H:%M}")
            hourly["temperature_2m"].append(step["TMP 2-HTGL"][i])
            hourly["relative_humidity_2m"].append(step["RH 2-HTGL"][i])
            hourly["surface_pressure"].append(step["PRES 0-SFC"][i] / 100)
            hourly["boundary_layer_height"].append(step["HPBL 0-SFC"][i])
            for level, layer in (("10m", "10-HTGL"), ("850hPa", "85000-ISBL")):
                u, v = step[f"UGRD {layer}"][i], step[f"VGRD {layer}"][i]
                hourly[f"wind_speed_{level}"].append(math.hypot(u, v))
                hourly[f"wind_direction_{level}"].append(math.degrees(math.atan2(-u, -v)) % 360)
            # NOAA adds rain up over 6 hours and reports it at the end of them
            rain = steps[moment + timedelta(hours=6)]["APCP06 0-SFC"][i] if moment.hour % 6 == 0 else None
            hourly["precipitation"].append(rain)
        locations.append({"hourly": hourly})
    return parse_forecast(locations, NOAA_SOURCE)


def refresh() -> int:
    """Store today's weather and the next 6 days if ours is over 6 hours old. Returns rows stored."""
    with _lock:
        now = datetime.now(timezone.utc)
        newest = supabase.table("meteorological_data").select("created_at").in_("source", SOURCES).order(
            "created_at", desc=True).limit(1).execute().data
        if newest:
            fetched = datetime.fromisoformat(newest[0]["created_at"].replace("Z", "+00:00"))
            if now - fetched < REFRESH_AFTER:
                return 0

        try:
            rows = _open_meteo_forecast()
        except (requests.RequestException, ValueError, KeyError) as e:
            logger.info(f"Open-Meteo forecast failed ({str(e)[:60]}), trying NOAA")
            rows = _noaa_forecast()

        # Newer forecasts replace the earlier ones for the same place and date
        ids = {(r["observed_date"], r["latitude"], r["longitude"]): r["id"]
               for r in _stored("id, observed_date, latitude, longitude", str(now.date()))}
        updates, inserts = [], []
        for row in rows:
            row["created_at"] = now.isoformat()
            row_id = ids.get((row["observed_date"], row["latitude"], row["longitude"]))
            if row_id is None:
                inserts.append(row)
            else:
                updates.append({**row, "id": row_id})
        for i in range(0, len(inserts), 500):
            supabase.table("meteorological_data").insert(inserts[i:i + 500]).execute()
        for i in range(0, len(updates), 500):
            supabase.table("meteorological_data").upsert(updates[i:i + 500], on_conflict="id").execute()
        logger.info(f"Stored {len(rows)} {rows[0]['source']} rows ({len(inserts)} new)")
        return len(rows)

"""
Real station AQI from CPCB's official public feed (no API key needed). The feed only
answers inside India, so servers elsewhere read the same data from data.gov.in,
which needs a free key (DATA_GOV_IN_API_KEY).
"""

import hashlib
import re
import threading
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional, Tuple

import requests
from loguru import logger

from app.config import get_settings
from app.database import supabase
from app.ml.aqi_engine import AQI_CATEGORIES, BREAKPOINTS

FEED_URL = "https://airquality.cpcb.gov.in/caaqms/rss_feed"
DATA_GOV_URL = "https://api.data.gov.in/resource/3b01bcb8-0b14-4abf-b6f2-c1bfd384ba69"
ID_PREFIX = "CPCB-"
IST = timezone(timedelta(hours=5, minutes=30))
# AQI is a 24-hour average, so a reading every 3 hours is enough and keeps the database small
REFRESH_AFTER = timedelta(hours=3)

# Feed name -> (database column, breakpoint table)
POLLUTANTS = {
    "PM2.5": ("pm25", "PM2.5"),
    "PM10": ("pm10", "PM10"),
    "NO2": ("no2", "NO2"),
    "NH3": ("nh3", "NH3"),
    "SO2": ("so2", "SO2"),
    "CO": ("co", "CO"),
    "OZONE": ("o3", "O3"),
}

_lock = threading.Lock()


def _number(value: Optional[str]) -> Optional[float]:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def sub_index_to_concentration(pollutant: str, index: Optional[float]) -> Optional[float]:
    """The feed gives CPCB sub-indices; invert CPCB's own table to get µg/m³ (mg/m³ for CO)."""
    if index is None or index < 0:
        return None
    for aqi_lo, aqi_hi, conc_lo, conc_hi in BREAKPOINTS[pollutant]:
        if index <= aqi_hi:
            value = conc_lo + (index - aqi_lo) * (conc_hi - conc_lo) / (aqi_hi - aqi_lo)
            return round(value, 2)
    return float(BREAKPOINTS[pollutant][-1][3])


def _category(aqi: Optional[int]) -> Optional[str]:
    if aqi is None:
        return None
    return next((name for (_, high), name in AQI_CATEGORIES.items() if aqi <= high), "Severe")


def _name_key(name: str) -> str:
    """'R K Puram, Delhi - DPCC' and 'R.K. Puram, Delhi' are the same station."""
    return re.sub(r"[^a-z0-9]", "", name.rsplit(" - ", 1)[0].lower())


def parse_feed(xml: bytes, stored: List[Dict]) -> Tuple[List[Dict], List[Dict]]:
    """Return (new stations, observations), reusing the ids of stations already stored."""
    stored_ids = {s["station_id"] for s in stored}
    older = {_name_key(s["station_name"]): s["station_id"] for s in stored if not s["station_id"].startswith(ID_PREFIX)}
    stations, observations = [], []
    for state in ET.fromstring(xml).iter("State"):
        for city in state.iter("City"):
            for node in city.iter("Station"):
                name = node.get("id", "")
                lat, lon = _number(node.get("latitude")), _number(node.get("longitude"))
                try:
                    observed = datetime.strptime(node.get("lastupdate", ""), "%d-%m-%Y %H:%M:%S").replace(tzinfo=IST)
                except ValueError:
                    continue
                if not name or lat is None or lon is None:
                    continue

                station_id = ID_PREFIX + hashlib.sha1(name.encode()).hexdigest()[:10]
                if station_id not in stored_ids:
                    # Two agencies can run stations with the same name, so an older id is used only once
                    older_id = older.pop(_name_key(name), None)
                    station_id = older_id or station_id
                if station_id not in stored_ids:
                    stations.append({
                        "station_id": station_id,
                        "station_name": name,
                        "city": city.get("id"),
                        "state": state.get("id"),
                        "latitude": lat,
                        "longitude": lon,
                        "station_type": "CAAQMS",
                        "is_active": True,
                    })

                row = {"station_id": station_id, "observed_at": observed.isoformat()}
                for item in node.iter("Pollutant_Index"):
                    if item.get("id") in POLLUTANTS:
                        column, table = POLLUTANTS[item.get("id")]
                        row[column] = sub_index_to_concentration(table, _number(item.get("Avg")))
                overall = node.find("Air_Quality_Index")
                aqi = _number(overall.get("Value")) if overall is not None else None
                row["aqi"] = int(aqi) if aqi is not None else None
                row["aqi_category"] = _category(row["aqi"])
                row["prominent_pollutant"] = (overall.get("Predominant_Parameter") or None) if aqi is not None else None
                if any(row.get(column) is not None for column, _ in POLLUTANTS.values()):
                    observations.append(row)
    return stations, observations


def _overall_aqi(sub_indices: Dict[str, float]) -> Tuple[Optional[int], Optional[str]]:
    """CPCB's rule: the highest sub-index, if 3 pollutants are known and one of them is PM2.5 or PM10."""
    if len(sub_indices) < 3 or not {"PM2.5", "PM10"} & set(sub_indices):
        return None, None
    worst = max(sub_indices, key=sub_indices.get)
    return int(sub_indices[worst]), worst


def records_to_feed(records: List[Dict]) -> bytes:
    """Rebuild CPCB's feed from data.gov.in, which lists one pollutant per row and leaves out the overall AQI."""
    root = ET.Element("AqIndex")
    nodes: Dict[Tuple, ET.Element] = {}
    for r in records:
        place = (r["state"].replace("_", " "), r["city"], r["station"])
        if place not in nodes:
            state = ET.SubElement(root, "State", id=place[0])
            nodes[place] = ET.SubElement(
                ET.SubElement(state, "City", id=place[1]), "Station", id=place[2], lastupdate=str(r["last_update"]),
                latitude=str(r["latitude"]), longitude=str(r["longitude"]))
        value = r.get("avg_value", r.get("pollutant_avg"))
        ET.SubElement(nodes[place], "Pollutant_Index", id=r["pollutant_id"], Avg="" if value is None else str(value))
    for node in nodes.values():
        values = {p.get("id"): _number(p.get("Avg")) for p in node.iter("Pollutant_Index")}
        aqi, worst = _overall_aqi({k: v for k, v in values.items() if v is not None})
        if aqi is not None:
            ET.SubElement(node, "Air_Quality_Index", Value=str(aqi), Predominant_Parameter=worst)
    return ET.tostring(root)


def _data_gov_feed() -> bytes:
    key = get_settings().DATA_GOV_IN_API_KEY
    if not key:
        raise RuntimeError("DATA_GOV_IN_API_KEY is not set")
    records: List[Dict] = []
    while True:
        response = requests.get(DATA_GOV_URL, timeout=60, headers={"User-Agent": "air-quality-reader/1.0"}, params={
            "api-key": key, "format": "json", "limit": 1000, "offset": len(records)})
        if response.status_code != 200:
            # Never log the address: it contains the key
            raise RuntimeError(f"data.gov.in answered {response.status_code}: {response.text[:80].strip()}")
        page = response.json()
        batch = page.get("records") or []
        records += batch
        if not batch or len(records) >= int(page.get("total") or 0):
            break
    if not records:
        raise RuntimeError("data.gov.in returned no readings")
    return records_to_feed(records)


def _download() -> bytes:
    try:
        response = requests.get(FEED_URL, timeout=(10, 30))
        response.raise_for_status()
        return response.content
    except requests.RequestException as e:
        logger.info(f"CPCB feed did not answer ({type(e).__name__}), trying data.gov.in")
    try:
        return _data_gov_feed()
    except requests.RequestException as e:
        raise RuntimeError(f"data.gov.in did not answer ({type(e).__name__})") from None


def refresh() -> int:
    """Store the latest CPCB readings if ours are more than 3 hours old. Returns rows stored."""
    with _lock:
        latest = supabase.table("cpcb_observations").select("observed_at").order(
            "observed_at", desc=True).limit(1).execute().data
        if latest:
            age = datetime.now(timezone.utc) - datetime.fromisoformat(latest[0]["observed_at"].replace("Z", "+00:00"))
            if age < REFRESH_AFTER:
                return 0

        feed = _download()
        stored = supabase.table("cpcb_stations").select("station_id, station_name").limit(1000).execute().data
        stations, observations = parse_feed(feed, stored)

        for i in range(0, len(stations), 200):
            supabase.table("cpcb_stations").upsert(stations[i:i + 200], on_conflict="station_id").execute()
        # One request, so a failure can't leave only some stations updated
        supabase.table("cpcb_observations").upsert(observations, on_conflict="station_id,observed_at").execute()
        logger.info(f"Stored {len(observations)} CPCB readings ({len(stations)} new stations)")
        return len(observations)


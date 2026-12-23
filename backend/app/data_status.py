"""
Honest data availability: when live data can't be read, serve the last real
response (clearly marked) or say "Data unavailable". Nothing is ever invented.
"""

import asyncio
import json
import sqlite3
import time
from contextvars import ContextVar
from datetime import date, datetime, timezone
from typing import Any, Dict, Optional
from urllib.parse import urlencode

from fastapi import Request
from fastapi.responses import JSONResponse, Response
from loguru import logger

from app.local_db import DB_PATH

DATA_PREFIXES = ("aqi", "hcho", "fire", "transport", "weather", "insights", "reports")
DATE_PARAMS = {"date", "start_date", "end_date"}
LIST_KEYS = ("observations", "fires", "points", "timeseries", "predictions", "trajectory", "cells")
SAVE_INTERVAL_SECONDS = 300
MAX_SAVED = 500

_status: ContextVar[Optional[Dict[str, Any]]] = ContextVar("data_status", default=None)
_last_saved: Dict[str, float] = {}


class DataUnavailable(Exception):
    """Live data could not be read."""


def mark_unavailable() -> None:
    state = _status.get()
    if state is not None:
        state["unavailable"] = True


def note_data_date(requested: date, actual: date) -> None:
    """Record that the response uses data from a different date than requested."""
    state = _status.get()
    if state is not None and str(requested) != str(actual):
        state["requested"], state["actual"] = str(requested), str(actual)


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.execute(
        """CREATE TABLE IF NOT EXISTS last_good_responses (
            key TEXT PRIMARY KEY, group_key TEXT NOT NULL,
            saved_at TEXT NOT NULL, data_date TEXT, body BLOB NOT NULL)"""
    )
    return conn


def _save(key: str, group: str, data_date: Optional[str], body: bytes) -> None:
    conn = _connect()
    try:
        with conn:
            conn.execute(
                "INSERT OR REPLACE INTO last_good_responses VALUES (?, ?, ?, ?, ?)",
                (key, group, datetime.now(timezone.utc).isoformat(), data_date, body),
            )
            conn.execute(
                "DELETE FROM last_good_responses WHERE key NOT IN "
                "(SELECT key FROM last_good_responses ORDER BY saved_at DESC LIMIT ?)",
                (MAX_SAVED,),
            )
    finally:
        conn.close()


def _load(key: str, group: str):
    """The same request if saved, otherwise the newest one that differs only by date."""
    conn = _connect()
    try:
        return conn.execute(
            "SELECT saved_at, data_date, body FROM last_good_responses "
            "WHERE key = ? OR group_key = ? ORDER BY key = ? DESC, saved_at DESC LIMIT 1",
            (key, group, key),
        ).fetchone()
    finally:
        conn.close()


def _is_empty(payload: Any) -> bool:
    if isinstance(payload, list):
        return not payload
    if isinstance(payload, dict):
        lists = [payload[k] for k in LIST_KEYS if isinstance(payload.get(k), list)]
        return bool(lists) and not any(lists)
    return payload is None


def _data_date(payload: Any, state: Dict[str, Any]) -> Optional[str]:
    if state.get("actual"):
        return state["actual"]
    if isinstance(payload, dict):
        return payload.get("observation_date") or payload.get("date")
    return None


async def data_status_middleware(request: Request, call_next):
    path = request.url.path.removeprefix("/api").strip("/")
    is_data = path.split("/")[0] in DATA_PREFIXES
    if not is_data and path != "alerts/status":
        return await call_next(request)

    state: Dict[str, Any] = {"unavailable": False}
    token = _status.set(state)
    try:
        try:
            response = await call_next(request)
        except DataUnavailable:
            state["unavailable"] = True
            response = None
        except Exception:
            if not state["unavailable"]:
                raise
            response = None
    finally:
        _status.reset(token)

    params = sorted((k, v) for k, v in request.query_params.multi_items() if v)
    key = f"{path}?{urlencode(params)}"
    group = f"{path}?{urlencode([p for p in params if p[0] not in DATE_PARAMS])}"

    if state["unavailable"]:
        saved = None
        if request.method == "GET":
            try:
                saved = await asyncio.to_thread(_load, key, group)
            except sqlite3.Error as e:
                logger.warning(f"Could not read saved responses: {e}")
        if saved:
            headers = {"X-Data-Status": "saved", "X-Data-As-Of": saved[0]}
            if saved[1]:
                headers["X-Data-Date"] = saved[1]
            return Response(saved[2], media_type="application/json", headers=headers)
        return JSONResponse(
            status_code=503,
            content={"detail": "Data unavailable", "code": "DATA_UNAVAILABLE"},
            headers={"X-Data-Status": "unavailable"},
        )

    if (
        request.method != "GET"
        or response.status_code != 200
        or not response.headers.get("content-type", "").startswith("application/json")
    ):
        return response

    body = b"".join([chunk async for chunk in response.body_iterator])
    headers = {k: v for k, v in response.headers.items() if k.lower() != "content-length"}
    payload = json.loads(body)
    data_date = _data_date(payload, state)

    if _is_empty(payload):
        headers["X-Data-Status"] = "empty"
    else:
        if state.get("actual"):
            headers["X-Data-Status"] = "previous"
            headers["X-Data-Date"] = state["actual"]
        if is_data and time.monotonic() - _last_saved.get(key, float("-inf")) > SAVE_INTERVAL_SECONDS:
            try:
                await asyncio.to_thread(_save, key, group, data_date, body)
                _last_saved[key] = time.monotonic()
            except sqlite3.Error as e:
                logger.warning(f"Could not save response: {e}")

    return Response(body, status_code=200, headers=headers)

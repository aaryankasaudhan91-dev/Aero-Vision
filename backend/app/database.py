"""
Supabase access. If Supabase can't be reached, reads raise DataUnavailable:
environmental data is never substituted. Only alert signups and the email
outbox fall back to the local SQLite file.
"""

import socket
import threading
import time
from typing import Any, List, Optional, Tuple
from urllib.parse import urlparse

import httpx
from loguru import logger
from postgrest.exceptions import APIError
from supabase import Client, ClientOptions, create_client

from app.config import get_settings
from app.data_status import DataUnavailable, mark_unavailable
from app.local_db import LocalDBEngine, init_db

settings = get_settings()

init_db()
local_db = LocalDBEngine()

LOCAL_FALLBACK_TABLES = {"alert_subscriptions", "email_dispatches"}
RETRY_AFTER_SECONDS = 30

# Rows loaded into Supabase on 2026-09-20 by the old sample-data generator.
# They are not real measurements, so every read skips them.
GENERATED_BEFORE = "2026-09-21T00:00:00+00:00"
GENERATED_TABLES = {"cpcb_observations", "meteorological_data", "tropomi_products"}

_client: Optional[Client] = None
_client_lock = threading.Lock()
_down_until = 0.0


def _resolve_with_public_dns(host: str) -> None:
    """If system DNS can't resolve Supabase, pin its address using public DNS."""
    try:
        socket.getaddrinfo(host, 443)
        return
    except OSError:
        pass
    try:
        import dns.resolver

        resolver = dns.resolver.Resolver()
        resolver.nameservers = ["8.8.8.8", "1.1.1.1"]
        ip = resolver.resolve(host, "A")[0].to_text()
    except Exception as e:
        logger.debug(f"Public DNS lookup failed: {e}")
        return

    original = socket.getaddrinfo

    def patched(h, *args, **kwargs):
        return original(ip if h == host else h, *args, **kwargs)

    socket.getaddrinfo = patched
    logger.info("Supabase address resolved via public DNS.")


def _get_client() -> Client:
    global _client
    if time.monotonic() < _down_until:
        raise DataUnavailable("Supabase was unreachable moments ago")
    with _client_lock:
        if _client is None:
            host = urlparse(settings.SUPABASE_URL).hostname
            if not host or "placeholder" in host:
                raise DataUnavailable("Supabase is not configured")
            _resolve_with_public_dns(host)
            try:
                # The default HTTP/2 connection breaks when several request threads share it
                options = ClientOptions(httpx_client=httpx.Client(timeout=30, follow_redirects=True))
                _client = create_client(settings.SUPABASE_URL, settings.SUPABASE_SERVICE_ROLE_KEY, options)
            except Exception as e:
                raise DataUnavailable(f"Supabase client could not start: {e}") from e
        return _client


def _is_outage(error: Exception) -> bool:
    if isinstance(error, httpx.TransportError):
        return True
    return isinstance(error, APIError) and str(error.code or "").startswith("5") and len(str(error.code)) == 3


class TableQuery:
    """Records a Supabase query and runs it on execute()."""

    def __init__(self, table_name: str):
        self.table_name = table_name
        self._ops: List[Tuple[str, tuple, dict]] = []

    def _add(self, name: str, *args: Any, **kwargs: Any) -> "TableQuery":
        self._ops.append((name, args, kwargs))
        return self

    def __getattr__(self, name: str):
        if name.startswith("_"):
            raise AttributeError(name)
        return lambda *args, **kwargs: self._add(name, *args, **kwargs)

    @property
    def not_(self):
        parent = self

        class Not:
            def __getattr__(self, name: str):
                return lambda *args, **kwargs: parent._add(f"not_.{name}", *args, **kwargs)

        return Not()

    @property
    def _is_read(self) -> bool:
        return bool(self._ops) and self._ops[0][0] == "select"

    def _replay(self, query: Any, skip_generated: bool = False) -> Any:
        for name, args, kwargs in self._ops:
            target = query
            for part in name.split("."):
                target = getattr(target, part)
            query = target(*args, **kwargs)
            if name == "select" and skip_generated:
                if self.table_name in GENERATED_TABLES:
                    query = query.gt("created_at", GENERATED_BEFORE)
                elif self.table_name == "fire_records":
                    query = query.or_("brightness.is.null,brightness.neq.340.5,confidence.neq.92")
        return query

    def _run_remote(self):
        global _down_until
        attempts = 3 if self._is_read else 1  # Never repeat a write that may have succeeded
        for attempt in range(1, attempts + 1):
            client = _get_client()
            started = time.monotonic()
            try:
                return self._replay(client.table(self.table_name), skip_generated=True).execute()
            except Exception as e:
                if not _is_outage(e):
                    logger.error(f"Supabase rejected a query on {self.table_name}: {e}")
                    raise
                slow = time.monotonic() - started > 2  # a timeout, not a passing hiccup
                if attempt == attempts or (slow and attempt > 1):
                    _down_until = time.monotonic() + RETRY_AFTER_SECONDS
                    logger.warning(f"Supabase unreachable: {e}")
                    raise DataUnavailable("Supabase is unreachable") from e
                time.sleep(0.2 * attempt)

    def execute(self):
        if self.table_name in LOCAL_FALLBACK_TABLES:
            try:
                return self._run_remote()
            except Exception:
                return self._replay(local_db.table(self.table_name)).execute()
        try:
            return self._run_remote()
        except DataUnavailable:
            mark_unavailable()
            raise
        except Exception:
            if self._is_read:
                mark_unavailable()
            raise


class SupabaseTables:
    def table(self, table_name: str) -> TableQuery:
        return TableQuery(table_name)


supabase = SupabaseTables()

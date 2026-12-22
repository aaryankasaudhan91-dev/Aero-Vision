"""Admin key check for private endpoints (no login page or user accounts)."""

import hmac
from typing import Optional

from fastapi import HTTPException, Security, status
from fastapi.security import APIKeyHeader

from app.config import get_settings

_admin_key_header = APIKeyHeader(name="X-Admin-Key", auto_error=False)


async def require_admin_key(key: Optional[str] = Security(_admin_key_header)) -> None:
    """Allow the request only if X-Admin-Key matches ADMIN_API_KEY. Locked when no key is configured."""
    expected = get_settings().ADMIN_API_KEY.strip()
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Admin endpoints are disabled: ADMIN_API_KEY is not configured.",
        )
    if not key or not hmac.compare_digest(key.encode("utf-8"), expected.encode("utf-8")):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid admin key.",
        )

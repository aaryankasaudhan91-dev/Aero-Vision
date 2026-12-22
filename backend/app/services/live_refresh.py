"""Keep live air quality, wind and weather current while the server is running."""

import asyncio

from loguru import logger

from app.services import cpcb_feed, weather_feed

CHECK_EVERY_SECONDS = 1800


async def refresh_forever() -> None:
    while True:
        for feed in (cpcb_feed, weather_feed):
            try:
                await asyncio.to_thread(feed.refresh)
            except Exception as e:
                logger.warning(f"{feed.__name__} refresh failed, will retry: {e}")
        await asyncio.sleep(CHECK_EVERY_SECONDS)

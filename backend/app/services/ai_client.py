"""AI text: Google Gemini first, NVIDIA as the backup."""

import re
from typing import List

import httpx
from loguru import logger

from app.config import get_settings

GEMINI_MODELS = ("gemini-3.5-flash-lite", "gemini-flash-lite-latest")
NVIDIA_MODEL = "nvidia/nemotron-3-ultra-550b-a55b"
# Names that contain digits but are not measurements
NAMES_WITH_DIGITS = re.compile(r"PM\s?2\.5|PM\s?10|Sentinel-5P|\b5P\b|CO2|NO2|SO2|O3|CH4")


class AIUnavailable(Exception):
    """No AI provider returned text."""


def _configured(key: str) -> bool:
    return bool(key) and "placeholder" not in key.lower()


async def _gemini(client: httpx.AsyncClient, model: str, prompt: str) -> str:
    response = await client.post(
        f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
        headers={"x-goog-api-key": get_settings().GEMINI_API_KEY},
        json={"contents": [{"parts": [{"text": prompt}]}], "generationConfig": {"temperature": 0.2}},
    )
    response.raise_for_status()
    return "".join(part.get("text", "") for part in response.json()["candidates"][0]["content"]["parts"])


async def _nvidia(client: httpx.AsyncClient, model: str, prompt: str) -> str:
    response = await client.post(
        "https://integrate.api.nvidia.com/v1/chat/completions",
        headers={"Authorization": f"Bearer {get_settings().NVIDIA_API_KEY}"},
        json={"model": model, "messages": [{"role": "user", "content": prompt}], "temperature": 0.2, "max_tokens": 6000},
    )
    response.raise_for_status()
    return response.json()["choices"][0]["message"].get("content") or ""


async def ask_ai(prompt: str, timeout: float = 25) -> tuple[str, str]:
    """Return (text, provider name). Raises AIUnavailable if every provider fails."""
    settings = get_settings()
    attempts = []
    if _configured(settings.GEMINI_API_KEY):
        attempts += [(_gemini, model, "Google Gemini") for model in GEMINI_MODELS]
    if _configured(settings.NVIDIA_API_KEY):
        attempts.append((_nvidia, NVIDIA_MODEL, "NVIDIA Nemotron"))

    async with httpx.AsyncClient(timeout=timeout) as client:
        for ask, model, provider in attempts:
            try:
                text = (await ask(client, model, prompt)).strip()
                if text:
                    return text, provider
                reason = "empty answer"
            except httpx.HTTPStatusError as e:
                reason = f"status {e.response.status_code}"
            except (httpx.HTTPError, KeyError, IndexError, ValueError) as e:
                reason = type(e).__name__
            logger.warning(f"AI model {model} failed: {reason}")
    raise AIUnavailable("No AI provider answered")


def strip_code_fence(text: str) -> str:
    return re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip())


def _numbers(text: str) -> List[str]:
    return re.findall(r"\d+(?:\.\d+)?", re.sub(r"(?<=\d),(?=\d{3})", "", NAMES_WITH_DIGITS.sub(" ", text)))


MONTHS = ("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")
DATES = (  # 2026-12-22, 22 December 2026, December 22, 2026
    (re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b"), (0, 1, 2)),
    (re.compile(r"\b(\d{1,2})(?:st|nd|rd|th)? ([A-Z][a-z]{2,8})\.?,? (\d{4})\b"), (2, 1, 0)),
    (re.compile(r"\b([A-Z][a-z]{2,8})\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})\b"), (2, 0, 1)),
)


def _split_dates(text: str) -> tuple[dict, str]:
    """Full dates in the text as {(year, month, day): as written}, and the text without them."""
    found = {}
    for pattern, order in DATES:
        def take(match):
            year, month, day = (match.group(i + 1) for i in order)
            if not month.isdigit():
                if month[:3].lower() not in MONTHS:
                    return match.group()
                month = MONTHS.index(month[:3].lower()) + 1
            found[(int(year), int(month), int(day))] = match.group()
            return " "
        text = pattern.sub(take, text)
    return found, text


def unsupported_numbers(text: str, facts: str) -> List[str]:
    """Dates and numbers in the text that are not in the facts (rounding a fact is allowed)."""
    dates, text = _split_dates(text)
    known_dates, facts = _split_dates(facts)
    wrong_dates = [written for day, written in dates.items() if day not in known_dates]
    known = [float(n) for n in _numbers(facts)] + [float(year) for year, _, _ in known_dates]

    def supported(number: str) -> bool:
        decimals = len(number.partition(".")[2])
        return any(abs(round(k, decimals) - float(number)) < 1e-9 for k in known)
    return wrong_dates + [n for n in _numbers(text) if not supported(n)]

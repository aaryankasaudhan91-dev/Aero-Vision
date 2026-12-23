"""Is a place inside India? Uses the same outline as the website's map."""

import json
from pathlib import Path

_RINGS = json.loads((Path(__file__).parent / "india_outline.json").read_text(encoding="utf-8"))


def in_india(lat: float, lon: float) -> bool:
    if lat is None or lon is None:
        return False
    for ring in _RINGS:
        inside = False
        x2, y2 = ring[-1]
        for x1, y1 in ring:
            if (y1 > lat) != (y2 > lat) and lon < (x2 - x1) * (lat - y1) / (y2 - y1) + x1:
                inside = not inside
            x2, y2 = x1, y1
        if inside:
            return True
    return False

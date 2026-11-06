"""Read-only amenity lookup for the concierge agent.

Amenity data currently lives only in the frontend seed manifest; the hotels
app does not persist it yet. This module is deliberately read-only and
best-effort: a missing file, an unknown property, or a property without
amenities all yield an empty list, so the agent says "not listed" instead of
inventing facilities.

Set ``CHAT_AMENITIES_PATH`` to override the manifest location (containers that
do not ship the frontend folder). The file is re-read when its mtime changes.
"""

import json
import logging
import os
import re
import threading
from pathlib import Path

from django.conf import settings

logger = logging.getLogger(__name__)

_lock = threading.Lock()
_cache = {"path": "", "mtime": None, "data": {}}


def _manifest_path():
    override = os.environ.get("CHAT_AMENITIES_PATH")
    if override:
        return Path(override)
    base = Path(getattr(settings, "BASE_DIR", "."))
    return base.parent / "frontend" / "public" / "seed" / "manifest.json"


def _load():
    """Return {casefolded hotel name: [amenity, ...]} from the manifest."""
    path = _manifest_path()
    try:
        mtime = path.stat().st_mtime
    except OSError:
        return {}

    key = str(path)
    with _lock:
        if _cache["path"] == key and _cache["mtime"] == mtime:
            return _cache["data"]
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            logger.warning("Amenity manifest unreadable at %s", path, exc_info=True)
            return {}
        data = {}
        for name, entry in raw.items():
            amenities = []
            if isinstance(entry, dict):
                amenities = [
                    str(item).strip()
                    for item in entry.get("amenities") or []
                    if str(item).strip()
                ]
            data[str(name).casefold()] = amenities
        _cache.update({"path": key, "mtime": mtime, "data": data})
        return data


def for_hotel(name):
    """Amenities listed for a property, or [] when the manifest has none."""
    return list(_load().get(str(name or "").casefold(), []))


def has_data(name):
    return bool(for_hotel(name))


def _normalize(text):
    """Lowercase, unify Wi-Fi spellings, and collapse punctuation/space."""
    text = str(text or "").casefold()
    text = re.sub(r"\bwi[\s-]?fi\b", "wifi", text)
    text = re.sub(r"[^a-z0-9]+", " ", text)
    return " ".join(text.split())


def matches(name, terms):
    """True when every normalised term appears in the property's amenities.

    Whole-word matching avoids "spa" matching "yoga space" or "pool"
    matching "whirlpool"; Wi-Fi is normalised first so every spelling works.
    """
    terms = [
        value
        for value in (_normalize(term) for term in (terms or []))
        if value
    ]
    if not terms:
        return True
    amenities = [_normalize(item) for item in for_hotel(name)]
    for term in terms:
        pattern = rf"(?<![a-z0-9]){re.escape(term)}(?![a-z0-9])"
        if not any(re.search(pattern, item) for item in amenities):
            return False
    return True

"""Amenity normalization for the concierge agent.

Amenity truth must come from verified backend data, never from
frontend/public/seed/manifest.json. Until the hotels/rooms domain models own
verified amenity fields, the chat must treat amenities as unverified and
answer honestly ("not listed/verified") instead of guessing.

This module keeps only normalization/matching helpers that can be applied to
verified data supplied by the caller.
"""

import re


def _normalize(text):
    """Lowercase, unify Wi-Fi spellings, and collapse punctuation/space."""
    text = str(text or "").casefold()
    text = re.sub(r"\bwi[\s-]?fi\b", "wifi", text)
    text = re.sub(r"[^a-z0-9]+", " ", text)
    return " ".join(text.split())


def normalize_list(values):
    out = []
    for value in values or []:
        item = str(value).strip()
        if item and item not in out:
            out.append(item)
    return out


def for_hotel(name=None, hotel=None, room=None):
    """Amenities verified for a property/room.

    Only explicit verified attributes are trusted. The frontend seed manifest is
    never consulted.
    """
    values = []
    for source in (hotel, room):
        if source is None:
            continue
        for attr in ("amenities", "hotel_amenities", "room_amenities"):
            raw = getattr(source, attr, None)
            if raw is None and isinstance(source, dict):
                raw = source.get(attr)
            if isinstance(raw, (list, tuple)):
                values.extend(raw)
    if hotel is not None:
        for attr in ("view_type", "has_balcony"):
            raw = getattr(hotel, attr, None)
            if raw is None and isinstance(hotel, dict):
                raw = hotel.get(attr)
            if attr == "view_type" and raw:
                values.append(f"{raw} view")
            if attr == "has_balcony" and raw is True:
                values.append("balcony")
    if room is not None:
        raw = getattr(room, "view_type", None)
        if raw is None and isinstance(room, dict):
            raw = room.get("view_type")
        if raw:
            values.append(f"{raw} view")
        raw = getattr(room, "has_balcony", None)
        if raw is None and isinstance(room, dict):
            raw = room.get("has_balcony")
        if raw is True:
            values.append("balcony")
    return normalize_list(values)


def has_data(*args, **kwargs):
    return bool(for_hotel(*args, **kwargs))


def has_data(name):
    return bool(for_hotel(name))


def _normalize(text):
    """Lowercase, unify Wi-Fi spellings, and collapse punctuation/space."""
    text = str(text or "").casefold()
    text = re.sub(r"\bwi[\s-]?fi\b", "wifi", text)
    text = re.sub(r"[^a-z0-9]+", " ", text)
    return " ".join(text.split())


def matches(amenities, terms):
    """True when every normalised term appears in verified amenities.

    Whole-word matching avoids "spa" matching "yoga space" or "pool"
    matching "whirlpool"; Wi-Fi is normalised first so every spelling works.
    """
    wanted = [value for value in (_normalize(term) for term in (terms or [])) if value]
    if not wanted:
        return True
    available = [_normalize(item) for item in normalize_list(amenities)]
    if not available:
        return False
    for term in wanted:
        if term == "view":
            if not any("view" in item for item in available):
                return False
            continue
        pattern = rf"(?<![a-z0-9]){re.escape(term)}(?![a-z0-9])"
        if not any(re.search(pattern, item) for item in available):
            return False
    return True

"""Deterministic slot extraction for the concierge agent.

Guest text only. Pure functions: no ORM, no network. The agent merges these
slots into ``Conversation.agent_state`` so memory survives the five-turn
history window and a weak model cannot re-ask a fact the guest already gave.

Conversation model: discover -> detail -> qualify -> book. Slots here are the
"qualify" facts (destination, type, guests, dates, budget, amenities) that the
prompt and the pre-step planner both read.
"""

import re
from datetime import date, timedelta

# ---------------------------------------------------------------------------
# Destination
# ---------------------------------------------------------------------------

# Broad, unambiguous place names. Aliases map to the value the inventory
# search understands: a region when one exists, otherwise the place token
# itself (the search also matches Location.name substrings).
_PLACE_ALIASES = {
    "pokhara": "Pokhara",
    "kathmandu": "Kathmandu Valley",
    "thamel": "Kathmandu Valley",
    "chitwan": "Chitwan",
    "sauraha": "Chitwan",
    "dhulikhel": "Dhulikhel/Nagarkot",
    "nagarkot": "Dhulikhel/Nagarkot",
    "lumbini": "Lumbini",
    "ghandruk": "Mid-Hills",
    "gorkha": "Mid-Hills",
    # Areas around Pokhara. The seed inventory stores the region as Pokhara,
    # so a request for Sarangkot/Phewa/Begnas must widen to Pokhara instead of
    # returning an empty list. The area itself stays in the guest's words.
    "sarangkot": "Pokhara",
    "phewa": "Pokhara",
    "phewa lake": "Pokhara",
    "begnas": "Pokhara",
    "begnas lake": "Pokhara",
    "lakeside": "Pokhara",
    # Destinations that are not seeded as regions but are matched by property
    # name (e.g. "Bhaktapur Village Resort").
    "bhaktapur": "Bhaktapur",
    "patan": "Patan",
    "bandipur": "Bandipur",
    "mustang": "Mustang",
    "annapurna": "Annapurna",
    "everest": "Everest",
    "rara": "Rara",
    "ilam": "Ilam",
    "tansen": "Tansen",
}

_PLACE_RES = [
    (re.compile(rf"\b{re.escape(alias)}\b", re.IGNORECASE), value)
    for alias, value in _PLACE_ALIASES.items()
]


def extract_destination(text):
    """Return a canonical destination label, or '' when none is named."""
    for pattern, value in _PLACE_RES:
        if pattern.search(text or ""):
            return value
    return ""


# ---------------------------------------------------------------------------
# Property type
# ---------------------------------------------------------------------------

_TYPE_WORDS = {
    "homestay": "homestay",
    "home stay": "homestay",
    "resort": "resort",
    "villa": "villa",
    "apartment": "apartment",
    "flat": "apartment",
    "guesthouse": "guesthouse",
    "guest house": "guesthouse",
    "hostel": "hostel",
    "backpackers": "hostel",
    "cottage": "cottage",
    "hotel": "hotel",
}

_TYPE_RE = re.compile(
    r"\b(" + "|".join(
        re.escape(word) for word in sorted(_TYPE_WORDS, key=len, reverse=True)
    ) + r")s?\b",
    re.IGNORECASE,
)

# "any hotel will do" / "anything works" relaxes a previously named type.
_ANY_TYPE_RE = re.compile(
    r"\b(?:any|whatever)\s+(?:hotel|stay|property|accommodation|place)\b"
    r"|\banything(?:\s+(?:is\s+)?(?:fine|works|will\s+do))?\b"
    r"|\bwhatever\s+(?:works|is\s+fine)\b"
    r"|\bany\s+type\b",
    re.IGNORECASE,
)


def extract_property_type(text):
    """Return a known type, '' for an explicit "any type", or None if unstated."""
    if _ANY_TYPE_RE.search(text or ""):
        return ""
    match = _TYPE_RE.search(text or "")
    if not match:
        return None
    return _TYPE_WORDS[match.group(1).lower()]


# ---------------------------------------------------------------------------
# Guests
# ---------------------------------------------------------------------------

_WORD_NUMBERS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
    "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
}

_GUESTS_RE = re.compile(
    r"\b(?:family\s+of|group\s+of)\s+(\d{1,2})\b"
    r"|\b(\d{1,2})\s*(?:guests?|people|persons?|adults?|pax)\b"
    r"|\b(one|two|three|four|five|six|seven|eight|nine|ten)\s+"
    r"(?:guests?|people|persons?|adults?)\b",
    re.IGNORECASE,
)
_SOLO_RE = re.compile(
    r"\b(?:just|only)\s+me\b|\bmyself\b|\balone\b|\bsolo\b|\bsingle\b",
    re.IGNORECASE,
)
_COUPLE_RE = re.compile(
    r"\bcouple\b|\btwo\s+of\s+us\b|\bme\s+and\s+my\s+"
    r"(?:wife|husband|partner|friend)\b",
    re.IGNORECASE,
)


def extract_guests(text):
    """Return a party size, or None when the message does not state one."""
    raw = (text or "").strip()
    if re.fullmatch(r"\d{1,2}", raw):
        number = int(raw)
        return number if 1 <= number <= 20 else None
    if _SOLO_RE.search(raw):
        return 1
    if _COUPLE_RE.search(raw):
        return 2
    match = _GUESTS_RE.search(raw)
    if not match:
        return None
    token = next((g for g in match.groups() if g), "")
    if token.isdigit():
        number = int(token)
        return number if 1 <= number <= 20 else None
    return _WORD_NUMBERS.get(token.lower())


# ---------------------------------------------------------------------------
# Dates
# ---------------------------------------------------------------------------

_ISO_DATE_RE = re.compile(r"\b(20\d{2})-(\d{2})-(\d{2})\b")
_RELATIVE_RE = re.compile(
    r"\b(day\s+after\s+tomorrow|tomorrow|today|next\s+week)\b",
    re.IGNORECASE,
)
_IN_DAYS_RE = re.compile(r"\bin\s+(\d{1,2})\s+days?\b", re.IGNORECASE)
_NIGHTS_RE = re.compile(
    r"\b(?:for|after|stay(?:ing)?\s+for|leave\s+after|leaving\s+after)\s+"
    r"(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+"
    r"(?:nights?|days?)\b",
    re.IGNORECASE,
)

_MONTHS = {
    "january": 1, "jan": 1,
    "february": 2, "feb": 2,
    "march": 3, "mar": 3,
    "april": 4, "apr": 4,
    "may": 5,
    "june": 6, "jun": 6,
    "july": 7, "jul": 7,
    "august": 8, "aug": 8,
    "september": 9, "sep": 9, "sept": 9,
    "october": 10, "oct": 10,
    "november": 11, "nov": 11,
    "december": 12, "dec": 12,
}
_MONTH_PATTERN = "|".join(
    re.escape(name) for name in sorted(_MONTHS, key=len, reverse=True)
)

_WEEKDAYS = {
    "monday": 0, "mon": 0,
    "tuesday": 1, "tue": 1, "tues": 1,
    "wednesday": 2, "wed": 2,
    "thursday": 3, "thu": 3, "thur": 3, "thurs": 3,
    "friday": 4, "fri": 4,
    "saturday": 5, "sat": 5,
    "sunday": 6, "sun": 6,
}
_WEEKDAY_PATTERN = "|".join(
    re.escape(name) for name in sorted(_WEEKDAYS, key=len, reverse=True)
)

# "November 20–22", "Nov 20 to 22 2026", "November 20"
_MONTH_DAY_RE = re.compile(
    rf"\b(?P<month>{_MONTH_PATTERN})\.?\s+"
    rf"(?P<start>\d{{1,2}})(?!\d)"
    rf"(?:\s*(?:-|–|—|to|until|through)\s*(?P<end>\d{{1,2}})(?!\d))?"
    rf"(?:,?\s*(?P<year>20\d{{2}}))?\b",
    re.IGNORECASE,
)

# "20–22 November", "20 November"
_DAY_MONTH_RE = re.compile(
    rf"\b(?P<start>\d{{1,2}})(?!\d)"
    rf"(?:\s*(?:-|–|—|to|until|through)\s*(?P<end>\d{{1,2}})(?!\d))?"
    rf"\s+(?P<month>{_MONTH_PATTERN})\.?"
    rf"(?:,?\s*(?P<year>20\d{{2}}))?\b",
    re.IGNORECASE,
)

_WEEKDAY_RANGE_RE = re.compile(
    rf"\b(?P<start>{_WEEKDAY_PATTERN})\b"
    rf"(?:\s*(?:-|–|—|to|until|through)\s*(?P<end>{_WEEKDAY_PATTERN}))\b",
    re.IGNORECASE,
)


def _number(token):
    token = str(token).lower()
    if token.isdigit():
        return int(token)
    return _WORD_NUMBERS.get(token)


def _safe_date(year, month, day):
    try:
        return date(int(year), int(month), int(day))
    except (TypeError, ValueError):
        return None


def _resolve_year(month, day, today, year=None):
    """A month/day without a year means the next occurrence, not the past."""
    if year:
        return _safe_date(year, month, day)
    candidate = _safe_date(today.year, month, day)
    if candidate and candidate < today:
        candidate = _safe_date(today.year + 1, month, day)
    return candidate


def _month_day_dates(raw, today):
    """Parse month-first and day-first date mentions, including ranges."""
    pairs = []
    for pattern in (_MONTH_DAY_RE, _DAY_MONTH_RE):
        for match in pattern.finditer(raw):
            month = _MONTHS.get(match.group("month").lower())
            if not month:
                continue
            year = match.groupdict().get("year")
            start = _resolve_year(month, int(match.group("start")), today, year)
            if not start:
                continue
            end = None
            end_day = match.groupdict().get("end")
            if end_day:
                end = _resolve_year(month, int(end_day), today, year)
                if end and end <= start:
                    # Same month range that wraps ("28–2") is more likely a
                    # mis-typed month; drop the end rather than invent one.
                    end = None
            pairs.append((start, end))
        if pairs:
            break
    return pairs


def _next_weekday(today, weekday):
    return today + timedelta(days=(weekday - today.weekday()) % 7)


def _weekend_start(low, today):
    friday = _next_weekday(today, 4)
    if re.search(r"\bweekend\s+after\s+next\b", low):
        return friday + timedelta(days=14)
    if re.search(r"\bnext\s+weekend\b", low):
        return friday + timedelta(days=7)
    # "this weekend" and a bare "weekend" both mean the upcoming one.
    return friday


def extract_dates(text, today=None):
    """Return {'check_in', 'check_out', 'nights'} fragments stated this turn."""
    if isinstance(today, str):
        try:
            today = date.fromisoformat(today)
        except ValueError:
            today = None
    today = today or date.today()
    out = {}
    raw = text or ""

    iso = _ISO_DATE_RE.findall(raw)
    parsed = []
    for year, month, day in iso[:2]:
        value = _safe_date(year, month, day)
        if value:
            parsed.append(value)
    if parsed:
        out["check_in"] = parsed[0].isoformat()
        if len(parsed) > 1:
            out["check_out"] = parsed[1].isoformat()

    if "check_in" not in out:
        pairs = _month_day_dates(raw, today)
        if pairs:
            first_start, first_end = pairs[0]
            out["check_in"] = first_start.isoformat()
            if first_end:
                out["check_out"] = first_end.isoformat()
            elif len(pairs) > 1:
                out["check_out"] = pairs[1][0].isoformat()

    if "check_in" not in out:
        low = raw.lower()
        if re.search(r"\bweekend\b", low):
            start = _weekend_start(low, today)
            out["check_in"] = start.isoformat()
            out["check_out"] = (start + timedelta(days=2)).isoformat()
        else:
            weekday_range = _WEEKDAY_RANGE_RE.search(raw)
            if weekday_range:
                start = _next_weekday(
                    today, _WEEKDAYS[weekday_range.group("start").lower()]
                )
                end = _next_weekday(
                    today, _WEEKDAYS[weekday_range.group("end").lower()]
                )
                while end <= start:
                    end += timedelta(days=7)
                out["check_in"] = start.isoformat()
                out["check_out"] = end.isoformat()

    if "check_in" not in out:
        relative = _RELATIVE_RE.search(raw)
        if relative:
            token = relative.group(1).lower()
            offset = {
                "today": 0,
                "tomorrow": 1,
                "day after tomorrow": 2,
                "next week": 7,
            }[token]
            out["check_in"] = (today + timedelta(days=offset)).isoformat()
        else:
            in_days = _IN_DAYS_RE.search(raw)
            if in_days:
                out["check_in"] = (
                    today + timedelta(days=int(in_days.group(1)))
                ).isoformat()

    nights = _NIGHTS_RE.search(raw)
    explicit_nights = None
    if nights:
        value = _number(nights.group(1))
        if value and 1 <= value <= 60:
            explicit_nights = value

    if out.get("check_in") and out.get("check_out"):
        start = date.fromisoformat(out["check_in"])
        end = date.fromisoformat(out["check_out"])
        if end > start:
            out["nights"] = (end - start).days
        else:
            out.pop("check_out", None)
    if "nights" not in out and explicit_nights:
        out["nights"] = explicit_nights

    return out


# ---------------------------------------------------------------------------
# Budget
# ---------------------------------------------------------------------------

_CURRENCY = r"(?:npr|nrs?|rs\.?|usd|us\$|\$)"
_AMOUNT_TOKEN = r"\d[\d,]*(?:\.\d+)?"
_AMOUNT = rf"({_AMOUNT_TOKEN})"
_RANGE_SEP = r"\s*(?:-|–|—|to|and)\s*"
_RANGE_TAIL = rf"(?:{_RANGE_SEP}{_CURRENCY}?\s*({_AMOUNT_TOKEN}))?"

_BUDGET_PREFIX_RE = re.compile(
    r"\b(?:budget(?:\s+(?:of|is|around|about))?|under|below|less\s+than|"
    r"max(?:imum)?|up\s+to|no\s+more\s+than|around|about|"
    r"approx(?:imately)?|within|we\s+can\s+pay|willing\s+to\s+pay)\s*"
    rf"{_CURRENCY}?\s*{_AMOUNT}{_RANGE_TAIL}",
    re.IGNORECASE,
)

_CURRENCY_FIRST_RE = re.compile(
    rf"{_CURRENCY}\s*{_AMOUNT}{_RANGE_TAIL}",
    re.IGNORECASE,
)

_AMOUNT_CURRENCY_RE = re.compile(
    rf"{_AMOUNT}{_RANGE_TAIL}\s*{_CURRENCY}\b",
    re.IGNORECASE,
)

_RANGE_RE = re.compile(
    rf"\b{_AMOUNT}{_RANGE_SEP}{_AMOUNT}\b",
    re.IGNORECASE,
)

_PER_NIGHT_RE = re.compile(
    rf"{_AMOUNT}(?:{_RANGE_SEP}({_AMOUNT_TOKEN}))?"
    rf"\s*(?:per\s+night|/night|nightly)\b",
    re.IGNORECASE,
)

# A figure the guest is asking ABOUT is not a new budget. "Is NPR 6,906 per
# night or for both nights?" must not rewrite max_price_per_night.
_RATE_QUESTION_RE = re.compile(
    r"\b(?:is|are|was|were)\s+(?:that|this|it|the\s+(?:rate|price|amount))\b"
    r"|\bsounds?\s+(?:a\s+little\s+)?(?:expensive|cheap|pricey)\b"
    r"|\b(?:final|total)\s+(?:price|cost|rate)\b"
    r"|\b(?:both|two)\s+nights\b|\bentire\s+stay\b|\bwhole\s+stay\b"
    r"|\badditional\s+charges?\b|\bextra\s+charges?\b"
    r"|\bcovers?\s+(?:the|both|two|the\s+entire)\b"
    r"|\bper\s+night\s+or\b|\bhow\s+much\s+(?:is|for)\b",
    re.IGNORECASE,
)


def _amount(token):
    try:
        value = float(str(token).replace(",", ""))
    except (TypeError, ValueError):
        return None
    return value if 1 <= value <= 100000 else None


def _range_amount(match):
    """Ranges use the upper bound: '5,000–7,000' means up to 7,000."""
    values = [
        _amount(group)
        for group in match.groups()
        if group is not None
    ]
    values = [value for value in values if value is not None]
    return max(values) if values else None


def extract_budget(text):
    raw = text or ""
    if _RATE_QUESTION_RE.search(raw):
        return None

    match = _BUDGET_PREFIX_RE.search(raw)
    if match:
        return _range_amount(match)

    # Currency/per-night figures only look like a budget when the turn talks
    # about a budget. Otherwise "NPR 6,906" is a quote the guest is asking
    # about, not a new ceiling.
    if re.search(
        r"\b(?:budget|spend|afford|increase|raise|max(?:imum)?|price\s+range|"
        r"willing\s+to\s+pay|we\s+can\s+pay|let'?s\s+do)\b",
        raw,
        re.IGNORECASE,
    ):
        for pattern in (
            _CURRENCY_FIRST_RE,
            _AMOUNT_CURRENCY_RE,
            _RANGE_RE,
            _PER_NIGHT_RE,
        ):
            match = pattern.search(raw)
            if match:
                value = _range_amount(match)
                if value is not None:
                    return value
    return None


# ---------------------------------------------------------------------------
# Amenities
# ---------------------------------------------------------------------------

_AMENITY_ALIASES = {
    "breakfast included": "breakfast",
    "breakfast": "breakfast",
    "dinner": "dinner",
    "lunch": "lunch",
    "swimming pool": "pool",
    "pool": "pool",
    "wifi": "wifi",
    "wi-fi": "wifi",
    "wi fi": "wifi",
    "internet": "wifi",
    "parking": "parking",
    "spa": "spa",
    "yoga": "yoga",
    "hiking": "hiking",
    "restaurant": "restaurant",
    "bar": "bar",
    "gym": "gym",
    "air conditioning": "air conditioning",
    "air conditioned": "air conditioning",
    "ac": "air conditioning",
    "heater": "heating",
    "heating": "heating",
    "laundry": "laundry",
    "airport pickup": "airport pickup",
    "airport transfer": "airport pickup",
    "pet friendly": "pet friendly",
    "garden": "garden",
    "kitchen": "kitchen",
    "bathtub": "bathtub",
    "fireplace": "fireplace",
    "terrace": "terrace",
    "private balcony": "balcony",
    "balconies": "balcony",
    "balcony": "balcony",
    "mountain view": "mountain view",
    "himalaya view": "mountain view",
    "himalayan view": "mountain view",
    "lake view": "lake view",
    "river view": "river view",
    "valley view": "valley view",
    "hill view": "hill view",
    "sunrise view": "sunrise view",
    "view": "view",
    "hot water": "hot water",
    "room service": "room service",
}

_AMENITY_RES = [
    (re.compile(rf"\b{re.escape(alias)}\b", re.IGNORECASE), value)
    for alias, value in sorted(
        _AMENITY_ALIASES.items(), key=lambda item: len(item[0]), reverse=True
    )
]

# "mountain or lake view" is one requirement that either view satisfies. A
# generic "view" filter lets search find candidates; the detail payload then
# exposes the exact view so the model can confirm or reject it.
_VIEW_ALTERNATIVE_RE = re.compile(
    r"\b(?:mountain|lake|hill|valley|sunrise|himalaya|himalayan)\s+"
    r"(?:or|/|and)\s+"
    r"(?:mountain|lake|hill|valley|sunrise|himalaya|himalayan)\s+view\b",
    re.IGNORECASE,
)


def extract_amenities(text):
    """Return normalised amenity terms mentioned by the guest (order kept)."""
    raw = text or ""
    found = []
    if _VIEW_ALTERNATIVE_RE.search(raw):
        found.append("view")
    for pattern, value in _AMENITY_RES:
        if value not in found and pattern.search(raw):
            found.append(value)
    # A specific view term is stronger than the generic "view" alias.
    if any(value != "view" and value.endswith(" view") for value in found):
        found = [value for value in found if value != "view"]
    return found


# ---------------------------------------------------------------------------
# Turn parsing and merging
# ---------------------------------------------------------------------------


def parse_slots(text, today=None):
    """Slots stated in one guest message. Unstated keys are omitted."""
    text = text or ""
    slots = {}
    destination = extract_destination(text)
    if destination:
        slots["destination"] = destination
    property_type = extract_property_type(text)
    if property_type is not None:
        slots["property_type"] = property_type
    guests = extract_guests(text)
    if guests is not None:
        slots["guests"] = guests
    slots.update(extract_dates(text, today=today))
    budget = extract_budget(text)
    if budget is not None:
        slots["max_price_per_night"] = budget
    amenities = extract_amenities(text)
    if amenities:
        slots["amenity_terms"] = amenities
    return slots


def merge(previous, turn):
    """Merge one turn over known slots and keep dates coherent."""
    merged = dict(previous or {})
    turn = turn or {}
    merged.update(turn)

    start = _as_date(merged.get("check_in"))
    # A new "for N nights" with no checkout replaces the old checkout.
    if start and "nights" in turn and "check_out" not in turn:
        nights = turn.get("nights")
        if isinstance(nights, int) and nights > 0:
            merged["check_out"] = (start + timedelta(days=nights)).isoformat()

    end = _as_date(merged.get("check_out"))
    if start and end and end <= start:
        merged.pop("check_out", None)
        end = None
    if start and not end:
        nights = merged.get("nights")
        if isinstance(nights, int) and nights > 0:
            merged["check_out"] = (start + timedelta(days=nights)).isoformat()
            end = _as_date(merged["check_out"])
    if start and end:
        merged["nights"] = (end - start).days
    return merged


def _as_date(value):
    try:
        return date.fromisoformat(str(value))
    except (TypeError, ValueError):
        return None


def from_history(history, today=None):
    """Seed slots from the guest's own prior questions (old threads, no state)."""
    slots = {}
    for turn in (history or [])[-5:]:
        slots = merge(slots, parse_slots(str(turn.get("question") or ""), today=today))
    return slots


# ---------------------------------------------------------------------------
# Intent helpers
# ---------------------------------------------------------------------------

_OTHER_RE = re.compile(
    r"\b(?:any|some)?\s*(?:other|another|more|different|else)\b.{0,24}"
    r"\b(?:stays?|hotels?|properties|property|options?|places?|alternatives?)\b"
    r"|\bany\s+other\b|\bsomething\s+else\b|\bmore\s+options?\b"
    r"|\balternatives?\b",
    re.IGNORECASE,
)

_DISCOVERY_RE = re.compile(
    r"\b(?:stay|stays|hotel|hotels|homestay|homestays|resort|resorts|villa|"
    r"apartment|guesthouse|hostel|accommodation|place\s+to\s+stay|room|rooms|"
    r"options?|suggest|suggestions?|show|find|looking\s+for|recommend)\b",
    re.IGNORECASE,
)

_DETAIL_REFERENCE_RE = re.compile(
    r"\b(?:details?|about|tell\s+me|information|info|amenities|facilities|"
    r"that\s+one|this\s+one|the\s+one|it)\b",
    re.IGNORECASE,
)

_ORDINAL_WORDS = {
    "first": 1, "1st": 1,
    "second": 2, "2nd": 2,
    "third": 3, "3rd": 3,
    "fourth": 4, "4th": 4,
    "fifth": 5, "5th": 5,
}


def is_other_request(text):
    return bool(_OTHER_RE.search(text or ""))


def is_discovery_request(text):
    return bool(_DISCOVERY_RE.search(text or ""))


def wants_amenities(text):
    return bool(extract_amenities(text))


_AVAILABILITY_RE = re.compile(
    r"\b(?:check\s+(?:the\s+)?availability|is\s+(?:it|this|that)\s+available|"
    r"available\s+(?:for|on|those\s+dates|from|then)|any\s+availability|"
    r"do\s+you\s+have\s+(?:rooms?|availability|a\s+room)|"
    r"can\s+(?:you|we)\s+(?:book|reserve|stay)|book\s+it)\b",
    re.IGNORECASE,
)

_RATE_FOLLOWUP_RE = re.compile(
    r"\b(?:per\s+night\s+or|both\s+nights|entire\s+stay|whole\s+stay|"
    r"total\s+(?:price|cost|rate)|final\s+(?:price|cost|rate)|"
    r"how\s+much\s+(?:is\s+it|for\s+(?:both|the)\s+nights|total)|"
    r"taxes?\b|fees?\b|additional\s+charges?|extra\s+charges?)\b",
    re.IGNORECASE,
)


def wants_availability(text):
    return bool(_AVAILABILITY_RE.search(text or ""))


def is_rate_followup(text):
    return bool(_RATE_FOLLOWUP_RE.search(text or ""))


def is_detail_request(text):
    """True for pick/detail phrasing ("tell me about it", "details")."""
    return bool(_DETAIL_REFERENCE_RE.search(text or ""))


def hotel_from_reference(text, hotels):
    """Resolve a guest reference ("the second one", "resort3", a name) to a
    hotel entry from the last shown list. Returns None when ambiguous."""
    if not text or not hotels:
        return None
    low = text.lower()

    # Exact/partial property name wins.
    for hotel in hotels:
        name = str(hotel.get("name") or "").lower()
        if len(name) >= 4 and name in low:
            return hotel

    # "option 2", "number 3", "#2"
    numbered = re.search(r"\b(?:option|number|no\.?|#)\s*(\d{1,2})\b", low)
    if numbered:
        index = int(numbered.group(1)) - 1
        if 0 <= index < len(hotels):
            return hotels[index]

    # "resort3", "homestay 2"
    typed = re.search(
        r"\b(hotel|homestay|resort|villa|apartment|guesthouse|hostel)\s*#?\s*(\d{1,2})\b",
        low,
    )
    if typed:
        same_type = [
            hotel for hotel in hotels
            if str(hotel.get("property_type") or "").lower() == typed.group(1)
        ]
        index = int(typed.group(2)) - 1
        if 0 <= index < len(same_type):
            return same_type[index]

    # "the second one"
    ordinal = re.search(
        r"\b(?:the\s+)?(first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th)\b",
        low,
    )
    if ordinal:
        index = _ORDINAL_WORDS[ordinal.group(1)] - 1
        if 0 <= index < len(hotels):
            return hotels[index]

    # "the homestay" only when it is a detail/pick phrase and unambiguous.
    if _DETAIL_REFERENCE_RE.search(low):
        matches = [
            hotel for hotel in hotels
            if str(hotel.get("property_type") or "").lower() in low
        ]
        if len(matches) == 1:
            return matches[0]
        # A distinctive word from the name ("tell me about Sunrise").
        generic = {
            "hotel", "resort", "homestay", "guesthouse", "villa", "apartment",
            "hostel", "lodge", "stay", "inn", "house", "the", "and",
        }
        hits = []
        for hotel in hotels:
            tokens = [
                token
                for token in re.findall(
                    r"[a-z0-9]+", str(hotel.get("name") or "").lower()
                )
                if len(token) >= 4 and token not in generic
            ]
            if any(token in low for token in tokens):
                hits.append(hotel)
        if len(hits) == 1:
            return hits[0]
    return None


def format_known_facts(slots):
    """Compact one-line facts block for the system prompt and O7 reminder."""
    slots = slots or {}
    parts = []
    if slots.get("destination"):
        parts.append(f"destination {slots['destination']}")
    if slots.get("property_type"):
        parts.append(f"property type {slots['property_type']}")
    if slots.get("guests"):
        parts.append(f"{slots['guests']} guest(s)")
    if slots.get("check_in"):
        if slots.get("check_out"):
            parts.append(f"dates {slots['check_in']} to {slots['check_out']}")
        else:
            parts.append(f"check-in {slots['check_in']}")
    if slots.get("max_price_per_night"):
        parts.append(f"budget up to {slots['max_price_per_night']:g} per night")
    if slots.get("amenity_terms"):
        parts.append("amenities " + ", ".join(slots["amenity_terms"]))
    return "; ".join(parts)

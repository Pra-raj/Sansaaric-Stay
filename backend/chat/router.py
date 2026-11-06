"""Deterministic intent routing that runs before the retrieval pipeline.

Only *pure* social messages get a canned concierge reply without burning
embedding + LLM budget: greetings, thanks, farewells and short identity
questions. Anything substantive falls through to the agent/RAG path.

Booking and availability are deliberately not short-circuited. They need the
conversation's slots, tools and history — and a canned "which property, dates,
guests?" reply ignores all three. Anchored regexes are used for social intents
so a message like "thanks, but can you check availability?" is not swallowed
by the word "thanks".
"""

import re

RAG = "rag"
GREETING = "greeting"
THANKS = "thanks"
FAREWELL = "farewell"
IDENTITY = "identity"
OUT_OF_SCOPE = "out_of_scope"

# Anchored: the *whole* message must be social. Punctuation is stripped by
# _normalize() before these run, so "Thanks!" becomes "thanks".
_FAREWELL_RE = re.compile(
    r"^\s*(?:(?:ok(?:ay)?|thanks|thank\s?you)\s+)?"
    r"(?:bye|goodbye|see\s?you|take\s?care|farewell|gotta\s+go|slh)\s*$",
    re.I,
)

_THANKS_RE = re.compile(
    r"^\s*(?:(?:ok(?:ay)?|great|perfect|awesome|lovely|nice|alright)\s+)?"
    r"(?:thanks|thank\s?you|thnx|tnx|dhanyabad|shukriya)"
    r"(?:\s+(?:so|very)\s+much|\s+a\s+lot|\s+again)?\s*$",
    re.I,
)

_PURE_GREETING_RE = re.compile(
    r"^\s*(?:hi|hello|hey|namaste|namaskar|yo|"
    r"good\s+(?:morning|afternoon|evening))(?:\s+there)?\s*$",
    re.I,
)

_IDENTITY_RE = re.compile(
    r"(who\s+are\s+you|what\s+are\s+you|what\s+can\s+you\s+do|what\s+do\s+you\s+do|"
    r"how\s+(do\s+you|can\s+you)\s+help|are\s+you\s+(a\s+)?(bot|human|real\s+person)|"
    r"how\s+do\s+you\s+work)|^\s*help\s*$",
    re.I,
)

# A short identity question must not swallow a real travel request
# ("what can you do about my booking?").
_SUBSTANCE_RE = re.compile(
    r"\b(?:book|booking|reserve|reservation|stay|room|hotel|homestay|resort|"
    r"villa|apartment|guesthouse|hostel|price|rate|rates|availability|available|"
    r"date|dates|budget|cost|pokhara|kathmandu|chitwan|lumbini|bandipur|"
    r"sarangkot|nagarkot|dhulikhel|ghandruk)\b",
    re.I,
)

_OUT_OF_SCOPE_RE = re.compile(
    r"\b(flights?|airfare|airline|visa|passport|currency\s+exchange|immigration|"
    r"international\s+travel|cab\s+service)\b|"
    r"\bbook\s+(a\s+|my\s+)?flight\b",
    re.I,
)

_SMALLTALK_RE = re.compile(
    r"\b(how\s+are\s+you|how('?s| is) it going|what('?s|\s+is) up|are\s+you\s+ok|"
    r"k\s*xa|k\s*cha|ke\s*cha|sancha)\b",
    re.I,
)


def _normalize(text):
    return re.sub(r"[^\w\s]", " ", text or "").lower()


def _greeting_match(text):
    text = _normalize(text)
    if _PURE_GREETING_RE.match(text):
        return True
    return bool(_SMALLTALK_RE.search(text)) and len(text.split()) <= 5


def _identity_match(text):
    text = _normalize(text)
    if len(text.split()) > 8:
        return False
    if not _IDENTITY_RE.search(text):
        return False
    return not _SUBSTANCE_RE.search(text)


_INTENT_CHECKS = (
    (GREETING, _greeting_match),
    (FAREWELL, lambda t: _FAREWELL_RE.match(t)),
    (THANKS, lambda t: _THANKS_RE.match(t)),
    (IDENTITY, _identity_match),
    (OUT_OF_SCOPE, lambda t: _OUT_OF_SCOPE_RE.search(t)),
)


def classify(text):
    """Return the intent with the highest priority for `text`."""
    normalized = _normalize(text)
    if not normalized:
        return RAG
    for intent, matcher in _INTENT_CHECKS:
        if matcher(normalized):
            return intent
    return RAG


def _first_name(conversation):
    title = getattr(conversation, "title", "") or ""
    if title in ("Guest", "New chat", ""):
        return ""
    first = title.split()[0]
    return re.sub(r"[^\w]", "", first)[:40]


def concierge_reply(intent, conversation=None):
    """Return the canned concierge reply for `intent`, or None when it needs RAG."""
    if intent == RAG:
        return None
    name = _first_name(conversation)
    greeted = f" {name}" if name else ""
    if intent == GREETING:
        return (
            f"Hi{greeted}! I'm the Sansaaric Stay assistant. Ask me about our stays, "
            "rates and amenities, or destinations across Nepal — or roughly when "
            "you'd like to travel and I'll point you to the right stay."
        )
    if intent == THANKS:
        return (
            f"You're very welcome{greeted}! Anything else you'd like to know about "
            "your stay?"
        )
    if intent == FAREWELL:
        return (
            f"Thanks for chatting{greeted}! Safe travels, and feel free to reach "
            "out whenever you need us."
        )
    if intent == IDENTITY:
        return (
            "I'm the Sansaaric Stay reservations assistant. I can help with stays "
            "and rates, amenities, deposits, cancellations and refunds, and "
            "destinations in Nepal. To lock in a booking, our team is at "
            "+977 1 456 7890 or reservations@sansaaric.com."
        )
    if intent == OUT_OF_SCOPE:
        return (
            "I can only help with hotels, homestays, and resorts in Nepal that are "
            "bookable through Sansaaric Stay. For anything else, our team can help "
            "at +977 1 456 7890 or reservations@sansaaric.com."
        )
    return None
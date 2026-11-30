"""The item-type/action contract for tracked events.

This is the plug-in point the reels feed (phase 2) attaches to: a new content
type registers its actions here and every other part of the system — validation,
training, aggregation — keys off this file. Nothing upstream hard-codes a list
of actions.
"""

HOTEL = "hotel"
REEL = "reel"

ITEM_TYPES = (HOTEL, REEL)

# Actions an item_type accepts. ``nice_value`` is event-payload bookkeeping only;
# interaction *weights* used by training live in engines/training because they
# are surfaced differently (bookings/reviews are table-derived, not events).
ACTION_MAP = {
    HOTEL: (
        "impression",  # rendered in a list
        "view",        # stay page opened
        "click",       # card link followed
        "search",      # query text -> location text affinity
        "save",        # added to the local saved list
        "unsave",
    ),
    REEL: (
        "impression",
        "view",        # seconds watched in context
        "click",       # reel tile opened (home strip / feed)
        "complete",
        "like",
        "save",
        "click_hotel",
        "dislike",     # negative feedback — registry ready at launch
        "skip",        # negative feedback — registry ready at launch
    ),
}

MAX_CONTEXT_SEARCH_TEXT = 120
MAX_BATCH = 50


def actions_for(item_type: str) -> tuple[str, ...]:
    """Valid actions for ``item_type``; unknown type -> empty tuple."""
    return ACTION_MAP.get(item_type, ())


def validate(item_type: str, item_id: str, action: str):
    """Raise ``ValidationError`` unless the (type, action) pair is registered.

    Kept DRF-free: returns nothing, or raises
    ``rest_framework.exceptions.ValidationError`` so both the API view and any
    future admin tooling report the same dict-shaped errors.
    """
    from rest_framework.exceptions import ValidationError

    if item_type not in ITEM_TYPES:
        raise ValidationError({"item_type": f"Unknown item type '{item_type}'."})
    if action not in actions_for(item_type):
        raise ValidationError({"action": f"'{action}' is not a {item_type} action."})
    if not isinstance(item_id, str) or not item_id or len(item_id) > 64:
        raise ValidationError({"item_id": "Must be a non-empty string of at most 64 characters."})

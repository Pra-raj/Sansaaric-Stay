"""Event ingestion: validation, throttling, and durable storage.

Flow (POST /api/events):

1. The view validates the batch through ``registry.validate`` (trust boundary).
2. :func:`record` inserts the rows directly into ``TrackingEvent`` — the
   client-provided UUID is the primary key, so retries collapse harmlessly.
3. The reco worker only rebuilds ranking aggregates; there is no buffer to
   drain any more.

Rate-limit counters live in Django's shared cache and fail open if it is down.
"""
import logging

from django.core.cache import cache

logger = logging.getLogger(__name__)


def settings_reco() -> dict:
    """Events-only settings, backed by ``settings.RECOMMENDATIONS``.

    The values are also present in ``engines.DEFAULTS`` so an environment that
    does not customise them keeps the documented limits.
    """
    from django.conf import settings

    configured = getattr(settings, "RECOMMENDATIONS", {}) or {}
    settings_map = {
        "THROTTLE_AUTHED_PER_MIN": 600,
        "THROTTLE_ANON_PER_MIN": 60,
        "MAX_BATCH": 50,
    }
    for key, default in settings_map.items():
        try:
            settings_map[key] = int(configured.get(key, default))
        except (TypeError, ValueError):
            settings_map[key] = default
    return settings_map


def build_rows(batch, user_id, anon_key):
    """Turn a validated batch into plain dicts (the storage wire format)."""
    from django.utils import timezone

    now = timezone.now()
    return [
        {
            "id": event["id"],
            "user_id": user_id,
            "anon_key": anon_key,
            "item_type": event["item_type"],
            "item_id": event["item_id"],
            "action": event["action"],
            "context": event.get("context"),
            "ts": (event["ts"] or now).isoformat(),
        }
        for event in batch
    ]


_FROM_PG = "postgres"


def _parse_ts(raw):
    """Client-supplied ISO timestamps; anything unparseable becomes "now"."""
    from django.utils import timezone

    if isinstance(raw, timezone.datetime):
        return raw
    try:
        return timezone.datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return timezone.now()


def record(rows) -> str:
    """Persist ``rows`` (as produced by :func:`build_rows`) in Postgres."""
    if rows:
        from django.contrib.auth import get_user_model

        from .models import TrackingEvent

        User = get_user_model()
        user_ids = {row["user_id"] for row in rows if row["user_id"]}
        users = User.objects.filter(id__in=user_ids) if user_ids else []
        by_id = {user.pk: user for user in users}

        objects = [
            TrackingEvent(
                id=row["id"],
                user=by_id.get(row["user_id"]),
                anon_key=str(row["anon_key"] or "")[:64],
                item_type=row["item_type"],
                item_id=str(row["item_id"]),
                action=row["action"],
                context=row["context"],
                created_at=_parse_ts(row["ts"]),
            )
            for row in rows
        ]
        objects.sort(key=lambda obj: obj.created_at)
        TrackingEvent.objects.bulk_create(
            objects, batch_size=500, ignore_conflicts=True
        )
    return _FROM_PG


# --- Throttle ---------------------------------------------------------------


def throttle_allow(request) -> bool:
    """Two buckets — known user and anonymous IP (design §3.2).

    A cache outage allows tracking: losing the rate limit momentarily beats
    dropping events.
    """
    user = getattr(request, "user", None)
    cfg = settings_reco()
    if getattr(user, "is_authenticated", False):
        key, limit = f"reco:rl:u:{user.pk}", cfg["THROTTLE_AUTHED_PER_MIN"]
    else:
        key, limit = f"reco:rl:ip:{_client_ip(request)}", cfg["THROTTLE_ANON_PER_MIN"]
    try:
        # Only the first hit sets the 60 s TTL. Re-setting it on every hit
        # would keep an active bucket alive forever.
        if cache.add(key, 1, 60):
            count = 1
        else:
            try:
                count = cache.incr(key)
            except (ValueError, TypeError):
                count = int(cache.get(key, 0) or 0) + 1
                cache.set(key, count, 60)
    except Exception as exc:  # noqa: BLE001 — rate limiting is best-effort
        logger.warning("throttle check degraded (cache %s); allowing", exc)
        return True
    return count <= limit


def throttle_error():
    from rest_framework.exceptions import Throttled

    return Throttled(detail="Too many event batches; slow down.")


def _client_ip(request):
    # X-Forwarded-For is client-controlled; keying on it lets any caller start
    # a fresh anonymous bucket. Behind a trusted proxy, configure the proxy to
    # set REMOTE_ADDR instead.
    return request.META.get("REMOTE_ADDR", "")

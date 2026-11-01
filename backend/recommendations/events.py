"""Event ingestion: validation, throttling, and the durable path.

Flow (POST /api/events):

1. The view validates the batch through ``registry.validate`` (trust boundary).
2. :func:`record` pushes the payload into a Redis list buffer — one RPUSH per
   batch, zero database sessions per event (the Supabase pooler allows 15).
3. The worker drains the buffer into ``TrackingEvent`` (training.py).

When Redis is unreachable, ``record`` inserts into Postgres directly so client
data is never dropped at the trust boundary; a slow POST beats a lost event.
"""
import json
import logging
import os
import threading

logger = logging.getLogger(__name__)

_REDIS_URL_KEY = "REDIS_URL"

_lock = threading.Lock()
_client = None
_redis_wheel_ok = True


def settings_redis_url() -> str:
    from django.conf import settings

    return getattr(settings, "RECO", {}).get(_REDIS_URL_KEY, "") or os.getenv(
        _REDIS_URL_KEY, ""
    )


def get_redis():
    """A shared synchronous Redis client, or **None**: callers must handle it.

    The client is built with tiny timeouts and an eager PING so a dead Redis
    degrades quickly instead of stalling a request thread.
    """
    global _client, _redis_wheel_ok
    if not _redis_wheel_ok:
        return None
    with _lock:
        if _client is not None:
            return _client
        url = settings_redis_url()
        if not url:
            return None
        try:
            import redis  # redis-py
        except ImportError:  # pragma: no cover - redis is a pinned dependency
            _redis_wheel_ok = False
            logger.warning("redis package not installed; events go straight to Postgres")
            return None
        try:
            client = redis.Redis.from_url(
                url,
                socket_connect_timeout=1.0,
                socket_timeout=0.5,
                decode_responses=True,
                health_check_interval=30,
            )
            client.ping()
        except Exception as exc:  # noqa: BLE001 — any Redis outage degrades the path
            logger.warning("Redis unavailable (%s); events go straight to Postgres", exc)
            return None
        _client = client
        return _client


def settings_reco() -> dict:
    """Small reader for events-only settings (throttle limits, batch cap)."""
    return {
        "THROTTLE_AUTHED_PER_MIN": 600,
        "THROTTLE_ANON_PER_MIN": 60,
        "MAX_BATCH": 50,
        "REDIS_URL": settings_redis_url(),
    }


def build_rows(batch, user_id, anon_key):
    """Turn a validated batch into plain dicts (the Redis wire format)."""
    from django.utils import timezone

    now = timezone.now()
    rows = []
    for event in batch:
        rows.append(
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
        )
    return rows


_BUFFER_KEY = "reco:events:buffer"
_FROM_REDIS = "redis"
_FROM_PG = "postgres"


def _parse_ts(raw):
    """Client/drain ISO timestamps; anything unparseable becomes "now".
    """
    from django.utils import timezone

    if isinstance(raw, timezone.datetime):
        return raw
    try:
        return timezone.datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return timezone.now()


def _push(buffer_client, rows):
    payload = b"".join(
        (json.dumps(row, separators=(",", ":"), default=str) + "\n").encode("utf-8")
        for row in rows
    )
    buffer_client.rpush(_BUFFER_KEY, payload.decode("utf-8"))


def record(rows) -> str:
    """Buffer ``rows`` (as produced by :func:`build_rows`) durably.

    Returns the path taken — ``"redis"`` on the fast path or ``"postgres"`` on
    the fallback — so the views can log it and the worker can be monitored.
    """
    client = get_redis()
    if client is not None:
        try:
            _push(client, rows)
            return _FROM_REDIS
        except Exception as exc:  # noqa: BLE001
            logger.warning("Redis write failed (%s); inserting directly", exc)

    if rows:
        from .models import TrackingEvent
        from django.contrib.auth import get_user_model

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
        TrackingEvent.objects.bulk_create(objects, batch_size=500, ignore_conflicts=True)
    return _FROM_PG


# --- Throttle ---------------------------------------------------------------


def throttle_allow(request) -> bool:
    """Two buckets — known user and anonymous IP (design §3.2).

    On a Redis error tracking is *allowed*: losing the rate limit momentarily
    beats dropping events.
    """
    client = get_redis()
    if client is None:
        return True
    user = getattr(request, "user", None)
    cfg = settings_reco()
    if getattr(user, "is_authenticated", False):
        key, limit = f"reco:rl:u:{user.pk}", cfg["THROTTLE_AUTHED_PER_MIN"]
    else:
        ip = _client_ip(request)
        key, limit = f"reco:rl:ip:{ip}", cfg["THROTTLE_ANON_PER_MIN"]
    try:
        pipe = client.pipeline()
        pipe.incr(key)
        pipe.expire(key, 60)
        count, _ = pipe.execute()
    except Exception as exc:  # noqa: BLE001
        logger.warning("throttle check degraded (Redis %s); allowing", exc)
        return True
    return count <= limit


def throttle_error():
    from rest_framework.exceptions import Throttled

    return Throttled(detail="Too many event batches; slow down.")


def _client_ip(request):
    forwarded = request.META.get("HTTP_X_FORWARDED_FOR")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.META.get("REMOTE_ADDR", "")

import os
import uuid
from urllib.parse import quote

import magic as libmagic
from django.conf import settings
from django.core.files.storage import storages
from django.core.signals import setting_changed
from django.dispatch import receiver
from django.utils.functional import LazyObject, empty

from api.exceptions import InvalidMediaFile, PayloadTooLarge

PHOTO_EXTENSIONS = {"jpg", "jpeg", "png", "webp"}
PHOTO_MIME_TYPES = {
    "jpg": {"image/jpeg"},
    "jpeg": {"image/jpeg"},
    "png": {"image/png"},
    "webp": {"image/webp"},
}
VIDEO_EXTENSIONS = {"mp4", "webm"}
VIDEO_MIME_TYPES = {
    "mp4": {"video/mp4", "application/mp4"},
    "webm": {"video/webm"},
}


class _MediaStorage(LazyObject):
    def _setup(self):
        self._wrapped = storages["media"]


_media_storage = _MediaStorage()


def hotel_media_storage():
    """Return the media storage, resolved lazily so tests can override STORAGES."""
    return _media_storage


@receiver(setting_changed)
def _reset_media_storage(*, setting, **kwargs):
    if setting in {"STORAGES", "MEDIA_URL", "MEDIA_ROOT"}:
        _media_storage._wrapped = empty


def _upload_path(instance, filename, folder):
    extension = os.path.splitext(filename)[1].lower()
    return f"hotels/{instance.hotel_id}/{folder}/{uuid.uuid4().hex}{extension}"


def photo_upload_to(instance, filename):
    return _upload_path(instance, filename, "photos")


def video_upload_to(instance, filename):
    return _upload_path(instance, filename, "video")


def poster_upload_to(instance, filename):
    return _upload_path(instance, filename, "poster")


def _validate(uploaded, extensions, mime_types, max_bytes):
    name = os.path.basename(uploaded.name or "")
    extension = os.path.splitext(name)[1].lower().lstrip(".")
    if not name or not extension:
        raise InvalidMediaFile(f"{name or 'File'}: file has no extension.")
    if extension not in extensions:
        allowed = ", ".join(sorted(f".{item}" for item in extensions))
        raise InvalidMediaFile(f"{name}: unsupported type .{extension} (allowed: {allowed}).")
    if uploaded.size > max_bytes:
        raise PayloadTooLarge(
            f"{name}: exceeds the {max_bytes // (1024 * 1024)} MB maximum upload size."
        )
    head = uploaded.read(4096)
    uploaded.seek(0)
    detected = libmagic.from_buffer(head, mime=True)
    if detected not in mime_types[extension]:
        raise InvalidMediaFile(
            f"{name}: content does not match its .{extension} extension (detected {detected})."
        )


def validate_image_file(uploaded):
    _validate(uploaded, PHOTO_EXTENSIONS, PHOTO_MIME_TYPES, settings.HOTEL_PHOTO_MAX_BYTES)


def validate_video_file(uploaded):
    _validate(uploaded, VIDEO_EXTENSIONS, VIDEO_MIME_TYPES, settings.HOTEL_VIDEO_MAX_BYTES)


def public_url(file_field):
    if not file_field or not getattr(file_field, "name", ""):
        return None
    base = settings.SUPABASE_MEDIA_PUBLIC_BASE_URL
    if not base and settings.SUPABASE_URL:
        base = (
            f"{settings.SUPABASE_URL}/storage/v1/object/public/"
            f"{settings.SUPABASE_MEDIA_BUCKET}"
        )
    if not base:
        return file_field.url
    # Supabase public object URLs require the bucket in the path:
    # https://{ref}.supabase.co/storage/v1/object/public/{bucket}/{path}
    bucket = settings.SUPABASE_MEDIA_BUCKET
    return f"{base.rstrip('/')}/{bucket}/{quote(file_field.name, safe='/')}"

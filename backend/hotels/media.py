import os
import uuid

import magic as libmagic
from django.conf import settings
from django.core.files.storage import storages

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


def hotel_media_storage():
    return storages["media"]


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

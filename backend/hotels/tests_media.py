from unittest.mock import patch

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase, override_settings

from api.exceptions import InvalidMediaFile, PayloadTooLarge
from hotels.media import validate_image_file, validate_video_file


class MediaValidationTests(SimpleTestCase):
    def test_accepts_jpeg(self):
        upload = SimpleUploadedFile("room.jpg", b"\xff\xd8\xff\xe0fake", content_type="image/jpeg")
        with patch("hotels.media.libmagic.from_buffer", return_value="image/jpeg"):
            validate_image_file(upload)

    def test_rejects_extension_mime_mismatch(self):
        upload = SimpleUploadedFile("room.jpg", b"MZ", content_type="image/jpeg")
        with patch("hotels.media.libmagic.from_buffer", return_value="application/pdf"):
            with self.assertRaises(InvalidMediaFile) as ctx:
                validate_image_file(upload)
        self.assertEqual(ctx.exception.status_code, 400)
        self.assertIn(".jpg", str(ctx.exception.detail))

    def test_rejects_unsupported_extension(self):
        with self.assertRaises(InvalidMediaFile):
            validate_image_file(SimpleUploadedFile("room.gif", b"GIF89a"))

    def test_rejects_missing_extension(self):
        with self.assertRaises(InvalidMediaFile):
            validate_image_file(SimpleUploadedFile("room", b"x"))

    @override_settings(HOTEL_PHOTO_MAX_BYTES=10)
    def test_rejects_oversized_photo(self):
        upload = SimpleUploadedFile("room.jpg", b"x" * 11)
        with self.assertRaises(PayloadTooLarge) as ctx:
            validate_image_file(upload)
        self.assertEqual(ctx.exception.status_code, 413)

    def test_accepts_mp4_and_webm(self):
        for name, mime in (("tour.mp4", "video/mp4"), ("tour.webm", "video/webm")):
            with self.subTest(name=name):
                upload = SimpleUploadedFile(name, b"x")
                with patch("hotels.media.libmagic.from_buffer", return_value=mime):
                    validate_video_file(upload)

    @override_settings(HOTEL_VIDEO_MAX_BYTES=10)
    def test_rejects_oversized_video(self):
        with self.assertRaises(PayloadTooLarge):
            validate_video_file(SimpleUploadedFile("tour.mp4", b"x" * 11))

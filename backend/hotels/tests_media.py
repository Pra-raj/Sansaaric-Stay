from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.files.storage import storages
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import IntegrityError, transaction
from django.db.models import Min
from django.test import SimpleTestCase, TestCase, override_settings

from api.exceptions import InvalidMediaFile, PayloadTooLarge
from hotels.media import public_url, validate_image_file, validate_video_file
from hotels.media_serializers import HotelMediaSerializer, ReelSerializer
from hotels.models import Hotel, HotelPhoto, HotelVideo, Location

User = get_user_model()

TEST_STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.InMemoryStorage"},
    "media": {"BACKEND": "django.core.files.storage.InMemoryStorage"},
    "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
}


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


@override_settings(STORAGES=TEST_STORAGES)
class MediaModelTests(TestCase):
    def setUp(self):
        self.owner = User.objects.create_user(username="mediaowner", password="pw")
        self.location = Location.objects.create(name="Pokhara", region="Gandaki")
        self.hotel = Hotel.objects.create(
            owner=self.owner,
            name="Media Inn",
            property_type="hotel",
            location=self.location,
            status=Hotel.STATUS_PUBLISHED,
        )

    def test_amenities_defaults_to_empty_list(self):
        self.assertEqual(self.hotel.amenities, [])

    def test_photos_are_ordered(self):
        second = HotelPhoto.objects.create(
            hotel=self.hotel, file=SimpleUploadedFile("b.png", b"b"), order=2,
        )
        first = HotelPhoto.objects.create(
            hotel=self.hotel, file=SimpleUploadedFile("a.jpg", b"a"), order=1,
        )
        self.assertEqual(list(self.hotel.photos.all()), [first, second])
        self.assertEqual(first.alt, "")

    def test_one_video_per_hotel(self):
        HotelVideo.objects.create(
            hotel=self.hotel, file=SimpleUploadedFile("tour.mp4", b"v"),
        )
        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                HotelVideo.objects.create(
                    hotel=self.hotel, file=SimpleUploadedFile("other.mp4", b"v"),
                )

    def test_hotel_cascade_removes_media_rows(self):
        HotelPhoto.objects.create(hotel=self.hotel, file=SimpleUploadedFile("a.jpg", b"a"))
        HotelVideo.objects.create(hotel=self.hotel, file=SimpleUploadedFile("v.mp4", b"v"))
        self.hotel.delete()
        self.assertFalse(HotelPhoto.objects.exists())
        self.assertFalse(HotelVideo.objects.exists())

    def test_deleting_photo_removes_stored_file(self):
        photo = HotelPhoto.objects.create(
            hotel=self.hotel, file=SimpleUploadedFile("a.jpg", b"a"),
        )
        name = photo.file.name
        storage = storages["media"]
        self.assertTrue(storage.exists(name))
        photo.delete()
        self.assertFalse(storage.exists(name))

    def test_deleting_video_removes_video_and_poster_files(self):
        video = HotelVideo.objects.create(
            hotel=self.hotel,
            file=SimpleUploadedFile("v.mp4", b"v"),
            poster=SimpleUploadedFile("p.jpg", b"p"),
        )
        file_name, poster_name = video.file.name, video.poster.name
        storage = storages["media"]
        video.delete()
        self.assertFalse(storage.exists(file_name))
        self.assertFalse(storage.exists(poster_name))


@override_settings(STORAGES=TEST_STORAGES)
class MediaSerializerTests(TestCase):
    def setUp(self):
        self.owner = User.objects.create_user(username="serialowner", password="pw")
        self.location = Location.objects.create(name="Pokhara", region="Gandaki")
        self.hotel = Hotel.objects.create(
            owner=self.owner, name="Media Inn", property_type="hotel",
            location=self.location, status=Hotel.STATUS_PUBLISHED,
        )

    def test_public_url_prefers_explicit_base(self):
        field = SimpleNamespace(name="hotels/1/photos/a.jpg")
        with override_settings(
            SUPABASE_MEDIA_PUBLIC_BASE_URL="https://cdn.example/media",
            SUPABASE_URL="https://proj.supabase.co",
        ):
            self.assertEqual(
                public_url(field),
                "https://cdn.example/media/hotels/1/photos/a.jpg",
            )

    def test_public_url_uses_supabase_public_path(self):
        field = SimpleNamespace(name="hotels/1/photos/a.jpg")
        with override_settings(
            SUPABASE_MEDIA_PUBLIC_BASE_URL="",
            SUPABASE_URL="https://proj.supabase.co",
            SUPABASE_MEDIA_BUCKET="media",
        ):
            self.assertEqual(
                public_url(field),
                "https://proj.supabase.co/storage/v1/object/public/media/hotels/1/photos/a.jpg",
            )

    def test_public_url_falls_back_to_storage_url(self):
        photo = HotelPhoto.objects.create(
            hotel=self.hotel, file=SimpleUploadedFile("a.jpg", b"a"),
        )
        with override_settings(SUPABASE_MEDIA_PUBLIC_BASE_URL="", SUPABASE_URL=""):
            self.assertTrue(public_url(photo.file).endswith(photo.file.name))

    def test_media_shape_without_video(self):
        photo = HotelPhoto.objects.create(
            hotel=self.hotel, file=SimpleUploadedFile("a.jpg", b"a"), order=0, alt="Lobby",
        )
        data = HotelMediaSerializer(
            {"photos": self.hotel.photos.all(), "video": None}
        ).data
        self.assertEqual(data["video"], None)
        self.assertEqual(data["photos"][0]["id"], photo.id)
        self.assertEqual(data["photos"][0]["order"], 0)
        self.assertEqual(data["photos"][0]["alt"], "Lobby")
        self.assertTrue(data["photos"][0]["url"])

    def test_media_shape_with_video_and_poster(self):
        video = HotelVideo.objects.create(
            hotel=self.hotel,
            file=SimpleUploadedFile("v.mp4", b"v"),
            poster=SimpleUploadedFile("p.jpg", b"p"),
        )
        data = HotelMediaSerializer({"photos": [], "video": video}).data
        self.assertEqual(set(data["video"]), {"id", "url", "poster_url"})
        self.assertEqual(data["video"]["id"], video.id)
        self.assertTrue(data["video"]["poster_url"])

    def test_reel_serializer_fields(self):
        from rooms.models import Room

        Room.objects.create(
            hotel=self.hotel, name="Standard", base_price=Decimal("2500.00"),
            max_guests=2, total_units=2,
        )
        video = HotelVideo.objects.create(
            hotel=self.hotel, file=SimpleUploadedFile("v.mp4", b"v"), caption="Lakeside",
        )
        hotel = (
            Hotel.objects.filter(pk=self.hotel.pk)
            .select_related("location", "video")
            .annotate(min_price=Min("rooms__base_price"))
            .first()
        )
        data = ReelSerializer(hotel).data
        self.assertEqual(data["id"], video.id)
        self.assertEqual(data["hotel_id"], self.hotel.id)
        self.assertEqual(data["hotel_name"], "Media Inn")
        self.assertEqual(data["location"], "Pokhara, Gandaki")
        self.assertEqual(data["caption"], "Lakeside")
        self.assertEqual(data["min_price"], 2500.0)

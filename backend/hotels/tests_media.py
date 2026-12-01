from datetime import timedelta
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.files.storage import storages
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import IntegrityError, transaction
from django.db.models import Min
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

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


@override_settings(STORAGES=TEST_STORAGES)
class PublicMediaApiTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.owner = User.objects.create_user(username="publicowner", password="pw")
        self.location = Location.objects.create(name="Pokhara", region="Gandaki")
        self.hotel = Hotel.objects.create(
            owner=self.owner, name="Lakeside Retreat", property_type="hotel",
            location=self.location, status=Hotel.STATUS_PUBLISHED,
        )
        self.photo_b = HotelPhoto.objects.create(
            hotel=self.hotel, file=SimpleUploadedFile("b.jpg", b"b"), order=2, alt="Pool",
        )
        self.photo_a = HotelPhoto.objects.create(
            hotel=self.hotel, file=SimpleUploadedFile("a.jpg", b"a"), order=1,
        )

    def test_media_is_public_sorted_and_video_null(self):
        response = self.client.get(f"/api/hotels/{self.hotel.pk}/media")
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual([p["id"] for p in body["photos"]], [self.photo_a.id, self.photo_b.id])
        self.assertEqual(body["photos"][0]["alt"], "")
        self.assertEqual(body["photos"][1]["alt"], "Pool")
        self.assertIsNone(body["video"])

    def test_media_includes_video(self):
        video = HotelVideo.objects.create(
            hotel=self.hotel, file=SimpleUploadedFile("v.mp4", b"v"),
        )
        body = self.client.get(f"/api/hotels/{self.hotel.pk}/media").json()
        self.assertEqual(body["video"]["id"], video.id)
        self.assertIsNone(body["video"]["poster_url"])

    def test_media_404_for_draft_hotel_anonymous(self):
        draft = Hotel.objects.create(
            owner=self.owner, name="Draft", property_type="hotel",
            location=self.location, status=Hotel.STATUS_DRAFT,
        )
        self.assertEqual(self.client.get(f"/api/hotels/{draft.pk}/media").status_code, 404)

    def test_media_draft_visible_to_owner(self):
        draft = Hotel.objects.create(
            owner=self.owner, name="Draft", property_type="hotel",
            location=self.location, status=Hotel.STATUS_DRAFT,
        )
        client = APIClient()
        client.force_authenticate(user=self.owner)
        self.assertEqual(client.get(f"/api/hotels/{draft.pk}/media").status_code, 200)

    def test_reels_only_published_with_video(self):
        from rooms.models import Room

        Room.objects.create(
            hotel=self.hotel, name="Standard", base_price=Decimal("2500.00"),
            max_guests=2, total_units=2,
        )
        old = HotelVideo.objects.create(
            hotel=self.hotel, file=SimpleUploadedFile("old.mp4", b"v"), caption="Old",
        )
        newer_hotel = Hotel.objects.create(
            owner=self.owner, name="Newer Retreat", property_type="hotel",
            location=self.location, status=Hotel.STATUS_PUBLISHED,
        )
        new = HotelVideo.objects.create(
            hotel=newer_hotel, file=SimpleUploadedFile("new.mp4", b"v"),
        )
        no_video = Hotel.objects.create(
            owner=self.owner, name="No Video", property_type="hotel",
            location=self.location, status=Hotel.STATUS_PUBLISHED,
        )
        draft = Hotel.objects.create(
            owner=self.owner, name="Draft", property_type="hotel",
            location=self.location, status=Hotel.STATUS_DRAFT,
        )
        HotelVideo.objects.create(hotel=draft, file=SimpleUploadedFile("d.mp4", b"v"))
        HotelVideo.objects.filter(pk=old.pk).update(
            created_at=timezone.now() - timedelta(days=1)
        )
        HotelVideo.objects.filter(pk=new.pk).update(created_at=timezone.now())

        body = self.client.get("/api/reels").json()
        self.assertEqual(body["strategy"], "popular")
        self.assertTrue(body["cold_start"])
        result_ids = [row["hotel_id"] for row in body["results"]]
        self.assertIn(new.hotel_id, result_ids)
        self.assertIn(old.hotel_id, result_ids)
        self.assertNotIn(no_video.id, result_ids)
        self.assertNotIn(draft.id, result_ids)

    def test_reels_limit(self):
        for index in range(3):
            hotel = Hotel.objects.create(
                owner=self.owner, name=f"Reel {index}", property_type="hotel",
                location=self.location, status=Hotel.STATUS_PUBLISHED,
            )
            HotelVideo.objects.create(
                hotel=hotel, file=SimpleUploadedFile(f"r{index}.mp4", b"v"),
            )
        body = self.client.get("/api/reels?limit=2").json()
        self.assertEqual(len(body["results"]), 2)
        self.assertEqual(body["strategy"], "popular")
        self.assertTrue(body["cold_start"])


@override_settings(STORAGES=TEST_STORAGES)
class AdminPhotoApiTests(TestCase):
    def setUp(self):
        self.staff = User.objects.create_user(username="photostaff", password="pw", is_staff=True)
        self.guest = User.objects.create_user(username="photoguest", password="pw")
        self.owner = User.objects.create_user(username="photoowner", password="pw")
        self.location = Location.objects.create(name="Pokhara")
        self.hotel = Hotel.objects.create(
            owner=self.owner, name="Photo Inn", property_type="hotel",
            location=self.location, status=Hotel.STATUS_PUBLISHED,
        )

    def auth(self, user):
        client = APIClient()
        client.force_authenticate(user=user)
        return client

    def upload_photo(self, name="room.jpg", alt=""):
        with patch("hotels.media.libmagic.from_buffer", return_value="image/jpeg"):
            return self.auth(self.staff).post(
                f"/api/admin/hotels/{self.hotel.pk}/photos",
                {
                    "file": SimpleUploadedFile(
                        name, b"\xff\xd8\xff\xe0fake", content_type="image/jpeg"
                    ),
                    "alt": alt,
                },
                format="multipart",
            )

    def test_anonymous_401_and_guest_403(self):
        self.assertEqual(
            APIClient().post(f"/api/admin/hotels/{self.hotel.pk}/photos").status_code, 401
        )
        self.assertEqual(
            self.auth(self.guest).post(f"/api/admin/hotels/{self.hotel.pk}/photos").status_code,
            403,
        )

    def test_upload_201_and_appends_order(self):
        HotelPhoto.objects.create(
            hotel=self.hotel, file=SimpleUploadedFile("old.jpg", b"old"), order=4,
        )
        response = self.upload_photo(alt="Lobby")
        self.assertEqual(response.status_code, 201, response.content)
        body = response.json()
        self.assertEqual(body["order"], 5)
        self.assertEqual(body["alt"], "Lobby")
        self.assertTrue(body["url"])
        missing = self.auth(self.staff).post(
            f"/api/admin/hotels/{self.hotel.pk}/photos", {}, format="multipart"
        )
        self.assertEqual(missing.status_code, 400)
        self.assertIn("detail", missing.json())

    def test_rejects_type_mismatch_400_detail(self):
        with patch("hotels.media.libmagic.from_buffer", return_value="application/pdf"):
            response = self.auth(self.staff).post(
                f"/api/admin/hotels/{self.hotel.pk}/photos",
                {
                    "file": SimpleUploadedFile(
                        "room.jpg", b"%PDF-1.4", content_type="image/jpeg"
                    )
                },
                format="multipart",
            )
        self.assertEqual(response.status_code, 400)
        self.assertIn("detail", response.json())
        self.assertEqual(HotelPhoto.objects.count(), 0)

    @override_settings(HOTEL_PHOTO_MAX_BYTES=10)
    def test_rejects_oversize_413_detail(self):
        response = self.auth(self.staff).post(
            f"/api/admin/hotels/{self.hotel.pk}/photos",
            {
                "file": SimpleUploadedFile(
                    "room.jpg", b"x" * 11, content_type="image/jpeg"
                )
            },
            format="multipart",
        )
        self.assertEqual(response.status_code, 413)
        self.assertIn("detail", response.json())

    def test_delete_removes_row_and_file(self):
        photo = HotelPhoto.objects.create(
            hotel=self.hotel, file=SimpleUploadedFile("a.jpg", b"a"),
        )
        name = photo.file.name
        response = self.auth(self.staff).delete(
            f"/api/admin/hotels/{self.hotel.pk}/photos/{photo.id}"
        )
        self.assertEqual(response.status_code, 204)
        self.assertFalse(HotelPhoto.objects.filter(pk=photo.pk).exists())
        self.assertFalse(storages["media"].exists(name))

    def test_delete_foreign_photo_404(self):
        other = Hotel.objects.create(
            owner=self.owner, name="Other", property_type="hotel", location=self.location,
        )
        photo = HotelPhoto.objects.create(hotel=other, file=SimpleUploadedFile("a.jpg", b"a"))
        response = self.auth(self.staff).delete(
            f"/api/admin/hotels/{self.hotel.pk}/photos/{photo.id}"
        )
        self.assertEqual(response.status_code, 404)

    def test_reorder_updates_orders(self):
        first = HotelPhoto.objects.create(hotel=self.hotel, file=SimpleUploadedFile("a.jpg", b"a"), order=0)
        second = HotelPhoto.objects.create(hotel=self.hotel, file=SimpleUploadedFile("b.jpg", b"b"), order=1)
        response = self.auth(self.staff).patch(
            f"/api/admin/hotels/{self.hotel.pk}/photos/order",
            {"ids": [second.id, first.id]}, format="json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual([row["id"] for row in response.json()], [second.id, first.id])
        first.refresh_from_db()
        second.refresh_from_db()
        self.assertEqual((first.order, second.order), (1, 0))

    def test_reorder_rejects_bad_id_lists_without_changing_orders(self):
        first = HotelPhoto.objects.create(hotel=self.hotel, file=SimpleUploadedFile("a.jpg", b"a"), order=0)
        second = HotelPhoto.objects.create(hotel=self.hotel, file=SimpleUploadedFile("b.jpg", b"b"), order=1)
        cases = {
            "partial": [first.id],
            "duplicate": [first.id, first.id],
            "foreign_extra": [first.id, second.id, 999999],
            "foreign_same_length": [first.id, 999999],
        }
        for label, ids in cases.items():
            with self.subTest(label=label):
                response = self.auth(self.staff).patch(
                    f"/api/admin/hotels/{self.hotel.pk}/photos/order",
                    {"ids": ids}, format="json",
                )
                self.assertEqual(response.status_code, 400)
                self.assertIn("detail", response.json())
                self.assertEqual(
                    list(self.hotel.photos.values_list("id", "order")),
                    [(first.id, 0), (second.id, 1)],
                )


@override_settings(STORAGES=TEST_STORAGES)
class AdminVideoApiTests(TestCase):
    def setUp(self):
        self.staff = User.objects.create_user(username="vidstaff", password="pw", is_staff=True)
        self.guest = User.objects.create_user(username="vidguest", password="pw")
        self.owner = User.objects.create_user(username="vidowner", password="pw")
        self.location = Location.objects.create(name="Pokhara")
        self.hotel = Hotel.objects.create(
            owner=self.owner, name="Video Inn", property_type="hotel",
            location=self.location, status=Hotel.STATUS_PUBLISHED,
        )

    def auth(self, user):
        client = APIClient()
        client.force_authenticate(user=user)
        return client

    def upload_video(self, name="tour.mp4", caption=""):
        with patch("hotels.media.libmagic.from_buffer", return_value="video/mp4"):
            return self.auth(self.staff).post(
                f"/api/admin/hotels/{self.hotel.pk}/video",
                {
                    "file": SimpleUploadedFile(
                        name, b"fake-video", content_type="video/mp4"
                    ),
                    "caption": caption,
                },
                format="multipart",
            )

    def test_anonymous_401_and_guest_403(self):
        self.assertEqual(
            APIClient().post(f"/api/admin/hotels/{self.hotel.pk}/video").status_code, 401
        )
        self.assertEqual(
            self.auth(self.guest).post(f"/api/admin/hotels/{self.hotel.pk}/video").status_code,
            403,
        )

    def test_upload_201_with_caption(self):
        response = self.upload_video(caption="Sunset")
        self.assertEqual(response.status_code, 201, response.content)
        body = response.json()
        self.assertEqual(body["caption"], "Sunset")
        self.assertEqual(set(body), {"id", "url", "poster_url", "caption"})

    def test_replace_deletes_previous_files(self):
        video = HotelVideo.objects.create(
            hotel=self.hotel,
            file=SimpleUploadedFile("old.mp4", b"old"),
            poster=SimpleUploadedFile("old.jpg", b"old"),
        )
        old_file, old_poster = video.file.name, video.poster.name
        response = self.upload_video()
        self.assertEqual(response.status_code, 201, response.content)
        storage = storages["media"]
        self.assertFalse(storage.exists(old_file))
        self.assertFalse(storage.exists(old_poster))
        self.assertEqual(HotelVideo.objects.filter(hotel=self.hotel).count(), 1)

    def test_delete_204_and_absent_404(self):
        HotelVideo.objects.create(hotel=self.hotel, file=SimpleUploadedFile("v.mp4", b"v"))
        response = self.auth(self.staff).delete(f"/api/admin/hotels/{self.hotel.pk}/video")
        self.assertEqual(response.status_code, 204)
        self.assertFalse(HotelVideo.objects.filter(hotel=self.hotel).exists())
        again = self.auth(self.staff).delete(f"/api/admin/hotels/{self.hotel.pk}/video")
        self.assertEqual(again.status_code, 404)

    def test_rejects_unsupported_video(self):
        with patch("hotels.media.libmagic.from_buffer", return_value="video/mp4"):
            response = self.auth(self.staff).post(
                f"/api/admin/hotels/{self.hotel.pk}/video",
                {
                    "file": SimpleUploadedFile(
                        "clip.avi", b"avi", content_type="video/avi"
                    )
                },
                format="multipart",
            )
        self.assertEqual(response.status_code, 400)
        self.assertIn("detail", response.json())

    @override_settings(HOTEL_VIDEO_MAX_BYTES=10)
    def test_rejects_oversize_video_413(self):
        response = self.auth(self.staff).post(
            f"/api/admin/hotels/{self.hotel.pk}/video",
            {
                "file": SimpleUploadedFile(
                    "clip.mp4", b"x" * 11, content_type="video/mp4"
                )
            },
            format="multipart",
        )
        self.assertEqual(response.status_code, 413)
        self.assertIn("detail", response.json())

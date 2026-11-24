from rest_framework import serializers

from .media import public_url
from .models import Hotel, HotelPhoto, HotelVideo


class HotelPhotoSerializer(serializers.ModelSerializer):
    url = serializers.SerializerMethodField()

    class Meta:
        model = HotelPhoto
        fields = ["id", "url", "order", "alt"]
        read_only_fields = fields

    def get_url(self, photo):
        return public_url(photo.file)


class HotelVideoPublicSerializer(serializers.ModelSerializer):
    url = serializers.SerializerMethodField()
    poster_url = serializers.SerializerMethodField()

    class Meta:
        model = HotelVideo
        fields = ["id", "url", "poster_url"]
        read_only_fields = fields

    def get_url(self, video):
        return public_url(video.file)

    def get_poster_url(self, video):
        return public_url(video.poster)


class HotelVideoAdminSerializer(HotelVideoPublicSerializer):
    class Meta(HotelVideoPublicSerializer.Meta):
        fields = ["id", "url", "poster_url", "caption"]


class HotelMediaSerializer(serializers.Serializer):
    photos = HotelPhotoSerializer(many=True)
    video = HotelVideoPublicSerializer(allow_null=True)


class ReelSerializer(serializers.ModelSerializer):
    id = serializers.IntegerField(source="video.id", read_only=True)
    hotel_id = serializers.IntegerField(source="id", read_only=True)
    hotel_name = serializers.CharField(source="name", read_only=True)
    location = serializers.SerializerMethodField()
    video_url = serializers.SerializerMethodField()
    poster_url = serializers.SerializerMethodField()
    caption = serializers.CharField(source="video.caption", read_only=True)
    min_price = serializers.FloatField(read_only=True, allow_null=True)

    class Meta:
        model = Hotel
        fields = [
            "id", "hotel_id", "hotel_name", "location", "video_url",
            "poster_url", "caption", "min_price",
        ]
        read_only_fields = fields

    def get_location(self, hotel):
        return ", ".join(
            part for part in (hotel.location.name, hotel.location.region) if part
        )

    def get_video_url(self, hotel):
        return public_url(hotel.video.file)

    def get_poster_url(self, hotel):
        return public_url(hotel.video.poster)


class PhotoUploadSerializer(serializers.Serializer):
    file = serializers.FileField()
    alt = serializers.CharField(max_length=300, required=False, allow_blank=True, default="")


class VideoUploadSerializer(serializers.Serializer):
    file = serializers.FileField()
    poster = serializers.FileField(required=False, allow_null=True)
    caption = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")


class PhotoOrderSerializer(serializers.Serializer):
    ids = serializers.ListField(child=serializers.IntegerField(), allow_empty=True)

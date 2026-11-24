from django.db.models.signals import post_delete
from django.dispatch import receiver

from .models import HotelPhoto, HotelVideo


@receiver(post_delete, sender=HotelPhoto)
def delete_photo_file(sender, instance, **kwargs):
    if instance.file:
        instance.file.delete(save=False)


@receiver(post_delete, sender=HotelVideo)
def delete_video_files(sender, instance, **kwargs):
    if instance.file:
        instance.file.delete(save=False)
    if instance.poster:
        instance.poster.delete(save=False)

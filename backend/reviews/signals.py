from decimal import Decimal, ROUND_HALF_UP

from django.db.models import Avg
from django.db.models.signals import post_delete, post_save
from django.dispatch import receiver

from hotels.models import Hotel

from .models import Review


def recalculate_avg_rating(hotel_id):
    average = Review.objects.filter(hotel_id=hotel_id).aggregate(value=Avg("rating"))["value"]
    value = (
        Decimal("0.00")
        if average is None
        else Decimal(str(average)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    )
    Hotel.objects.filter(pk=hotel_id).update(avg_rating=value)


@receiver([post_save, post_delete], sender=Review)
def update_hotel_avg_rating(sender, instance, **kwargs):
    recalculate_avg_rating(instance.hotel_id)

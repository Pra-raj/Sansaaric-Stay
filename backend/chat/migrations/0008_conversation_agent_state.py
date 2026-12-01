from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("chat", "0007_remove_is_human"),
    ]

    operations = [
        migrations.AddField(
            model_name="conversation",
            name="agent_state",
            field=models.JSONField(blank=True, default=dict),
        ),
    ]

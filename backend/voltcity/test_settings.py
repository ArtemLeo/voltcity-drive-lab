import os

os.environ.setdefault("DJANGO_DEBUG", "1")

from .settings import *  # noqa: F403, E402

ALLOWED_HOSTS = ["testserver", "localhost", "127.0.0.1"]
DATABASES = {"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": ":memory:"}}

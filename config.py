"""Configuración cargada desde el archivo .env de la réplica."""
import os

from dotenv import load_dotenv

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
load_dotenv(os.path.join(BASE_DIR, ".env"))


def _env_bool(name, default=False):
    raw = os.environ.get(name)
    if raw is None:
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


def _env_int(name, default):
    raw = os.environ.get(name)
    if raw is None or not str(raw).strip():
        return default
    try:
        return int(str(raw).strip())
    except ValueError:
        return default


UPLOADS_DIR = os.path.join(BASE_DIR, "uploads")
SEED_DIR = os.path.join(BASE_DIR, "seed")
CONTENT_SEED_PATH = os.path.join(BASE_DIR, "content.json")

STRIPE_SECRET_KEY = os.environ.get("STRIPE_SECRET_KEY", "")
STRIPE_WEBHOOK_SECRET = os.environ.get("STRIPE_WEBHOOK_SECRET", "")
APP_URL = os.environ.get("APP_URL", "http://localhost:5000").rstrip("/")
SMTP_HOST = os.environ.get("SMTP_HOST", "").strip()
SMTP_PORT = _env_int("SMTP_PORT", 587)
SMTP_USER = os.environ.get("SMTP_USER", "").strip()
SMTP_PASS = os.environ.get("SMTP_PASS", "")
CONTACT_FROM = os.environ.get("CONTACT_FROM", "").strip()
CONTACT_TO = os.environ.get("CONTACT_TO", "").strip()
SESSION_DAYS = max(1, _env_int("SESSION_DAYS", 7))
SESSION_COOKIE_SECURE = _env_bool("SESSION_COOKIE_SECURE", False)
FLASK_SECRET_KEY = os.environ.get("FLASK_SECRET_KEY", "change-me")

# Servidor de desarrollo: el debug queda desactivado salvo indicación expresa.
DEBUG = _env_bool("FLASK_DEBUG", False)
HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "5000") or 5000)

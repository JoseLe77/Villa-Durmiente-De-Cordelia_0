"""Sincronización con Google Calendar (Apps Script)."""
import base64
import hashlib
import hmac
import json
import re
import threading
import time
from urllib.parse import urlparse, urlencode, parse_qsl, urlunparse, urljoin

import requests

from common import HttpError
from villa_data import get_db, query_one

GOOGLE_EXEC_RE = re.compile(r"^/macros/s/[A-Za-z0-9_-]+/exec$")
GOOGLE_ALLOWED_REDIRECT_HOSTS = {"script.googleusercontent.com"}
GOOGLE_MAX_REDIRECTS = 3


def is_google_webhook_url(value):
    try:
        parsed = urlparse(value)
        return (
            parsed.scheme == "https"
            and parsed.hostname == "script.google.com"
            and parsed.port in (None, 443)
            and not parsed.username
            and not parsed.password
            and bool(GOOGLE_EXEC_RE.match(parsed.path or ""))
        )
    except Exception:
        return False


def _is_safe_google_url(value, initial=False):
    try:
        parsed = urlparse(value)
    except Exception:
        return False
    if parsed.scheme != "https" or parsed.username or parsed.password:
        return False
    if parsed.port not in (None, 443):
        return False
    if initial:
        return is_google_webhook_url(value)
    return parsed.hostname == "script.googleusercontent.com"


def _read_settings_row():
    row = query_one("SELECT * FROM google_calendar_settings WHERE id = 1")
    if not row:
        return {
            "enabled": False,
            "webhookUrl": "",
            "webhookSecret": "",
            "calendarId": "primary",
            "lastStatus": "unconfigured",
            "lastError": None,
            "lastSyncAt": None,
        }
    return {
        "enabled": bool(row.get("enabled")),
        "webhookUrl": row.get("webhook_url") or "",
        "webhookSecret": row.get("webhook_secret") or "",
        "calendarId": row.get("calendar_id") or "primary",
        "lastStatus": row.get("last_status") or "unconfigured",
        "lastError": row.get("last_error") or None,
        "lastSyncAt": row.get("last_sync_at") or None,
    }


def get_google_settings():
    return _read_settings_row()


def get_google_public_settings():
    settings = _read_settings_row()
    configured = bool(settings["webhookUrl"] and settings["webhookSecret"])
    conn = get_db()
    try:
        pending_jobs = conn.execute("SELECT COUNT(*) AS total FROM google_sync_jobs").fetchone()["total"]
        bookings_pending = conn.execute(
            """SELECT COUNT(*) AS total FROM bookings
               WHERE status IN ('pending', 'confirmed')
                 AND (google_event_id IS NULL OR google_sync_status <> 'synced')"""
        ).fetchone()["total"]
    finally:
        conn.close()
    return {
        "configured": configured,
        "enabled": settings["enabled"],
        "webhookUrl": settings["webhookUrl"],
        "calendarId": settings["calendarId"],
        "hasSecret": bool(settings["webhookSecret"]),
        "lastStatus": (
            "unconfigured" if not configured
            else ("disabled" if not settings["enabled"] else settings["lastStatus"])
        ),
        "lastError": settings["lastError"],
        "lastSyncAt": settings["lastSyncAt"],
        "pendingJobs": pending_jobs,
        "bookingsPending": bookings_pending,
    }


def update_google_settings(enabled, webhook_url, calendar_id, webhook_secret=None):
    before = _read_settings_row()
    secret = webhook_secret.strip() if isinstance(webhook_secret, str) and webhook_secret.strip() else before["webhookSecret"]
    conn = get_db()
    try:
        conn.execute(
            """UPDATE google_calendar_settings SET
                 enabled = ?, webhook_url = ?, webhook_secret = ?, calendar_id = ?,
                 last_error = NULL, updated_at = datetime('now')
               WHERE id = 1""",
            (
                1 if enabled else 0,
                (webhook_url or "").strip(),
                secret,
                (calendar_id or "").strip() or "primary",
            ),
        )
        conn.commit()
    finally:
        conn.close()


def record_google_status(status, error):
    conn = get_db()
    try:
        conn.execute(
            """UPDATE google_calendar_settings SET
                 last_status = ?,
                 last_error = ?,
                 last_sync_at = CASE WHEN ? = 'ok' THEN datetime('now') ELSE last_sync_at END,
                 updated_at = datetime('now')
               WHERE id = 1""",
            (status, str(error)[:500] if error else None, status),
        )
        conn.commit()
    finally:
        conn.close()


def _retry_delay(attempts):
    if attempts >= 10:
        return "+1 day"
    return ["+1 minute", "+5 minutes", "+15 minutes", "+1 hour", "+6 hours"][
        min(max(attempts - 1, 0), 4)
    ]


def enqueue_google_sync(booking_id, action):
    conn = get_db()
    try:
        conn.execute(
            """INSERT INTO google_sync_jobs (booking_id, action, attempts, next_attempt_at)
               VALUES (?, ?, 0, datetime('now'))
               ON CONFLICT(booking_id) DO UPDATE SET
                 action = excluded.action,
                 attempts = 0,
                 next_attempt_at = datetime('now'),
                 last_error = NULL,
                 updated_at = datetime('now')""",
            (booking_id, action),
        )
        conn.commit()
    finally:
        conn.close()


def enqueue_all_google_sync():
    conn = get_db()
    try:
        active = conn.execute(
            "SELECT id FROM bookings WHERE status IN ('pending', 'confirmed')"
        ).fetchall()
        cancelled = conn.execute(
            "SELECT id FROM bookings WHERE status = 'cancelled' AND google_event_id IS NOT NULL"
        ).fetchall()
        for row in active:
            conn.execute(
                """INSERT INTO google_sync_jobs (booking_id, action, attempts, next_attempt_at)
                   VALUES (?, 'upsert', 0, datetime('now'))
                   ON CONFLICT(booking_id) DO UPDATE SET
                     action = 'upsert', attempts = 0, next_attempt_at = datetime('now'),
                     last_error = NULL, updated_at = datetime('now')""",
                (row["id"],),
            )
        for row in cancelled:
            conn.execute(
                """INSERT INTO google_sync_jobs (booking_id, action, attempts, next_attempt_at)
                   VALUES (?, 'delete', 0, datetime('now'))
                   ON CONFLICT(booking_id) DO UPDATE SET
                     action = 'delete', attempts = 0, next_attempt_at = datetime('now'),
                     last_error = NULL, updated_at = datetime('now')""",
                (row["id"],),
            )
        conn.commit()
        return {"queued": len(active), "deletes": len(cancelled)}
    finally:
        conn.close()


def sign_payload(secret, timestamp, encoded_payload):
    return hmac.new(
        secret.encode("utf-8"),
        f"{timestamp}.{encoded_payload}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def build_signed_url(settings, payload, timestamp=None):
    ts = str(int(time.time() * 1000) if timestamp is None else timestamp)
    encoded_payload = base64.b64encode(
        json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    ).decode("ascii")
    signature = sign_payload(settings["webhookSecret"], ts, encoded_payload)
    parsed = urlparse(settings["webhookUrl"])
    query = parse_qsl(parsed.query, keep_blank_values=True)
    query.extend([("ts", ts), ("payload", encoded_payload), ("sig", signature)])
    return urlunparse(parsed._replace(query=urlencode(query)))


def call_google(settings, payload):
    if not _is_safe_google_url(settings.get("webhookUrl") or "", initial=True):
        raise ValueError("URL de Google Apps Script no válida.")
    current = build_signed_url(settings, payload)
    response = None
    for hop in range(GOOGLE_MAX_REDIRECTS + 1):
        if not _is_safe_google_url(current, initial=(hop == 0)):
            raise ValueError("Redirección no permitida en la llamada a Google.")
        try:
            response = requests.get(
                current,
                headers={"accept": "application/json", "cache-control": "no-cache"},
                timeout=20,
                allow_redirects=False,
            )
        except requests.RequestException as exc:
            raise ValueError(f"fetch failed: {exc}")
        if getattr(response, "is_redirect", False) or response.status_code in (301, 302, 303, 307, 308):
            location = response.headers.get("Location")
            response.close()
            if not location:
                raise ValueError("Google devolvió una redirección sin destino.")
            if hop >= GOOGLE_MAX_REDIRECTS:
                raise ValueError("Demasiadas redirecciones en la llamada a Google.")
            current = urljoin(current, location)
            continue
        break
    if response is None:
        raise ValueError("No se pudo contactar con Google Calendar.")
    try:
        text = response.text
        if not response.ok:
            raise ValueError(f"Google Calendar respondió HTTP {response.status_code}.")
    finally:
        response.close()
    try:
        data = json.loads(text)
    except ValueError:
        raise ValueError(f"Respuesta no válida de Google Apps Script: {text[:200]}")
    if not isinstance(data, dict) or not data.get("ok"):
        detail = data.get("error") if isinstance(data, dict) else None
        raise ValueError(detail or json.dumps(data, ensure_ascii=False))
    return data


def test_google_connection():
    settings = _read_settings_row()
    result = call_google(
        settings,
        {"action": "ping", "calendarId": settings["calendarId"]},
    )
    record_google_status("ok", None)
    return {"calendar": result.get("calendar")}


def build_booking_payload(booking, calendar_id, action):
    return {
        "action": action,
        "bookingId": booking["id"],
        "calendarId": calendar_id,
        "startDate": booking["check_in"],
        "endDate": booking["check_out"],
        "summary": "Reservado",
        "description": f"Reserva #{booking['id']}",
    }


def process_google_queue():
    settings = _read_settings_row()
    if not settings["enabled"] or not settings["webhookUrl"] or not settings["webhookSecret"]:
        return
    conn = get_db()
    try:
        jobs = conn.execute(
            """SELECT id, booking_id, action, attempts FROM google_sync_jobs
               WHERE next_attempt_at <= datetime('now') ORDER BY id LIMIT 10"""
        ).fetchall()
    finally:
        conn.close()
    for job in jobs:
        booking = query_one("SELECT * FROM bookings WHERE id = ?", (job["booking_id"],))
        if not booking:
            conn = get_db()
            try:
                conn.execute("DELETE FROM google_sync_jobs WHERE id = ?", (job["id"],))
                conn.commit()
            finally:
                conn.close()
            continue
        if job["action"] == "delete" and not booking.get("google_event_id"):
            conn = get_db()
            try:
                conn.execute(
                    """UPDATE bookings SET google_sync_status = 'deleted',
                       google_sync_error = NULL, updated_at = datetime('now') WHERE id = ?""",
                    (booking["id"],),
                )
                conn.execute("DELETE FROM google_sync_jobs WHERE id = ?", (job["id"],))
                conn.commit()
            finally:
                conn.close()
            continue
        try:
            result = call_google(
                settings, build_booking_payload(booking, settings["calendarId"], job["action"])
            )
            if job["action"] == "upsert":
                if not result.get("eventId"):
                    raise ValueError("Google no devolvió el ID del evento.")
                event_id = result["eventId"]
                conn = get_db()
                try:
                    conn.execute(
                        """UPDATE bookings SET google_event_id = ?, google_sync_status = 'synced',
                           google_synced_at = datetime('now'), google_sync_error = NULL,
                           updated_at = datetime('now') WHERE id = ?""",
                        (event_id, booking["id"]),
                    )
                    conn.execute("DELETE FROM google_sync_jobs WHERE id = ?", (job["id"],))
                    conn.commit()
                finally:
                    conn.close()
            else:
                conn = get_db()
                try:
                    conn.execute(
                        """UPDATE bookings SET google_event_id = NULL, google_sync_status = 'deleted',
                           google_synced_at = datetime('now'), google_sync_error = NULL,
                           updated_at = datetime('now') WHERE id = ?""",
                        (booking["id"],),
                    )
                    conn.execute("DELETE FROM google_sync_jobs WHERE id = ?", (job["id"],))
                    conn.commit()
                finally:
                    conn.close()
            record_google_status("ok", None)
        except Exception as exc:
            message = str(exc)
            if job["action"] == "delete" and re.search(
                r"no existe|ya se ha eliminado|not found|deleted", message, re.I
            ):
                conn = get_db()
                try:
                    conn.execute(
                        """UPDATE bookings SET google_event_id = NULL, google_sync_status = 'deleted',
                           google_synced_at = datetime('now'), google_sync_error = NULL,
                           updated_at = datetime('now') WHERE id = ?""",
                        (booking["id"],),
                    )
                    conn.execute("DELETE FROM google_sync_jobs WHERE id = ?", (job["id"],))
                    conn.commit()
                finally:
                    conn.close()
                record_google_status("ok", None)
                continue
            attempts = job["attempts"] + 1
            conn = get_db()
            try:
                conn.execute(
                    """UPDATE google_sync_jobs SET attempts = ?,
                       next_attempt_at = datetime('now', ?), last_error = ?,
                       updated_at = datetime('now') WHERE id = ?""",
                    (attempts, _retry_delay(attempts), message[:500], job["id"]),
                )
                conn.execute(
                    """UPDATE bookings SET google_sync_status = 'error',
                       google_sync_error = ?, updated_at = datetime('now') WHERE id = ?""",
                    (message[:500], booking["id"]),
                )
                conn.commit()
            finally:
                conn.close()
            record_google_status("error", message)


def kick_google_sync():
    thread = threading.Thread(target=process_google_queue, daemon=True)
    thread.start()

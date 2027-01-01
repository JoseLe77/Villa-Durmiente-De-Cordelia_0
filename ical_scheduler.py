"""Scheduler de sincronización automática de calendarios iCal externos.

Configuración guardada en `ical_scheduler_settings` (fila única id=1).
Un hilo daemon revisa periódicamente si toca sincronizar todos los feeds
con URL externa. El admin puede activarlo/desactivarlo y fijar el intervalo
desde la pestaña iCal del panel.
"""
import logging
import threading
from datetime import datetime, timedelta, timezone

from villa_data import get_db, query, query_one

DEFAULT_INTERVAL_MINUTES = 60
MIN_INTERVAL_MINUTES = 5
MAX_INTERVAL_MINUTES = 10080  # 7 días
POLL_SECONDS = 15

_SCHEMA_READY = set()
_start_lock = threading.Lock()
_run_lock = threading.Lock()
_wake_event = threading.Event()
_thread = None


def ensure_schema():
    import villa_data
    key = villa_data.DB_PATH
    if key in _SCHEMA_READY:
        return
    conn = get_db()
    try:
        conn.execute(
            """CREATE TABLE IF NOT EXISTS ical_scheduler_settings (
                 id INTEGER PRIMARY KEY CHECK (id = 1),
                 enabled INTEGER NOT NULL DEFAULT 0,
                 interval_minutes INTEGER NOT NULL DEFAULT 60,
                 last_run_at TEXT,
                 last_status TEXT NOT NULL DEFAULT 'idle',
                 last_error TEXT,
                 updated_at TEXT NOT NULL DEFAULT (datetime('now'))
               )"""
        )
        conn.execute(
            """INSERT OR IGNORE INTO ical_scheduler_settings
                 (id, enabled, interval_minutes, last_status)
               VALUES (1, 0, ?, 'idle')""",
            (DEFAULT_INTERVAL_MINUTES,),
        )
        conn.commit()
    finally:
        conn.close()
    _SCHEMA_READY.add(key)


def _clamp_interval(value):
    try:
        value = int(value)
    except (TypeError, ValueError):
        return DEFAULT_INTERVAL_MINUTES
    return min(MAX_INTERVAL_MINUTES, max(MIN_INTERVAL_MINUTES, value))


def _read_settings():
    ensure_schema()
    row = query_one("SELECT * FROM ical_scheduler_settings WHERE id = 1") or {}
    return {
        "enabled": bool(row.get("enabled")),
        "intervalMinutes": _clamp_interval(row.get("interval_minutes")),
        "lastRunAt": row.get("last_run_at"),
        "lastStatus": row.get("last_status") or "idle",
        "lastError": row.get("last_error") or None,
    }


def _now_utc():
    return datetime.now(timezone.utc).replace(microsecond=0)


def _parse_db_datetime(value):
    if not value:
        return None
    text = str(value).strip().replace("T", " ").rstrip("Z")
    try:
        return datetime.strptime(text[:19], "%Y-%m-%d %H:%M:%S").replace(
            tzinfo=timezone.utc
        )
    except ValueError:
        return None


def _format_db_datetime(value):
    return value.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")


def get_scheduler_public_settings():
    settings = _read_settings()
    now = _now_utc()
    next_run_at = None
    if settings["enabled"]:
        last = _parse_db_datetime(settings["lastRunAt"])
        base = last or now
        next_dt = base + timedelta(minutes=settings["intervalMinutes"])
        if next_dt < now:
            next_dt = now
        next_run_at = _format_db_datetime(next_dt)
    feed_count = query_one(
        "SELECT COUNT(*) AS total FROM ical_feeds WHERE TRIM(COALESCE(url, '')) <> ''"
    )["total"]
    total_feeds = query_one("SELECT COUNT(*) AS total FROM ical_feeds")["total"]
    return {
        **settings,
        "nextRunAt": next_run_at,
        "feedCount": feed_count,
        "totalFeeds": total_feeds,
        "minIntervalMinutes": MIN_INTERVAL_MINUTES,
        "maxIntervalMinutes": MAX_INTERVAL_MINUTES,
    }


def update_scheduler_settings(enabled, interval_minutes):
    ensure_schema()
    interval = _clamp_interval(interval_minutes)
    conn = get_db()
    try:
        conn.execute(
            """UPDATE ical_scheduler_settings SET
                 enabled = ?, interval_minutes = ?, updated_at = datetime('now')
               WHERE id = 1""",
            (1 if enabled else 0, interval),
        )
        conn.commit()
    finally:
        conn.close()
    wake_scheduler()


def _record_run(status, error):
    conn = get_db()
    try:
        conn.execute(
            """UPDATE ical_scheduler_settings SET
                 last_run_at = datetime('now'),
                 last_status = ?,
                 last_error = ?,
                 updated_at = datetime('now')
               WHERE id = 1""",
            (status, str(error)[:500] if error else None),
        )
        conn.commit()
    finally:
        conn.close()


def run_due_syncs(force=False):
    """Sincroniza los feeds externos si el scheduler está activo y toca.

    `force=True` sincroniza todos los feeds con URL aunque el scheduler esté
    desactivado o no haya vencido el intervalo (botón "Sincronizar todos").
    """
    ensure_schema()
    with _run_lock:
        settings = _read_settings()
        now = _now_utc()
        if not force:
            if not settings["enabled"]:
                return {"ok": True, "skipped": "disabled"}
            last = _parse_db_datetime(settings["lastRunAt"])
            interval = timedelta(minutes=settings["intervalMinutes"])
            if last is not None and now < last + interval:
                return {"ok": True, "skipped": "not_due"}

        feeds = query(
            "SELECT * FROM ical_feeds WHERE TRIM(COALESCE(url, '')) <> '' ORDER BY id"
        )
        # Import diferido para evitar import circular con admin_api.
        from admin_api import sync_ical_feed_by_id

        synced = 0
        failed = 0
        imported = 0
        errors = []
        for feed in feeds:
            try:
                result = sync_ical_feed_by_id(feed["id"])
                synced += 1
                imported += int((result or {}).get("imported") or 0)
            except Exception as exc:
                failed += 1
                message = getattr(exc, "message", None) or str(exc) or "Error"
                platform = feed.get("platform") or f"#{feed.get('id')}"
                errors.append(f"{platform}: {message}")

        if failed == 0:
            status = "ok"
        elif synced == 0:
            status = "error"
        else:
            status = "partial"
        last_error = "; ".join(errors) if errors else None
        _record_run(status, last_error)

        return {
            "ok": True,
            "total": len(feeds),
            "synced": synced,
            "failed": failed,
            "imported": imported,
            "errors": errors,
            "lastStatus": status,
            "lastError": last_error,
        }


def wake_scheduler():
    _wake_event.set()


def _loop():
    while True:
        try:
            run_due_syncs()
        except Exception:
            logging.getLogger(__name__).exception("Error en el scheduler iCal")
        _wake_event.wait(POLL_SECONDS)
        _wake_event.clear()


def start_scheduler():
    global _thread
    with _start_lock:
        if _thread is not None and _thread.is_alive():
            return
        _thread = threading.Thread(target=_loop, name="ical-scheduler", daemon=True)
        _thread.start()

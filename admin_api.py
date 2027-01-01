"""APIs de administración y propietarios (paridad con server/src/routes/admin.ts y owner.ts)."""
import ipaddress
import json
import os
import re
import secrets
import socket
import sqlite3
import threading
import unicodedata
import uuid
from datetime import date, datetime, timezone
from urllib.parse import urljoin, urlparse

import requests
from flask import g, jsonify, request

import auth
import config
import ical_scheduler
import mailer
import marketing
import villa_data
from access import (
    assert_booking_access, assert_ical_feed_access, assert_villa_access, scoped_villa_ids,
)
from bookings import (
    apply_booking_discount, refund_booking, serialize_booking_admin, set_booking_status,
    validate_booking_discount,
)
from common import (
    HttpError, audit, json_body, iso_now, validation_error, add_error, check_string,
    check_int, check_bool, check_number, is_int, EMAIL_RE, DATE_RE, HEX_RE,
)
from dashboard import get_dashboard
from google_sync import (
    build_booking_payload, call_google, enqueue_all_google_sync,
    get_google_public_settings, get_google_settings, is_google_webhook_url,
    kick_google_sync, record_google_status, test_google_connection, update_google_settings,
)
from payments import (
    get_admin_payment_settings, get_payment_settings, refund_booking_deposit,
    update_payment_settings,
)
from pricing import (
    create_rule, delete_rule, get_pricing, map_rule, update_base_price,
    update_deposit_percent, update_room_tiers, update_rule, update_web_discount_percent,
    validate_rate_rule,
)
from villa_data import (
    admin_map_media, content_admin_rows, content_dictionary, content_es_en,
    get_all_reviews, get_media, get_theme, query, query_one, reset_content_seed,
    serialize_media, serialize_villa, upsert_content_blocks, user_row, get_db,
)


# ---------------------------------------------------------------- helpers

def current_user():
    user = g.get("user")
    if user is not None:
        return user
    return auth.current_user()


def mp(villa_id):
    return int(villa_id)


def user_perms_or_empty(row):
    return auth.get_owner_permissions(row["id"]) if row["role"] == "owner" else []


def active_admin_count():
    row = query_one("SELECT COUNT(*) AS total FROM users WHERE role = 'admin' AND active = 1")
    return row["total"]


MAX_ICAL_BYTES = 2 * 1024 * 1024
MAX_ICAL_REDIRECTS = 3


def _is_public_ip(ip):
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return bool(ip.is_global) and not (
        ip.is_private or ip.is_loopback or ip.is_link_local
        or ip.is_reserved or ip.is_multicast or ip.is_unspecified
    )


def _assert_public_http_url(value):
    try:
        parsed = urlparse(value)
    except Exception:
        raise HttpError(400, "URL inválida.", "invalid_url")
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise HttpError(400, "Solo se permiten URLs http o https válidas.", "invalid_url")
    if parsed.username or parsed.password:
        raise HttpError(400, "URL inválida.", "invalid_url")
    try:
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
    except ValueError:
        raise HttpError(400, "URL inválida.", "invalid_url")

    host = parsed.hostname
    try:
        literal = ipaddress.ip_address(host)
        ips = [literal]
    except ValueError:
        try:
            infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
        except OSError:
            raise HttpError(400, "No se pudo resolver el host de la URL.", "invalid_url")
        ips = []
        for info in infos:
            try:
                ips.append(ipaddress.ip_address(info[4][0]))
            except ValueError:
                continue
        if not ips:
            raise HttpError(400, "No se pudo resolver el host de la URL.", "invalid_url")

    if not all(_is_public_ip(ip) for ip in ips):
        raise HttpError(400, "No se permiten hosts privados o locales.", "invalid_url")


def _fetch_ical(url):
    """Descarga un iCal validando cada salto (sin redirecciones automáticas)."""
    current = url
    for _ in range(MAX_ICAL_REDIRECTS + 1):
        _assert_public_http_url(current)
        try:
            response = requests.get(
                current,
                headers={"accept": "text/calendar, text/plain"},
                timeout=20,
                allow_redirects=False,
                stream=True,
            )
        except requests.RequestException:
            raise HttpError(502, "No se pudo conectar con el calendario iCal.", "ical_sync_failed")
        try:
            if response.is_redirect or response.is_permanent_redirect:
                location = response.headers.get("Location")
                if not location:
                    raise HttpError(502, "Redirección inválida del calendario iCal.", "ical_sync_failed")
                current = urljoin(current, location)
                continue
            if not (200 <= response.status_code < 300):
                raise HttpError(
                    502,
                    f"iCal respondió HTTP {response.status_code}.",
                    "ical_sync_failed",
                )
            chunks = []
            total = 0
            for chunk in response.iter_content(chunk_size=65536):
                if not chunk:
                    continue
                total += len(chunk)
                if total > MAX_ICAL_BYTES:
                    raise HttpError(502, "El calendario iCal es demasiado grande.", "ical_sync_failed")
                chunks.append(chunk)
            raw = b"".join(chunks)
            return raw.decode(response.encoding or "utf-8", errors="replace")
        except requests.RequestException:
            raise HttpError(502, "Error leyendo el calendario iCal.", "ical_sync_failed")
        finally:
            response.close()
    raise HttpError(502, "Demasiadas redirecciones en el calendario iCal.", "ical_sync_failed")


def _export_feed(feed):
    return {
        "id": feed["id"],
        "villaId": feed["villa_id"],
        "platform": feed["platform"],
        "url": feed["url"],
        "exportToken": feed["export_token"],
        "exportPath": f"/api/ical/{feed['export_token']}.ics",
        "lastSyncAt": feed["last_sync_at"],
        "lastStatus": feed["last_status"],
    }


def _audit_current(action, entity, entity_id, before=None, after=None):
    user = current_user()
    audit(user["id"] if user else None, action, entity, entity_id, before, after)


# ---------------------------------------------------------------- contenido

def admin_content_get():
    return jsonify(content_admin_rows())


def admin_content_put():
    data = json_body(request)
    if "blocks" not in data:
        validation_error([{"path": "blocks", "message": "Required"}])
    blocks = data.get("blocks")
    if not isinstance(blocks, list):
        validation_error([{"path": "blocks", "message": "Expected array"}])
    details = []
    parsed = []
    for index, block in enumerate(blocks):
        prefix = f"blocks.{index}"
        if not isinstance(block, dict):
            add_error(details, prefix, "Expected object")
            continue
        key = check_string(details, block, "key", 1, 200, label=f"{prefix}.key")
        value_es = check_string(details, block, "valueEs", label=f"{prefix}.valueEs")
        value_en = check_string(details, block, "valueEn", label=f"{prefix}.valueEn")
        group = check_string(details, block, "group", required=False, default="",
                             label=f"{prefix}.group")
        if group is None:
            group = ""
        parsed.append({"key": key, "valueEs": value_es, "valueEn": value_en, "group": group})
    if details:
        validation_error(details)
    before = content_dictionary()
    upsert_content_blocks(parsed)
    _audit_current("update", "content", "all", None, {"keys": len(blocks)})
    content = content_es_en(content_dictionary())
    return jsonify({"ok": True, "content": content, "before": before})


def admin_content_reset():
    reset_content_seed()
    _audit_current("reset", "content", "all", None, None)
    content = content_es_en(content_dictionary())
    return jsonify({"ok": True, "content": content})


# ---------------------------------------------------------------- tema

THEME_FIELDS = ["header", "footer", "body", "primary", "text", "headerText",
                "footerText", "surface", "accent"]


def admin_theme_get():
    return jsonify(get_theme())


def admin_theme_put():
    data = json_body(request)
    details = []
    values = {}
    for key in THEME_FIELDS:
        if key not in data or data.get(key) is None:
            add_error(details, key, "Required")
            continue
        value = data.get(key)
        if not isinstance(value, str):
            add_error(details, key, "Expected string")
        elif not HEX_RE.match(value):
            add_error(details, key, "Invalid")
        else:
            values[key] = value
    logo_negative = None
    if "logoNegative" in data and data.get("logoNegative") is not None:
        if not isinstance(data.get("logoNegative"), bool):
            add_error(details, "logoNegative", "Expected boolean")
        else:
            logo_negative = data.get("logoNegative")
    if details:
        validation_error(details)
    conn = get_db()
    try:
        conn.execute(
            """UPDATE theme_settings SET
                 header = ?, footer = ?, body = ?, "primary" = ?, text = ?,
                 header_text = ?, footer_text = ?, surface = ?, accent = ?,
                 logo_negative = ?, updated_at = datetime('now')
               WHERE id = 1""",
            (
                values["header"], values["footer"], values["body"], values["primary"],
                values["text"], values["headerText"], values["footerText"],
                values["surface"], values["accent"], 0 if logo_negative is False else 1,
            ),
        )
        conn.commit()
    finally:
        conn.close()
    audit_data = dict(values)
    if logo_negative is not None:
        audit_data["logoNegative"] = logo_negative
    _audit_current("update", "theme", 1, None, audit_data)
    return jsonify(get_theme())


# ---------------------------------------------------------------- ajustes del sitio

OPTIONAL_URL_FIELDS = ["airbnbUrl", "vrboUrl", "instagramUrl", "facebookUrl",
                       "tiktokUrl", "escapadaruralUrl", "whatsappUrl"]


def admin_settings_get():
    return jsonify(villa_data.get_site_settings())


def admin_settings_put():
    data = json_body(request)
    details = []
    email = check_string(details, data, "email")
    phone = check_string(details, data, "phone")
    address_es = check_string(details, data, "addressEs")
    address_en = check_string(details, data, "addressEn")
    maps_query = check_string(details, data, "mapsQuery")
    latitude = check_number(details, data, "latitude", required=False, allow_none=True)
    longitude = check_number(details, data, "longitude", required=False, allow_none=True)

    def opt_url(key):
        if key not in data or data.get(key) is None:
            add_error(details, key, "Required")
            return None
        value = data.get(key)
        if not isinstance(value, str):
            add_error(details, key, "Expected string")
            return None
        value = value.strip()
        if len(value) > 500:
            add_error(details, key, "String must contain at most 500 character(s)")
        elif value and not re.match(r"^https?://", value, re.I):
            add_error(details, key, "URL inválida.")
        return value

    urls = {key: opt_url(key) for key in OPTIONAL_URL_FIELDS}
    if details:
        validation_error(details)

    before = villa_data.get_site_settings()
    conn = get_db()
    try:
        conn.execute(
            """UPDATE site_settings SET
                 email = ?, phone = ?, address_es = ?, address_en = ?, latitude = ?,
                 longitude = ?, maps_query = ?, airbnb_url = ?, vrbo_url = ?,
                 instagram_url = ?, facebook_url = ?, tiktok_url = ?,
                 escapadarural_url = ?, whatsapp_url = ?, updated_at = datetime('now')
               WHERE id = 1""",
            (
                email, phone, address_es, address_en, latitude, longitude, maps_query,
                urls["airbnbUrl"], urls["vrboUrl"], urls["instagramUrl"],
                urls["facebookUrl"], urls["tiktokUrl"], urls["escapadaruralUrl"],
                urls["whatsappUrl"],
            ),
        )
        conn.commit()
    finally:
        conn.close()
    after = villa_data.get_site_settings()
    data_for_audit = {
        "email": email, "phone": phone, "addressEs": address_es,
        "addressEn": address_en, "mapsQuery": maps_query,
        "latitude": latitude, "longitude": longitude, **urls,
    }
    _audit_current("update", "settings", 1, before, data_for_audit)
    return jsonify(after)


# ---------------------------------------------------------------- pagos

def admin_payment_settings_get():
    return jsonify(get_admin_payment_settings())


def admin_payment_settings_put():
    data = json_body(request)
    details = []
    enabled = check_bool(details, data, "enabled")
    hold = check_int(details, data, "holdMinutes", 30, 1440)
    auto_confirm = check_bool(details, data, "autoConfirm")
    deposit = check_int(details, data, "securityDepositCents", 0, 1000000)
    if details:
        validation_error(details)
    before = get_admin_payment_settings()
    after = update_payment_settings({
        "enabled": enabled,
        "holdMinutes": hold,
        "autoConfirm": auto_confirm,
        "securityDepositCents": deposit,
        "provider": "stripe",
        "securityDepositMode": "cash",
    })
    _audit_current("update", "payment_settings", 1, before, after)
    return jsonify(get_admin_payment_settings())


# ---------------------------------------------------------------- Google Calendar

def _redact_google(settings):
    data = dict(settings)
    data["webhookSecret"] = "[set]" if settings.get("webhookSecret") else ""
    return data


def admin_google_get():
    return jsonify(get_google_public_settings())


def admin_google_put():
    data = json_body(request)
    details = []
    enabled = check_bool(details, data, "enabled")
    webhook_url = check_string(details, data, "webhookUrl", max_len=500, trim=True)
    calendar_id = check_string(details, data, "calendarId", max_len=200, trim=True)
    webhook_secret = check_string(details, data, "webhookSecret", max_len=200,
                                  required=False, trim=True, default=None)
    if details:
        validation_error(details)
    if webhook_url and not is_google_webhook_url(webhook_url):
        raise HttpError(
            400,
            "La URL debe ser un Web App de Google Apps Script terminado en /exec.",
            "invalid_google_url",
        )
    if webhook_secret and len(webhook_secret) < 32:
        raise HttpError(
            400, "El secreto debe tener al menos 32 caracteres.", "invalid_google_secret"
        )
    before = get_google_settings()
    secret = webhook_secret or before["webhookSecret"]
    if enabled and (not webhook_url or not secret):
        raise HttpError(
            400,
            "Configura la URL y el secreto antes de activar la sincronización.",
            "google_not_configured",
        )
    update_google_settings(enabled, webhook_url, calendar_id or "primary", webhook_secret)
    after = get_google_settings()
    _audit_current(
        "update", "google_calendar", 1,
        _redact_google(before), _redact_google(after),
    )
    return jsonify(get_google_public_settings())


def admin_google_test():
    settings = get_google_settings()
    if not settings["webhookUrl"] or not settings["webhookSecret"]:
        raise HttpError(400, "Google Calendar no está configurado.", "google_not_configured")
    try:
        result = test_google_connection()
        return jsonify({"ok": True, "calendar": result.get("calendar")})
    except Exception as exc:
        message = str(exc) or "No se pudo conectar con Google Calendar."
        record_google_status("error", message)
        return jsonify({"error": message, "code": "google_test_failed"}), 502


def admin_google_sync():
    settings = get_google_settings()
    if not settings["webhookUrl"] or not settings["webhookSecret"]:
        raise HttpError(400, "Google Calendar no está configurado.", "google_not_configured")
    result = enqueue_all_google_sync()
    kick_google_sync()
    return jsonify({"ok": True, **result})


# ---------------------------------------------------------------- villas

def admin_villas_get():
    rows = query("SELECT * FROM villas ORDER BY sort_order, id")
    return jsonify([serialize_villa(r) for r in rows])


def _validate_villa(data):
    details = []
    name = check_string(details, data, "name", 1)
    desc_es = check_string(details, data, "descEs")
    desc_en = check_string(details, data, "descEn")
    max_guests = check_int(details, data, "maxGuests", positive=True)
    bedrooms = check_int(details, data, "bedrooms", min_value=0)
    bathrooms = check_int(details, data, "bathrooms", min_value=0)
    base_price = check_int(details, data, "basePriceCents", positive=True)
    active = check_bool(details, data, "active")
    owner_id = check_int(details, data, "ownerId", positive=True, required=False,
                         allow_none=True)
    if details:
        validation_error(details)
    return {
        "name": name, "descEs": desc_es, "descEn": desc_en, "maxGuests": max_guests,
        "bedrooms": bedrooms, "bathrooms": bathrooms, "basePriceCents": base_price,
        "active": active, "ownerId": owner_id,
    }


def admin_villa_put(villa_id):
    data = json_body(request)
    parsed = _validate_villa(data)
    before = query_one("SELECT * FROM villas WHERE id = ?", (villa_id,))
    if not before:
        raise HttpError(404, "Villa no encontrada.", "villa_not_found")
    conn = get_db()
    try:
        conn.execute(
            """UPDATE villas SET name = ?, desc_es = ?, desc_en = ?, max_guests = ?,
                 bedrooms = ?, bathrooms = ?, base_price_cents = ?, active = ?,
                 owner_id = ?, updated_at = datetime('now')
               WHERE id = ?""",
            (
                parsed["name"], parsed["descEs"], parsed["descEn"], parsed["maxGuests"],
                parsed["bedrooms"], parsed["bathrooms"], parsed["basePriceCents"],
                1 if parsed["active"] else 0, parsed["ownerId"], villa_id,
            ),
        )
        conn.commit()
    finally:
        conn.close()
    _audit_current("update", "villa", villa_id, before, parsed)
    row = query_one("SELECT * FROM villas WHERE id = ?", (villa_id,))
    return jsonify(serialize_villa(row))


# ---------------------------------------------------------------- reseñas

SOURCE_ENUM = ("airbnb", "vrbo", "direct")
LANG_ENUM = ("es", "en")


def _validate_review(data):
    details = []
    source = check_string(details, data, "source", enum=SOURCE_ENUM)
    author = check_string(details, data, "author", 1, 120, trim=True)
    author_last = check_string(details, data, "authorLastName", max_len=120, trim=True,
                               required=False, default="")
    if author_last is None:
        author_last = ""
    author_email = data.get("authorEmail")
    if author_email == "":
        author_email = None
        exists_email = "authorEmail" in data and data.get("authorEmail") == ""
    else:
        exists_email = "authorEmail" in data and data.get("authorEmail") is not None
    if not exists_email and author_email is None:
        author_email = ""
    elif exists_email and author_email is not None:
        if not isinstance(author_email, str):
            add_error(details, "authorEmail", "Expected string")
            author_email = ""
        else:
            author_email = author_email.strip()
            if len(author_email) > 0 and not EMAIL_RE.match(author_email):
                add_error(details, "authorEmail", "Invalid email")
            elif len(author_email) == 0:
                author_email = ""
    rating = check_int(details, data, "rating", 1, 5)
    text = check_string(details, data, "text", 1, 5000)
    date_value = check_string(details, data, "date", regex=DATE_RE)
    lang = check_string(details, data, "lang", enum=LANG_ENUM)
    published = check_bool(details, data, "published", required=False, default=True)
    if details:
        validation_error(details)
    return {
        "source": source,
        "author": author,
        "authorLastName": author_last,
        "authorEmail": author_email or "",
        "rating": rating,
        "text": text,
        "lang": lang,
        "date": date_value,
        "published": bool(published),
    }


def admin_reviews_get():
    return jsonify(get_all_reviews())


def admin_reviews_post():
    data = _validate_review(json_body(request))
    conn = get_db()
    try:
        cur = conn.execute(
            """INSERT INTO reviews
               (source, author, author_last_name, author_email, rating, text, lang,
                date, published)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                data["source"], data["author"].strip(), data["authorLastName"],
                data["authorEmail"].lower(), data["rating"], data["text"],
                data["lang"], data["date"], 1 if data["published"] else 0,
            ),
        )
        conn.commit()
        row = dict(conn.execute("SELECT * FROM reviews WHERE id = ?", (cur.lastrowid,)).fetchone())
    finally:
        conn.close()
    return jsonify(villa_data._serialize_review(row, include_private=True)), 201


def admin_review_put(review_id):
    before = query_one("SELECT * FROM reviews WHERE id = ?", (review_id,))
    if not before:
        raise HttpError(404, "Reseña no encontrada.", "review_not_found")
    body = json_body(request)
    merged = {
        "source": before["source"],
        "author": before["author"],
        "authorLastName": before.get("author_last_name") or "",
        "authorEmail": before.get("author_email") or "",
        "rating": before["rating"],
        "text": before["text"],
        "lang": before["lang"],
        "date": before["date"],
        "published": before["published"] == 1,
    }
    merged.update(body)
    data = _validate_review(merged)
    conn = get_db()
    try:
        conn.execute(
            """UPDATE reviews SET
                 source = ?, author = ?, author_last_name = ?, author_email = ?,
                 rating = ?, text = ?, lang = ?, date = ?, published = ?
               WHERE id = ?""",
            (
                data["source"], data["author"].strip(), data["authorLastName"],
                data["authorEmail"].lower(), data["rating"], data["text"],
                data["lang"], data["date"], 1 if data["published"] else 0, review_id,
            ),
        )
        conn.commit()
        row = dict(conn.execute("SELECT * FROM reviews WHERE id = ?", (review_id,)).fetchone())
    finally:
        conn.close()
    return jsonify(villa_data._serialize_review(row, include_private=True))


def admin_review_delete(review_id):
    conn = get_db()
    try:
        conn.execute("DELETE FROM reviews WHERE id = ?", (review_id,))
        conn.commit()
    finally:
        conn.close()
    return jsonify({"ok": True})


def _parse_csv_line(line):
    out = []
    value = ""
    quoted = False
    i = 0
    while i < len(line):
        ch = line[i]
        if quoted:
            if ch == '"' and i + 1 < len(line) and line[i + 1] == '"':
                value += '"'
                i += 1
            elif ch == '"':
                quoted = False
            else:
                value += ch
        elif ch == '"':
            quoted = True
        elif ch == ",":
            out.append(value.strip())
            value = ""
        else:
            value += ch
        i += 1
    out.append(value.strip())
    return out


CSV_HEADER_ALIASES = {
    "source": "source",
    "fuente": "source",
    "origen": "source",
    "author": "author",
    "authorname": "author",
    "name": "author",
    "nombre": "author",
    "authorlast": "author_last",
    "authorlastname": "author_last",
    "lastname": "author_last",
    "last": "author_last",
    "apellido": "author_last",
    "apellidos": "author_last",
    "authoremail": "author_email",
    "email": "author_email",
    "correo": "author_email",
    "correoelectronico": "author_email",
    "rating": "rating",
    "puntuacion": "rating",
    "estrellas": "rating",
    "date": "date",
    "fecha": "date",
    "lang": "lang",
    "idioma": "lang",
    "text": "text",
    "texto": "text",
    "comentario": "text",
    "published": "published",
    "publicada": "published",
}


def _normalize_header(value):
    text = unicodedata.normalize("NFKD", (value or "").strip().lower())
    text = text.encode("ascii", "ignore").decode("ascii")
    return re.sub(r"[^a-z]", "", text)


def _import_header_map(cols):
    keys = []
    for col in cols:
        key = CSV_HEADER_ALIASES.get(_normalize_header(col))
        if key is None:
            return None
        keys.append(key)
    if "author" not in keys or "rating" not in keys or "text" not in keys:
        return None
    return keys


def admin_reviews_import():
    data = json_body(request)
    details = []
    csv_text = check_string(details, data, "csv")
    if details:
        validation_error(details)
    lines = [line for line in re.split(r"\r?\n", csv_text) if line.strip()]
    imported = 0
    skipped = 0
    today = datetime.now(timezone.utc).date().isoformat()
    header_keys = None
    conn = get_db()
    try:
        for line in lines:
            cols = _parse_csv_line(line)
            if header_keys is None and len(cols) > 1:
                maybe_header = _import_header_map(cols)
                if maybe_header:
                    header_keys = maybe_header
                    continue
            if header_keys is not None:
                row = {key: (cols[i] if i < len(cols) else "") for i, key in enumerate(header_keys)}
                source = row.get("source", "")
                author = row.get("author", "")
                author_last = row.get("author_last", "")
                author_email = row.get("author_email", "")
                rating_raw = row.get("rating", "")
                date_raw = row.get("date", "")
                lang_raw = row.get("lang", "")
                text = row.get("text", "")
                published = row.get("published", "")
            elif len(cols) >= 9:
                source, author, author_last, author_email, rating_raw, date_raw, lang_raw, text, published = cols[:9]
            elif len(cols) >= 6:
                # Formato abreviado: source,author,rating,date,lang,text[,published]
                source, author, rating_raw, date_raw, lang_raw, text = cols[:6]
                author_last, author_email = "", ""
                published = cols[6] if len(cols) >= 7 else ""
            else:
                skipped += 1
                continue
            if not author.strip():
                skipped += 1
                continue
            if author_email.strip() and not EMAIL_RE.match(author_email.strip()):
                skipped += 1
                continue
            if re.search(r"vrbo", source, re.I):
                normalized_source = "vrbo"
            elif re.search(r"airbnb", source, re.I):
                normalized_source = "airbnb"
            else:
                normalized_source = "direct"
            try:
                rating_number = float(rating_raw) if rating_raw.strip() != "" else 5
            except ValueError:
                rating_number = 5
            if rating_number != rating_number:
                rating_number = 5
            if rating_number == 0:
                rating_number = 5
            rating = min(5, max(1, rating_number))
            if isinstance(rating, float) and rating.is_integer():
                rating = int(rating)
            lang = "en" if re.match(r"^en", (lang_raw or "").strip(), re.I) else "es"
            date_value = date_raw.strip() if date_raw and DATE_RE.match(date_raw.strip()) else today
            published_flag = 0 if re.match(r"^(0|false|no)$", published or "", re.I) else 1
            conn.execute(
                """INSERT INTO reviews
                   (source, author, author_last_name, author_email, rating, text, lang,
                    date, published)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    normalized_source,
                    author.strip() or "Anónimo",
                    author_last.strip() or "",
                    author_email.strip().lower(),
                    rating,
                    text or "",
                    lang,
                    date_value,
                    published_flag,
                ),
            )
            imported += 1
        conn.commit()
    finally:
        conn.close()
    return jsonify({"imported": imported, "skipped": skipped})


# ---------------------------------------------------------------- usuarios

ROLE_ENUM_CREATE = ("admin", "owner")
ROLE_ENUM_UPDATE = ("admin", "owner", "client")


def admin_users_get():
    rows = query("SELECT * FROM users ORDER BY created_at DESC")
    out = []
    for row in rows:
        perms = auth.get_owner_permissions(row["id"]) if row["role"] == "owner" else []
        out.append(user_row(row, perms))
    return jsonify(out)


def _assign_unowned_villa_to_owner(user_id):
    """Asigna una villa sin propietario al nuevo owner, sin robar la de otro."""
    conn = get_db()
    try:
        conn.execute(
            """UPDATE villas SET owner_id = ?
               WHERE id = (
                 SELECT id FROM villas WHERE owner_id IS NULL ORDER BY id LIMIT 1
               )""",
            (user_id,),
        )
        conn.commit()
    finally:
        conn.close()


def admin_users_post():
    data = json_body(request)
    details = []
    name = check_string(details, data, "name", 2, 120)
    email = check_string(details, data, "email", email=True)
    password = check_string(details, data, "password", 8, 200)
    role = check_string(details, data, "role", enum=ROLE_ENUM_CREATE)
    if details:
        validation_error(details)
    normalized_email = email.strip().lower()
    if query_one("SELECT id FROM users WHERE email = ? COLLATE NOCASE", (normalized_email,)):
        raise HttpError(409, "Ya existe un usuario con ese correo.", "email_taken")
    conn = get_db()
    try:
        cur = conn.execute(
            "INSERT INTO users (email, password_hash, name, role, active) VALUES (?, ?, ?, ?, 1)",
            (normalized_email, auth.hash_password(password), name.strip(), role),
        )
        conn.commit()
        user_id = cur.lastrowid
    finally:
        conn.close()
    user = query_one("SELECT * FROM users WHERE id = ?", (user_id,))
    if role == "owner":
        auth.ensure_default_owner_permissions(user_id)
        _assign_unowned_villa_to_owner(user_id)
    perms = auth.get_owner_permissions(user_id) if role == "owner" else []
    return jsonify(user_row(user, perms)), 201


def _validate_user_update(data):
    details = []
    name = check_string(details, data, "name", 2, 120, required=False)
    email = check_string(details, data, "email", email=True, required=False)
    role = check_string(details, data, "role", enum=ROLE_ENUM_UPDATE, required=False)
    active = check_bool(details, data, "active", required=False)
    password = check_string(details, data, "password", 8, 200, required=False)
    if details:
        validation_error(details)
    return {"name": name, "email": email, "role": role, "active": active, "password": password}


def admin_user_put(user_id):
    data = json_body(request)
    parsed = _validate_user_update(data)
    before = query_one("SELECT * FROM users WHERE id = ?", (user_id,))
    if not before:
        raise HttpError(404, "Usuario no encontrado.", "user_not_found")
    demoting = (
        before["role"] == "admin"
        and before["active"]
        and active_admin_count() <= 1
        and (
            (parsed["role"] is not None and parsed["role"] != "admin")
            or parsed["active"] is False
        )
    )
    if demoting:
        raise HttpError(
            400,
            "No se puede degradar o desactivar al último administrador.",
            "last_admin",
        )
    if parsed["email"] is not None:
        normalized_email = parsed["email"].strip().lower()
        other = query_one(
            "SELECT id FROM users WHERE email = ? COLLATE NOCASE AND id <> ?",
            (normalized_email, user_id),
        )
        if other:
            raise HttpError(409, "Ese correo ya está en uso.", "email_taken")
    conn = get_db()
    try:
        conn.execute(
            """UPDATE users SET
                 name = COALESCE(?, name),
                 email = COALESCE(?, email),
                 role = COALESCE(?, role),
                 active = COALESCE(?, active),
                 password_hash = COALESCE(?, password_hash),
                 updated_at = datetime('now')
               WHERE id = ?""",
            (
                parsed["name"].strip() if parsed["name"] is not None else None,
                parsed["email"].strip().lower() if parsed["email"] is not None else None,
                parsed["role"],
                None if parsed["active"] is None else (1 if parsed["active"] else 0),
                auth.hash_password(parsed["password"]) if parsed["password"] else None,
                user_id,
            ),
        )
        conn.commit()
    finally:
        conn.close()
    if parsed["role"] == "owner" and before["role"] != "owner":
        auth.ensure_default_owner_permissions(user_id)
        _assign_unowned_villa_to_owner(user_id)
    elif parsed["role"] and parsed["role"] != "owner" and before["role"] == "owner":
        auth.clear_owner_permissions(user_id)
    after = query_one("SELECT * FROM users WHERE id = ?", (user_id,))
    _audit_current(
        "update", "user", user_id,
        {"role": before["role"], "active": before["active"]},
        {"role": after["role"], "active": after["active"]},
    )
    perms = auth.get_owner_permissions(after["id"]) if after["role"] == "owner" else []
    return jsonify(user_row(after, perms))


def admin_user_delete(user_id):
    user = current_user()
    if user["id"] == user_id:
        raise HttpError(400, "No puedes eliminar tu propia cuenta.", "self_delete")
    before = query_one("SELECT * FROM users WHERE id = ?", (user_id,))
    if not before:
        raise HttpError(404, "Usuario no encontrado.", "user_not_found")
    if before["role"] == "admin" and before["active"] and active_admin_count() <= 1:
        raise HttpError(400, "No se puede eliminar al último administrador.", "last_admin")
    conn = get_db()
    try:
        conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
        conn.commit()
    finally:
        conn.close()
    _audit_current("delete", "user", user_id, before, None)
    return jsonify({"ok": True})


# ---------------------------------------------------------------- permisos propietario

def admin_owner_permissions_get():
    return jsonify(auth.list_owner_permission_users())


def admin_owner_permissions_put(user_id):
    data = json_body(request)
    details = []
    permissions = data.get("permissions", [])
    if not isinstance(permissions, list):
        add_error(details, "permissions", "Expected array")
    else:
        for index, item in enumerate(permissions):
            if not isinstance(item, str):
                add_error(details, f"permissions.{index}", "Expected string")
    if details:
        validation_error(details)
    owner = query_one("SELECT * FROM users WHERE id = ? AND role = 'owner'", (user_id,))
    if not owner:
        raise HttpError(404, "Propietario no encontrado.", "owner_not_found")
    before = auth.get_owner_permissions(user_id)
    normalized = auth.replace_owner_permissions(user_id, permissions)
    _audit_current("update", "owner_permissions", user_id, before, normalized)
    return jsonify({"userId": user_id, "permissions": normalized})


# ---------------------------------------------------------------- media

def admin_media_get():
    collection = request.args.get("collection") or ""
    return jsonify(villa_data.get_admin_media(collection or None))


def _coerce_form_int(value, field, details):
    if isinstance(value, str):
        text = value.strip()
        if text == "":
            add_error(details, field, "Expected number, received nan")
            return None
        try:
            number = float(text)
        except ValueError:
            add_error(details, field, "Expected number, received nan")
            return None
        if number != number or number in (float("inf"), float("-inf")):
            add_error(details, field, "Expected number, received nan")
            return None
        if not float(number).is_integer():
            add_error(details, field, "Expected integer, received float")
            return None
        return int(number)
    return None


def admin_media_post():
    upload = request.files.get("file")
    if not upload or not upload.filename:
        raise HttpError(400, "No se recibió ninguna imagen.", "file_required")
    mimetype = upload.mimetype or ""
    if not re.match(r"^image/(jpeg|png|webp|gif|avif)$", mimetype):
        raise HttpError(400, "Formato de imagen no permitido.", "invalid_file")
    upload.stream.seek(0, os.SEEK_END)
    size = upload.stream.tell()
    upload.stream.seek(0)
    if size > 8 * 1024 * 1024:
        raise HttpError(400, "No se pudo subir el archivo.", "LIMIT_FILE_SIZE")

    form = request.form
    details = []
    collection = form.get("collection")
    if collection is None:
        collection = "gallery"
    else:
        if len(collection) < 1:
            add_error(details, "collection", "String must contain at least 1 character(s)")
        elif len(collection) > 60:
            add_error(details, "collection", "String must contain at most 60 character(s)")
        elif not re.match(r"^[a-zA-Z0-9_-]+$", collection):
            add_error(details, "collection", "Invalid")
    alt_es = form.get("altEs", "")
    if len(alt_es) > 500:
        add_error(details, "altEs", "String must contain at most 500 character(s)")
    alt_en = form.get("altEn", "")
    if len(alt_en) > 500:
        add_error(details, "altEn", "String must contain at most 500 character(s)")
    villa_id = None
    if "villaId" in form:
        raw_villa = form.get("villaId")
        if raw_villa is not None:
            coerced = _coerce_form_int(raw_villa, "villaId", details)
            if coerced is not None:
                if coerced <= 0:
                    add_error(details, "villaId", "Number must be greater than 0")
                else:
                    villa_id = coerced
    sort_order = 0
    if "sortOrder" in form and form.get("sortOrder") is not None:
        coerced = _coerce_form_int(form.get("sortOrder"), "sortOrder", details)
        if coerced is not None:
            sort_order = coerced
    if details:
        validation_error(details)

    os.makedirs(config.UPLOADS_DIR, exist_ok=True)
    try:
        from PIL import Image
    except ImportError:
        raise HttpError(500, "No se pudo procesar la imagen.", "image_processing_unavailable")

    # Extensión SIEMPRE derivada del formato real detectado por Pillow,
    # nunca del nombre original ni del MIME declarado por el cliente.
    pil_formats = {
        "JPEG": ".jpg",
        "PNG": ".png",
        "WEBP": ".webp",
        "GIF": ".gif",
        "AVIF": ".avif",
    }
    tmp_name = f"{uuid.uuid4().hex}.upload"
    tmp_path = os.path.join(config.UPLOADS_DIR, tmp_name)
    upload.save(tmp_path)

    def _cleanup(paths):
        for candidate in paths:
            try:
                if candidate and os.path.exists(candidate):
                    os.unlink(candidate)
            except OSError:
                pass

    try:
        with Image.open(tmp_path) as probe:
            detected_format = probe.format
            original_width, original_height = probe.size
            probe.verify()
    except Exception:
        _cleanup([tmp_path])
        raise HttpError(400, "El archivo no es una imagen válida.", "invalid_file")
    ext = pil_formats.get(detected_format or "")
    if not ext:
        _cleanup([tmp_path])
        raise HttpError(400, "Formato de imagen no permitido.", "invalid_file")

    original_filename = f"{uuid.uuid4()}{ext}"
    original_path = os.path.join(config.UPLOADS_DIR, original_filename)
    try:
        os.replace(tmp_path, original_path)
    except OSError:
        _cleanup([tmp_path])
        raise HttpError(500, "No se pudo guardar la imagen.", "upload_failed")

    base_name = os.path.splitext(original_filename)[0]
    stored_filename = original_filename
    stored_mime = mimetype
    stored_size = size
    width = original_width or 0
    height = original_height or 0
    variants = []
    created_paths = [original_path]
    try:
        target_widths = [t for t in (480, 960, 1600, 1920) if t <= original_width]
        if 0 < original_width <= 1920 and original_width not in target_widths:
            target_widths.append(original_width)
        target_widths = sorted(set(target_widths))
        if not target_widths:
            target_widths = [max(1, original_width)]
        for target in target_widths:
            filename = f"{base_name}-{target}.webp"
            file_path = os.path.join(config.UPLOADS_DIR, filename)
            with Image.open(original_path) as source_img:
                source_img.load()
                if source_img.mode not in ("RGB", "RGBA"):
                    if source_img.mode in ("LA", "P"):
                        source_img = source_img.convert("RGBA")
                    else:
                        source_img = source_img.convert("RGB")
                if original_width > 0:
                    new_height = max(1, int(round(original_height * target / original_width)))
                else:
                    new_height = original_height
                resized = source_img.resize((target, new_height), Image.LANCZOS)
                resized.save(file_path, format="WEBP", quality=82)
                variant_width, variant_height = resized.size
            created_paths.append(file_path)
            variant_size = os.path.getsize(file_path)
            variants.append({
                "url": f"/uploads/{filename}",
                "width": variant_width,
                "height": variant_height,
            })
            stored_filename = filename
            stored_mime = "image/webp"
            stored_size = variant_size
            width = variant_width
            height = variant_height
        _cleanup([original_path])
    except Exception:
        _cleanup(created_paths + [tmp_path])
        raise HttpError(400, "No se pudo procesar la imagen.", "invalid_file")
    conn = get_db()
    try:
        cur = conn.execute(
            """INSERT INTO media
               (filename, url, mime, size, width, height, variants, alt_es, alt_en,
                collection, villa_id, sort_order)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                stored_filename, f"/uploads/{stored_filename}", stored_mime, stored_size,
                width, height, json.dumps(variants), alt_es, alt_en, collection,
                villa_id, sort_order,
            ),
        )
        conn.commit()
        row = dict(conn.execute("SELECT * FROM media WHERE id = ?", (cur.lastrowid,)).fetchone())
    finally:
        conn.close()
    return jsonify(admin_map_media(row)), 201


def admin_media_put(media_id):
    data = json_body(request)
    details = []
    alt_es = check_string(details, data, "altEs", required=False)
    alt_en = check_string(details, data, "altEn", required=False)
    collection = check_string(details, data, "collection", required=False)
    sort_order = check_int(details, data, "sortOrder", required=False)
    if details:
        validation_error(details)
    before = query_one("SELECT * FROM media WHERE id = ?", (media_id,))
    if not before:
        raise HttpError(404, "Imagen no encontrada.", "media_not_found")
    conn = get_db()
    try:
        conn.execute(
            """UPDATE media SET
                 alt_es = COALESCE(?, alt_es),
                 alt_en = COALESCE(?, alt_en),
                 collection = COALESCE(?, collection),
                 sort_order = COALESCE(?, sort_order)
               WHERE id = ?""",
            (alt_es, alt_en, collection, sort_order, media_id),
        )
        conn.commit()
        row = dict(conn.execute("SELECT * FROM media WHERE id = ?", (media_id,)).fetchone())
    finally:
        conn.close()
    return jsonify(admin_map_media(row))


def admin_media_delete(media_id):
    row = query_one("SELECT * FROM media WHERE id = ?", (media_id,))
    if not row:
        raise HttpError(404, "Imagen no encontrada.", "media_not_found")
    conn = get_db()
    try:
        conn.execute("DELETE FROM media WHERE id = ?", (media_id,))
        conn.commit()
    finally:
        conn.close()
    files = {row["url"]}
    try:
        variants = json.loads(row.get("variants") or "[]")
        if isinstance(variants, list):
            for variant in variants:
                if isinstance(variant, dict) and variant.get("url"):
                    files.add(variant["url"])
    except (ValueError, TypeError):
        pass
    for url in files:
        if not isinstance(url, str) or not url.startswith("/uploads/"):
            continue
        file_path = os.path.join(config.UPLOADS_DIR, os.path.basename(url))
        if os.path.exists(file_path):
            try:
                os.unlink(file_path)
            except OSError:
                pass
    return jsonify({"ok": True})


# ---------------------------------------------------------------- pricing admin

def _validate_base_price_body(data):
    details = []
    value = check_int(details, data, "basePriceCents", positive=True)
    if details:
        validation_error(details)
    return value


def _validate_discount_body(data):
    details = []
    value = check_int(details, data, "webDiscountPercent", 0, 100)
    if details:
        validation_error(details)
    return value


def _validate_deposit_body(data):
    details = []
    value = check_int(details, data, "depositPercent", 0, 100)
    if details:
        validation_error(details)
    return value


def _validate_room_tiers_body(data):
    details = []
    p1 = check_int(details, data, "price1RoomCents", positive=True)
    p2 = check_int(details, data, "price2RoomCents", positive=True)
    p3 = check_int(details, data, "price3RoomCents", positive=True)
    min_nights = check_int(details, data, "minNights", 1, 365)
    if details:
        validation_error(details)
    return {
        "price1RoomCents": p1, "price2RoomCents": p2,
        "price3RoomCents": p3, "minNights": min_nights,
    }


def admin_pricing_get(villa_id):
    return jsonify(get_pricing(villa_id))


def admin_pricing_base(villa_id):
    price = _validate_base_price_body(json_body(request))
    return jsonify(update_base_price(villa_id, price, current_user()["id"]))


def admin_pricing_discount(villa_id):
    percent = _validate_discount_body(json_body(request))
    return jsonify(update_web_discount_percent(villa_id, percent, current_user()["id"]))


def admin_pricing_deposit(villa_id):
    percent = _validate_deposit_body(json_body(request))
    return jsonify(update_deposit_percent(villa_id, percent, current_user()["id"]))


def admin_pricing_room_tiers(villa_id):
    body = _validate_room_tiers_body(json_body(request))
    return jsonify(update_room_tiers(
        villa_id,
        {"price1RoomCents": body["price1RoomCents"],
         "price2RoomCents": body["price2RoomCents"],
         "price3RoomCents": body["price3RoomCents"]},
        body["minNights"], current_user()["id"],
    ))


def admin_pricing_rule_create(villa_id):
    data = validate_rate_rule(json_body(request))
    return jsonify(create_rule(villa_id, data, current_user()["id"])), 201


def admin_pricing_rule_update(rule_id):
    data = validate_rate_rule(json_body(request))
    return jsonify(update_rule(rule_id, data, current_user()["id"]))


def admin_pricing_rule_delete(rule_id):
    delete_rule(rule_id, current_user()["id"])
    return jsonify({"ok": True})


# ---------------------------------------------------------------- owner pricing/villas

def _owner_assert_rule_access(user, rule_id):
    rule = query_one("SELECT villa_id FROM rate_rules WHERE id = ?", (rule_id,))
    if not rule:
        raise HttpError(404, "Temporada no encontrada.", "rule_not_found")
    assert_villa_access(user, rule["villa_id"])
    return rule["villa_id"]


def owner_villas_get():
    user = current_user()
    if user["role"] == "admin":
        rows = query("SELECT * FROM villas ORDER BY sort_order, id")
    else:
        rows = query(
            "SELECT * FROM villas WHERE owner_id = ? ORDER BY sort_order, id", (user["id"],)
        )
    return jsonify([serialize_villa(r) for r in rows])


def owner_pricing_get(villa_id):
    assert_villa_access(current_user(), villa_id)
    return jsonify(get_pricing(villa_id))


def owner_pricing_base(villa_id):
    user = current_user()
    assert_villa_access(user, villa_id)
    price = _validate_base_price_body(json_body(request))
    return jsonify(update_base_price(villa_id, price, user["id"]))


def owner_pricing_deposit(villa_id):
    user = current_user()
    assert_villa_access(user, villa_id)
    percent = _validate_deposit_body(json_body(request))
    return jsonify(update_deposit_percent(villa_id, percent, user["id"]))


def owner_pricing_discount(villa_id):
    user = current_user()
    assert_villa_access(user, villa_id)
    percent = _validate_discount_body(json_body(request))
    return jsonify(update_web_discount_percent(villa_id, percent, user["id"]))


def owner_pricing_room_tiers(villa_id):
    user = current_user()
    assert_villa_access(user, villa_id)
    body = _validate_room_tiers_body(json_body(request))
    return jsonify(update_room_tiers(
        villa_id,
        {"price1RoomCents": body["price1RoomCents"],
         "price2RoomCents": body["price2RoomCents"],
         "price3RoomCents": body["price3RoomCents"]},
        body["minNights"], user["id"],
    ))


def owner_pricing_rule_create(villa_id):
    user = current_user()
    assert_villa_access(user, villa_id)
    data = validate_rate_rule(json_body(request))
    return jsonify(create_rule(villa_id, data, user["id"])), 201


def owner_pricing_rule_update(rule_id):
    user = current_user()
    _owner_assert_rule_access(user, rule_id)
    data = validate_rate_rule(json_body(request))
    return jsonify(update_rule(rule_id, data, user["id"]))


def owner_pricing_rule_delete(rule_id):
    user = current_user()
    _owner_assert_rule_access(user, rule_id)
    delete_rule(rule_id, user["id"])
    return jsonify({"ok": True})


# ---------------------------------------------------------------- iCal

def admin_ical_get():
    user = current_user()
    villa_ids = scoped_villa_ids(user)
    if villa_ids is None:
        feeds = query("SELECT * FROM ical_feeds ORDER BY id")
    elif villa_ids:
        placeholders = ", ".join("?" for _ in villa_ids)
        feeds = query(
            f"SELECT * FROM ical_feeds WHERE villa_id IN ({placeholders}) ORDER BY id",
            villa_ids,
        )
    else:
        feeds = []
    return jsonify([_export_feed(feed) for feed in feeds])


def admin_ical_post():
    data = json_body(request)
    details = []
    villa_id = check_int(details, data, "villaId", positive=True)
    platform = check_string(details, data, "platform", 1)
    url = check_string(details, data, "url", required=False, default="")
    if details:
        validation_error(details)
    url = url or ""
    if url:
        _assert_public_http_url(url)
    user = current_user()
    assert_villa_access(user, villa_id)
    token = secrets.token_hex(24)
    conn = get_db()
    try:
        cur = conn.execute(
            "INSERT INTO ical_feeds (villa_id, platform, url, export_token) VALUES (?, ?, ?, ?)",
            (villa_id, platform, url, token),
        )
        conn.commit()
        feed = dict(conn.execute("SELECT * FROM ical_feeds WHERE id = ?", (cur.lastrowid,)).fetchone())
    finally:
        conn.close()
    return jsonify(_export_feed(feed)), 201


def admin_ical_put(feed_id):
    data = json_body(request)
    details = []
    platform = check_string(details, data, "platform", 1, required=False)
    url = check_string(details, data, "url", required=False)
    if details:
        validation_error(details)
    if url:
        _assert_public_http_url(url)
    assert_ical_feed_access(current_user(), feed_id)
    conn = get_db()
    try:
        conn.execute(
            "UPDATE ical_feeds SET platform = COALESCE(?, platform), url = COALESCE(?, url) WHERE id = ?",
            (platform, url, feed_id),
        )
        conn.commit()
    finally:
        conn.close()
    return jsonify({"ok": True})


def _normalize_ical_date(value):
    cleaned = re.sub(r"[^0-9TZ]", "", value or "")
    date_part = cleaned[:8]
    if re.fullmatch(r"\d{8}", date_part):
        return f"{date_part[:4]}-{date_part[4:6]}-{date_part[6:8]}"
    return ""


def _nights_between_days(start, end):
    try:
        s = date.fromisoformat(start)
        e = date.fromisoformat(end)
        diff = (e - s).days
        return max(1, diff)
    except Exception:
        return 1


_ICAL_SYNC_LOCK = threading.Lock()


def _sync_ical_feed_core(feed):
    feed_id = feed["id"]
    if not feed.get("url"):
        raise HttpError(400, "La URL del calendario es obligatoria.", "ical_url_required")
    try:
        text = _fetch_ical(feed["url"])
        lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
        unfolded = []
        for line in lines:
            if line.startswith(" ") or line.startswith("\t"):
                if unfolded:
                    unfolded[-1] += line[1:]
            else:
                unfolded.append(line)
        events = []
        current = None
        for line in unfolded:
            if line == "BEGIN:VEVENT":
                current = {"uid": "", "start": "", "end": "", "summary": ""}
            elif line == "END:VEVENT":
                if current and current["start"] and current["end"]:
                    if not current["uid"]:
                        current["uid"] = f"ical-{feed['id']}-{current['start']}-{current['end']}"
                    events.append(current)
                current = None
            elif current is not None:
                idx = line.find(":")
                if idx == -1:
                    continue
                key = line[:idx].upper()
                value = line[idx + 1:].strip()
                if key.startswith("DTSTART"):
                    current["start"] = _normalize_ical_date(value)
                elif key.startswith("DTEND"):
                    current["end"] = _normalize_ical_date(value)
                elif key == "UID":
                    current["uid"] = value
                elif key == "SUMMARY":
                    current["summary"] = value
        seen_uids = set()
        conn = get_db()
        try:
            for ev in events:
                seen_uids.add(ev["uid"])
                nights = _nights_between_days(ev["start"], ev["end"])
                conn.execute(
                    """INSERT INTO bookings
                       (villa_id, guest_name, guest_email, guests, check_in, check_out,
                        nights, total_cents, subtotal_cents, discount_type, discount_value,
                        discount_cents, status, source, ical_uid, ical_feed_id, notes)
                       VALUES (?, ?, '', 1, ?, ?, ?, 0, 0, 'none', 0, 0, 'confirmed', 'ical', ?, ?, ?)
                       ON CONFLICT(ical_uid) DO UPDATE SET
                         check_in = excluded.check_in,
                         check_out = excluded.check_out,
                         nights = excluded.nights,
                         ical_feed_id = excluded.ical_feed_id,
                         updated_at = datetime('now')""",
                    (
                        feed["villa_id"], ev["summary"] or feed["platform"],
                        ev["start"], ev["end"], nights, ev["uid"], feed["id"],
                        f"iCal: {feed['platform']}",
                    ),
                )
            existing = conn.execute(
                """SELECT id, ical_uid, google_event_id, check_in, check_out FROM bookings
                   WHERE villa_id = ? AND source = 'ical' AND ical_feed_id = ?""",
                (feed["villa_id"], feed["id"]),
            ).fetchall()
            stale = [
                dict(row) for row in existing
                if row["ical_uid"] and row["ical_uid"] not in seen_uids
            ]
            # Google Calendar no admite trabajos de borrado huérfanos (FK a bookings):
            # si el evento estaba sincronizado, se intenta borrar antes de eliminar la reserva.
            google_settings = None
            for row in stale:
                if row.get("google_event_id"):
                    if google_settings is None:
                        google_settings = get_google_settings()
                    if (google_settings.get("enabled")
                            and google_settings.get("webhookUrl")
                            and google_settings.get("webhookSecret")):
                        try:
                            call_google(
                                google_settings,
                                build_booking_payload(
                                    row, google_settings["calendarId"], "delete"
                                ),
                            )
                        except Exception:
                            pass
                conn.execute("DELETE FROM bookings WHERE id = ?", (row["id"],))
            conn.execute(
                "UPDATE ical_feeds SET last_sync_at = datetime('now'), last_status = 'ok' WHERE id = ?",
                (feed_id,),
            )
            conn.commit()
        finally:
            conn.close()
        return {
            "ok": True,
            "imported": len(events),
            "lastSyncAt": iso_now(),
            "lastStatus": "ok",
        }
    except Exception as exc:
        conn = get_db()
        try:
            conn.execute("UPDATE ical_feeds SET last_status = 'error' WHERE id = ?", (feed_id,))
            conn.commit()
        finally:
            conn.close()
        if isinstance(exc, HttpError):
            raise
        message = str(exc) or "Error al sincronizar iCal."
        raise HttpError(502, message, "ical_sync_failed")


def sync_ical_feed_by_id(feed_id):
    """Sincroniza un feed sin contexto de usuario (usado por el scheduler)."""
    feed = query_one("SELECT * FROM ical_feeds WHERE id = ?", (feed_id,))
    if not feed:
        raise HttpError(404, "Calendario no encontrado.", "ical_not_found")
    with _ICAL_SYNC_LOCK:
        return _sync_ical_feed_core(feed)


def admin_ical_sync(feed_id):
    user = current_user()
    feed = assert_ical_feed_access(user, feed_id)
    with _ICAL_SYNC_LOCK:
        result = _sync_ical_feed_core(feed)
    return jsonify(result)


def admin_ical_scheduler_get():
    return jsonify(ical_scheduler.get_scheduler_public_settings())


def admin_ical_scheduler_put():
    data = json_body(request)
    details = []
    enabled = check_bool(details, data, "enabled")
    interval = check_int(
        details, data, "intervalMinutes",
        min_value=ical_scheduler.MIN_INTERVAL_MINUTES,
        max_value=ical_scheduler.MAX_INTERVAL_MINUTES,
    )
    if details:
        validation_error(details)
    before = ical_scheduler.get_scheduler_public_settings()
    ical_scheduler.update_scheduler_settings(enabled, interval)
    after = ical_scheduler.get_scheduler_public_settings()
    _audit_current("update", "ical_scheduler", 1, before, after)
    return jsonify(after)


def admin_ical_scheduler_run():
    result = ical_scheduler.run_due_syncs(force=True)
    return jsonify(result)


def admin_ical_delete(feed_id):
    assert_ical_feed_access(current_user(), feed_id)
    conn = get_db()
    try:
        conn.execute("DELETE FROM ical_feeds WHERE id = ?", (feed_id,))
        conn.commit()
    finally:
        conn.close()
    return jsonify({"ok": True})


# ---------------------------------------------------------------- bookings admin

def admin_bookings_get():
    user = current_user()
    villa_ids = scoped_villa_ids(user)
    if villa_ids is None:
        rows = query("SELECT * FROM bookings ORDER BY check_in DESC, id DESC")
    elif villa_ids:
        placeholders = ", ".join("?" for _ in villa_ids)
        rows = query(
            f"SELECT * FROM bookings WHERE villa_id IN ({placeholders}) ORDER BY check_in DESC, id DESC",
            villa_ids,
        )
    else:
        rows = []
    return jsonify([serialize_booking_admin(r) for r in rows])


def admin_booking_discount(booking_id):
    if booking_id <= 0:
        raise HttpError(400, "Reserva inválida.", "invalid_booking")
    user = current_user()
    assert_booking_access(user, booking_id)
    parsed = validate_booking_discount(json_body(request))
    return jsonify(apply_booking_discount(booking_id, user["id"], parsed))


def admin_booking_status(booking_id):
    data = json_body(request)
    raw_status = data.get("status")
    status = str(raw_status) if raw_status else ""
    if status not in ("pending", "confirmed", "cancelled"):
        raise HttpError(400, "Estado inválido.", "invalid_status")
    user = current_user()
    before = assert_booking_access(user, booking_id)
    return jsonify(set_booking_status(booking_id, status, user["id"], before))


def admin_booking_refund(booking_id):
    if booking_id <= 0:
        raise HttpError(400, "Reserva inválida.", "invalid_booking")
    user = current_user()
    assert_booking_access(user, booking_id)
    return jsonify(refund_booking_deposit(booking_id, user["id"]))


# ---------------------------------------------------------------- auditoría y stats

def admin_audit_get():
    rows = query("SELECT * FROM audit_log ORDER BY id DESC LIMIT 200")
    return jsonify(rows)


def _parse_date_range():
    year_from = request.args.get("yearFrom")
    month_from = request.args.get("monthFrom")
    year_to = request.args.get("yearTo")
    month_to = request.args.get("monthTo")
    date_from = None
    date_to = None
    if year_from and month_from:
        date_from = f"{year_from}-{(month_from if len(month_from) >= 2 else '0' + month_from)}-01"
    if year_to and month_to:
        date_to = f"{year_to}-{(month_to if len(month_to) >= 2 else '0' + month_to)}-01"
    return date_from, date_to


def admin_stats_summary():
    date_from, date_to = _parse_date_range()
    visits_where = "1=1"
    visits_params = []
    if date_from:
        visits_where += " AND date(visited_at) >= date(?)"
        visits_params.append(date_from)
    if date_to:
        visits_where += " AND date(visited_at) <= date(?)"
        visits_params.append(date_to)
    aq_where = "1=1"
    aq_params = []
    if date_from:
        aq_where += " AND date(queried_at) >= date(?)"
        aq_params.append(date_from)
    if date_to:
        aq_where += " AND date(queried_at) <= date(?)"
        aq_params.append(date_to)
    total_visits = query_one(
        f"SELECT COUNT(*) AS total FROM page_visits WHERE {visits_where}", visits_params
    )["total"]
    total_queries = query_one(
        f"SELECT COUNT(*) AS total FROM availability_queries WHERE {aq_where}", aq_params
    )["total"]
    emails = query_one(
        f"""SELECT COUNT(*) AS total FROM availability_queries
            WHERE email IS NOT NULL AND email <> '' AND {aq_where}""",
        aq_params,
    )["total"]
    return jsonify({
        "totalVisits": total_visits,
        "totalAvailabilityQueries": total_queries,
        "emailsCaptured": emails,
    })


def admin_stats_visits():
    date_from, date_to = _parse_date_range()
    where = "1=1"
    params = []
    if date_from:
        where += " AND date(visited_at) >= date(?)"
        params.append(date_from)
    if date_to:
        where += " AND date(visited_at) <= date(?, '+1 month', '-1 day')"
        params.append(date_to)
    by_day = query(
        f"""SELECT strftime('%d', visited_at) AS day, COUNT(*) AS total
            FROM page_visits WHERE {where} GROUP BY day ORDER BY day""",
        params,
    )
    by_month = query(
        f"""SELECT strftime('%Y-%m', visited_at) AS month, COUNT(*) AS total
            FROM page_visits WHERE {where} GROUP BY month ORDER BY month""",
        params,
    )
    return jsonify({"byDay": by_day, "byMonth": by_month})


def admin_stats_availability():
    date_from, date_to = _parse_date_range()
    where = "1=1"
    params = []
    if date_from:
        where += " AND date(queried_at) >= date(?)"
        params.append(date_from)
    if date_to:
        where += " AND date(queried_at) <= date(?, '+1 month', '-1 day')"
        params.append(date_to)
    by_day = query(
        f"""SELECT strftime('%d', queried_at) AS day, COUNT(*) AS total
            FROM availability_queries WHERE {where} GROUP BY day ORDER BY day""",
        params,
    )
    by_month = query(
        f"""SELECT strftime('%Y-%m', queried_at) AS month, COUNT(*) AS total
            FROM availability_queries WHERE {where} GROUP BY month ORDER BY month""",
        params,
    )
    with_email = query_one(
        f"""SELECT COUNT(*) AS total FROM availability_queries
            WHERE email IS NOT NULL AND email <> '' AND {where}""",
        params,
    )["total"]
    ranges = query(
        f"""SELECT check_in AS checkIn, check_out AS checkOut,
                   CAST(julianday(check_out) - julianday(check_in) AS INTEGER) AS nights,
                   COUNT(*) AS total,
                   MAX(queried_at) AS lastQueriedAt
            FROM availability_queries
            WHERE {where}
            GROUP BY check_in, check_out
            ORDER BY total DESC, lastQueriedAt DESC, check_in ASC
            LIMIT 200""",
        params,
    )
    for item in ranges:
        item["nights"] = int(item.get("nights") or 0)
    return jsonify({
        "byDay": by_day,
        "byMonth": by_month,
        "withEmail": with_email,
        "ranges": ranges,
    })


# ---------------------------------------------------------------- marketing

def _marketing_email_list(value, path, details):
    """Normaliza una lista de emails (lista o texto separado por comas/saltos)."""
    if value is None:
        return []
    if isinstance(value, str):
        raw_items = re.split(r"[\s,;]+", value)
    elif isinstance(value, list):
        raw_items = value
    else:
        add_error(details, path, "Expected array or string")
        return []
    emails = []
    seen = set()
    for index, item in enumerate(raw_items):
        if isinstance(item, str) and not item.strip():
            continue
        if not isinstance(item, str):
            add_error(details, f"{path}.{index}", "Expected string")
            continue
        email = item.strip()
        if len(email) > 254 or not EMAIL_RE.match(email):
            add_error(details, f"{path}.{index}", "Invalid email")
            continue
        key = email.lower()
        if key in seen:
            continue
        seen.add(key)
        emails.append(email)
    return emails


def admin_marketing_get():
    data = marketing.get_marketing_data()
    data["smtpConfigured"] = bool(mailer.smtp_configured())
    data["emailTemplates"] = marketing.get_email_templates()
    return jsonify(data)


def admin_marketing_template_put():
    user = current_user()
    data = json_body(request)
    details = []
    lang = check_string(
        details, data, "lang", required=True, enum=("es", "en")
    )
    template = data.get("template")
    if not isinstance(template, dict):
        add_error(details, "template", "Expected object")
    if details:
        validation_error(details)
    before = marketing.get_email_template(lang)
    saved = marketing.save_email_template(
        lang, template, user_id=user["id"] if user else None
    )
    _audit_current(
        "update", "marketing_email_template", lang, before, saved
    )
    return jsonify({
        "ok": True,
        "lang": lang,
        "template": saved,
        "emailTemplates": marketing.get_email_templates(),
    })


def admin_marketing_send():
    user = current_user()
    data = json_body(request)
    details = []
    discount_type = check_string(
        details, data, "discountType", required=True, enum=("percent", "euros")
    )
    max_value = 100 if discount_type == "percent" else 1000000
    discount_value = check_int(
        details, data, "discountValue", min_value=1,
        max_value=max_value if discount_type in ("percent", "euros") else None,
    )
    booking_emails = _marketing_email_list(
        data.get("bookingEmails"), "bookingEmails", details
    )
    manual_emails = _marketing_email_list(
        data.get("manualEmails"), "manualEmails", details
    )
    lang = check_string(
        details, data, "lang", required=False, default="es", enum=("es", "en")
    ) or "es"
    if details:
        validation_error(details)

    guest_map = {
        (g.get("email") or "").lower(): g
        for g in marketing.list_guests()
    }
    recipients = []
    seen = set()
    for email in booking_emails:
        key = email.lower()
        if key in seen:
            continue
        seen.add(key)
        guest = guest_map.get(key)
        if guest:
            recipients.append({
                "email": guest["email"],
                "name": guest.get("name") or "",
                "source": "booking",
            })
        else:
            recipients.append({"email": email, "name": "", "source": "manual"})
    for email in manual_emails:
        key = email.lower()
        if key in seen:
            continue
        seen.add(key)
        recipients.append({"email": email, "name": "", "source": "manual"})

    if not recipients:
        validation_error([{
            "path": "recipients",
            "message": "Selecciona al menos un destinatario o indica algún correo.",
        }])
    if len(recipients) > marketing.MAX_RECIPIENTS:
        validation_error([{
            "path": "recipients",
            "message": f"Máximo {marketing.MAX_RECIPIENTS} destinatarios por envío.",
        }])
    if not mailer.smtp_configured():
        raise HttpError(
            503,
            "El servidor SMTP no está configurado. Configura el correo antes de enviar promociones.",
            "smtp_not_configured",
        )

    batch_id = uuid.uuid4().hex
    discount_label = marketing.discount_label(discount_type, discount_value)
    codes = marketing.generate_codes(len(recipients))
    for recipient, code in zip(recipients, codes):
        recipient["promoCode"] = code
    email_template = marketing.get_email_template(lang)
    try:
        results = mailer.send_promotion_emails(
            recipients, discount_type, discount_value, lang=lang,
            text=email_template,
        )
    except Exception as exc:
        message = str(exc) or "No se pudo conectar con el servidor de correo."
        results = [
            {"email": r["email"], "ok": False, "error": message}
            for r in recipients
        ]

    promotions = marketing.record_promotions(
        batch_id, recipients, discount_type, discount_value, results,
        created_by=user["id"] if user else None,
    )
    sent = sum(1 for p in promotions if p.get("status") == "sent")
    failed = len(promotions) - sent
    summary = {
        "batchId": batch_id,
        "total": len(recipients),
        "sent": sent,
        "failed": failed,
        "discountType": discount_type,
        "discountValue": discount_value,
    }
    _audit_current("send", "marketing_promotion", batch_id, None, summary)
    return jsonify({
        "ok": True,
        **summary,
        "discountLabel": discount_label,
        "promotions": promotions,
        "results": results,
    })


# ---------------------------------------------------------------- dashboard

def api_dashboard():
    user = current_user()
    villa_ids = None
    if user["role"] != "admin":
        villa_ids = [r["id"] for r in query("SELECT id FROM villas WHERE owner_id = ?", (user["id"],))]
    month = request.args.get("month") if isinstance(request.args.get("month"), str) else None
    return jsonify(get_dashboard(villa_ids, month))


# ---------------------------------------------------------------- registro de rutas

def register_admin_routes(app):
    routes = [
        ("/api/admin/content", "GET", admin_content_get),
        ("/api/admin/content", "PUT", admin_content_put),
        ("/api/admin/content/reset", "POST", admin_content_reset),
        ("/api/admin/theme", "GET", admin_theme_get),
        ("/api/admin/theme", "PUT", admin_theme_put),
        ("/api/admin/settings", "GET", admin_settings_get),
        ("/api/admin/settings", "PUT", admin_settings_put),
        ("/api/admin/payment-settings", "GET", admin_payment_settings_get),
        ("/api/admin/payment-settings", "PUT", admin_payment_settings_put),
        ("/api/admin/google-calendar", "GET", admin_google_get),
        ("/api/admin/google-calendar", "PUT", admin_google_put),
        ("/api/admin/google-calendar/test", "POST", admin_google_test),
        ("/api/admin/google-calendar/sync", "POST", admin_google_sync),
        ("/api/admin/villas", "GET", admin_villas_get),
        ("/api/admin/villas/<int:villa_id>", "PUT", admin_villa_put),
        ("/api/admin/reviews", "GET", admin_reviews_get),
        ("/api/admin/reviews", "POST", admin_reviews_post),
        ("/api/admin/reviews/import", "POST", admin_reviews_import),
        ("/api/admin/reviews/<int:review_id>", "PUT", admin_review_put),
        ("/api/admin/reviews/<int:review_id>", "DELETE", admin_review_delete),
        ("/api/admin/users", "GET", admin_users_get),
        ("/api/admin/users", "POST", admin_users_post),
        ("/api/admin/users/<int:user_id>", "PUT", admin_user_put),
        ("/api/admin/users/<int:user_id>", "DELETE", admin_user_delete),
        ("/api/admin/owner-permissions", "GET", admin_owner_permissions_get),
        ("/api/admin/owner-permissions/<int:user_id>", "PUT", admin_owner_permissions_put),
        ("/api/admin/media", "GET", admin_media_get),
        ("/api/admin/media", "POST", admin_media_post),
        ("/api/admin/media/<int:media_id>", "PUT", admin_media_put),
        ("/api/admin/media/<int:media_id>", "DELETE", admin_media_delete),
        ("/api/admin/pricing/<int:villa_id>", "GET", admin_pricing_get),
        ("/api/admin/pricing/<int:villa_id>/base", "PATCH", admin_pricing_base),
        ("/api/admin/pricing/<int:villa_id>/discount", "PATCH", admin_pricing_discount),
        ("/api/admin/pricing/<int:villa_id>/deposit", "PATCH", admin_pricing_deposit),
        ("/api/admin/pricing/<int:villa_id>/room-tiers", "PATCH", admin_pricing_room_tiers),
        ("/api/admin/pricing/<int:villa_id>", "POST", admin_pricing_rule_create),
        ("/api/admin/pricing/rules/<int:rule_id>", "PUT", admin_pricing_rule_update),
        ("/api/admin/pricing/rules/<int:rule_id>", "DELETE", admin_pricing_rule_delete),
        ("/api/admin/ical", "GET", admin_ical_get),
        ("/api/admin/ical", "POST", admin_ical_post),
        ("/api/admin/ical/scheduler", "GET", admin_ical_scheduler_get),
        ("/api/admin/ical/scheduler", "PUT", admin_ical_scheduler_put),
        ("/api/admin/ical/scheduler/run", "POST", admin_ical_scheduler_run),
        ("/api/admin/ical/<int:feed_id>", "PUT", admin_ical_put),
        ("/api/admin/ical/<int:feed_id>/sync", "POST", admin_ical_sync),
        ("/api/admin/ical/<int:feed_id>", "DELETE", admin_ical_delete),
        ("/api/admin/marketing", "GET", admin_marketing_get),
        ("/api/admin/marketing/send", "POST", admin_marketing_send),
        ("/api/admin/marketing/email-template", "PUT", admin_marketing_template_put),
        ("/api/admin/bookings", "GET", admin_bookings_get),
        ("/api/admin/bookings/<int:booking_id>/discount", "PATCH", admin_booking_discount),
        ("/api/admin/bookings/<int:booking_id>/status", "PATCH", admin_booking_status),
        ("/api/admin/bookings/<int:booking_id>/refund", "POST", admin_booking_refund),
        ("/api/admin/audit", "GET", admin_audit_get),
        ("/api/admin/stats/summary", "GET", admin_stats_summary),
        ("/api/admin/stats/visits", "GET", admin_stats_visits),
        ("/api/admin/stats/availability", "GET", admin_stats_availability),
        ("/api/owner/villas", "GET", owner_villas_get),
        ("/api/owner/pricing/<int:villa_id>", "GET", owner_pricing_get),
        ("/api/owner/pricing/<int:villa_id>/base", "PATCH", owner_pricing_base),
        ("/api/owner/pricing/<int:villa_id>/deposit", "PATCH", owner_pricing_deposit),
        ("/api/owner/pricing/<int:villa_id>/discount", "PATCH", owner_pricing_discount),
        ("/api/owner/pricing/<int:villa_id>/room-tiers", "PATCH", owner_pricing_room_tiers),
        ("/api/owner/pricing/<int:villa_id>", "POST", owner_pricing_rule_create),
        ("/api/owner/pricing/rules/<int:rule_id>", "PUT", owner_pricing_rule_update),
        ("/api/owner/pricing/rules/<int:rule_id>", "DELETE", owner_pricing_rule_delete),
        ("/api/dashboard", "GET", api_dashboard),
    ]
    for path, method, handler in routes:
        endpoint = f"api_{method.lower()}_{path.strip('/').replace('/', '_').replace('<', '').replace('>', '').replace(':', '_')}_{handler.__name__}"
        app.add_url_rule(path, endpoint=endpoint, view_func=handler, methods=[method])

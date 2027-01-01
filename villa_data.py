"""Acceso a datos y helpers básicos de Villa Durmiente de Cordelia."""
import json
import os
import re
import sqlite3
from datetime import datetime, timedelta

DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "villa.db")

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 5000")
    return conn


def query(sql, params=()):
    conn = get_db()
    try:
        rows = [dict(r) for r in conn.execute(sql, params).fetchall()]
        # Confirmar la transacción: si la sentencia era DML (INSERT/UPDATE/DELETE)
        # cerrar sin commit la revertía silenciosamente.
        conn.commit()
        return rows
    finally:
        conn.close()


def query_one(sql, params=()):
    conn = get_db()
    try:
        row = conn.execute(sql, params).fetchone()
        result = dict(row) if row is not None else None
        conn.commit()
        return result
    finally:
        conn.close()


# ---------------------------------------------------------------- idioma

def get_language():
    import flask
    lang = flask.request.args.get("lang") or flask.request.cookies.get("vc_lang", "es")
    if lang not in ("es", "en"):
        lang = "es"
    flask.g.lang = lang
    return lang


def get_content():
    import flask
    cached = getattr(flask.g, "_vc_content", None) if flask.has_request_context() else None
    if cached is not None:
        return cached
    rows = query("SELECT key, value_es, value_en FROM content_blocks")
    data = {r["key"]: {"es": r["value_es"], "en": r["value_en"]} for r in rows}
    if flask.has_request_context():
        flask.g._vc_content = data
    return data


def get_content_api():
    """Formato original de /api/content: { key: { valueEs, valueEn } }."""
    rows = query("SELECT key, value_es, value_en FROM content_blocks")
    return {r["key"]: {"valueEs": r["value_es"], "valueEn": r["value_en"]} for r in rows}


_SEED_CONTENT_CACHE = None


def _seed_content():
    """Textos de content.json usados como respaldo si la DB aún no se migró."""
    global _SEED_CONTENT_CACHE
    if _SEED_CONTENT_CACHE is not None:
        return _SEED_CONTENT_CACHE
    data = {}
    try:
        import config
        with open(config.CONTENT_SEED_PATH, encoding="utf-8") as fh:
            for block in json.load(fh):
                key = block.get("key")
                if key:
                    data[key] = {
                        "es": block.get("valueEs", ""),
                        "en": block.get("valueEn", ""),
                        "group": block.get("group") or "",
                    }
    except Exception:
        data = {}
    _SEED_CONTENT_CACHE = data
    return data


def tr(key):
    c = get_content()
    entry = c.get(key)
    if entry is None:
        entry = _seed_content().get(key)
    if entry is None:
        return key
    value = entry.get(get_language())
    if value is None:
        value = entry.get("es")
    return value if value is not None else key


def translate(key):
    return tr(key)


# ---------------------------------------------------------------- tema y settings

def get_theme():
    row = query_one("SELECT * FROM theme_settings WHERE id = 1")
    if not row:
        return {
            "id": 1, "header": "#1B2E23", "footer": "#122018", "body": "#F4F1EA",
            "primary": "#1B2E23", "text": "#2C221E", "header_text": "#F4F1EA",
            "footer_text": "#F4F1EA", "surface": "#FAF9F6", "accent": "#8C6D53",
            "logoNegative": True, "logo_negative": 1,
        }
    return {
        "id": row.get("id", 1),
        "header": row.get("header"),
        "footer": row.get("footer"),
        "body": row.get("body"),
        "primary": row.get("primary"),
        "text": row.get("text"),
        "header_text": row.get("header_text"),
        "footer_text": row.get("footer_text"),
        "surface": row.get("surface"),
        "accent": row.get("accent"),
        "logoNegative": bool(row.get("logo_negative")),
    }


def get_site_settings():
    row = query_one("SELECT * FROM site_settings WHERE id = 1") or {}
    return {
        "id": row.get("id", 1),
        "email": row.get("email") or "",
        "phone": row.get("phone") or "",
        "addressEs": row.get("address_es") or "",
        "addressEn": row.get("address_en") or "",
        "latitude": row.get("latitude"),
        "longitude": row.get("longitude"),
        "mapsQuery": row.get("maps_query") or "",
        "airbnbUrl": row.get("airbnb_url") or "",
        "vrboUrl": row.get("vrbo_url") or "",
        "instagramUrl": row.get("instagram_url") or "",
        "facebookUrl": row.get("facebook_url") or "",
        "tiktokUrl": row.get("tiktok_url") or "",
        "escapadaruralUrl": row.get("escapadarural_url") or "",
        "whatsappUrl": row.get("whatsapp_url") or "",
    }


def get_public_payment_settings():
    import config
    row = query_one("SELECT * FROM payment_settings WHERE id = 1")
    key = (config.STRIPE_SECRET_KEY or "").strip()
    enabled = bool(row.get("enabled")) if row else False
    hold = row.get("hold_minutes", 30) if row else 30
    deposit = row.get("security_deposit_cents", 30000) if row else 30000
    try:
        deposit = int(deposit)
    except (TypeError, ValueError):
        deposit = 30000
    deposit = min(1000000, max(0, deposit))
    return {
        "enabled": enabled and bool(key),
        "securityDepositCents": deposit,
        "securityDepositMode": "cash",
    }


# ---------------------------------------------------------------- medios, amenities y villas

def _parse_variants(raw):
    if isinstance(raw, list):
        return raw
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, list) else []
    except (ValueError, TypeError):
        return []


def serialize_media(row, include_villa_id=False):
    item = {
        "id": row["id"],
        "filename": row["filename"],
        "url": row["url"],
        "mime": row["mime"],
        "width": row["width"],
        "height": row["height"],
        "variants": _parse_variants(row.get("variants")),
        "altEs": row.get("alt_es") or "",
        "altEn": row.get("alt_en") or "",
        "collection": row["collection"],
        "sortOrder": row.get("sort_order", 0),
    }
    if include_villa_id:
        item["villaId"] = row.get("villa_id")
    return item


def admin_map_media(row):
    return serialize_media(row, include_villa_id=True)


def get_admin_media(collection=None):
    if collection:
        rows = query(
            "SELECT * FROM media WHERE collection = ? ORDER BY sort_order, id",
            (collection,),
        )
    else:
        rows = query("SELECT * FROM media ORDER BY collection, sort_order, id")
    return [admin_map_media(r) for r in rows]


def get_amenities():
    rows = query("SELECT * FROM amenities ORDER BY sort_order, id")
    return [
        {"id": r["id"], "labelEs": r["label_es"], "labelEn": r["label_en"], "icon": r.get("icon") or ""}
        for r in rows
    ]


def get_villa_amenities(villa_id):
    rows = query(
        """SELECT a.id, a.label_es, a.label_en, a.icon
           FROM villa_amenities va JOIN amenities a ON a.id = va.amenity_id
           WHERE va.villa_id = ? ORDER BY va.sort_order, a.sort_order""",
        (villa_id,),
    )
    return [
        {"id": r["id"], "labelEs": r["label_es"], "labelEn": r["label_en"], "icon": r.get("icon") or ""}
        for r in rows
    ]


def get_media():
    rows = query("SELECT * FROM media ORDER BY collection, sort_order, id")
    return [serialize_media(r) for r in rows]


def get_media_by_collection(collection, villa_id=None):
    if villa_id is not None:
        rows = query(
            "SELECT * FROM media WHERE collection = ? AND villa_id = ? ORDER BY sort_order, id",
            (collection, villa_id),
        )
    else:
        rows = query(
            "SELECT * FROM media WHERE collection = ? ORDER BY sort_order, id",
            (collection,),
        )
    return [serialize_media(r) for r in rows]


def get_villa_media(villa_id):
    rows = query(
        "SELECT * FROM media WHERE collection = 'villa' AND villa_id = ? ORDER BY sort_order, id",
        (villa_id,),
    )
    return [serialize_media(r) for r in rows]


def serialize_villa(row):
    images = get_villa_media(row["id"])
    amenities = get_villa_amenities(row["id"])
    owner = None
    if row.get("owner_id"):
        owner_row = query_one(
            "SELECT id, name, email FROM users WHERE id = ?", (row["owner_id"],)
        )
        if owner_row:
            owner = {"id": owner_row["id"], "name": owner_row["name"], "email": owner_row["email"]}
    base = row.get("base_price_cents") or 0
    discount = row.get("web_discount_percent") or 0
    return {
        "id": row["id"],
        "slug": row["slug"],
        "name": row["name"],
        "descEs": row.get("desc_es") or "",
        "descEn": row.get("desc_en") or "",
        "maxGuests": row.get("max_guests"),
        "bedrooms": row.get("bedrooms"),
        "bathrooms": row.get("bathrooms"),
        "basePriceCents": base,
        "minNights": row.get("min_nights") if row.get("min_nights") is not None else 1,
        "depositPercent": row.get("deposit_percent") if row.get("deposit_percent") is not None else 20,
        "webDiscountPercent": discount,
        "roomPrices": {
            1: row.get("price_1_room_cents") if row.get("price_1_room_cents") is not None else 25000,
            2: row.get("price_2_rooms_cents") if row.get("price_2_rooms_cents") is not None else 30000,
            3: row.get("price_3_rooms_cents") if row.get("price_3_rooms_cents") is not None else 40000,
            4: base,
        },
        "roomMaxGuests": {
            1: row.get("max_guests_1_room") if row.get("max_guests_1_room") is not None else 3,
            2: row.get("max_guests_2_rooms") if row.get("max_guests_2_rooms") is not None else 6,
            3: row.get("max_guests_3_rooms") if row.get("max_guests_3_rooms") is not None else 9,
            4: row.get("max_guests") if row.get("max_guests") is not None else 12,
        },
        "active": bool(row.get("active")),
        "owner": owner,
        "images": images,
        "amenities": amenities,
    }


def get_villas():
    rows = query("SELECT * FROM villas WHERE active = 1 ORDER BY sort_order, id")
    return [serialize_villa(v) for v in rows]


def get_villa(villa_id):
    row = query_one("SELECT * FROM villas WHERE id = ?", (villa_id,))
    if not row:
        return None
    return serialize_villa(row)


# ---------------------------------------------------------------- ubicación

def get_location_groups():
    rows = query(
        """SELECT li.*, m.url AS media_url, m.alt_es AS media_alt_es, m.alt_en AS media_alt_en
           FROM location_items li
           LEFT JOIN media m ON m.id = li.media_id
           WHERE li.active = 1
           ORDER BY li.sort_order, li.id"""
    )
    out = {"places": [], "activities": [], "services": [], "destinations": [], "history": []}
    kind_map = {
        "place": "places",
        "activity": "activities",
        "service": "services",
        "destination": "destinations",
        "history": "history",
    }
    for r in rows:
        key = kind_map.get(r.get("kind"))
        if not key:
            continue
        out[key].append({
            "id": r["id"],
            "kind": r["kind"],
            "titleEs": r.get("title_es") or "",
            "titleEn": r.get("title_en") or "",
            "descEs": r.get("desc_es") or "",
            "descEn": r.get("desc_en") or "",
            "distance": r.get("distance") or "",
            "mapsUrl": r.get("maps_url") or "",
            "imageUrl": r.get("media_url") or "",
            "imageAltEs": r.get("media_alt_es") or "",
            "imageAltEn": r.get("media_alt_en") or "",
        })
    return out


# ---------------------------------------------------------------- reseñas

def _serialize_review(row, include_private=False):
    item = {
        "id": str(row["id"]),
        "source": row["source"],
        "author": row["author"],
        "authorLastName": row.get("author_last_name") or "",
        "rating": row["rating"],
        "text": row["text"],
        "lang": row["lang"],
        "date": row["date"],
        "published": bool(row["published"]),
    }
    if include_private:
        item["authorEmail"] = row.get("author_email") or ""
    return item


def get_reviews():
    rows = query(
        """SELECT id, source, author, author_last_name, author_email, rating, text, lang, date, published
           FROM reviews WHERE published = 1
           ORDER BY date DESC, id DESC"""
    )
    return [_serialize_review(r) for r in rows]


def get_all_reviews():
    rows = query(
        """SELECT id, source, author, author_last_name, author_email, rating, text, lang, date, published
           FROM reviews ORDER BY date DESC, id DESC"""
    )
    return [_serialize_review(r, include_private=True) for r in rows]


# ---------------------------------------------------------------- fechas

def parse_date(value):
    if not isinstance(value, str) or not DATE_RE.match(value):
        raise ValueError("Formato de fecha inválido (YYYY-MM-DD).")
    try:
        d = datetime.strptime(value, "%Y-%m-%d").date()
    except ValueError:
        raise ValueError("Fecha inválida.")
    if d.isoformat() != value:
        raise ValueError("Fecha inválida.")
    return d


def nights_between(check_in, check_out):
    start = parse_date(check_in)
    end = parse_date(check_out)
    if start >= end:
        raise ValueError("La salida debe ser posterior a la entrada.")
    nights = []
    cur = start
    while cur < end:
        nights.append(cur.isoformat())
        cur += timedelta(days=1)
        if len(nights) > 365:
            raise ValueError("La estancia no puede superar 365 noches.")
    return nights

# ---------------------------------------------------------------- reglas de precio

def get_rate_rules():
    return query("SELECT * FROM rate_rules ORDER BY villa_id, start_date, id")


# ---------------------------------------------------------------- helpers admin

def get_all_villas_admin():
    rows = query("SELECT * FROM villas ORDER BY sort_order, id")
    return [serialize_villa(r) for r in rows]


def user_row(row, permissions=None):
    if not row:
        return None
    if permissions is None:
        permissions = []
    return {
        "id": row["id"],
        "email": row["email"],
        "name": row["name"],
        "role": row["role"],
        "active": row["active"] == 1,
        "permissions": permissions if row["role"] == "owner" else [],
        "createdAt": row["created_at"],
    }


def content_admin_rows():
    rows = query(
        "SELECT key, value_es, value_en, group_name FROM content_blocks ORDER BY key"
    )
    by_key = {
        r["key"]: {
            "key": r["key"],
            "valueEs": r["value_es"],
            "valueEn": r["value_en"],
            "group": r["group_name"],
        }
        for r in rows
    }
    # Incluye claves nuevas del seed aún no persistidas en la DB para que sean
    # editables desde Admin > Textos sin requerir migración manual.
    for key, entry in _seed_content().items():
        if key not in by_key:
            by_key[key] = {
                "key": key,
                "valueEs": entry.get("es", ""),
                "valueEn": entry.get("en", ""),
                "group": entry.get("group", ""),
            }
    return [by_key[key] for key in sorted(by_key)]


def content_dictionary():
    rows = query("SELECT key, value_es, value_en FROM content_blocks")
    return {
        r["key"]: {"valueEs": r["value_es"], "valueEn": r["value_en"]} for r in rows
    }


def content_es_en(dictionary):
    return {
        "es": {k: v["valueEs"] for k, v in dictionary.items()},
        "en": {k: v["valueEn"] for k, v in dictionary.items()},
    }


def upsert_content_blocks(blocks):
    conn = get_db()
    try:
        for block in blocks:
            conn.execute(
                """INSERT INTO content_blocks (key, value_es, value_en, group_name)
                   VALUES (?, ?, ?, ?)
                   ON CONFLICT(key) DO UPDATE SET
                     value_es = COALESCE(NULLIF(excluded.value_es, ''), content_blocks.value_es),
                     value_en = COALESCE(NULLIF(excluded.value_en, ''), content_blocks.value_en),
                     group_name = excluded.group_name,
                     updated_at = datetime('now')""",
                (
                    block.get("key"),
                    block.get("valueEs", ""),
                    block.get("valueEn", ""),
                    block.get("group") or "",
                ),
            )
        conn.commit()
    finally:
        conn.close()


def reset_content_seed():
    """Restaura los textos exactamente al contenido de content.json."""
    import config
    with open(config.CONTENT_SEED_PATH, encoding="utf-8") as fh:
        seed = json.load(fh)
    conn = get_db()
    try:
        conn.execute("DELETE FROM content_blocks")
        for block in seed:
            conn.execute(
                """INSERT INTO content_blocks (key, value_es, value_en, group_name)
                   VALUES (?, ?, ?, ?)""",
                (
                    block.get("key"),
                    block.get("valueEs", ""),
                    block.get("valueEn", ""),
                    block.get("group") or "",
                ),
            )
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

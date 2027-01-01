"""Marketing: destinatarios que ya han reservado, promociones y códigos.

La tabla `marketing_promotions` guarda una fila por destinatario y envío. Cada
fila enviada tiene un código promocional de un solo uso asignado al correo del
destinatario. La tabla `marketing_email_templates` guarda el texto editable del
correo por idioma. El esquema se crea/actualiza de forma idempotente.
"""
import json
import re
import secrets

from common import HttpError, add_error, check_string, validation_error
from villa_data import get_db, query

_SCHEMA_READY = set()
MAX_RECIPIENTS = 500
HISTORY_LIMIT = 200

PROMO_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

EDITABLE_FIELDS = {
    "subject": 200,
    "kicker": 120,
    "preheader": 300,
    "title": 160,
    "greeting": 160,
    "greeting_anonymous": 160,
    "intro": 2000,
    "discount_label": 120,
    "discount_caption": 250,
    "conditions": 2000,
    "code_label": 120,
    "code_instructions": 800,
    "contact_intro": 300,
    "signoff": 120,
    "team": 200,
}

BOOKING_COLUMNS = {
    "base_subtotal_cents": "INTEGER",
    "web_discount_percent": "INTEGER NOT NULL DEFAULT 0",
    "web_discount_cents": "INTEGER NOT NULL DEFAULT 0",
    "promo_code": "TEXT",
    "promo_discount_type": "TEXT",
    "promo_discount_value": "INTEGER NOT NULL DEFAULT 0",
    "promo_discount_cents": "INTEGER NOT NULL DEFAULT 0",
}

PROMOTION_COLUMNS = {
    "promo_code": "TEXT",
    "used_at": "TEXT",
    "used_booking_id": "INTEGER",
}


def _column_names(conn, table):
    return {row["name"] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()}


def _ensure_booking_columns(conn):
    existing = _column_names(conn, "bookings")
    if not existing:
        return
    for name, ddl in BOOKING_COLUMNS.items():
        if name not in existing:
            conn.execute(f"ALTER TABLE bookings ADD COLUMN {name} {ddl}")


def ensure_schema():
    import villa_data

    key = villa_data.DB_PATH
    if key in _SCHEMA_READY:
        return
    conn = get_db()
    try:
        conn.execute(
            """CREATE TABLE IF NOT EXISTS marketing_promotions (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 batch_id TEXT NOT NULL,
                 email TEXT NOT NULL,
                 name TEXT NOT NULL DEFAULT '',
                 source TEXT NOT NULL DEFAULT 'manual'
                   CHECK (source IN ('booking', 'manual')),
                 discount_type TEXT NOT NULL
                   CHECK (discount_type IN ('percent', 'euros')),
                 discount_value INTEGER NOT NULL CHECK (discount_value > 0),
                 status TEXT NOT NULL DEFAULT 'sent'
                   CHECK (status IN ('sent', 'failed')),
                 error TEXT,
                 sent_at TEXT NOT NULL DEFAULT (datetime('now')),
                 created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
                 created_at TEXT NOT NULL DEFAULT (datetime('now')),
                 promo_code TEXT,
                 used_at TEXT,
                 used_booking_id INTEGER
               )"""
        )
        existing_promos = _column_names(conn, "marketing_promotions")
        for name, ddl in PROMOTION_COLUMNS.items():
            if name not in existing_promos:
                conn.execute(
                    f"ALTER TABLE marketing_promotions ADD COLUMN {name} {ddl}"
                )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_marketing_promotions_email "
            "ON marketing_promotions(email)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_marketing_promotions_created "
            "ON marketing_promotions(created_at)"
        )
        conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_marketing_promotions_code "
            "ON marketing_promotions(promo_code) "
            "WHERE promo_code IS NOT NULL"
        )
        conn.execute(
            """CREATE TABLE IF NOT EXISTS marketing_email_templates (
                 lang TEXT PRIMARY KEY CHECK (lang IN ('es', 'en')),
                 data_json TEXT NOT NULL,
                 updated_at TEXT NOT NULL DEFAULT (datetime('now')),
                 updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL
               )"""
        )
        _ensure_booking_columns(conn)
        conn.commit()
    finally:
        conn.close()
    _SCHEMA_READY.add(key)


def discount_label(discount_type, discount_value):
    value = int(discount_value or 0)
    if discount_type == "euros":
        if value % 100 == 0:
            return f"{value // 100} €"
        return f"{value / 100:.2f}".replace(".", ",").rstrip("0").rstrip(",") + " €"
    return f"{value}%"


def normalize_code(code):
    return re.sub(r"\s+", "", str(code or "")).strip().upper()


def generate_codes(count):
    """Genera `count` códigos únicos con formato VD-XXXX-XXXX."""
    ensure_schema()
    conn = get_db()
    try:
        used = {
            (row["promo_code"] or "").upper()
            for row in conn.execute(
                "SELECT promo_code FROM marketing_promotions "
                "WHERE promo_code IS NOT NULL"
            ).fetchall()
        }
    finally:
        conn.close()

    codes = []
    while len(codes) < count:
        block1 = "".join(secrets.choice(PROMO_CODE_ALPHABET) for _ in range(4))
        block2 = "".join(secrets.choice(PROMO_CODE_ALPHABET) for _ in range(4))
        code = f"VD-{block1}-{block2}"
        if code in used or code in codes:
            continue
        codes.append(code)
    return codes


def serialize_promotion(row):
    return {
        "id": row["id"],
        "batchId": row.get("batch_id"),
        "email": row.get("email") or "",
        "name": row.get("name") or "",
        "source": row.get("source") or "manual",
        "discountType": row.get("discount_type") or "percent",
        "discountValue": int(row.get("discount_value") or 0),
        "discountLabel": discount_label(
            row.get("discount_type"), row.get("discount_value")
        ),
        "status": row.get("status") or "sent",
        "error": row.get("error") or None,
        "sentAt": row.get("sent_at"),
        "createdAt": row.get("created_at"),
        "promoCode": row.get("promo_code") or None,
        "usedAt": row.get("used_at") or None,
        "usedBookingId": row.get("used_booking_id"),
        "codeUsed": bool(row.get("used_at")),
    }


def list_guests():
    """Personas que ya han reservado, agrupadas por email (sin duplicados)."""
    ensure_schema()
    bookings = query(
        """SELECT guest_name, guest_email, check_in, check_out, status
           FROM bookings
           WHERE TRIM(COALESCE(guest_email, '')) <> ''
           ORDER BY check_in DESC, id DESC"""
    )
    promo_rows = query(
        """SELECT LOWER(TRIM(email)) AS email_key,
                  COUNT(*) AS total,
                  MAX(sent_at) AS last_sent
           FROM marketing_promotions
           WHERE status = 'sent'
           GROUP BY LOWER(TRIM(email))"""
    )
    promos = {r["email_key"]: r for r in promo_rows}

    guests = {}
    for row in bookings:
        email = (row.get("guest_email") or "").strip()
        if not email:
            continue
        key = email.lower()
        if key not in guests:
            name = (row.get("guest_name") or "").strip()
            promo = promos.get(key)
            guests[key] = {
                "email": email,
                "name": name,
                "bookingsCount": 0,
                "lastCheckIn": row.get("check_in"),
                "lastCheckOut": row.get("check_out"),
                "lastStatus": row.get("status"),
                "lastPromotedAt": promo["last_sent"] if promo else None,
                "promotionsCount": int(promo["total"]) if promo else 0,
            }
        guests[key]["bookingsCount"] += 1

    return sorted(
        guests.values(),
        key=lambda g: (g.get("lastCheckIn") or "", g.get("name") or ""),
        reverse=True,
    )


def list_promotions(limit=HISTORY_LIMIT):
    ensure_schema()
    rows = query(
        """SELECT * FROM marketing_promotions
           ORDER BY id DESC LIMIT ?""",
        (int(limit),),
    )
    return [serialize_promotion(r) for r in rows]


def get_marketing_data():
    guests = list_guests()
    promotions = list_promotions()
    sent_count = sum(1 for p in promotions if p.get("status") == "sent")
    return {
        "guests": guests,
        "promotions": promotions,
        "stats": {
            "guestCount": len(guests),
            "promotionCount": len(promotions),
            "sentCount": sent_count,
        },
    }


def record_promotions(
    batch_id, recipients, discount_type, discount_value, results, created_by=None
):
    """Inserta una fila por destinatario con resultado y código."""
    ensure_schema()
    by_email = {}
    for result in results or []:
        email = (result.get("email") or "").strip().lower()
        if email:
            by_email[email] = result

    inserted_ids = []
    conn = get_db()
    try:
        for recipient in recipients:
            email = (recipient.get("email") or "").strip()
            result = by_email.get(email.lower(), {})
            ok = bool(result.get("ok"))
            error = None if ok else (result.get("error") or "No se pudo enviar el correo.")
            promo_code = normalize_code(recipient.get("promoCode")) or None
            cur = conn.execute(
                """INSERT INTO marketing_promotions
                   (batch_id, email, name, source, discount_type, discount_value,
                    status, error, created_by, promo_code)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    batch_id,
                    email,
                    (recipient.get("name") or "").strip(),
                    recipient.get("source") or "manual",
                    discount_type,
                    int(discount_value),
                    "sent" if ok else "failed",
                    str(error)[:500] if error else None,
                    created_by,
                    promo_code,
                ),
            )
            inserted_ids.append(cur.lastrowid)
        conn.commit()
        rows = []
        for row_id in inserted_ids:
            row = conn.execute(
                "SELECT * FROM marketing_promotions WHERE id = ?", (row_id,)
            ).fetchone()
            if row is not None:
                rows.append(dict(row))
    finally:
        conn.close()
    return [serialize_promotion(r) for r in rows]


# ---------------------------------------------------------------- códigos

def lookup_promo_code(conn, code, email):
    """Valida un código para un email y devuelve la fila de promoción.

    Lanza HttpError con códigos específicos para que la web pueda mostrar un
    mensaje claro (no válido, usado o asignado a otro correo).
    """
    normalized = normalize_code(code)
    if not normalized:
        return None
    email_norm = (email or "").strip().lower()
    if not email_norm:
        raise HttpError(
            400,
            "Indica tu correo electrónico para aplicar el código promocional.",
            "promo_email_required",
        )
    row = conn.execute(
        """SELECT * FROM marketing_promotions
           WHERE UPPER(TRIM(COALESCE(promo_code, ''))) = ?
           ORDER BY id DESC LIMIT 1""",
        (normalized,),
    ).fetchone()
    if row is None:
        raise HttpError(
            400, "El código promocional no es válido.", "promo_code_invalid"
        )
    promo = dict(row)
    if promo.get("status") != "sent":
        raise HttpError(
            400, "El código promocional no es válido.", "promo_code_invalid"
        )
    if (promo.get("email") or "").strip().lower() != email_norm:
        raise HttpError(
            400,
            "Este código promocional está asignado a otro correo electrónico.",
            "promo_code_email_mismatch",
        )
    if promo.get("used_at"):
        raise HttpError(
            409, "Este código promocional ya se ha utilizado.", "promo_code_used"
        )
    return promo


def consume_promo_code(conn, code, email, booking_id):
    """Marca el código como usado dentro de la transacción de la reserva."""
    promo = lookup_promo_code(conn, code, email)
    if promo is None:
        return None
    cur = conn.execute(
        """UPDATE marketing_promotions
           SET used_at = datetime('now'), used_booking_id = ?
           WHERE id = ?
             AND used_at IS NULL
             AND status = 'sent'
             AND LOWER(TRIM(email)) = LOWER(TRIM(?))""",
        (booking_id, promo["id"], email),
    )
    if cur.rowcount != 1:
        raise HttpError(
            409, "Este código promocional ya se ha utilizado.", "promo_code_used"
        )
    return promo


def release_promo_code(conn, booking_id):
    """Libera el código asociado a una reserva eliminada/no completada."""
    if conn is None:
        return
    try:
        conn.execute(
            """UPDATE marketing_promotions
               SET used_at = NULL, used_booking_id = NULL
               WHERE used_booking_id = ?""",
            (booking_id,),
        )
    except Exception:
        pass


# ---------------------------------------------------------------- plantillas email

def default_email_template(lang):
    import mailer

    lang = "en" if lang == "en" else "es"
    return dict(mailer.PROMO_TEXT[lang])


def validate_email_template(data):
    if not isinstance(data, dict):
        data = {}
    details = []
    template = {}
    for field, max_len in EDITABLE_FIELDS.items():
        value = check_string(
            details, data, field, min_len=1, max_len=max_len, trim=True
        )
        template[field] = value or ""
    if details:
        validation_error(details)
    return template


def get_email_template(lang):
    ensure_schema()
    lang = "en" if lang == "en" else "es"
    template = default_email_template(lang)
    row = query(
        "SELECT data_json FROM marketing_email_templates WHERE lang = ?", (lang,)
    )
    if row:
        try:
            stored = json.loads(row[0]["data_json"] or "{}")
            if isinstance(stored, dict):
                for field in EDITABLE_FIELDS:
                    value = stored.get(field)
                    if isinstance(value, str) and value:
                        template[field] = value
        except Exception:
            pass
    return template


def get_email_templates():
    return {"es": get_email_template("es"), "en": get_email_template("en")}


def save_email_template(lang, data, user_id=None):
    lang = "en" if lang == "en" else "es"
    current = get_email_template(lang)
    merged = dict(current)
    if isinstance(data, dict):
        for field in EDITABLE_FIELDS:
            if field in data:
                merged[field] = data.get(field)
    template = validate_email_template(merged)
    ensure_schema()
    conn = get_db()
    try:
        conn.execute(
            """INSERT INTO marketing_email_templates
                 (lang, data_json, updated_by, updated_at)
               VALUES (?, ?, ?, datetime('now'))
               ON CONFLICT(lang) DO UPDATE SET
                 data_json = excluded.data_json,
                 updated_by = excluded.updated_by,
                 updated_at = datetime('now')""",
            (
                lang,
                json.dumps(template, ensure_ascii=False),
                user_id,
            ),
        )
        conn.commit()
    finally:
        conn.close()
    return template

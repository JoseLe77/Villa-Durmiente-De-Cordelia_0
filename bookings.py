"""Gestión de reservas: creación, consulta, estados, descuentos y reembolsos."""
import re
from datetime import datetime, timedelta, timezone

import config
from common import (
    HttpError, audit, validation_error, add_error, check_string, check_int,
    is_int, DATE_RE, EMAIL_RE,
)
from pricing import quote
from villa_data import get_db, query, query_one

PHONE_RE = re.compile(r"^[0-9+()\-\s.]+$")


def validate_public_booking(data):
    """Valida y normaliza la entrada de la reserva pública."""
    if not isinstance(data, dict):
        data = {}
    details = []
    villa_id = check_int(details, data, "villaId", positive=True)
    first_name = check_string(details, data, "guestFirstName", 1, 120, trim=True)
    last_name = check_string(details, data, "guestLastName", 1, 120, trim=True)
    email = check_string(details, data, "guestEmail", 1, 254, trim=True)
    if email and not EMAIL_RE.match(email):
        add_error(details, "guestEmail", "Invalid email")
    phone = check_string(details, data, "guestPhone", 5, 50, trim=True)
    if phone and not PHONE_RE.match(phone):
        add_error(details, "guestPhone", "Invalid phone")
    guests = check_int(details, data, "guests", min_value=1)
    adults = check_int(details, data, "adults", min_value=1)
    children = check_int(details, data, "children", min_value=0)
    rooms = check_int(details, data, "rooms", min_value=1, max_value=4)
    check_in = check_string(details, data, "checkIn", 10, 10, trim=True)
    if check_in and not DATE_RE.match(check_in):
        add_error(details, "checkIn", "Invalid date")
    check_out = check_string(details, data, "checkOut", 10, 10, trim=True)
    if check_out and not DATE_RE.match(check_out):
        add_error(details, "checkOut", "Invalid date")
    notes = check_string(details, data, "notes", max_len=2000, trim=True,
                         required=False, default="")
    if notes is None:
        notes = ""
    promo_code = check_string(details, data, "promoCode", max_len=60, trim=True,
                              required=False, default="")
    if promo_code is None:
        promo_code = ""
    if (is_int(guests) and is_int(adults) and is_int(children)
            and adults + children != guests):
        add_error(details, "guests", "Guests must equal adults + children")
    if details:
        validation_error(details)
    return {
        "villaId": villa_id,
        "guestFirstName": first_name,
        "guestLastName": last_name,
        "guestEmail": email.lower(),
        "guestPhone": phone,
        "guests": guests,
        "adults": adults,
        "children": children,
        "rooms": rooms,
        "checkIn": check_in,
        "checkOut": check_out,
        "notes": notes,
        "promoCode": promo_code,
    }


def _delete_unpaid_booking(booking_id):
    conn = get_db()
    try:
        try:
            conn.execute(
                """UPDATE marketing_promotions
                   SET used_at = NULL, used_booking_id = NULL
                   WHERE used_booking_id = ?""",
                (booking_id,),
            )
        except Exception:
            pass
        conn.execute("DELETE FROM bookings WHERE id = ? AND payment_status = 'unpaid'", (booking_id,))
        conn.commit()
    finally:
        conn.close()


def create_booking(data):
    """Crea una reserva a partir de un dict validado (ruta pública)."""
    data = validate_public_booking(data)
    from payments import (
        create_deposit_checkout, expire_stale_checkouts, get_payment_settings,
        get_stripe_runtime_status,
    )
    expire_stale_checkouts()
    payment_settings = get_payment_settings()
    payment_enabled = bool(
        payment_settings["enabled"] and get_stripe_runtime_status()["configured"]
    )
    hold_minutes = payment_settings["holdMinutes"]
    hold_expires_at = None
    if payment_enabled:
        hold_expires_at = (
            datetime.now(timezone.utc) + timedelta(minutes=hold_minutes)
        ).strftime("%Y-%m-%d %H:%M:%S")

    import marketing

    marketing.ensure_schema()
    conn = get_db()
    try:
        # Bloquea escrituras para que dos reservas simultáneas no pasen ambas
        # la comprobación de disponibilidad.
        conn.execute("BEGIN IMMEDIATE")
        villa_id = data["villaId"]
        check_in = data["checkIn"]
        check_out = data["checkOut"]
        guests = data["guests"]
        rooms = data["rooms"]
        promo_code = (data.get("promoCode") or "").strip()
        result = quote(
            villa_id, check_in, check_out, guests, rooms, conn=conn,
            promo_code=promo_code or None,
            guest_email=data["guestEmail"] if promo_code else None,
        )
        if not result["available"]:
            raise HttpError(409, "Las fechas ya no están disponibles.", "not_available")
        if result["nights"] < result["minNights"]:
            raise HttpError(
                400,
                f"La estancia mínima es de {result['minNights']} noches.",
                "min_nights",
                {"minNights": result["minNights"]},
            )
        guest_name = f"{data['guestFirstName']} {data['guestLastName']}".strip()
        cur = conn.execute(
            """INSERT INTO bookings
               (villa_id, guest_name, guest_first_name, guest_last_name, guest_email,
                guest_phone, guests, adults, children, rooms, check_in, check_out,
                nights, total_cents, deposit_cents, subtotal_cents, discount_type,
                discount_value, discount_cents, status, source, notes, payment_status,
                hold_expires_at, base_subtotal_cents, web_discount_percent,
                web_discount_cents, promo_code, promo_discount_type,
                promo_discount_value, promo_discount_cents)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                       'none', 0, 0, 'pending', 'direct', ?, 'unpaid', ?,
                       ?, ?, ?, ?, ?, ?, ?)""",
            (
                villa_id, guest_name, data["guestFirstName"], data["guestLastName"],
                data["guestEmail"], data["guestPhone"], guests,
                data["adults"], data["children"], rooms, check_in, check_out,
                result["nights"], result["totalCents"], result["depositCents"],
                result["totalCents"], data["notes"], hold_expires_at,
                result.get("baseSubtotalCents"), result.get("webDiscountPercent", 0),
                result.get("webDiscountCents", 0), result.get("promoCode"),
                result.get("promoDiscountType"),
                result.get("promoDiscountValue") or 0,
                result.get("promoDiscountCents") or 0,
            ),
        )
        booking_id = cur.lastrowid
        if result.get("promoCode"):
            marketing.consume_promo_code(
                conn, result["promoCode"], data["guestEmail"], booking_id
            )
        conn.commit()
        row = dict(conn.execute("SELECT * FROM bookings WHERE id = ?", (booking_id,)).fetchone())
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    checkout_url = None
    if payment_enabled:
        try:
            checkout_url = create_deposit_checkout(row, hold_minutes)
        except HttpError as exc:
            _delete_unpaid_booking(booking_id)
            if exc.code in ("stripe_not_configured",):
                raise
            raise HttpError(
                502,
                "No se pudo iniciar el pago. Inténtalo de nuevo más tarde.",
                "payment_error",
            )
        except Exception:
            _delete_unpaid_booking(booking_id)
            raise HttpError(
                502,
                "No se pudo iniciar el pago. Inténtalo de nuevo más tarde.",
                "payment_error",
            )
    row["checkoutUrl"] = checkout_url
    return row


def get_bookings(villa_id=None, status=None, user_id=None):
    sql = "SELECT * FROM bookings"
    conds = []
    params = []
    if villa_id is not None:
        conds.append("villa_id = ?")
        params.append(villa_id)
    if status is not None:
        conds.append("status = ?")
        params.append(status)
    if user_id is not None:
        conds.append("user_id = ?")
        params.append(user_id)
    if conds:
        sql += " WHERE " + " AND ".join(conds)
    sql += " ORDER BY check_in DESC, id DESC"
    return query(sql, params)


def get_booking(booking_id):
    return query_one("SELECT * FROM bookings WHERE id = ?", (booking_id,))


def is_airbnb_booking(row):
    """Devuelve True si la reserva procede de Airbnb (directa o vía iCal)."""
    if not row:
        return False
    source = str(row.get("source") or "").strip().lower()
    if source == "airbnb":
        return True
    for key in ("notes", "ical_uid", "guest_name"):
        if "airbnb" in str(row.get(key) or "").lower():
            return True
    feed_id = row.get("ical_feed_id")
    if feed_id:
        try:
            feed = query_one("SELECT platform FROM ical_feeds WHERE id = ?", (feed_id,))
            if feed and "airbnb" in str(feed.get("platform") or "").lower():
                return True
        except Exception:
            pass
    return False


def serialize_booking_admin(row):
    subtotal = row.get("subtotal_cents")
    if subtotal is None:
        subtotal = (row.get("total_cents") or 0) + (row.get("discount_cents") or 0)
    return {
        "id": row["id"],
        "villaId": row["villa_id"],
        "guestName": row["guest_name"],
        "guestFirstName": row.get("guest_first_name") if row.get("guest_first_name") is not None else "",
        "guestLastName": row.get("guest_last_name") if row.get("guest_last_name") is not None else "",
        "guestEmail": row["guest_email"],
        "guestPhone": row.get("guest_phone") if row.get("guest_phone") is not None else "",
        "guests": row["guests"],
        "adults": row["adults"],
        "children": row["children"],
        "rooms": row["rooms"],
        "checkIn": row["check_in"],
        "checkOut": row["check_out"],
        "nights": row["nights"],
        "totalCents": row["total_cents"],
        "subtotalCents": subtotal,
        "discountType": row.get("discount_type") if row.get("discount_type") is not None else "none",
        "discountValue": row.get("discount_value") if row.get("discount_value") is not None else 0,
        "discountCents": row.get("discount_cents") if row.get("discount_cents") is not None else 0,
        "discountReason": row.get("discount_reason") if row.get("discount_reason") is not None else "",
        "discountAppliedBy": row.get("discount_applied_by"),
        "discountAppliedAt": row.get("discount_applied_at"),
        "baseSubtotalCents": row.get("base_subtotal_cents"),
        "webDiscountPercent": row.get("web_discount_percent") or 0,
        "webDiscountCents": row.get("web_discount_cents") or 0,
        "promoCode": row.get("promo_code") or None,
        "promoDiscountType": row.get("promo_discount_type") or None,
        "promoDiscountValue": row.get("promo_discount_value") or 0,
        "promoDiscountCents": row.get("promo_discount_cents") or 0,
        "depositCents": row.get("deposit_cents"),
        "status": row["status"],
        "source": row["source"],
        "isAirbnb": is_airbnb_booking(row),
        "paymentStatus": row["payment_status"],
        "paidAt": row.get("paid_at"),
        "holdExpiresAt": row.get("hold_expires_at"),
        "googleEventId": row.get("google_event_id"),
        "googleSyncStatus": row.get("google_sync_status"),
        "googleSyncError": row.get("google_sync_error"),
        "createdAt": row["created_at"],
    }


def validate_booking_discount(data):
    details = []
    dtype = data.get("type")
    if dtype not in ("percentage", "fixed", "none"):
        add_error(details, "type", "Invalid discriminator value. Expected 'percentage' | 'fixed' | 'none'")
        validation_error(details)
    reason = check_string(details, data, "reason", 1, 500, trim=True)
    value = None
    value_cents = None
    if dtype == "percentage":
        value = check_int(details, data, "value", 1, 100)
    elif dtype == "fixed":
        value_cents = check_int(details, data, "valueCents", positive=True)
    if details:
        validation_error(details)
    return {"type": dtype, "value": value, "valueCents": value_cents, "reason": reason}


def _js_round(value):
    import math
    return int(math.floor(value + 0.5))


def calculate_booking_discount(subtotal_cents, discount_type, discount_value, deposit_percent):
    if not is_int(subtotal_cents) or subtotal_cents < 0:
        raise HttpError(400, "El subtotal de la reserva no es válido.", "invalid_discount")
    if not is_int(discount_value) or discount_value < 0:
        raise HttpError(400, "El valor del descuento no es válido.", "invalid_discount")
    discount_cents = 0
    if discount_type == "percentage":
        discount_cents = _js_round((subtotal_cents * discount_value) / 100)
    elif discount_type == "fixed":
        discount_cents = min(discount_value, subtotal_cents)
    total_cents = subtotal_cents - discount_cents
    safe_deposit = deposit_percent if isinstance(deposit_percent, (int, float)) and deposit_percent == deposit_percent else 20
    clamped = min(100, max(0, safe_deposit))
    return {
        "subtotalCents": subtotal_cents,
        "discountCents": discount_cents,
        "totalCents": total_cents,
        "depositCents": _js_round((total_cents * clamped) / 100),
    }


def apply_booking_discount(booking_id, user_id, input_data):
    reason = (input_data.get("reason") or "").strip()
    if not reason:
        raise HttpError(400, "El motivo del descuento es obligatorio.", "validation_error")
    if len(reason) > 500:
        raise HttpError(400, "El motivo no puede superar 500 caracteres.", "invalid_discount")

    discount_type = input_data["type"]
    discount_value = 0
    if discount_type == "percentage":
        value = input_data.get("value")
        if not is_int(value) or value < 1 or value > 100:
            raise HttpError(400, "El porcentaje debe ser un entero entre 1 y 100.", "invalid_discount")
        discount_value = int(value)
    elif discount_type == "fixed":
        value_cents = input_data.get("valueCents")
        if not is_int(value_cents) or value_cents <= 0:
            raise HttpError(400, "El descuento en euros debe ser mayor que cero.", "invalid_discount")
        discount_value = int(value_cents)
    else:
        discount_type = "none"

    conn = get_db()
    try:
        before = conn.execute("SELECT * FROM bookings WHERE id = ?", (booking_id,)).fetchone()
        if not before:
            raise HttpError(404, "Reserva no encontrada.", "booking_not_found")
        before = dict(before)
        if before["source"] != "direct":
            raise HttpError(
                400,
                "Los descuentos sólo pueden aplicarse a reservas web directas.",
                "invalid_booking_source",
            )
        if before["status"] not in ("pending", "confirmed"):
            raise HttpError(
                409,
                "La reserva no admite cambios de descuento en su estado actual.",
                "invalid_booking_status",
            )
        if before["payment_status"] in ("paid", "refunded"):
            raise HttpError(
                409,
                "No se puede modificar el descuento de una reserva pagada o reembolsada.",
                "payment_already_paid",
            )
        if before["payment_status"] not in ("unpaid", "failed", "expired"):
            raise HttpError(
                409,
                "El estado de pago no permite modificar el descuento.",
                "invalid_booking_status",
            )
        active_checkout = conn.execute(
            """SELECT id FROM payments
               WHERE booking_id = ? AND kind = 'deposit' AND status = 'created' LIMIT 1""",
            (booking_id,),
        ).fetchone()
        if active_checkout:
            raise HttpError(
                409,
                "Hay un checkout de pago activo. No se puede modificar el descuento.",
                "checkout_session_active",
            )
        paid_payment = conn.execute(
            """SELECT id FROM payments
               WHERE booking_id = ? AND kind = 'deposit' AND status = 'paid' LIMIT 1""",
            (booking_id,),
        ).fetchone()
        if paid_payment:
            raise HttpError(
                409,
                "No se puede modificar el descuento de una reserva pagada.",
                "payment_already_paid",
            )
        villa = conn.execute(
            "SELECT deposit_percent FROM villas WHERE id = ?", (before["villa_id"],)
        ).fetchone()
        deposit_percent = villa["deposit_percent"] if villa and villa["deposit_percent"] is not None else 20
        current_discount = before.get("discount_cents") or 0
        subtotal = before.get("subtotal_cents")
        if subtotal is None:
            subtotal = (before.get("total_cents") or 0) + current_discount
        amounts = calculate_booking_discount(subtotal, discount_type, discount_value, deposit_percent)
        if amounts["discountCents"] <= 0 and discount_type != "none":
            raise HttpError(400, "El descuento aplicado debe ser mayor que cero.", "invalid_discount")
        conn.execute(
            """UPDATE bookings SET
                 subtotal_cents = ?, discount_type = ?, discount_value = ?, discount_cents = ?,
                 discount_reason = ?, discount_applied_by = ?,
                 discount_applied_at = datetime('now'), total_cents = ?, deposit_cents = ?,
                 updated_at = datetime('now')
               WHERE id = ?""",
            (
                amounts["subtotalCents"], discount_type, discount_value,
                amounts["discountCents"], reason, user_id, amounts["totalCents"],
                amounts["depositCents"], booking_id,
            ),
        )
        conn.commit()
        after = dict(conn.execute("SELECT * FROM bookings WHERE id = ?", (booking_id,)).fetchone())
        action = "remove_discount" if discount_type == "none" else "apply_discount"
        audit(user_id, action, "booking", booking_id, before, after)
        return {
            "id": booking_id,
            "subtotalCents": amounts["subtotalCents"],
            "discountType": discount_type,
            "discountValue": discount_value,
            "discountReason": reason,
            "discountCents": amounts["discountCents"],
            "discountAppliedBy": user_id,
            "discountAppliedAt": after["discount_applied_at"],
            "totalCents": amounts["totalCents"],
            "depositCents": amounts["depositCents"],
            "status": after["status"],
            "paymentStatus": after["payment_status"],
        }
    finally:
        conn.close()


def set_booking_status(booking_id, status, user_id, before=None):
    if before is None:
        before = get_booking(booking_id)
    if is_airbnb_booking(before):
        raise HttpError(
            409,
            "Las reservas de Airbnb no permiten cambiar el estado manualmente.",
            "airbnb_booking_locked",
        )
    conn = get_db()
    try:
        conn.execute(
            "UPDATE bookings SET status = ?, updated_at = datetime('now') WHERE id = ?",
            (status, booking_id),
        )
        conn.commit()
    finally:
        conn.close()
    if status == "cancelled" and before.get("google_event_id"):
        from google_sync import enqueue_google_sync, kick_google_sync
        enqueue_google_sync(booking_id, "delete")
        kick_google_sync()
    audit(user_id, "update", "booking", booking_id, before, {"status": status})
    after = get_booking(booking_id)
    return {"id": after["id"], "status": after["status"]}


def apply_discount(booking_id, user_id, discount_type, discount_value, reason):
    return apply_booking_discount(
        booking_id, user_id, {"type": discount_type, "value": discount_value, "reason": reason}
    )


def refund_booking(booking_id, user_id=None):
    from payments import refund_booking_deposit
    return refund_booking_deposit(booking_id, user_id)

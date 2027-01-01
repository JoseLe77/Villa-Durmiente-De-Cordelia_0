"""Ajustes de pago, Stripe (checkout y webhook) y reembolsos."""
import time

import config
from common import HttpError, audit
from villa_data import get_db, query_one

DEFAULT_SETTINGS = {
    "enabled": False,
    "provider": "stripe",
    "holdMinutes": 30,
    "autoConfirm": True,
    "securityDepositCents": 30000,
    "securityDepositMode": "cash",
}


def clamp_integer(value, minimum, maximum, fallback):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return fallback
    if number != number:  # NaN
        return fallback
    number = int(round(number))
    return min(maximum, max(minimum, number))


def get_payment_settings():
    row = query_one("SELECT * FROM payment_settings WHERE id = 1")
    if not row:
        return dict(DEFAULT_SETTINGS)
    return {
        "enabled": bool(row.get("enabled")),
        "provider": "stripe",
        "holdMinutes": clamp_integer(row.get("hold_minutes"), 30, 1440, 30),
        "autoConfirm": bool(row.get("auto_confirm")),
        "securityDepositCents": clamp_integer(row.get("security_deposit_cents"), 0, 1000000, 30000),
        "securityDepositMode": "cash",
    }


def get_stripe_runtime_status():
    key = (config.STRIPE_SECRET_KEY or "").strip()
    return {
        "configured": bool(key),
        "mode": "live" if key.startswith("sk_live_") else ("test" if key else "unconfigured"),
        "webhookConfigured": bool((config.STRIPE_WEBHOOK_SECRET or "").strip()),
    }


def get_admin_payment_settings():
    data = get_payment_settings()
    data["stripe"] = get_stripe_runtime_status()
    return data


def get_public_payment_settings():
    settings = get_payment_settings()
    return {
        "enabled": settings["enabled"] and get_stripe_runtime_status()["configured"],
        "securityDepositCents": settings["securityDepositCents"],
        "securityDepositMode": settings["securityDepositMode"],
    }


def update_payment_settings(input_data):
    if input_data.get("enabled") and not get_stripe_runtime_status()["configured"]:
        raise HttpError(
            400,
            "Stripe no está configurado. Añade STRIPE_SECRET_KEY antes de activar el cobro online.",
            "stripe_not_configured",
        )
    conn = get_db()
    try:
        conn.execute(
            """UPDATE payment_settings SET
                 enabled = ?, provider = 'stripe', hold_minutes = ?, auto_confirm = ?,
                 security_deposit_cents = ?, security_deposit_mode = 'cash',
                 updated_at = datetime('now')
               WHERE id = 1""",
            (
                1 if input_data.get("enabled") else 0,
                clamp_integer(input_data.get("holdMinutes"), 30, 1440, 30),
                1 if input_data.get("autoConfirm") else 0,
                clamp_integer(input_data.get("securityDepositCents"), 0, 1000000, 30000),
            ),
        )
        conn.commit()
    finally:
        conn.close()
    return get_payment_settings()


def get_stripe_client():
    key = (config.STRIPE_SECRET_KEY or "").strip()
    if not key:
        return None
    import stripe
    return stripe.StripeClient(key)


def _obj_get(obj, key, default=None):
    if obj is None:
        return default
    if isinstance(obj, dict):
        return obj.get(key, default)
    try:
        return obj.get(key, default)
    except Exception:
        return getattr(obj, key, default)


def expire_stale_checkouts():
    """Libera reservas pendientes cuyo plazo de pago ha vencido."""
    conn = get_db()
    try:
        cur = conn.execute(
            """UPDATE payments SET status = 'expired', updated_at = datetime('now')
               WHERE status = 'created' AND booking_id IN (
                 SELECT id FROM bookings
                  WHERE status = 'pending' AND payment_status = 'unpaid'
                    AND hold_expires_at IS NOT NULL
                    AND hold_expires_at < datetime('now')
               )"""
        )
        changed = cur.rowcount
        expired_rows = conn.execute(
            """SELECT id FROM bookings
               WHERE status = 'pending' AND payment_status = 'unpaid'
                 AND hold_expires_at IS NOT NULL
                 AND hold_expires_at < datetime('now')"""
        ).fetchall()
        expired_ids = [row["id"] for row in expired_rows]
        cur = conn.execute(
            """UPDATE bookings SET status = 'cancelled', payment_status = 'expired',
                 hold_expires_at = NULL, updated_at = datetime('now')
               WHERE status = 'pending' AND payment_status = 'unpaid'
                 AND hold_expires_at IS NOT NULL
                 AND hold_expires_at < datetime('now')"""
        )
        changed = max(changed, cur.rowcount)
        if expired_ids:
            try:
                placeholders = ", ".join("?" for _ in expired_ids)
                conn.execute(
                    f"""UPDATE marketing_promotions
                       SET used_at = NULL, used_booking_id = NULL
                       WHERE used_booking_id IN ({placeholders})""",
                    expired_ids,
                )
            except Exception:
                pass
        conn.commit()
        return changed
    finally:
        conn.close()


def create_deposit_checkout(booking, hold_minutes=None):
    """Crea una sesión Stripe Checkout para la señal y registra el pago."""
    stripe_client = get_stripe_client()
    if stripe_client is None:
        raise HttpError(503, "Stripe no está configurado.", "stripe_not_configured")
    amount = int(booking.get("deposit_cents") or 0)
    if amount <= 0:
        raise HttpError(400, "El importe de la señal no es válido.", "invalid_deposit")
    settings = get_payment_settings()
    hold = clamp_integer(
        settings["holdMinutes"] if hold_minutes is None else hold_minutes,
        30, 1440, 30,
    )
    expires_at = int(time.time()) + hold * 60
    booking_id = booking["id"]
    params = {
        "mode": "payment",
        "success_url": f"{config.APP_URL}/reservas?pago=ok&session_id={{CHECKOUT_SESSION_ID}}",
        "cancel_url": f"{config.APP_URL}/reservas?pago=cancelado",
        "customer_email": booking.get("guest_email") or None,
        "client_reference_id": f"booking-{booking_id}",
        "line_items": [{
            "price_data": {
                "currency": "eur",
                "unit_amount": amount,
                "product_data": {
                    "name": f"Señal reserva #{booking_id} - Villa Durmiente de Cordelia",
                },
            },
            "quantity": 1,
        }],
        "metadata": {
            "bookingId": str(booking_id),
            "villaId": str(booking.get("villa_id") or ""),
        },
        "payment_intent_data": {
            "metadata": {
                "bookingId": str(booking_id),
                "villaId": str(booking.get("villa_id") or ""),
            },
        },
        "expires_at": expires_at,
    }
    if params["customer_email"] is None:
        params.pop("customer_email")
    try:
        checkout = getattr(stripe_client, "checkout", None)
        if checkout is None and hasattr(stripe_client, "v1"):
            checkout = stripe_client.v1.checkout
        session = checkout.sessions.create(
            params=params,
            options={"idempotency_key": f"checkout-booking-{booking_id}"},
        )
    except Exception as exc:
        raise HttpError(
            502, "Stripe no pudo crear la sesión de pago.", "payment_failed"
        ) from exc
    session_id = _obj_get(session, "id")
    checkout_url = _obj_get(session, "url")
    if not session_id or not checkout_url:
        raise HttpError(
            502, "Stripe devolvió una sesión de pago no válida.", "payment_failed"
        )
    conn = get_db()
    try:
        conn.execute(
            """INSERT INTO payments
                 (booking_id, provider, kind, status, amount_cents, currency,
                  stripe_checkout_session_id)
               VALUES (?, 'stripe', 'deposit', 'created', ?, 'eur', ?)""",
            (booking_id, amount, str(session_id)),
        )
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    return checkout_url


def _find_payment(conn, session_id=None, intent_id=None, booking_id=None):
    row = None
    if session_id:
        row = conn.execute(
            "SELECT * FROM payments WHERE stripe_checkout_session_id = ?",
            (str(session_id),),
        ).fetchone()
    if row is None and intent_id:
        row = conn.execute(
            "SELECT * FROM payments WHERE stripe_payment_intent_id = ? ORDER BY id DESC LIMIT 1",
            (str(intent_id),),
        ).fetchone()
    if row is None and booking_id:
        row = conn.execute(
            "SELECT * FROM payments WHERE booking_id = ? ORDER BY id DESC LIMIT 1",
            (int(booking_id),),
        ).fetchone()
    return dict(row) if row is not None else None


def verify_stripe_event(payload, signature):
    secret = (config.STRIPE_WEBHOOK_SECRET or "").strip()
    if not secret:
        raise HttpError(
            503, "El webhook de Stripe no está configurado.", "stripe_webhook_not_configured"
        )
    if not signature:
        raise HttpError(400, "Falta la firma de Stripe.", "invalid_signature")
    try:
        import stripe
        return stripe.Webhook.construct_event(payload, signature, secret)
    except Exception as exc:
        raise HttpError(400, "Firma de webhook inválida.", "invalid_signature") from exc


def handle_stripe_webhook(payload, signature):
    event = verify_stripe_event(payload, signature)
    return handle_stripe_event(event)


def _mark_payment_paid(conn, payment, booking, auto_confirm):
    updated = False
    if payment["status"] != "paid":
        conn.execute(
            """UPDATE payments SET status = 'paid',
                 stripe_payment_intent_id = COALESCE(stripe_payment_intent_id, ?),
                 updated_at = datetime('now')
               WHERE id = ?""",
            (payment.get("stripe_payment_intent_id"), payment["id"]),
        )
        updated = True
    if booking and booking["status"] != "cancelled":
        new_status = "confirmed" if (auto_confirm and booking["status"] == "pending") else booking["status"]
        conn.execute(
            """UPDATE bookings SET payment_status = 'paid',
                 paid_at = COALESCE(paid_at, datetime('now')),
                 hold_expires_at = NULL,
                 status = ?,
                 updated_at = datetime('now')
               WHERE id = ?""",
            (new_status, booking["id"]),
        )
        updated = True
    return updated, (booking["id"] if booking else None)


def handle_stripe_event(event):
    event_id = _obj_get(event, "id")
    event_type = _obj_get(event, "type")
    if not event_id or not event_type:
        raise HttpError(400, "Evento de Stripe inválido.", "invalid_event")
    data = _obj_get(event, "data", {})
    obj = _obj_get(data, "object", {})
    metadata = _obj_get(obj, "metadata", {}) or {}
    session_id = None
    intent_id = None
    booking_id = None
    if event_type.startswith("checkout.session."):
        session_id = _obj_get(obj, "id")
        intent_id = _obj_get(obj, "payment_intent")
    elif event_type in ("payment_intent.payment_failed", "charge.refunded"):
        intent_id = _obj_get(obj, "id") if event_type.startswith("payment_intent.") else _obj_get(obj, "payment_intent")
    raw_booking = _obj_get(metadata, "bookingId")
    if raw_booking:
        try:
            booking_id = int(raw_booking)
        except (TypeError, ValueError):
            booking_id = None

    action = None
    result_booking_id = booking_id
    auto_confirm = get_payment_settings()["autoConfirm"]
    conn = get_db()
    try:
        conn.execute("BEGIN IMMEDIATE")
        if conn.execute("SELECT id FROM stripe_events WHERE id = ?", (str(event_id),)).fetchone():
            conn.commit()
            return {"received": True, "duplicate": True, "type": event_type}
        payment = _find_payment(conn, session_id=session_id, intent_id=intent_id, booking_id=booking_id)
        if payment and not result_booking_id:
            result_booking_id = payment["booking_id"]
        booking = None
        if result_booking_id:
            row = conn.execute("SELECT * FROM bookings WHERE id = ?", (result_booking_id,)).fetchone()
            booking = dict(row) if row is not None else None

        if event_type in ("checkout.session.completed", "checkout.session.async_payment_succeeded"):
            session_payment_status = _obj_get(obj, "payment_status", "paid")
            if event_type == "checkout.session.async_payment_succeeded" or session_payment_status in (
                None, "", "paid", "no_payment_required"
            ):
                if payment:
                    if not payment.get("stripe_payment_intent_id") and intent_id:
                        payment["stripe_payment_intent_id"] = str(intent_id)
                    updated, result_booking_id = _mark_payment_paid(
                        conn, payment, booking, auto_confirm
                    )
                    if updated and booking and booking.get("status") != "cancelled":
                        action = "upsert"
        elif event_type == "checkout.session.expired":
            if payment and payment["status"] == "created":
                conn.execute(
                    "UPDATE payments SET status = 'expired', updated_at = datetime('now') WHERE id = ?",
                    (payment["id"],),
                )
                if booking and booking["status"] == "pending" and booking["payment_status"] == "unpaid":
                    conn.execute(
                        """UPDATE bookings SET status = 'cancelled', payment_status = 'expired',
                             hold_expires_at = NULL, updated_at = datetime('now') WHERE id = ?""",
                        (booking["id"],),
                    )
                    action = "delete"
        elif event_type in ("checkout.session.async_payment_failed", "payment_intent.payment_failed"):
            if payment and payment["status"] in ("created", "failed"):
                conn.execute(
                    "UPDATE payments SET status = 'failed', updated_at = datetime('now') WHERE id = ?",
                    (payment["id"],),
                )
                if booking and booking["status"] == "pending" and booking["payment_status"] == "unpaid":
                    conn.execute(
                        """UPDATE bookings SET status = 'cancelled', payment_status = 'failed',
                             hold_expires_at = NULL, updated_at = datetime('now') WHERE id = ?""",
                        (booking["id"],),
                    )
                    action = "delete"
        elif event_type == "charge.refunded":
            if payment and payment["status"] == "paid":
                refund_id = _obj_get(obj, "id")
                conn.execute(
                    """UPDATE payments SET status = 'refunded',
                         stripe_refund_id = COALESCE(stripe_refund_id, ?),
                         updated_at = datetime('now') WHERE id = ?""",
                    (str(refund_id) if refund_id else None, payment["id"]),
                )
                if booking:
                    conn.execute(
                        """UPDATE bookings SET status = 'cancelled', payment_status = 'refunded',
                             updated_at = datetime('now') WHERE id = ?""",
                        (booking["id"],),
                    )
                    action = "delete"

        conn.execute(
            "INSERT INTO stripe_events (id, type, processed_at) VALUES (?, ?, datetime('now'))",
            (str(event_id), event_type),
        )
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    if action and result_booking_id:
        from google_sync import enqueue_google_sync, kick_google_sync
        enqueue_google_sync(result_booking_id, action)
        kick_google_sync()
    return {
        "received": True,
        "duplicate": False,
        "type": event_type,
        "bookingId": result_booking_id,
    }


def refund_booking_deposit(booking_id, user_id):
    stripe_client = get_stripe_client()
    if stripe_client is None:
        raise HttpError(503, "Stripe no está configurado.", "stripe_not_configured")
    booking = query_one("SELECT * FROM bookings WHERE id = ?", (booking_id,))
    if not booking:
        raise HttpError(404, "Reserva no encontrada.", "booking_not_found")
    payment = query_one(
        "SELECT * FROM payments WHERE booking_id = ? AND status = 'paid' ORDER BY id DESC LIMIT 1",
        (booking_id,),
    )
    if not payment:
        raise HttpError(400, "No hay una señal pagada para reembolsar.", "payment_not_refundable")
    if not payment.get("stripe_payment_intent_id"):
        raise HttpError(
            400,
            "El pago no tiene un payment intent asociado.",
            "payment_not_refundable",
        )
    try:
        refunds = getattr(stripe_client, "refunds", None)
        if refunds is None and hasattr(stripe_client, "v1"):
            refunds = stripe_client.v1.refunds
        refund = refunds.create(
            params={
                "payment_intent": payment["stripe_payment_intent_id"],
                "amount": payment["amount_cents"],
                "metadata": {"booking_id": str(booking_id)},
            },
            options={"idempotency_key": f"refund-booking-{booking_id}-{payment['id']}"},
        )
    except Exception as exc:
        raise HttpError(502, "Stripe no pudo procesar el reembolso.", "refund_failed") from exc
    refund_id = _obj_get(refund, "id")
    conn = get_db()
    try:
        conn.execute(
            """UPDATE payments SET status = 'refunded', stripe_refund_id = ?,
               updated_at = datetime('now') WHERE id = ?""",
            (refund_id, payment["id"]),
        )
        conn.execute(
            """UPDATE bookings SET status = 'cancelled', payment_status = 'refunded',
               updated_at = datetime('now') WHERE id = ?""",
            (booking_id,),
        )
        conn.commit()
    finally:
        conn.close()
    from google_sync import enqueue_google_sync, kick_google_sync
    enqueue_google_sync(booking_id, "delete")
    kick_google_sync()
    audit(
        user_id, "refund", "booking", booking_id,
        {"paymentStatus": "paid"},
        {"refundId": refund_id, "paymentStatus": "refunded"},
    )
    return {
        "id": booking_id,
        "status": "cancelled",
        "paymentStatus": "refunded",
        "refundId": refund_id,
    }

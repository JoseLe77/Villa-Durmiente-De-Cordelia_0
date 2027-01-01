"""Lógica de precios, disponibilidad y administración de tarifas."""
import sqlite3
from datetime import date, datetime, timedelta

from common import (
    HttpError, audit, validation_error, add_error, check_string, check_int, check_bool,
    DATE_RE, is_int,
)
from villa_data import get_db, query, query_one


def _parse_date_exact(value):
    if not isinstance(value, str) or not DATE_RE.match(value):
        raise HttpError(400, "Formato de fecha inválido (YYYY-MM-DD).", "invalid_date")
    try:
        d = datetime.strptime(value, "%Y-%m-%d").date()
    except ValueError:
        raise HttpError(400, "Fecha inválida.", "invalid_date")
    if d.isoformat() != value:
        raise HttpError(400, "Fecha inválida.", "invalid_date")
    return d


def nights_between_exact(check_in, check_out):
    start = _parse_date_exact(check_in)
    end = _parse_date_exact(check_out)
    if start >= end:
        raise HttpError(400, "La salida debe ser posterior a la entrada.", "invalid_range")
    nights = []
    cur = start
    while cur < end:
        nights.append(cur.isoformat())
        cur += timedelta(days=1)
        if len(nights) > 365:
            raise HttpError(400, "La estancia no puede superar 365 noches.", "invalid_range")
    return nights


def nights_between(check_in, check_out):
    """Compatibilidad: lanza ValueError como esperaba villa_data."""
    try:
        return nights_between_exact(check_in, check_out)
    except HttpError as exc:
        raise ValueError(exc.message)


def is_available(conn, villa_id, check_in, check_out, ignore_booking_id=None):
    nights_between_exact(check_in, check_out)
    row = conn.execute(
        """SELECT COUNT(*) AS total FROM bookings
           WHERE villa_id = ?
             AND (
               status = 'confirmed'
               OR (
                 status = 'pending'
                 AND (hold_expires_at IS NULL OR hold_expires_at >= datetime('now'))
               )
             )
             AND NOT (check_out <= ? OR check_in >= ?)
             AND (? IS NULL OR id <> ?)""",
        (villa_id, check_in, check_out, ignore_booking_id, ignore_booking_id),
    ).fetchone()
    return row["total"] == 0


def room_price(villa, room_count):
    if room_count == 1:
        return villa["price_1_room_cents"] if villa.get("price_1_room_cents") is not None else 25000
    if room_count == 2:
        return villa["price_2_rooms_cents"] if villa.get("price_2_rooms_cents") is not None else 30000
    if room_count == 3:
        return villa["price_3_rooms_cents"] if villa.get("price_3_rooms_cents") is not None else 40000
    return villa["base_price_cents"]


def room_max_guests(villa, room_count):
    if room_count == 1:
        return villa["max_guests_1_room"] if villa.get("max_guests_1_room") is not None else 3
    if room_count == 2:
        return villa["max_guests_2_rooms"] if villa.get("max_guests_2_rooms") is not None else 6
    if room_count == 3:
        return villa["max_guests_3_rooms"] if villa.get("max_guests_3_rooms") is not None else 9
    return villa["max_guests"]


def effective_room_price(villa, rule, room_count):
    if room_count == 4:
        return rule["price_cents"]
    explicit = None
    if room_count == 1:
        explicit = rule.get("price_1_room_cents")
    elif room_count == 2:
        explicit = rule.get("price_2_rooms_cents")
    elif room_count == 3:
        explicit = rule.get("price_3_rooms_cents")
    if explicit:
        return explicit
    base = villa["base_price_cents"] or 1
    return js_round(rule["price_cents"] * (room_price(villa, room_count) / base))


def js_round(value):
    import math
    return int(math.floor(value + 0.5))


def price_nights(villa, rules, nights, rooms=4):
    normalized_rooms = rooms if isinstance(rooms, int) and 1 <= rooms <= 4 else 4
    breakdown = []
    total_cents = 0
    min_nights = villa["min_nights"] if villa.get("min_nights") and villa["min_nights"] > 0 else 1
    for d in nights:
        rule = next((r for r in rules if r["start_date"] <= d <= r["end_date"]), None)
        if rule:
            min_nights = max(min_nights, rule["min_nights"])
            season_tier_price = effective_room_price(villa, rule, normalized_rooms)
            total_cents += season_tier_price
            breakdown.append({
                "date": d,
                "priceCents": season_tier_price,
                "ruleId": rule["id"],
                "ruleName": rule["name"],
                "base": False,
            })
        else:
            total_cents += room_price(villa, normalized_rooms)
            breakdown.append({
                "date": d,
                "priceCents": room_price(villa, normalized_rooms),
                "ruleId": None,
                "ruleName": None,
                "base": True,
            })
    return {"totalCents": total_cents, "minNights": min_nights, "breakdown": breakdown}


def quote(
    villa_id, check_in, check_out, guests=1, rooms=4, conn=None,
    promo_code=None, guest_email=None,
):
    owns_conn = conn is None
    if owns_conn:
        import marketing

        marketing.ensure_schema()
        conn = get_db()
    try:
        row = conn.execute("SELECT * FROM villas WHERE id = ?", (villa_id,)).fetchone()
        villa = dict(row) if row is not None else None
        if not villa or not villa["active"]:
            raise HttpError(404, "Villa no encontrada.", "villa_not_found")
        normalized_rooms = rooms if isinstance(rooms, int) and not isinstance(rooms, bool) else 4
        if normalized_rooms < 1 or normalized_rooms > 4:
            raise HttpError(400, "Número de habitaciones inválido.", "invalid_rooms")
        max_guests = room_max_guests(villa, normalized_rooms)
        if not isinstance(guests, (int, float)) or guests < 1 or guests > max_guests:
            raise HttpError(
                400,
                f"La villa admite entre 1 y {max_guests} huéspedes para {normalized_rooms} habitación(es).",
                "invalid_guests",
            )
        nights = nights_between_exact(check_in, check_out)
        rules = [
            dict(r) for r in conn.execute(
                """SELECT * FROM rate_rules
                   WHERE villa_id = ? AND active = 1
                     AND start_date <= ? AND end_date >= ?
                   ORDER BY priority DESC, updated_at DESC""",
                (villa_id, nights[-1], nights[0]),
            ).fetchall()
        ]
        priced = price_nights(villa, rules, nights, normalized_rooms)
        deposit_percent = villa["deposit_percent"] if villa.get("deposit_percent") is not None else 20
        web_discount_percent = villa["web_discount_percent"] if villa.get("web_discount_percent") is not None else 0
        base_subtotal_cents = priced["totalCents"]
        web_discount_cents = js_round(base_subtotal_cents * web_discount_percent / 100)

        normalized_promo_code = None
        promo_row = None
        promo_discount_cents = 0
        promo_discount_type = None
        promo_discount_value = 0
        if promo_code:
            import marketing

            promo_row = marketing.lookup_promo_code(conn, promo_code, guest_email)
            if promo_row is not None:
                normalized_promo_code = marketing.normalize_code(promo_code)
                promo_discount_type = promo_row.get("discount_type")
                promo_discount_value = int(promo_row.get("discount_value") or 0)
                if promo_discount_type == "percent":
                    combined_percent = min(
                        100, (web_discount_percent or 0) + promo_discount_value
                    )
                    total_discount_cents = js_round(
                        base_subtotal_cents * combined_percent / 100
                    )
                    web_discount_cents = min(web_discount_cents, total_discount_cents)
                    promo_discount_cents = max(
                        0, total_discount_cents - web_discount_cents
                    )
                else:
                    after_web = max(
                        0, base_subtotal_cents - web_discount_cents
                    )
                    promo_discount_cents = min(
                        promo_discount_value, after_web
                    )

        total_discount_cents = web_discount_cents + promo_discount_cents
        discounted_total = max(0, base_subtotal_cents - total_discount_cents)
        deposit_cents = js_round(discounted_total * deposit_percent / 100)
        return {
            "villaId": villa_id,
            "checkIn": check_in,
            "checkOut": check_out,
            "guests": guests,
            "rooms": normalized_rooms,
            "nights": len(nights),
            "depositPercent": deposit_percent,
            "depositCents": deposit_cents,
            "minNights": priced["minNights"],
            "baseSubtotalCents": base_subtotal_cents,
            "webDiscountPercent": web_discount_percent,
            "webDiscountCents": web_discount_cents,
            "promoCode": normalized_promo_code,
            "promoDiscountType": promo_discount_type,
            "promoDiscountValue": promo_discount_value,
            "promoDiscountCents": promo_discount_cents,
            "promoApplied": bool(promo_row),
            "discountCents": total_discount_cents,
            "totalCents": discounted_total,
            "averageCents": js_round(discounted_total / len(nights)) if nights else 0,
            "available": is_available(conn, villa_id, check_in, check_out),
            "breakdown": priced["breakdown"],
        }
    finally:
        if owns_conn:
            conn.close()


def _public_rule(villa, rule):
    item = map_rule(rule)
    item["price1RoomCents"] = effective_room_price(villa, rule, 1)
    item["price2RoomCents"] = effective_room_price(villa, rule, 2)
    item["price3RoomCents"] = effective_room_price(villa, rule, 3)
    return item


def public_pricing(villa_id=None):
    """Mismo contrato que GET /api/pricing (getPublicPricing de pricing-admin.ts)."""
    if villa_id is None:
        first = query_one("SELECT id FROM villas WHERE active = 1 ORDER BY sort_order, id LIMIT 1")
        if not first:
            raise HttpError(404, "Villa no encontrada.", "villa_not_found")
        villa_id = first["id"]
    villa = query_one("SELECT * FROM villas WHERE id = ?", (villa_id,))
    if not villa:
        raise HttpError(404, "Villa no encontrada.", "villa_not_found")
    rows = query(
        "SELECT * FROM rate_rules WHERE villa_id = ? AND active = 1 ORDER BY start_date",
        (villa_id,),
    )
    return {
        "villa": {
            "id": villa["id"],
            "name": villa["name"],
            "basePriceCents": villa["base_price_cents"],
            "maxGuests": villa["max_guests"],
            "minNights": villa["min_nights"] if villa.get("min_nights") is not None else 1,
            "depositPercent": villa["deposit_percent"] if villa.get("deposit_percent") is not None else 20,
            "roomPrices": {
                1: room_price(villa, 1),
                2: room_price(villa, 2),
                3: room_price(villa, 3),
                4: villa["base_price_cents"],
            },
            "roomMaxGuests": {
                1: room_max_guests(villa, 1),
                2: room_max_guests(villa, 2),
                3: room_max_guests(villa, 3),
                4: villa["max_guests"],
            },
        },
        "rules": [_public_rule(villa, r) for r in rows],
    }


# ---------------------------------------------------------------- admin pricing

def map_rule(row):
    return {
        "id": row["id"],
        "villaId": row["villa_id"],
        "name": row["name"],
        "startDate": row["start_date"],
        "endDate": row["end_date"],
        "priceCents": row["price_cents"],
        "price1RoomCents": row.get("price_1_room_cents") if row.get("price_1_room_cents") is not None else None,
        "price2RoomCents": row.get("price_2_rooms_cents") if row.get("price_2_rooms_cents") is not None else None,
        "price3RoomCents": row.get("price_3_rooms_cents") if row.get("price_3_rooms_cents") is not None else None,
        "minNights": row["min_nights"],
        "priority": row["priority"],
        "active": bool(row["active"]),
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def get_pricing(villa_id):
    villa = query_one("SELECT * FROM villas WHERE id = ?", (villa_id,))
    if not villa:
        raise HttpError(404, "Villa no encontrada.", "villa_not_found")
    rules = query(
        "SELECT * FROM rate_rules WHERE villa_id = ? ORDER BY start_date",
        (villa_id,),
    )
    return {
        "villa": {
            "id": villa["id"],
            "name": villa["name"],
            "basePriceCents": villa["base_price_cents"],
            "maxGuests": villa["max_guests"],
            "minNights": villa["min_nights"] if villa.get("min_nights") is not None else 1,
            "depositPercent": villa["deposit_percent"] if villa.get("deposit_percent") is not None else 20,
            "webDiscountPercent": villa["web_discount_percent"] if villa.get("web_discount_percent") is not None else 0,
            "roomPrices": {
                1: room_price(villa, 1),
                2: room_price(villa, 2),
                3: room_price(villa, 3),
                4: villa["base_price_cents"],
            },
            "roomMaxGuests": {
                1: room_max_guests(villa, 1),
                2: room_max_guests(villa, 2),
                3: room_max_guests(villa, 3),
                4: villa["max_guests"],
            },
            "ownerId": villa.get("owner_id"),
        },
        "rules": [map_rule(r) for r in rules],
    }


def validate_rate_rule(data):
    details = []
    name = check_string(details, data, "name", 1, 120)
    start = check_string(details, data, "startDate", regex=DATE_RE)
    end = check_string(details, data, "endDate", regex=DATE_RE)
    price = check_int(details, data, "priceCents", positive=True)
    p1 = check_int(details, data, "price1RoomCents", positive=True, required=False, allow_none=True)
    p2 = check_int(details, data, "price2RoomCents", positive=True, required=False, allow_none=True)
    p3 = check_int(details, data, "price3RoomCents", positive=True, required=False, allow_none=True)
    min_nights = check_int(details, data, "minNights", 1, 365)
    priority = check_int(details, data, "priority", 0, 1000, required=False, default=0)
    active = check_bool(details, data, "active", required=False, default=True)
    if start is not None and end is not None and not (start < end):
        add_error(details, "endDate", "La fecha de fin debe ser posterior al inicio.")
    if details:
        validation_error(details)
    return {
        "name": name,
        "startDate": start,
        "endDate": end,
        "priceCents": price,
        "price1RoomCents": p1,
        "price2RoomCents": p2,
        "price3RoomCents": p3,
        "minNights": min_nights,
        "priority": priority,
        "active": active,
    }


def _constraint_or_raise(exc):
    msg = str(exc)
    if "overlapping_rate_rule" in msg:
        raise HttpError(409, "La temporada se solapa con otra existente.", "pricing_overlap")
    raise HttpError(409, "Conflicto con los datos existentes.", "constraint")


def create_rule(villa_id, input_data, user_id=None):
    conn = get_db()
    try:
        try:
            cur = conn.execute(
                """INSERT INTO rate_rules
                   (villa_id, name, start_date, end_date, price_cents, price_1_room_cents,
                    price_2_rooms_cents, price_3_rooms_cents, min_nights, priority, active, created_by)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    villa_id, input_data["name"].strip(), input_data["startDate"], input_data["endDate"],
                    input_data["priceCents"], input_data.get("price1RoomCents"),
                    input_data.get("price2RoomCents"), input_data.get("price3RoomCents"),
                    input_data["minNights"], input_data["priority"],
                    1 if input_data["active"] else 0, user_id,
                ),
            )
            conn.commit()
        except sqlite3.IntegrityError as exc:
            conn.rollback()
            _constraint_or_raise(exc)
        row = conn.execute("SELECT * FROM rate_rules WHERE id = ?", (cur.lastrowid,)).fetchone()
        row = dict(row)
        audit(user_id, "create", "rate_rule", row["id"], None, row)
        return map_rule(row)
    finally:
        conn.close()


def update_rule(rule_id, input_data, user_id=None):
    before = query_one("SELECT * FROM rate_rules WHERE id = ?", (rule_id,))
    if not before:
        raise HttpError(404, "Temporada no encontrada.", "rule_not_found")
    conn = get_db()
    try:
        try:
            conn.execute(
                """UPDATE rate_rules SET
                   name = ?, start_date = ?, end_date = ?, price_cents = ?,
                   price_1_room_cents = ?, price_2_rooms_cents = ?, price_3_rooms_cents = ?,
                   min_nights = ?, priority = ?, active = ?, updated_at = datetime('now')
                   WHERE id = ?""",
                (
                    input_data["name"].strip(), input_data["startDate"], input_data["endDate"],
                    input_data["priceCents"], input_data.get("price1RoomCents"),
                    input_data.get("price2RoomCents"), input_data.get("price3RoomCents"),
                    input_data["minNights"], input_data["priority"],
                    1 if input_data["active"] else 0, rule_id,
                ),
            )
            conn.commit()
        except sqlite3.IntegrityError as exc:
            conn.rollback()
            _constraint_or_raise(exc)
    finally:
        conn.close()
    after = query_one("SELECT * FROM rate_rules WHERE id = ?", (rule_id,))
    audit(user_id, "update", "rate_rule", rule_id, before, after)
    return map_rule(after)


def delete_rule(rule_id, user_id=None):
    before = query_one("SELECT * FROM rate_rules WHERE id = ?", (rule_id,))
    if not before:
        raise HttpError(404, "Temporada no encontrada.", "rule_not_found")
    conn = get_db()
    try:
        conn.execute("DELETE FROM rate_rules WHERE id = ?", (rule_id,))
        conn.commit()
    finally:
        conn.close()
    audit(user_id, "delete", "rate_rule", rule_id, before, None)


def update_room_tiers(villa_id, prices, min_nights, user_id=None):
    villa = query_one("SELECT id FROM villas WHERE id = ?", (villa_id,))
    if not villa:
        raise HttpError(404, "Villa no encontrada.", "villa_not_found")
    if not all(is_int(v) and int(v) > 0 for v in (
        prices["price1RoomCents"], prices["price2RoomCents"], prices["price3RoomCents"]
    )):
        raise HttpError(400, "Los precios por habitación deben ser mayores que cero.", "invalid_price")
    if not is_int(min_nights) or int(min_nights) < 1:
        raise HttpError(400, "La estancia mínima debe ser mayor que cero.", "invalid_min_nights")
    p1, p2, p3 = (int(prices["price1RoomCents"]), int(prices["price2RoomCents"]),
                  int(prices["price3RoomCents"]))
    min_nights = int(min_nights)
    conn = get_db()
    try:
        conn.execute(
            """UPDATE villas SET
               price_1_room_cents = ?, price_2_rooms_cents = ?, price_3_rooms_cents = ?,
               min_nights = ?, updated_at = datetime('now')
               WHERE id = ?""",
            (p1, p2, p3, min_nights, villa_id),
        )
        conn.commit()
    finally:
        conn.close()
    audit(user_id, "update", "villa_room_tiers", villa_id, None, {
        "price1RoomCents": p1, "price2RoomCents": p2,
        "price3RoomCents": p3, "minNights": min_nights,
    })
    return {
        "price1RoomCents": p1,
        "price2RoomCents": p2,
        "price3RoomCents": p3,
        "minNights": min_nights,
    }


def update_deposit_percent(villa_id, percent, user_id=None):
    villa = query_one("SELECT id FROM villas WHERE id = ?", (villa_id,))
    if not villa:
        raise HttpError(404, "Villa no encontrada.", "villa_not_found")
    if not is_int(percent) or int(percent) < 0 or int(percent) > 100:
        raise HttpError(400, "El porcentaje de abono debe estar entre 0 y 100.", "invalid_deposit_percent")
    percent = int(percent)
    conn = get_db()
    try:
        conn.execute(
            "UPDATE villas SET deposit_percent = ?, updated_at = datetime('now') WHERE id = ?",
            (percent, villa_id),
        )
        conn.commit()
    finally:
        conn.close()
    audit(user_id, "update", "villa_deposit_percent", villa_id, None, {"depositPercent": percent})
    return {"depositPercent": percent}


def update_web_discount_percent(villa_id, percent, user_id=None):
    villa = query_one("SELECT id FROM villas WHERE id = ?", (villa_id,))
    if not villa:
        raise HttpError(404, "Villa no encontrada.", "villa_not_found")
    if not is_int(percent) or int(percent) < 0 or int(percent) > 100:
        raise HttpError(
            400,
            "El porcentaje de descuento web debe estar entre 0 y 100.",
            "invalid_web_discount_percent",
        )
    percent = int(percent)
    conn = get_db()
    try:
        conn.execute(
            "UPDATE villas SET web_discount_percent = ?, updated_at = datetime('now') WHERE id = ?",
            (percent, villa_id),
        )
        conn.commit()
    finally:
        conn.close()
    audit(user_id, "update", "villa_web_discount_percent", villa_id, None,
          {"webDiscountPercent": percent})
    return {"webDiscountPercent": percent}


def update_base_price(villa_id, price_cents, user_id=None):
    if not is_int(price_cents) or int(price_cents) <= 0:
        raise HttpError(400, "El precio base debe ser mayor que cero.", "invalid_price")
    price_cents = int(price_cents)
    before = query_one("SELECT base_price_cents FROM villas WHERE id = ?", (villa_id,))
    if not before:
        raise HttpError(404, "Villa no encontrada.", "villa_not_found")
    conn = get_db()
    try:
        conn.execute(
            "UPDATE villas SET base_price_cents = ?, updated_at = datetime('now') WHERE id = ?",
            (price_cents, villa_id),
        )
        conn.commit()
    finally:
        conn.close()
    audit(user_id, "update", "villa_base_price", villa_id, before,
          {"basePriceCents": price_cents})
    return {"basePriceCents": price_cents}


def get_conn():
    return get_db()

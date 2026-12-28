"""Port de server/src/services/dashboard.ts."""
import math
from datetime import datetime, timezone

from pricing import nights_between_exact, price_nights
from villa_data import query, query_one

DAY_MS = 86_400_000


def _js_round(value):
    return int(math.floor(value + 0.5))


def to_day(date_value):
    year, month, day = (int(part) for part in date_value[:10].split("-"))
    return int((datetime(year, month, day, tzinfo=timezone.utc).timestamp() * 1000) // DAY_MS)


def overlap_nights(check_in, check_out, range_start, range_end):
    start = max(to_day(check_in), to_day(range_start))
    end = min(to_day(check_out), to_day(range_end))
    return max(0, end - start)


def to_month_key(dt):
    return f"{dt.year}-{dt.month:02d}"


def add_months(month, delta):
    year, month_number = (int(part) for part in month.split("-"))
    total = year * 12 + (month_number - 1) + delta
    new_year, new_month = divmod(total, 12)
    return f"{new_year}-{new_month + 1:02d}"


def last_months(current_month, count):
    return [add_months(current_month, -index) for index in range(count - 1, -1, -1)]


def change_pct(current, previous):
    if previous <= 0:
        return None
    return _js_round(((current - previous) / previous) * 1000) / 10


def normalize_month(value, now=None):
    import re
    if now is None:
        now = datetime.now(timezone.utc)
    if value and re.match(r"^\d{4}-(0[1-9]|1[0-2])$", value):
        return value
    return to_month_key(now)


def month_bounds(month):
    start = f"{month}-01"
    end = f"{add_months(month, 1)}-01"
    return {"start": start, "end": end, "days": to_day(end) - to_day(start)}


def scope_clause(villa_ids, alias=""):
    if villa_ids is None:
        return {"clause": "", "params": []}
    if len(villa_ids) == 0:
        return {"clause": " AND 1 = 0", "params": []}
    prefix = f"{alias}." if alias else ""
    placeholders = ", ".join("?" for _ in villa_ids)
    return {"clause": f" AND {prefix}villa_id IN ({placeholders})", "params": list(villa_ids)}


def count_villas(villa_ids):
    if villa_ids is not None:
        return len(villa_ids)
    row = query_one("SELECT COUNT(*) AS total FROM villas")
    return row["total"]


def occupancy_pct(occupied, capacity):
    if capacity <= 0:
        return 0
    return _js_round((occupied / capacity) * 1000) / 10


def occupied_nights(villa_ids, start, end):
    scope = scope_clause(villa_ids)
    rows = query(
        f"""SELECT check_in, check_out FROM bookings
            WHERE status IN ('pending', 'confirmed') AND check_in < ? AND check_out > ?{scope['clause']}""",
        [end, start, *scope["params"]],
    )
    return sum(overlap_nights(r["check_in"], r["check_out"], start, end) for r in rows)


def load_pricing_context(villa_ids):
    if villa_ids is None:
        villas = query("SELECT * FROM villas")
        rules_rows = query(
            "SELECT * FROM rate_rules WHERE active = 1 ORDER BY priority DESC, updated_at DESC"
        )
    else:
        if villa_ids:
            placeholders = ", ".join("?" for _ in villa_ids)
            villas = query(f"SELECT * FROM villas WHERE id IN ({placeholders})", villa_ids)
        else:
            villas = []
        scope = scope_clause(villa_ids)
        rules_rows = query(
            f"SELECT * FROM rate_rules WHERE active = 1{scope['clause']} ORDER BY priority DESC, updated_at DESC",
            scope["params"],
        )
    rules = {}
    for rule in rules_rows:
        rules.setdefault(rule["villa_id"], []).append(rule)
    return {"villas": {v["id"]: v for v in villas}, "rules": rules}


def calculate_web_booking_total(row, villa, rules):
    if row["source"] != "direct" or not villa:
        return row["total_cents"]
    discount_cents = row.get("discount_cents") or 0
    subtotal = row.get("subtotal_cents")
    if subtotal is None:
        subtotal = row["total_cents"] + discount_cents
    if discount_cents > 0 or subtotal != row["total_cents"]:
        return row["total_cents"]
    try:
        nights = nights_between_exact(row["check_in"], row["check_out"])
        return price_nights(villa, rules, nights, row.get("rooms") or 4)["totalCents"]
    except Exception:
        return row["total_cents"]


def booking_total(row, pricing):
    return calculate_web_booking_total(
        row,
        pricing["villas"].get(row["villa_id"]),
        pricing["rules"].get(row["villa_id"], []),
    )


def new_clients_for(villa_ids, start, end):
    scope = scope_clause(villa_ids)
    row = query_one(
        f"""SELECT COUNT(DISTINCT lower(guest_email)) AS total FROM bookings
            WHERE guest_email <> '' AND created_at >= ? AND created_at < ?{scope['clause']}""",
        [start, end, *scope["params"]],
    )
    return row["total"]


def active_bookings_for(villa_ids, today, status=None):
    scope = scope_clause(villa_ids)
    if status:
        status_clause = "status = ?"
        params = [status, today, *scope["params"]]
    else:
        status_clause = "status IN ('pending', 'confirmed')"
        params = [today, *scope["params"]]
    row = query_one(
        f"SELECT COUNT(*) AS total FROM bookings WHERE {status_clause} AND check_out >= ?{scope['clause']}",
        params,
    )
    return row["total"]


def map_booking(row, pricing):
    return {
        "id": row["id"],
        "villaId": row["villa_id"],
        "villaName": row["villa_name"],
        "guestName": row["guest_name"],
        "checkIn": row["check_in"],
        "checkOut": row["check_out"],
        "nights": row["nights"],
        "guests": row["guests"],
        "totalCents": booking_total(row, pricing),
        "status": row["status"],
        "createdAt": row["created_at"],
    }


def get_dashboard(villa_ids, month_value=None, now=None):
    if now is None:
        now = datetime.now(timezone.utc)
    current_month = to_month_key(now)
    previous_month = add_months(current_month, -1)
    selected_month = normalize_month(month_value, now)
    today = now.strftime("%Y-%m-%d")

    current_bounds = month_bounds(current_month)
    previous_bounds = month_bounds(previous_month)
    villas = count_villas(villa_ids)

    current_occupied = occupied_nights(villa_ids, current_bounds["start"], current_bounds["end"])
    previous_occupied = occupied_nights(villa_ids, previous_bounds["start"], previous_bounds["end"])
    current_capacity = current_bounds["days"] * villas
    previous_capacity = previous_bounds["days"] * villas
    current_occupancy = occupancy_pct(current_occupied, current_capacity)
    previous_occupancy = occupancy_pct(previous_occupied, previous_capacity)

    new_clients = new_clients_for(villa_ids, current_bounds["start"], current_bounds["end"])
    previous_new_clients = new_clients_for(
        villa_ids, previous_bounds["start"], previous_bounds["end"]
    )

    year = int(current_month[:4])
    year_start = f"{year}-01-01"
    year_end = f"{year + 1}-01-01"
    year_capacity = (to_day(year_end) - to_day(year_start)) * villas
    year_occupied = occupied_nights(villa_ids, year_start, year_end)

    months = last_months(current_month, 12)
    revenue_start = f"{months[0]}-01"
    revenue_end = f"{add_months(current_month, 1)}-01"
    revenue_scope = scope_clause(villa_ids)
    pricing = load_pricing_context(villa_ids)
    web_bookings = query(
        f"""SELECT * FROM bookings
            WHERE status = 'confirmed' AND source = 'direct'
              AND check_in >= ? AND check_in < ?{revenue_scope['clause']}""",
        [revenue_start, revenue_end, *revenue_scope["params"]],
    )
    monthly_map = {}
    for booking in web_bookings:
        month = booking["check_in"][:7]
        monthly_map[month] = monthly_map.get(month, 0) + booking_total(booking, pricing)
    revenue_cents = monthly_map.get(current_month, 0)
    previous_revenue = monthly_map.get(previous_month, 0)

    upcoming_scope = scope_clause(villa_ids, "b")
    upcoming_rows = query(
        f"""SELECT b.*, v.name AS villa_name
            FROM bookings b JOIN villas v ON v.id = b.villa_id
            WHERE b.status IN ('pending', 'confirmed') AND b.check_out >= ?{upcoming_scope['clause']}
            ORDER BY b.check_in ASC, b.id ASC LIMIT 6""",
        [today, *upcoming_scope["params"]],
    )
    recent_rows = query(
        f"""SELECT b.*, v.name AS villa_name
            FROM bookings b JOIN villas v ON v.id = b.villa_id
            WHERE 1 = 1{upcoming_scope['clause']}
            ORDER BY b.created_at DESC, b.id DESC LIMIT 6""",
        upcoming_scope["params"],
    )

    selected_bounds = month_bounds(selected_month)
    calendar_scope = scope_clause(villa_ids)
    calendar_rows = query(
        f"""SELECT check_in, check_out FROM bookings
            WHERE status IN ('pending', 'confirmed') AND check_in < ? AND check_out > ?{calendar_scope['clause']}
            ORDER BY check_in ASC""",
        [selected_bounds["end"], selected_bounds["start"], *calendar_scope["params"]],
    )

    return {
        "kpis": {
            "activeBookings": active_bookings_for(villa_ids, today),
            "pendingBookings": active_bookings_for(villa_ids, today, "pending"),
            "newClients": new_clients,
            "newClientsChangePct": change_pct(new_clients, previous_new_clients),
            "revenueCents": revenue_cents,
            "revenueChangePct": change_pct(revenue_cents, previous_revenue),
            "occupancyPct": current_occupancy,
            "occupancyChangePts": _js_round((current_occupancy - previous_occupancy) * 10) / 10,
        },
        "monthlyRevenue": [{"month": m, "cents": monthly_map.get(m, 0)} for m in months],
        "annualOccupancy": {
            "occupiedNights": year_occupied,
            "freeNights": max(0, year_capacity - year_occupied),
            "pct": occupancy_pct(year_occupied, year_capacity),
        },
        "upcomingBookings": [map_booking(row, pricing) for row in upcoming_rows],
        "recentBookings": [map_booking(row, pricing) for row in recent_rows],
        "calendar": {
            "month": selected_month,
            "ranges": [
                {"checkIn": row["check_in"], "checkOut": row["check_out"]}
                for row in calendar_rows
            ],
        },
    }

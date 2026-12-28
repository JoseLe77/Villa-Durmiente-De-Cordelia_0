"""Control de acceso por villa para admin/propietarios."""
from common import HttpError
from villa_data import query, query_one


def owned_villa_ids(user_id):
    rows = query(
        "SELECT id FROM villas WHERE owner_id = ? ORDER BY sort_order, id", (user_id,)
    )
    return [row["id"] for row in rows]


def scoped_villa_ids(user):
    if user["role"] == "admin":
        return None
    return owned_villa_ids(user["id"])


def assert_villa_access(user, villa_id):
    if user["role"] == "admin":
        villa = query_one("SELECT id FROM villas WHERE id = ?", (villa_id,))
        if not villa:
            raise HttpError(404, "Villa no encontrada.", "villa_not_found")
        return
    villa = query_one("SELECT id, owner_id FROM villas WHERE id = ?", (villa_id,))
    if not villa:
        raise HttpError(404, "Villa no encontrada.", "villa_not_found")
    if villa["owner_id"] != user["id"]:
        raise HttpError(403, "No tienes permiso sobre esta villa.", "forbidden")


def assert_booking_access(user, booking_id):
    booking = query_one("SELECT * FROM bookings WHERE id = ?", (booking_id,))
    if not booking:
        raise HttpError(404, "Reserva no encontrada.", "booking_not_found")
    assert_villa_access(user, booking["villa_id"])
    return booking


def assert_ical_feed_access(user, feed_id):
    feed = query_one("SELECT * FROM ical_feeds WHERE id = ?", (feed_id,))
    if not feed:
        raise HttpError(404, "Calendario no encontrado.", "ical_not_found")
    assert_villa_access(user, feed["villa_id"])
    return feed

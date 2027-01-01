"""Flask app for the Villa Durmiente de Cordelia replica."""
import math
import os
import re
import threading
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import quote as url_quote

from flask import (
    Flask, render_template, request, jsonify, send_from_directory,
    redirect, make_response, Response,
)
import config  # Carga .env antes de leer variables de entorno
import villa_data
from villa_data import (
    get_content, get_content_api, get_theme, get_site_settings, get_villas,
    get_villa, get_reviews, get_location_groups, get_public_payment_settings,
    get_language, tr, query_one,
)
import auth
from auth import login as auth_login, logout as auth_logout, current_user, can_access
from pricing import HttpError, public_pricing

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
UPLOADS_DIR = config.UPLOADS_DIR

app = Flask(
    __name__,
    template_folder=os.path.join(BASE_DIR, "templates"),
    static_folder=os.path.join(BASE_DIR, "static"),
)
app.secret_key = config.FLASK_SECRET_KEY or "dev-secret"
if app.secret_key in ("change-me", "dev-secret", "secret", ""):
    app.logger.warning(
        "FLASK_SECRET_KEY débil o por defecto: define una clave aleatoria en .env."
    )

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# Limitación básica de intentos de login por (IP, email) en memoria.
LOGIN_MAX_ATTEMPTS = 8
LOGIN_WINDOW_SECONDS = 15 * 60
_login_attempts = {}
_login_lock = threading.Lock()


def _login_rate_limited(key):
    now = time.monotonic()
    with _login_lock:
        attempts = [t for t in _login_attempts.get(key, []) if now - t < LOGIN_WINDOW_SECONDS]
        if attempts:
            _login_attempts[key] = attempts
        else:
            _login_attempts.pop(key, None)
        if len(_login_attempts) > 5000:
            for stale_key in list(_login_attempts.keys())[:1000]:
                _login_attempts.pop(stale_key, None)
        return len(attempts) >= LOGIN_MAX_ATTEMPTS


def _record_login_failure(key):
    now = time.monotonic()
    with _login_lock:
        attempts = [t for t in _login_attempts.get(key, []) if now - t < LOGIN_WINDOW_SECONDS]
        attempts.append(now)
        _login_attempts[key] = attempts


def _clear_login_failures(key):
    with _login_lock:
        _login_attempts.pop(key, None)


class ApiError(Exception):
    def __init__(self, status, message, code=None, details=None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.code = code
        self.details = details


# ---------------------------------------------------------------- formato / helpers

ES_MONTHS_SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"]
EN_MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"]


def format_euros(cents, lang=None):
    """Equivalente a Intl.NumberFormat(locale, currency EUR) del original."""
    if cents is None:
        cents = 0
    if lang is None:
        lang = get_language()
    cents = int(cents)
    integer = cents // 100
    frac = cents % 100
    if lang == "en":
        int_str = f"{integer:,}"
        return f"€{int_str}.{frac:02d}" if frac else f"€{int_str}"
    # es-ES: minGroupingDigits=2 -> separador de miles solo desde 5 cifras
    if integer >= 10000:
        int_str = f"{integer:,}".replace(",", ".")
    else:
        int_str = str(integer)
    return f"{int_str},{frac:02d}\u00a0€" if frac else f"{int_str}\u00a0€"


def format_date_label(value, lang=None):
    if lang is None:
        lang = get_language()
    try:
        d = datetime.strptime(value, "%Y-%m-%d")
    except (ValueError, TypeError):
        return value or ""
    months = EN_MONTHS_SHORT if lang == "en" else ES_MONTHS_SHORT
    return f"{d.day} {months[d.month - 1]} {d.year}"


def format_date_range(rule, lang=None):
    start = rule.get("startDate") or rule.get("start_date") or ""
    end = rule.get("endDate") or rule.get("end_date") or ""
    return f"{format_date_label(start, lang)} – {format_date_label(end, lang)}"


def build_srcset(media):
    if not media:
        return ""
    variants = media.get("variants") or []
    return ", ".join(f"{v['url']} {v['width']}w" for v in variants if v.get("url") and v.get("width"))


def round_js(value):
    try:
        return int(math.floor(float(value) + 0.5))
    except (TypeError, ValueError):
        return 0


def season_price(rule, rooms, pricing):
    if rooms == 4:
        return rule.get("priceCents") or 0
    explicit = rule.get("price%dRoomCents" % rooms)
    if explicit:
        return explicit
    villa_prices = (pricing or {}).get("villa", {}).get("roomPrices", {})
    base = villa_prices.get(4, villa_prices.get("4")) or 0
    room = villa_prices.get(rooms, villa_prices.get(str(rooms))) or 0
    if base:
        return round_js((rule.get("priceCents") or 0) * room / base)
    return rule.get("priceCents") or 0


def pricing_room_price(pricing, rooms):
    prices = ((pricing or {}).get("villa") or {}).get("roomPrices") or {}
    return prices.get(rooms, prices.get(str(rooms), 0)) or 0


def pricing_room_max_guests(pricing, rooms):
    limits = ((pricing or {}).get("villa") or {}).get("roomMaxGuests") or {}
    return limits.get(rooms, limits.get(str(rooms), 0)) or 0



def role_label(user=None):
    """Role label for display in admin panel."""
    if not user:
        return ""
    if user.get("role") == "admin":
        return tr("role_admin")
    if user.get("role") == "owner":
        return tr("role_owner")
    return tr("role_client")
app.jinja_env.globals.update(
    tr=tr,
    t=tr,
    role_label=role_label,
    roleLabel=role_label,
    tab_labels={
        "dashboard": "Resumen",
        "bookings": "Reservas",
        "ical": "Calendarios",
        "stats": "Estadísticas",
        "pricing": "Precios",
        "payments": "Pagos",
        "reviews": "Reseñas",
        "texts": "Textos",
        "media": "Multimedia",
        "appearance": "Apariencia",
        "marketing": "Marketing",
        "users": "Usuarios",
        "permissions": "Permisos",
        "settings": "Ajustes",
        "account": "Mi cuenta",
    },
    euros=format_euros,
    date_label=format_date_label,
    date_range=format_date_range,
    srcset=build_srcset,
    round_js=round_js,
    season_price=season_price,
    room_price=pricing_room_price,
    room_max_guests=pricing_room_max_guests,
)


def current_lang():
    return get_language()


def public_user(user):
    """Mismo contrato que userRow() del original (nunca exponer password_hash)."""
    if not user:
        return None
    data = dict(user)
    permissions = []
    if data.get("role") == "owner":
        import auth
        permissions = auth.get_owner_permissions(data["id"])
    return {
        "id": data.get("id"),
        "email": data.get("email"),
        "name": data.get("name"),
        "role": data.get("role"),
        "active": bool(data.get("active")),
        "permissions": permissions,
        "createdAt": data.get("created_at"),
    }


def build_context():
    lang = get_language()
    gallery = villa_data.get_media_by_collection("gallery")
    heroes = villa_data.get_media_by_collection("home_hero")
    villas = get_villas()
    villa = villas[0] if villas else None
    reviews = get_reviews()
    review_count = len(reviews)
    average = (sum(r["rating"] for r in reviews) / review_count) if review_count else 0.0
    average_label = f"{average:.1f}"
    average_stars = round_js(average)
    settings = get_site_settings()
    location = get_location_groups()
    payment = get_public_payment_settings()
    hero = heroes[0] if heroes else None
    hero_images = heroes if heroes else (gallery[:5] if gallery else ([] if not hero else [hero]))

    address = settings["addressEn"] if lang == "en" else settings["addressEs"]
    coords = ""
    if settings.get("latitude") is not None and settings.get("longitude") is not None:
        try:
            lat_value = float(settings["latitude"])
            lng_value = float(settings["longitude"])
        except (TypeError, ValueError):
            lat_value = lng_value = None
        if lat_value is not None and lng_value is not None:
            coords = (
                f"{abs(lat_value):.4f}° {'N' if lat_value >= 0 else 'S'} · "
                f"{abs(lng_value):.4f}° {'E' if lng_value >= 0 else ('O' if lang == 'es' else 'W')}"
            )
    map_query = settings.get("mapsQuery") or settings.get("addressEs") or ""
    map_url = "https://www.google.com/maps?q=" + url_quote(map_query, safe="") + "&output=embed"
    maps_link = "https://www.google.com/maps/search/?api=1&query=" + url_quote(map_query, safe="")

    # Nota: aquí solo se cargan datos públicos. Usuarios, reservas, reseñas
    # privadas, feeds iCal y ajustes de pago/Google se consultan únicamente en
    # las APIs de administración que los necesitan.
    return {
        "lang": lang,
        "user": current_user(),
        "settings": settings,
        "theme": get_theme(),
        "villas": villas,
        "villa": villa,
        "gallery": gallery,
        "heroes": heroes,
        "hero": hero,
        "heroImages": hero_images,
        "location": location,
        "reviews": reviews,
        "average": average,
        "average_label": average_label,
        "average_stars": average_stars,
        "review_count": review_count,
        "topReviews": reviews[:3],
        "amenities": villa["amenities"] if villa else [],
        "payment": payment,
        "content": get_content(),
        "address": address,
        "coords": coords,
        "mapQuery": map_query,
        "mapUrl": map_url,
        "mapsLink": maps_link,
        "tr": tr,
    }


def public_bootstrap():
    ctx = build_context()
    user = current_user()
    villas = []
    for v in ctx["villas"]:
        item = dict(v)
        item["web_discount_percent"] = v.get("webDiscountPercent", 0)
        villas.append(item)
    return {
        "content": get_content_api(),
        "theme": ctx["theme"],
        "settings": ctx["settings"],
        "payment": ctx["payment"],
        "villas": villas,
        "gallery": ctx["gallery"],
        "heroes": ctx["heroes"],
        "hero": ctx["hero"],
        "location": ctx["location"],
        "reviews": ctx["reviews"],
        "user": public_user(user) if user else None,
    }


# ---------------------------------------------------------------- guard de admin/owner
ADMIN_ONLY_PREFIXES = (
    "/api/admin/settings",
    "/api/admin/payment-settings",
    "/api/admin/google-calendar",
    "/api/admin/villas",
    "/api/admin/users",
    "/api/admin/pricing",
    "/api/admin/audit",
    "/api/admin/owner-permissions",
    "/api/admin/content/reset",
    "/api/admin/stats",
    "/api/admin/ical/scheduler",
    "/api/admin/marketing",
)

ADMIN_PERMISSION_PREFIXES = (
    ("/api/admin/content", "texts"),
    ("/api/admin/theme", "appearance"),
    ("/api/admin/reviews", "reviews"),
    ("/api/admin/media", "media"),
    ("/api/admin/ical", "ical"),
    ("/api/admin/bookings", "bookings"),
)


def _matches_prefix(path, prefix):
    return path == prefix or path.startswith(prefix + "/")


@app.before_request
def require_admin_auth():
    path = request.path
    if not (path.startswith("/api/admin") or path.startswith("/api/owner") or path.startswith("/api/dashboard")):
        return None
    user = current_user()
    if not user:
        return jsonify({"error": "Sesión no válida.", "code": "unauthorized"}), 401
    if user.get("role") not in ("admin", "owner"):
        return jsonify({"error": "No tienes permiso para esta acción.", "code": "forbidden"}), 403
    if user["role"] == "admin":
        return None
    if any(_matches_prefix(path, prefix) for prefix in ADMIN_ONLY_PREFIXES):
        return jsonify({"error": "No tienes permiso para esta acción.", "code": "forbidden"}), 403
    if path.startswith("/api/owner"):
        if _matches_prefix(path, "/api/owner/pricing") and "pricing" not in auth.get_owner_permissions(user["id"]):
            return jsonify({"error": "No tienes permiso para esta acción.", "code": "forbidden"}), 403
        return None
    if path.startswith("/api/dashboard"):
        if "dashboard" not in auth.get_owner_permissions(user["id"]):
            return jsonify({"error": "No tienes permiso para esta acción.", "code": "forbidden"}), 403
        return None
    for prefix, permission in ADMIN_PERMISSION_PREFIXES:
        if _matches_prefix(path, prefix):
            if permission not in auth.get_owner_permissions(user["id"]):
                return jsonify({"error": "No tienes permiso para esta acción.", "code": "forbidden"}), 403
            return None
    return None


# ---------------------------------------------------------------- páginas

@app.route("/")
def home():
    return render_template("index.html", **build_context())


@app.route("/reservas")
def reservas():
    ctx = build_context()
    today = datetime.now(timezone.utc).date()
    check_in = (today + timedelta(days=30)).isoformat()
    check_out = (today + timedelta(days=33)).isoformat()
    rooms = 4
    raw_rooms = request.args.get("rooms")
    if raw_rooms in ("1", "2", "3", "4"):
        rooms = int(raw_rooms)
    adults = 2
    children = 0
    villa = ctx.get("villa")
    if villa:
        limits = villa.get("roomMaxGuests") or {1: 3, 2: 6, 3: 9, 4: 12}
        max_guests = limits.get(rooms) or limits.get(str(rooms)) or rooms * 3
        if adults + children > max_guests:
            adults = max(1, min(adults, max_guests))
            children = max(0, max_guests - adults)
    ctx.update({
        "initial_check_in": check_in,
        "initial_check_out": check_out,
        "initial_rooms": rooms,
        "initial_adults": adults,
        "initial_children": children,
    })
    return render_template("reservas.html", **ctx)


@app.route("/cabinas")
def cabinas_redirect():
    return redirect("/reservas")


@app.route("/galeria")
def galeria():
    return render_template("galeria.html", **build_context())


@app.route("/resenas")
def resenas():
    return render_template("resenas.html", **build_context())


@app.route("/donde-estamos")
def ubicacion():
    return render_template("ubicacion.html", **build_context())


@app.route("/tarifas")
def tarifas():
    ctx = build_context()
    try:
        ctx["pricing"] = public_pricing()
    except HttpError:
        ctx["pricing"] = None
    return render_template("tarifas.html", **ctx)


@app.route("/normas")
def normas():
    return render_template("normas.html", **build_context())


@app.route("/contacto")
def contacto():
    return render_template("contacto.html", **build_context())


@app.route("/contact")
def contact_redirect():
    return redirect("/contacto")


@app.route("/login")
def login():
    return render_template("login.html", **build_context())


@app.route("/admin/login")
def admin_login_redirect():
    return redirect("/login")


ADMIN_TAB_ORDER = [
    "dashboard",
    "bookings",
    "ical",
    "stats",
    "pricing",
    "payments",
    "reviews",
    "texts",
    "media",
    "appearance",
    "marketing",
    "users",
    "permissions",
    "settings",
    "account",
]


def accessible_admin_tabs(user):
    if not user or user.get("role") not in ("admin", "owner"):
        return []
    if user["role"] == "admin":
        return list(ADMIN_TAB_ORDER)
    return [tab for tab in ADMIN_TAB_ORDER if can_access(tab, user)]


def render_admin_page(tab=None):
    user = current_user()
    tabs = accessible_admin_tabs(user)
    if not user or not tabs:
        return redirect("/login")
    if tab not in tabs:
        return redirect("/admin/" + tabs[0])
    admin_bootstrap = {
        "activeTab": tab,
        "tabs": tabs,
        "user": public_user(user),
        "lang": get_language(),
        "content": get_content(),
    }
    return render_template(
        "admin.html",
        active_tab=tab,
        admin_tabs=tabs,
        admin_bootstrap=admin_bootstrap,
        **build_context(),
    )


@app.route("/admin")
def admin():
    user = current_user()
    tabs = accessible_admin_tabs(user)
    if not user or not tabs:
        return redirect("/login")
    if "dashboard" in tabs:
        return render_admin_page("dashboard")
    return redirect("/admin/" + tabs[0])


@app.route("/admin/<tab>")
def admin_tab(tab):
    return render_admin_page(tab)


@app.errorhandler(404)
def not_found(e):
    if request.path.startswith("/api"):
        return jsonify({"error": "Endpoint no encontrado.", "code": "not_found"}), 404
    return render_template("notfound.html", **build_context()), 404


# ---------------------------------------------------------------- utilidades API

def error_payload(message, code=None, details=None):
    payload = {"error": message}
    if code is not None:
        payload["code"] = code
    if details is not None:
        payload["details"] = details
    return payload


def api_error_response(err):
    if isinstance(err, HttpError):
        return jsonify(error_payload(err.message, err.code, getattr(err, "details", None))), err.status
    if isinstance(err, ApiError):
        return jsonify(error_payload(err.message, err.code, getattr(err, "details", None))), err.status
    return jsonify({"error": str(err)}), 500


def handle_api_exception(e):
    return api_error_response(e)


@app.errorhandler(Exception)
def handle_exception(e):
    from flask import jsonify
    if isinstance(e, (ApiError, HttpError)):
        return api_error_response(e)
    if hasattr(e, "code") and isinstance(getattr(e, "code", None), int) and 400 <= e.code < 600:
        if request.path.startswith("/api"):
            code = "not_found" if e.code == 404 else "http_error"
            message = "No encontrado" if e.code == 404 else (getattr(e, "description", None) or str(e))
            return jsonify({"error": message, "code": code}), e.code
    app.logger.exception("Unhandled error", exc_info=e)
    return jsonify({"error": "Error interno del servidor.", "code": "internal_error"}), 500


# ---------------------------------------------------------------- API pública

@app.route("/favicon.ico")
def favicon():
    return send_from_directory(os.path.join(BASE_DIR, "static"), "favicon.ico")


@app.route("/api/health")
def api_health():
    return jsonify({"status": "ok"})


@app.route("/api/bootstrap")
def api_bootstrap():
    return jsonify(public_bootstrap())


@app.route("/api/content")
def api_content():
    return jsonify(get_content_api())


@app.route("/api/theme")
def api_theme():
    return jsonify(get_theme())


@app.route("/api/settings")
def api_settings():
    return jsonify(get_site_settings())


@app.route("/api/villas")
def api_villas():
    return jsonify(get_villas())


@app.route("/api/villas/<int:villa_id>")
def api_villa(villa_id):
    v = villa_data.get_villa(villa_id)
    if not v or not v.get("active"):
        raise ApiError(404, "Villa no encontrada.", "villa_not_found")
    return jsonify(v)


def validation_error(details):
    return ApiError(400, "Datos inválidos.", "validation_error", details)


@app.route("/api/villas/<int:villa_id>/quote")
def api_quote(villa_id):
    from pricing import quote
    check_in = request.args.get("checkIn") or request.args.get("check_in") or ""
    check_out = request.args.get("checkOut") or request.args.get("check_out") or ""
    details = []
    if not DATE_RE.match(str(check_in)):
        details.append({"path": "checkIn", "message": "Invalid date"})
    if not DATE_RE.match(str(check_out)):
        details.append({"path": "checkOut", "message": "Invalid date"})
    try:
        guests = int(request.args.get("guests", 1))
    except (TypeError, ValueError):
        guests = 0
        details.append({"path": "guests", "message": "Expected number"})
    if guests < 1:
        details.append({"path": "guests", "message": "Number must be greater than 0"})
    try:
        rooms = int(request.args.get("rooms", 4))
    except (TypeError, ValueError):
        rooms = 0
        details.append({"path": "rooms", "message": "Expected number"})
    if rooms < 1 or rooms > 4:
        details.append({"path": "rooms", "message": "Number must be between 1 and 4"})
    promo_code = request.args.get("promoCode") or request.args.get("promo_code") or ""
    guest_email = (
        request.args.get("guestEmail")
        or request.args.get("guest_email")
        or request.args.get("email")
        or ""
    )
    if not isinstance(promo_code, str):
        promo_code = ""
    if not isinstance(guest_email, str):
        guest_email = ""
    promo_code = promo_code.strip()
    guest_email = guest_email.strip()
    if guest_email and not EMAIL_RE.match(guest_email):
        details.append({"path": "guestEmail", "message": "Invalid email"})
    if details:
        raise validation_error(details)
    q = quote(
        villa_id, check_in, check_out, guests, rooms,
        promo_code=promo_code or None,
        guest_email=guest_email or None,
    )
    return jsonify(q)


@app.route("/api/villas/<int:villa_id>/availability")
def api_availability(villa_id):
    from pricing import is_available
    check_in = request.args.get("checkIn") or request.args.get("check_in") or ""
    check_out = request.args.get("checkOut") or request.args.get("check_out") or ""
    details = []
    if not DATE_RE.match(str(check_in)):
        details.append({"path": "checkIn", "message": "Invalid date"})
    if not DATE_RE.match(str(check_out)):
        details.append({"path": "checkOut", "message": "Invalid date"})
    if details:
        raise validation_error(details)
    if not query_one("SELECT id FROM villas WHERE id = ? AND active = 1", (villa_id,)):
        raise ApiError(404, "Villa no encontrada.", "villa_not_found")
    conn = villa_data.get_db()
    try:
        try:
            available = is_available(conn, villa_id, check_in, check_out)
        except ValueError as e:
            raise ApiError(400, str(e), "invalid_range")
    finally:
        conn.close()
    return jsonify({"available": available})


@app.route("/api/villas/<int:villa_id>/calendar")
def api_calendar(villa_id):
    from villa_data import query
    from villa_data import nights_between
    if not query_one("SELECT id FROM villas WHERE id = ? AND active = 1", (villa_id,)):
        raise ApiError(404, "Villa no encontrada.", "villa_not_found")
    try:
        check_in = request.args["from"]
        check_out = request.args["to"]
        nights_between(check_in, check_out)
    except (KeyError, ValueError):
        raise ApiError(400, "Parámetros inválidos", "invalid_params")
    rows = query(
        """SELECT id, check_in, check_out, status, payment_status, source
           FROM bookings
           WHERE villa_id = ?
             AND (
               status = 'confirmed'
               OR (
                 status = 'pending'
                 AND (hold_expires_at IS NULL OR hold_expires_at >= datetime('now'))
               )
             )
             AND NOT (check_out <= ? OR check_in >= ?)
           ORDER BY check_in""",
        (villa_id, check_in, check_out),
    )
    return jsonify({
        "villaId": villa_id,
        "from": check_in,
        "to": check_out,
        "ranges": [
            {"id": r["id"],
             "title": "Ocupado" if r["source"] == "ical" else "Reservado",
             "checkIn": r["check_in"], "checkOut": r["check_out"],
             "status": r["status"], "paymentStatus": r["payment_status"]}
            for r in rows
        ],
    })


@app.route("/api/reviews")
def api_reviews():
    return jsonify(get_reviews())


@app.route("/api/pricing")
def api_pricing():
    return jsonify(public_pricing())


@app.route("/api/page-visits", methods=["POST"])
def api_page_visits():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        data = {}
    details = []
    path = data.get("path")
    if not isinstance(path, str) or not path.startswith("/") or len(path) > 500:
        details.append({"path": "path", "message": "Invalid path"})
    if details:
        raise validation_error(details)
    ip = request.remote_addr or ""
    user_agent = data.get("userAgent") if isinstance(data.get("userAgent"), str) else ""
    user_agent = user_agent[:500]
    villa_data.query(
        "INSERT INTO page_visits (path, ip, user_agent) VALUES (?, ?, ?)",
        (path, ip, user_agent),
    )
    return jsonify({"ok": True}), 201


@app.route("/api/auth/login", methods=["POST"])
def api_auth_login():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        data = {}
    from common import add_error
    details = []
    email = data.get("email")
    if not isinstance(email, str):
        add_error(details, "email", "Required" if "email" not in data or email is None else "Expected string, received " + type(email).__name__)
    elif not EMAIL_RE.match(email.strip()):
        add_error(details, "email", "Invalid email")
    password = data.get("password")
    if not isinstance(password, str):
        add_error(details, "password", "Required" if "password" not in data or password is None else "Expected string, received " + type(password).__name__)
    elif len(password) < 1:
        add_error(details, "password", "String must contain at least 1 character(s)")
    if details:
        raise validation_error(details)
    rate_key = (request.remote_addr or "unknown", email.strip().lower())
    if _login_rate_limited(rate_key):
        resp = jsonify({
            "error": "Demasiados intentos fallidos. Inténtalo de nuevo más tarde.",
            "code": "too_many_attempts",
        })
        resp.status_code = 429
        resp.headers["Retry-After"] = str(LOGIN_WINDOW_SECONDS)
        return resp
    try:
        result = auth_login(email, password)
    except ValueError:
        _record_login_failure(rate_key)
        return jsonify({"error": "Credenciales incorrectas o usuario inactivo.", "code": "invalid_credentials"}), 401
    _clear_login_failures(rate_key)
    resp = make_response(jsonify({"user": public_user(result["user"])}))
    resp.set_cookie(
        "vc_token",
        result["token"],
        httponly=True,
        samesite="Lax",
        secure=config.SESSION_COOKIE_SECURE,
        max_age=config.SESSION_DAYS * 24 * 3600,
        path="/",
    )
    return resp


@app.route("/api/auth/logout", methods=["POST"])
def api_auth_logout():
    from flask import request
    token = request.cookies.get("vc_token")
    if token:
        auth_logout(token)
    resp = make_response(jsonify({"ok": True}))
    resp.delete_cookie(
        "vc_token",
        path="/",
        httponly=True,
        samesite="Lax",
        secure=config.SESSION_COOKIE_SECURE,
    )
    return resp


@app.route("/api/auth/me", methods=["GET"])
def api_auth_me():
    user = current_user()
    return jsonify({"user": public_user(user) if user else None})

@app.route("/api/me", methods=["GET", "PUT"])
def api_me():
    from common import check_string, check_int, check_bool, add_error
    from auth import verify_password, hash_password
    user = current_user()
    if request.method == "GET":
        return jsonify({"user": public_user(user) if user else None})
    if not user:
        raise ApiError(401, "Sesión no válida.", "unauthorized")
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        data = {}
    details = []
    name = check_string(details, data, "name", 2, 120, required=False)
    current_password = check_string(details, data, "currentPassword", required=False)
    password = check_string(details, data, "password", 8, 200, required=False)
    if details:
        raise validation_error(details)
    db_user = query_one("SELECT * FROM users WHERE id = ?", (user["id"],))
    if not db_user:
        raise ApiError(404, "Usuario no encontrado.", "user_not_found")
    if current_password and password:
        if not verify_password(current_password, db_user["password_hash"]):
            raise ApiError(400, "La contraseña actual es incorrecta.", "invalid_password")
    elif password and not current_password:
        raise ApiError(400, "Se requiere la contraseña actual para cambiarla.", "current_password_required")
    elif current_password and not password:
        raise ApiError(400, "Se requiere una contraseña nueva.", "new_password_required")
    new_name = name.strip() if name is not None else None
    new_hash = hash_password(password) if password else None
    conn = villa_data.get_db()
    try:
        conn.execute(
            """UPDATE users SET
                 name = COALESCE(?, name),
                 password_hash = COALESCE(?, password_hash),
                 updated_at = datetime('now')
               WHERE id = ?""",
            (new_name, new_hash, user["id"]),
        )
        conn.commit()
    finally:
        conn.close()
    after = query_one("SELECT * FROM users WHERE id = ?", (user["id"],))
    return jsonify({"user": public_user(after)})


@app.route("/api/contacto", methods=["POST"])
def api_contacto():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        data = {}
    details = []
    name = data.get("name")
    email = data.get("email")
    phone = data.get("phone", "")
    subject = data.get("subject")
    message = data.get("message")
    if not isinstance(name, str) or not name.strip() or len(name.strip()) > 120:
        details.append({"path": "name", "message": "Invalid name"})
    if not isinstance(email, str) or len(email.strip()) > 254 or not EMAIL_RE.match(email.strip()):
        details.append({"path": "email", "message": "Invalid email"})
    if phone is None:
        phone = ""
    if not isinstance(phone, str) or len(phone.strip()) > 50:
        details.append({"path": "phone", "message": "Invalid phone"})
    if subject is None or (isinstance(subject, str) and not subject.strip()):
        subject = tr("contacto_subject_default")
    if not isinstance(subject, str) or len(subject.strip()) > 200:
        details.append({"path": "subject", "message": "Invalid subject"})
    if not isinstance(message, str) or not message.strip() or len(message.strip()) > 2000:
        details.append({"path": "message", "message": "Invalid message"})
    if details:
        raise validation_error(details)
    import mailer
    try:
        delivered = mailer.send_contact_message(
            name.strip(), email.strip(), phone.strip(), subject.strip(), message.strip(),
            lang=get_language(),
        )
    except Exception:
        app.logger.exception("Error enviando mensaje de contacto por SMTP")
        raise ApiError(
            502,
            "No se pudo enviar el mensaje. Inténtalo de nuevo más tarde.",
            "contact_failed",
        )
    return jsonify({
        "ok": True,
        "delivered": bool(delivered),
        "message": "Mensaje enviado correctamente.",
    })


UPLOAD_SAFE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif"}


@app.route("/uploads/<path:path>")
def uploads(path):
    ext = os.path.splitext(path)[1].lower()
    if ext not in UPLOAD_SAFE_EXTS:
        return jsonify({"error": "No encontrado", "code": "not_found"}), 404
    resp = make_response(send_from_directory(config.UPLOADS_DIR, path))
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["Content-Security-Policy"] = "default-src 'none'"
    return resp


from admin_api import register_admin_routes
from bookings import create_booking, set_booking_status, apply_discount, refund_booking
from villa_data import query
import ical_scheduler


# ---------------- iCal público (exportación) ----------------

def _ical_escape(value):
    text = str(value or "")
    return (
        text.replace("\\", "\\\\")
        .replace("\r\n", "\\n")
        .replace("\n", "\\n")
        .replace("\r", "\\n")
        .replace(";", "\\;")
        .replace(",", "\\,")
    )


@app.route("/api/ical/<token>.ics")
def api_ical_export_public(token):
    feed = villa_data.query_one("SELECT * FROM ical_feeds WHERE export_token = ?", (token,))
    if not feed:
        return jsonify({"error": "No encontrado", "code": "not_found"}), 404
    bookings = villa_data.query(
        """SELECT id, check_in, check_out, source FROM bookings
           WHERE villa_id = ?
             AND (
               status = 'confirmed'
               OR (
                 status = 'pending'
                 AND (hold_expires_at IS NULL OR hold_expires_at >= datetime('now'))
               )
             )
           ORDER BY check_in, id""",
        (feed["villa_id"],),
    )
    now_stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Villa Durmiente de Cordelia//ES",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        f"X-WR-CALNAME:{_ical_escape(feed['platform'])} - Villa Durmiente de Cordelia",
    ]
    for b in bookings:
        start_date = (b.get("check_in") or "").replace("-", "")
        end_date = (b.get("check_out") or "").replace("-", "")
        if len(start_date) != 8 or len(end_date) != 8:
            continue
        summary = "Ocupado" if b.get("source") == "ical" else "Reservado"
        description = f"Reserva #{b['id']}"
        lines.extend([
            "BEGIN:VEVENT",
            f"UID:booking-{b['id']}@villadurmiente.local",
            f"DTSTAMP:{now_stamp}",
            f"DTSTART;VALUE=DATE:{start_date}",
            f"DTEND;VALUE=DATE:{end_date}",
            f"SUMMARY:{summary}",
            f"DESCRIPTION:{_ical_escape(description)}",
            "END:VEVENT",
        ])
    lines.append("END:VCALENDAR")
    resp = Response("\r\n".join(lines) + "\r\n", mimetype="text/calendar")
    resp.headers["Cache-Control"] = "no-store"
    return resp


register_admin_routes(app)


@app.before_request
def _ensure_ical_scheduler():
    if not app.config.get("TESTING"):
        ical_scheduler.start_scheduler()


# ---------------- API pública: reservas y reseñas ----------------

@app.route("/api/bookings", methods=["POST"])
def api_bookings_post():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        data = {}
    try:
        booking = create_booking(data)
    except HttpError as e:
        return jsonify(error_payload(e.message, e.code, getattr(e, "details", None))), e.status
    except (KeyError, ValueError, TypeError):
        return jsonify(error_payload("Datos inválidos.", "validation_error")), 400
    return jsonify({"id": booking["id"], "checkoutUrl": booking.get("checkoutUrl")}), 201


@app.route("/api/stripe/webhook", methods=["POST"])
def api_stripe_webhook():
    from payments import handle_stripe_webhook
    payload = request.get_data(cache=False)
    signature = request.headers.get("Stripe-Signature", "")
    try:
        result = handle_stripe_webhook(payload, signature)
    except HttpError as e:
        return jsonify(error_payload(e.message, e.code, getattr(e, "details", None))), e.status
    return jsonify(result)


@app.route("/api/bookings/payment-status")
def api_payment_status():
    from payments import expire_stale_checkouts
    session_id = request.args.get("session_id")
    if not session_id or not isinstance(session_id, str) or len(session_id) > 255:
        raise validation_error([{"path": "session_id", "message": "Required"}])
    expire_stale_checkouts()
    payment = villa_data.query_one(
        "SELECT * FROM payments WHERE stripe_checkout_session_id = ?", (session_id,)
    )
    if not payment:
        raise ApiError(404, "Sesión de pago no encontrada.", "payment_not_found")
    booking = villa_data.query_one("SELECT * FROM bookings WHERE id = ?", (payment["booking_id"],))
    if not booking:
        raise ApiError(404, "Reserva no encontrada.", "booking_not_found")
    return jsonify({
        "bookingId": booking["id"],
        "status": booking["status"],
        "paymentStatus": payment["status"],
        "paymentAttemptStatus": payment["status"],
        "totalCents": booking["total_cents"],
        "depositCents": booking.get("deposit_cents"),
        "checkIn": booking["check_in"],
        "checkOut": booking["check_out"],
        "paidAt": booking.get("paid_at"),
    })


@app.route("/api/reviews", methods=["POST"])
def api_reviews_post():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        data = {}
    details = []
    author = data.get("author")
    if not isinstance(author, str) or not author.strip() or len(author.strip()) > 120:
        details.append({"path": "author", "message": "Invalid author"})
    author_last = data.get("authorLastName", "")
    if author_last is None:
        author_last = ""
    if not isinstance(author_last, str) or len(author_last.strip()) > 120:
        details.append({"path": "authorLastName", "message": "Invalid last name"})
    email = data.get("authorEmail")
    if (not isinstance(email, str) or len(email.strip()) > 254
            or not EMAIL_RE.match(email.strip())):
        details.append({"path": "authorEmail", "message": "Invalid email"})
    rating = data.get("rating")
    if isinstance(rating, bool) or not isinstance(rating, int) or rating < 1 or rating > 5:
        details.append({"path": "rating", "message": "Rating must be 1-5"})
    text = data.get("text")
    if not isinstance(text, str) or not text.strip() or len(text.strip()) > 5000:
        details.append({"path": "text", "message": "Invalid text"})
    lang = data.get("lang")
    if lang not in ("es", "en"):
        details.append({"path": "lang", "message": "Invalid language"})
    if details:
        raise validation_error(details)
    today = datetime.now(timezone.utc).date().isoformat()
    conn = villa_data.get_db()
    try:
        cur = conn.execute(
            """INSERT INTO reviews
               (source, author, author_last_name, author_email, rating, text, lang, date, published)
               VALUES ('direct', ?, ?, ?, ?, ?, ?, ?, 0)""",
            (author.strip(), author_last.strip(), email.strip().lower(), rating,
             text.strip(), lang, today),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM reviews WHERE id = ?", (cur.lastrowid,)).fetchone()
    finally:
        conn.close()
    return jsonify(villa_data._serialize_review(dict(row))), 201


@app.route("/api/availability-queries", methods=["POST"])
def api_availability_queries():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        data = {}
    details = []
    villa_id = data.get("villaId")
    if isinstance(villa_id, bool) or not isinstance(villa_id, int) or villa_id < 1:
        details.append({"path": "villaId", "message": "Invalid villa"})
    check_in = data.get("checkIn")
    check_out = data.get("checkOut")
    if not isinstance(check_in, str) or not DATE_RE.match(check_in):
        details.append({"path": "checkIn", "message": "Invalid date"})
    if not isinstance(check_out, str) or not DATE_RE.match(check_out):
        details.append({"path": "checkOut", "message": "Invalid date"})
    elif isinstance(check_in, str) and DATE_RE.match(check_in):
        try:
            villa_data.nights_between(check_in, check_out)
        except ValueError:
            details.append({"path": "checkOut", "message": "Invalid date range"})
    try:
        rooms = int(data.get("rooms", 1))
    except (TypeError, ValueError):
        rooms = 0
    if rooms < 1 or rooms > 4:
        details.append({"path": "rooms", "message": "Invalid rooms"})
    try:
        adults = int(data.get("adults", 1))
    except (TypeError, ValueError):
        adults = 0
    if adults < 1:
        details.append({"path": "adults", "message": "Invalid adults"})
    try:
        children = int(data.get("children", 0))
    except (TypeError, ValueError):
        children = -1
    if children < 0:
        details.append({"path": "children", "message": "Invalid children"})
    email = data.get("email")
    if email is not None:
        if (not isinstance(email, str) or len(email.strip()) > 254
                or not EMAIL_RE.match(email.strip())):
            details.append({"path": "email", "message": "Invalid email"})
    if details:
        raise validation_error(details)
    villa = villa_data.query_one("SELECT * FROM villas WHERE id = ? AND active = 1", (villa_id,))
    if not villa:
        raise ApiError(404, "Villa no encontrada.", "villa_not_found")
    from pricing import room_max_guests
    if adults + children > room_max_guests(villa, rooms):
        raise validation_error([{"path": "adults", "message": "Too many guests"}])
    villa_data.query(
        """INSERT INTO availability_queries
           (villa_id, check_in, check_out, rooms, adults, children, email, queried_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))""",
        (villa_id, check_in, check_out, rooms, adults, children,
         email.strip().lower() if email else None),
    )
    return jsonify({"ok": True}), 201


if __name__ == "__main__":
    ical_scheduler.start_scheduler()
    app.run(host=config.HOST, port=config.PORT, debug=config.DEBUG)

"""Autenticación: login, sesiones, usuario actual y permisos de propietario."""
import hashlib
import secrets
from datetime import datetime, timedelta

import bcrypt

import config
from villa_data import query, query_one, get_db

# Secciones que un propietario puede gestionar realmente. El resto de
# pestañas (ajustes, pagos, usuarios, estadísticas...) son solo de admin.
OWNER_PERMISSIONS = [
    "dashboard", "bookings", "pricing", "ical", "reviews", "media",
    "texts", "appearance",
]
DEFAULT_OWNER_PERMISSIONS = ["dashboard", "pricing"]


def hash_password(password):
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt(rounds=12)).decode()


def verify_password(password, hash_value):
    try:
        return bcrypt.checkpw(password.encode(), hash_value.encode())
    except Exception:
        return False


def _token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def _expires():
    return (datetime.utcnow() + timedelta(days=config.SESSION_DAYS)).strftime("%Y-%m-%d %H:%M:%S")


def create_session(user):
    token = secrets.token_urlsafe(32)
    conn = get_db()
    try:
        conn.execute(
            "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
            (_token_hash(token), user["id"], _expires()),
        )
        conn.commit()
    finally:
        conn.close()
    return token


def get_session(token):
    if not token:
        return None
    row = query_one(
        "SELECT * FROM sessions WHERE token_hash = ? AND expires_at > datetime('now')",
        (_token_hash(token),),
    )
    if not row:
        return None
    user = query_one("SELECT * FROM users WHERE id = ?", (row["user_id"],))
    if not user or not user["active"]:
        return None
    return user


def login(email, password):
    row = query_one("SELECT * FROM users WHERE email = ? COLLATE NOCASE", (email.strip().lower(),))
    if not row or not row["active"] or row["role"] not in ("admin", "owner"):
        raise ValueError("Credenciales incorrectas o usuario inactivo.")
    if not verify_password(password, row["password_hash"]):
        raise ValueError("Credenciales incorrectas o usuario inactivo.")
    token = create_session(row)
    return {"token": token, "user": row}


def logout(token):
    if token:
        query("DELETE FROM sessions WHERE token_hash = ?", (_token_hash(token),))


def request_token():
    from flask import request
    return request.cookies.get("vc_token")


def current_user():
    return get_session(request_token())


def normalize_permissions(values):
    requested = {v for v in (values or []) if isinstance(v, str) and v in OWNER_PERMISSIONS}
    return [p for p in OWNER_PERMISSIONS if p in requested]


def user_permissions(user_id):
    rows = query("SELECT permission FROM owner_permissions WHERE user_id = ?", (user_id,))
    return normalize_permissions([r["permission"] for r in rows])


def get_owner_permissions(user_id):
    return user_permissions(user_id)


def replace_owner_permissions(user_id, permissions):
    normalized = normalize_permissions(permissions)
    conn = get_db()
    try:
        conn.execute("DELETE FROM owner_permissions WHERE user_id = ?", (user_id,))
        for permission in normalized:
            conn.execute(
                "INSERT INTO owner_permissions (user_id, permission) VALUES (?, ?)",
                (user_id, permission),
            )
        conn.commit()
    finally:
        conn.close()
    return normalized


def ensure_default_owner_permissions(user_id):
    conn = get_db()
    try:
        for permission in DEFAULT_OWNER_PERMISSIONS:
            conn.execute(
                "INSERT OR IGNORE INTO owner_permissions (user_id, permission) VALUES (?, ?)",
                (user_id, permission),
            )
        conn.commit()
    finally:
        conn.close()


def clear_owner_permissions(user_id):
    conn = get_db()
    try:
        conn.execute("DELETE FROM owner_permissions WHERE user_id = ?", (user_id,))
        conn.commit()
    finally:
        conn.close()


def list_owner_permission_users():
    rows = query(
        "SELECT id, name, email, active FROM users WHERE role = 'owner' "
        "ORDER BY name COLLATE NOCASE, id"
    )
    return [
        {
            "id": row["id"],
            "name": row["name"],
            "email": row["email"],
            "active": bool(row["active"]),
            "permissions": user_permissions(row["id"]),
        }
        for row in rows
    ]


def can_access(tab, user):
    if not user:
        return False
    if user["role"] == "admin":
        return True
    if user["role"] == "owner":
        if tab == "account":
            return True
        return tab in user_permissions(user["id"])
    return False

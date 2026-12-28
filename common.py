"""Utilidades comunes: errores HTTP, auditoría y validación estilo Zod."""
import json
import re
from datetime import datetime, timezone

from villa_data import get_db

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
HEX_RE = re.compile(r"^#[0-9a-fA-F]{6}$")


class HttpError(Exception):
    def __init__(self, status, message, code=None, details=None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.code = code
        self.details = details


def validation_error(details):
    raise HttpError(400, "Datos inválidos.", "validation_error", details)


def audit(user_id, action, entity, entity_id, before=None, after=None):
    def enc(value):
        if value is None:
            return None
        return json.dumps(value, ensure_ascii=False)

    conn = get_db()
    try:
        conn.execute(
            """INSERT INTO audit_log (user_id, action, entity, entity_id, before_json, after_json)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (user_id, action, entity, str(entity_id), enc(before), enc(after)),
        )
        conn.commit()
    finally:
        conn.close()


def json_body(request):
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return {}
    return data


def iso_now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


# ---------------------------------------------------------------- validadores

def is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def is_int(value):
    if isinstance(value, bool):
        return False
    if isinstance(value, int):
        return True
    if isinstance(value, float):
        return value.is_integer()
    return False


def add_error(details, path, message):
    details.append({"path": path, "message": message})


def check_string(details, data, key, min_len=None, max_len=None, trim=False,
                 required=True, default=None, allow_none=False, email=False,
                 regex=None, enum=None, label=None):
    path = label or key
    if key not in data or data.get(key) is None:
        if allow_none:
            return None if required else default
        if required:
            add_error(details, path, "Required")
            return None
        return default
    value = data.get(key)
    if not isinstance(value, str):
        add_error(details, path, "Expected string, received " + type(value).__name__)
        return None
    if trim:
        value = value.strip()
    if min_len is not None and len(value) < min_len:
        add_error(details, path, f"String must contain at least {min_len} character(s)")
    if max_len is not None and len(value) > max_len:
        add_error(details, path, f"String must contain at most {max_len} character(s)")
    if email and not EMAIL_RE.match(value):
        add_error(details, path, "Invalid email")
    if regex is not None and not regex.match(value):
        add_error(details, path, "Invalid")
    if enum is not None and value not in enum:
        add_error(details, path, f"Invalid enum value. Expected {' | '.join(repr(e) for e in enum)}")
    return value


def check_int(details, data, key, min_value=None, max_value=None, required=True,
              default=None, allow_none=False, label=None, coerce=False, positive=False):
    path = label or key
    if key not in data or data.get(key) is None:
        if allow_none:
            return None
        if required:
            add_error(details, path, "Required")
            return None
        return default
    value = data.get(key)
    if coerce and isinstance(value, str):
        try:
            value = int(value.strip())
        except ValueError:
            add_error(details, path, "Expected number, received nan")
            return None
    if isinstance(value, bool) or not is_int(value):
        if isinstance(value, float) or (isinstance(value, str) and _looks_float(value)):
            add_error(details, path, "Expected integer, received float")
        else:
            add_error(details, path, "Expected number, received " + type(value).__name__)
        return None
    value = int(value)
    if positive and value <= 0:
        add_error(details, path, "Number must be greater than 0")
    if min_value is not None and value < min_value:
        add_error(details, path, f"Number must be greater than or equal to {min_value}")
    if max_value is not None and value > max_value:
        add_error(details, path, f"Number must be less than or equal to {max_value}")
    return value


def _looks_float(value):
    try:
        float(value)
        return True
    except (TypeError, ValueError):
        return False


def check_number(details, data, key, required=True, default=None, allow_none=False, label=None):
    path = label or key
    if key not in data or data.get(key) is None:
        if allow_none:
            return None
        if required:
            add_error(details, path, "Required")
            return None
        return default
    value = data.get(key)
    if not is_number(value):
        add_error(details, path, "Expected number, received " + type(value).__name__)
        return None
    return value


def check_bool(details, data, key, required=True, default=None, label=None):
    path = label or key
    if key not in data or data.get(key) is None:
        if required:
            add_error(details, path, "Required")
            return None
        return default
    value = data.get(key)
    if not isinstance(value, bool):
        add_error(details, path, "Expected boolean, received " + type(value).__name__)
        return None
    return value

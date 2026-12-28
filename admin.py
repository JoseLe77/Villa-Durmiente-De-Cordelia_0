"""Operaciones de administración: contenido, usuarios, reseñas, media,
reglas de precio, iCal, Google Calendar, pagos, ajustes, theme y stats.
"""
from villa_data import query, query_one, get_db


# ---------------------------------------------------------------- contenido

def get_content():
    return query("SELECT key, value_es, value_en FROM content_blocks")


def update_content(key, value_es, value_en):
    conn = get_db()
    try:
        conn.execute(
            "INSERT INTO content_blocks (key, value_es, value_en) VALUES (?, ?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value_es = excluded.value_es, value_en = excluded.value_en",
            (key, value_es, value_en),
        )
        conn.commit()
    finally:
        conn.close()


def reset_content():
    conn = get_db()
    try:
        conn.execute("DELETE FROM content_blocks")
        # Reiniciar con los valores originales del seed (content.json)
        conn.commit()
    finally:
        conn.close()


# ---------------------------------------------------------------- theme

def get_theme():
    return query_one("SELECT * FROM theme_settings WHERE id = 1") or {
        "header": "#1B2E23", "footer": "#122018", "body": "#F4F1EA",
        "primary": "#1B2E23", "text": "#2C221E", "header_text": "#F4F1EA",
        "footer_text": "#F4F1EA", "surface": "#FAF9F6", "accent": "#8C6D53",
        "logo_negative": 1,
    }


def update_theme(patch):
    conn = get_db()
    try:
        conn.execute(
            """UPDATE theme_settings SET
               "header" = COALESCE(?, "header"), "footer" = COALESCE(?, "footer"),
               "body" = COALESCE(?, "body"), "primary" = COALESCE(?, "primary"),
               "text" = COALESCE(?, "text"), "header_text" = COALESCE(?, "header_text"),
               "footer_text" = COALESCE(?, "footer_text"), "surface" = COALESCE(?, "surface"),
               "accent" = COALESCE(?, "accent"), "logo_negative" = COALESCE(?, "logo_negative")
             WHERE id = 1""",
            (
                patch.get("header", get_theme()["header"]),
                patch.get("footer", get_theme()["footer"]),
                patch.get("body", get_theme()["body"]),
                patch.get("primary", get_theme()["primary"]),
                patch.get("text", get_theme()["text"]),
                patch.get("headerText", get_theme()["header_text"]),
                patch.get("footerText", get_theme()["footer_text"]),
                patch.get("surface", get_theme()["surface"]),
                patch.get("accent", get_theme()["accent"]),
                patch.get("logoNegative", get_theme()["logo_negative"]),
            ),
        )
        conn.commit()
    finally:
        conn.close()


# ---------------------------------------------------------------- site settings

def get_site_settings():
    return query_one("SELECT * FROM site_settings WHERE id = 1") or {
        "email": "", "phone": "", "address_es": "", "address_en": "",
        "latitude": None, "longitude": None, "maps_query": "",
        "airbnb_url": "", "vrbo_url": "", "instagram_url": "",
        "facebook_url": "", "whatsapp_url": "", "escapadarural_url": "", "tiktok_url": "",
    }


def update_site_settings(patch):
    conn = get_db()
    try:
        conn.execute(
            """UPDATE site_settings SET
               email = COALESCE(?, email), phone = COALESCE(?, phone),
               address_es = COALESCE(?, address_es), address_en = COALESCE(?, address_en),
               latitude = COALESCE(?, latitude), longitude = COALESCE(?, longitude),
               maps_query = COALESCE(?, maps_query), airbnb_url = COALESCE(?, airbnb_url),
               vrbo_url = COALESCE(?, vrbo_url), instagram_url = COALESCE(?, instagram_url),
               facebook_url = COALESCE(?, facebook_url), whatsapp_url = COALESCE(?, whatsapp_url),
               escapadarural_url = COALESCE(?, escapadarural_url), tiktok_url = COALESCE(?, tiktok_url)
             WHERE id = 1""",
            tuple(patch.get(k) if patch.get(k) is not None else None for k in [
                "email", "phone", "address_es", "address_en", "latitude", "longitude",
                "maps_query", "airbnb_url", "vrbo_url", "instagram_url", "facebook_url",
                "whatsapp_url", "escapadarural_url", "tiktok_url",
            ]),
        )
        conn.commit()
    finally:
        conn.close()


# ---------------------------------------------------------------- usuarios

def get_users():
    return query("SELECT id, email, name, role, active, created_at FROM users ORDER BY id")


def get_user(user_id):
    return query_one("SELECT * FROM users WHERE id = ?", (user_id,))


def create_user(data):
    from auth import hash_password
    cur = query_one(
        "INSERT INTO users (email, password_hash, name, role, active) VALUES (?, ?, ?, ?, 1) RETURNING id",
        (data["email"].strip().lower(), hash_password(data["password"]), data["name"],
         data["role"]),
    )
    return cur


def update_user(user_id, patch):
    conn = get_db()
    try:
        cols = []
        params = []
        if "name" in patch:
            cols.append("name = ?")
            params.append(patch["name"])
        if "role" in patch:
            cols.append("role = ?")
            params.append(patch["role"])
        if "active" in patch:
            cols.append("active = ?")
            params.append(1 if patch["active"] else 0)
        if cols:
            params.append(user_id)
            sql = f"UPDATE users SET {', '.join(cols)} WHERE id = ?"
            conn.execute(sql, params)
            conn.commit()
    finally:
        conn.close()


def delete_user(user_id):
    conn = get_db()
    try:
        conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
        conn.commit()
    finally:
        conn.close()


# ---------------------------------------------------------------- reseñas (admin)

def get_all_reviews_rows():
    return query(
        """SELECT id, source, author, author_last_name AS author_last_name,
                  author_email AS author_email, rating, text, lang, date, published
           FROM reviews ORDER BY date DESC, id DESC"""
    )


def create_review(data):
    conn = get_db()
    try:
        conn.execute(
            """INSERT INTO reviews (source, author, author_last_name, author_email, rating, text, lang, date, published)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)""",
            (data["source"], data["author"], data.get("authorLastName", "") or "",
             data.get("authorEmail", "") or "", data["rating"], data["text"],
             data.get("lang", "es"), data.get("date", "2026-01-01")),
        )
        conn.commit()
    finally:
        conn.close()


def update_review(review_id, patch):
    conn = get_db()
    try:
        sets = []
        params = []
        if "source" in patch:
            sets.append("source = ?")
            params.append(patch["source"])
        if "author" in patch:
            sets.append("author = ?")
            params.append(patch["author"])
        if "rating" in patch:
            sets.append("rating = ?")
            params.append(patch["rating"])
        if "text" in patch:
            sets.append("text = ?")
            params.append(patch["text"])
        if "lang" in patch:
            sets.append("lang = ?")
            params.append(patch["lang"])
        if "published" in patch:
            sets.append("published = ?")
            params.append(1 if patch["published"] else 0)
        if sets:
            params.append(review_id)
            conn.execute(f"UPDATE reviews SET {', '.join(sets)} WHERE id = ?", params)
            conn.commit()
    finally:
        conn.close()


def delete_review(review_id):
    conn = get_db()
    try:
        conn.execute("DELETE FROM reviews WHERE id = ?", (review_id,))
        conn.commit()
    finally:
        conn.close()


# ---------------------------------------------------------------- media

def get_media_rows():
    return query("SELECT * FROM media ORDER BY collection, sort_order, id")


def get_media_item(media_id):
    return query_one("SELECT * FROM media WHERE id = ?", (media_id,))


# ---------------------------------------------------------------- reglas de precio

def get_rate_rules():
    return query("SELECT * FROM rate_rules ORDER BY villa_id, start_date, id")


def get_active_rate_rules(villa_id, from_date=None, to_date=None):
    sql = "SELECT * FROM rate_rules WHERE villa_id = ? AND active = 1"
    params = [villa_id]
    if from_date and to_date:
        sql += " AND start_date <= ? AND end_date >= ?"
        params += [to_date, from_date]
    sql += " ORDER BY priority DESC, updated_at DESC"
    return query(sql, params)


# ---------------------------------------------------------------- iCal

def get_ical_feeds():
    return query("SELECT * FROM ical_feeds ORDER BY id")


def create_ical_feed(villa_id, platform):
    conn = get_db()
    try:
        conn.execute(
            "INSERT INTO ical_feeds (villa_id, platform, export_token) VALUES (?, ?, ?)",
            (villa_id, platform, f"token-{villa_id}-{platform}"),
        )
        conn.commit()
        row = query_one("SELECT * FROM ical_feeds ORDER BY id DESC LIMIT 1")
        return row
    finally:
        conn.close()


def delete_ical_feed(feed_id):
    conn = get_db()
    try:
        conn.execute("DELETE FROM ical_feeds WHERE id = ?", (feed_id,))
        conn.commit()
    finally:
        conn.close()

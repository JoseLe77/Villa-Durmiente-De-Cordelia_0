"""Envío de correos del formulario de contacto mediante SMTP."""
import html
import logging
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr, formatdate, make_msgid

import config

logger = logging.getLogger(__name__)

BRAND = "Villa Durmiente de Cordelia"

TEXT = {
    "es": {
        "admin_kicker": "Nueva consulta web",
        "admin_title": "Nuevo mensaje de contacto",
        "admin_intro": "Has recibido una nueva consulta desde el formulario de contacto de la web.",
        "label_name": "Nombre",
        "label_email": "Email",
        "label_phone": "Teléfono",
        "label_subject": "Asunto",
        "label_message": "Mensaje",
        "phone_missing": "No indicado",
        "reply_note": "Responde a este correo para contestar directamente a {name}.",
        "sent_from": "Enviado desde el formulario de contacto de la web.",
        "visitor_subject": "Hemos recibido tu mensaje · Villa Durmiente de Cordelia",
        "visitor_kicker": "Gracias por escribirnos",
        "visitor_title": "Hemos recibido tu mensaje",
        "visitor_greeting": "Hola {name},",
        "visitor_intro": (
            "Gracias por ponerte en contacto con Villa Durmiente de Cordelia. "
            "Hemos recibido tu consulta y te responderemos lo antes posible."
        ),
        "visitor_summary": "Resumen de tu mensaje",
        "visitor_contact": (
            "Si necesitas añadir algo, puedes responder directamente a este correo "
            "o contactarnos en {email} o en el {phone}."
        ),
        "visitor_signoff": "Un saludo,",
        "visitor_team": "El equipo de Villa Durmiente de Cordelia",
        "address": "Huerta de Valdecarábanos, Toledo, España",
    },
    "en": {
        "admin_kicker": "New website enquiry",
        "admin_title": "New contact message",
        "admin_intro": "You have received a new enquiry through the website contact form.",
        "label_name": "Name",
        "label_email": "Email",
        "label_phone": "Phone",
        "label_subject": "Subject",
        "label_message": "Message",
        "phone_missing": "Not provided",
        "reply_note": "Reply to this email to answer {name} directly.",
        "sent_from": "Sent from the website contact form.",
        "visitor_subject": "We've received your message · Villa Durmiente de Cordelia",
        "visitor_kicker": "Thank you for contacting us",
        "visitor_title": "We've received your message",
        "visitor_greeting": "Hello {name},",
        "visitor_intro": (
            "Thank you for contacting Villa Durmiente de Cordelia. "
            "We have received your enquiry and will get back to you as soon as possible."
        ),
        "visitor_summary": "Summary of your message",
        "visitor_contact": (
            "If you need to add anything, simply reply to this email "
            "or contact us at {email} or on {phone}."
        ),
        "visitor_signoff": "Kind regards,",
        "visitor_team": "The Villa Durmiente de Cordelia team",
        "address": "Huerta de Valdecarábanos, Toledo, Spain",
    },
}


def smtp_configured():
    return bool(
        (config.SMTP_HOST or "").strip()
        and (config.CONTACT_TO or "").strip()
        and (config.CONTACT_FROM or config.SMTP_USER or "").strip()
    )


def _clean_header(value, max_len=200):
    text = str(value or "").replace("\r", " ").replace("\n", " ").strip()
    return text[:max_len]


def _recipients():
    return [addr.strip() for addr in str(config.CONTACT_TO or "").split(",") if addr.strip()]


def _content_value(key, lang, default):
    try:
        from villa_data import query_one
        row = query_one(
            "SELECT value_es, value_en FROM content_blocks WHERE key = ?", (key,)
        )
        if row:
            value = row.get("value_en") if lang == "en" else row.get("value_es")
            if not value and lang == "en":
                value = row.get("value_es")
            if value:
                return value
    except Exception:
        logger.debug("No se pudo leer el bloque de contenido %s", key, exc_info=True)
    return default


def _site_info(lang):
    return {
        "brand": _content_value("brand_name", lang, BRAND),
        "email": _content_value("contacto_email_value", lang, "villadurmientedecordelia@gmail.com"),
        "phone": _content_value("contacto_phone_value", lang, "+34 656 56 11 18"),
        "address": _content_value(
            "contacto_address_value", lang, TEXT[lang]["address"]
        ),
    }


def _html_paragraphs(text):
    escaped = html.escape(str(text or "")).strip()
    return escaped.replace("\r\n", "\n").replace("\n", "<br>\n")


def _email_shell(lang, site, kicker, title, body_html, preheader):
    """Plantilla HTML sobria y compatible con clientes de correo."""
    return f"""<!DOCTYPE html>
<html lang="{lang}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>{html.escape(title)}</title>
</head>
<body style="margin:0;padding:0;background-color:#F4F1EA;color:#2C221E;font-family:Arial,Helvetica,sans-serif;">
  <div style="display:none;font-size:1px;color:#F4F1EA;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;">{html.escape(preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F4F1EA;padding:32px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:620px;background-color:#FAF9F6;border:1px solid #E5DED3;border-radius:2px;overflow:hidden;">
          <tr>
            <td style="background-color:#1B2E23;padding:32px 36px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td style="padding:0 0 12px 0;font-family:Arial,Helvetica,sans-serif;font-size:10px;line-height:16px;letter-spacing:2.5px;text-transform:uppercase;color:#B9A48F;font-weight:600;">{html.escape(kicker)}</td>
                </tr>
                <tr>
                  <td style="padding:0 0 4px 0;font-family:Georgia,Cambria,'Times New Roman',serif;font-size:24px;line-height:32px;letter-spacing:1.5px;text-transform:uppercase;color:#F4F1EA;font-weight:normal;">{html.escape(site['brand'])}</td>
                </tr>
                <tr>
                  <td style="padding:0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#D8D3C7;letter-spacing:0.4px;">{html.escape(site['address'])}</td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:34px 36px 28px 36px;">
              {body_html}
            </td>
          </tr>
          <tr>
            <td style="background-color:#F0EDE5;border-top:1px solid #E5DED3;padding:20px 36px;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:18px;color:#7C7066;">
              <strong style="color:#1B2E23;font-weight:600;">{html.escape(site['brand'])}</strong><br />
              {html.escape(site['address'])}<br />
              <a href="mailto:{html.escape(site['email'])}" style="color:#5E4E40;text-decoration:none;">{html.escape(site['email'])}</a>
              &nbsp;·&nbsp;
              <a href="tel:{html.escape(site['phone'].replace(' ', ''))}" style="color:#5E4E40;text-decoration:none;">{html.escape(site['phone'])}</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""


def _detail_row(label, value_html, value_style="color:#2C221E;"):
    return (
        f'<tr>'
        f'<td valign="top" style="padding:0 18px 12px 0;width:110px;font-family:Arial,Helvetica,sans-serif;'
        f'font-size:10px;line-height:18px;letter-spacing:1.6px;text-transform:uppercase;color:#8A7D72;'
        f'font-weight:600;">{html.escape(label)}</td>'
        f'<td valign="top" style="padding:0 0 12px 0;font-family:Arial,Helvetica,sans-serif;font-size:14px;'
        f'line-height:20px;{value_style}">{value_html}</td>'
        f'</tr>'
    )


def _admin_email(lang, site, name, email, phone, subject, message):
    t = TEXT[lang]
    phone_display = phone or t["phone_missing"]
    details = "".join([
        _detail_row(t["label_name"], html.escape(name)),
        _detail_row(
            t["label_email"],
            f'<a href="mailto:{html.escape(email)}" style="color:#1B2E23;text-decoration:underline;">{html.escape(email)}</a>',
        ),
        _detail_row(
            t["label_phone"],
            html.escape(phone_display),
            "color:#6F6258;" if not phone else "color:#2C221E;",
        ),
        _detail_row(t["label_subject"], html.escape(subject)),
    ])
    body_html = f"""
      <h1 style="margin:0 0 10px 0;font-family:Georgia,Cambria,'Times New Roman',serif;font-size:26px;line-height:34px;font-weight:normal;color:#1B2E23;">{html.escape(t['admin_title'])}</h1>
      <p style="margin:0 0 24px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:20px;color:#6F6258;">{html.escape(t['admin_intro'])}</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px 0;padding:18px 20px;background-color:#FFFFFF;border:1px solid #E9E3D9;border-left:3px solid #8C6D53;">
        {details}
      </table>
      <p style="margin:0 0 8px 0;font-family:Arial,Helvetica,sans-serif;font-size:10px;line-height:16px;letter-spacing:1.6px;text-transform:uppercase;color:#8A7D72;font-weight:600;">{html.escape(t['label_message'])}</p>
      <div style="margin:0 0 26px 0;padding:16px 18px;background-color:#FFFFFF;border:1px solid #E9E3D9;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:22px;color:#2C221E;white-space:pre-line;">{_html_paragraphs(message)}</div>
      <p style="margin:0;padding-top:18px;border-top:1px solid #E9E3D9;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:18px;color:#7C7066;">
        {html.escape(t['reply_note'].format(name=name))}<br />
        {html.escape(t['sent_from'])}
      </p>"""
    return _email_shell(
        lang, site, t["admin_kicker"], t["admin_title"], body_html,
        f"{name} · {subject}",
    )


def _visitor_email(lang, site, name, email, phone, subject, message):
    t = TEXT[lang]
    contact_line = t["visitor_contact"].format(email=site["email"], phone=site["phone"])
    body_html = f"""
      <h1 style="margin:0 0 18px 0;font-family:Georgia,Cambria,'Times New Roman',serif;font-size:26px;line-height:34px;font-weight:normal;color:#1B2E23;">{html.escape(t['visitor_title'])}</h1>
      <p style="margin:0 0 12px 0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:22px;color:#2C221E;">{html.escape(t['visitor_greeting'].format(name=name))}</p>
      <p style="margin:0 0 22px 0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:22px;color:#4E4239;">{html.escape(t['visitor_intro'])}</p>
      <div style="margin:0 0 22px 0;padding:18px 20px;background-color:#FFFFFF;border:1px solid #E9E3D9;border-left:3px solid #8C6D53;">
        <p style="margin:0 0 10px 0;font-family:Arial,Helvetica,sans-serif;font-size:10px;line-height:16px;letter-spacing:1.6px;text-transform:uppercase;color:#8A7D72;font-weight:600;">{html.escape(t['visitor_summary'])}</p>
        <p style="margin:0 0 8px 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#6F6258;"><strong style="color:#1B2E23;font-weight:600;">{html.escape(t['label_subject'])}:</strong> {html.escape(subject)}</p>
        <p style="margin:0 0 6px 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#6F6258;"><strong style="color:#1B2E23;font-weight:600;">{html.escape(t['label_message'])}:</strong></p>
        <div style="font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:21px;color:#2C221E;white-space:pre-line;">{_html_paragraphs(message)}</div>
      </div>
      <p style="margin:0 0 22px 0;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:21px;color:#4E4239;">{html.escape(contact_line)}</p>
      <p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:21px;color:#2C221E;">
        {html.escape(t['visitor_signoff'])}<br />
        <strong style="color:#1B2E23;font-weight:600;">{html.escape(t['visitor_team'])}</strong>
      </p>"""
    return _email_shell(
        lang, site, t["visitor_kicker"], t["visitor_title"], body_html,
        t["visitor_intro"],
    )


def _plain_admin(lang, t, name, email, phone, subject, message):
    return "\n".join([
        f"{BRAND} · {t['admin_kicker']}",
        "",
        f"{t['label_name']}: {name}",
        f"{t['label_email']}: {email}",
        f"{t['label_phone']}: {phone or t['phone_missing']}",
        f"{t['label_subject']}: {subject}",
        "",
        f"{t['label_message']}:",
        str(message or "").strip(),
        "",
        "—",
        t["reply_note"].format(name=name),
        t["sent_from"],
    ])


def _plain_visitor(lang, t, site, name, subject, message):
    return "\n".join([
        f"{site['brand']}",
        "",
        t["visitor_greeting"].format(name=name),
        "",
        t["visitor_intro"],
        "",
        f"{t['visitor_summary']}:",
        f"{t['label_subject']}: {subject}",
        "",
        str(message or "").strip(),
        "",
        t["visitor_contact"].format(email=site["email"], phone=site["phone"]),
        "",
        t["visitor_signoff"],
        t["visitor_team"],
        site["address"],
    ])


def _open_smtp():
    host = config.SMTP_HOST.strip()
    port = int(config.SMTP_PORT or 587)
    context = ssl.create_default_context()
    if port == 465:
        server = smtplib.SMTP_SSL(host, port, timeout=15, context=context)
    else:
        server = smtplib.SMTP(host, port, timeout=15)
    server.ehlo()
    if port != 465:
        try:
            server.starttls(context=context)
            server.ehlo()
        except smtplib.SMTPNotSupportedError:
            pass
    if config.SMTP_USER:
        server.login(config.SMTP_USER, config.SMTP_PASS)
    return server


def _prepare_message(subject, from_name, from_addr, to_addrs, plain, html_body):
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = formataddr((from_name, from_addr))
    msg["To"] = ", ".join(to_addrs)
    msg["Date"] = formatdate(localtime=True)
    domain = from_addr.split("@", 1)[1] if "@" in from_addr else "localhost"
    msg["Message-ID"] = make_msgid(domain=domain)
    msg.set_content(plain, subtype="plain", charset="utf-8")
    msg.add_alternative(html_body, subtype="html", charset="utf-8")
    return msg


def send_contact_message(name, email, phone, subject, message, lang="es"):
    """Envía la notificación al propietario y una confirmación al visitante.

    Devuelve True si se entregó al SMTP y False si SMTP no está configurado
    (modo réplica local). Lanza excepción si SMTP está configurado y falla el
    envío principal al propietario.
    """
    if not smtp_configured():
        logger.warning(
            "SMTP no configurado; mensaje de contacto aceptado sin envío (de=%s)",
            _clean_header(email),
        )
        return False

    lang = "en" if lang == "en" else "es"
    t = TEXT[lang]
    site = _site_info(lang)
    from_addr = _clean_header(config.CONTACT_FROM or config.SMTP_USER, 254)
    to_addrs = _recipients()
    sender_email = _clean_header(email, 254)
    clean_subject = _clean_header(subject, 200) or "Consulta desde la web"
    clean_name = _clean_header(name, 120)
    clean_phone = _clean_header(phone, 50)

    admin_subject = f"{t['admin_kicker']} · {clean_subject}"
    admin_plain = _plain_admin(lang, t, clean_name, sender_email, clean_phone, clean_subject, message)
    admin_html = _admin_email(lang, site, clean_name, sender_email, clean_phone, clean_subject, message)
    admin_msg = _prepare_message(
        admin_subject, site["brand"], from_addr, to_addrs, admin_plain, admin_html
    )
    if sender_email:
        admin_msg["Reply-To"] = sender_email

    visitor_msg = None
    if sender_email:
        visitor_subject = t["visitor_subject"]
        visitor_plain = _plain_visitor(lang, t, site, clean_name, clean_subject, message)
        visitor_html = _visitor_email(lang, site, clean_name, sender_email, clean_phone, clean_subject, message)
        visitor_msg = _prepare_message(
            visitor_subject, site["brand"], from_addr, [sender_email], visitor_plain, visitor_html
        )
        visitor_msg["Reply-To"] = formataddr((site["brand"], to_addrs[0]))
        visitor_msg["Auto-Submitted"] = "auto-replied"
        visitor_msg["X-Auto-Response-Suppress"] = "All"

    server = _open_smtp()
    try:
        server.send_message(admin_msg, from_addr=from_addr, to_addrs=to_addrs)
        if visitor_msg is not None:
            try:
                server.send_message(
                    visitor_msg, from_addr=from_addr, to_addrs=[sender_email]
                )
            except Exception:
                logger.exception(
                    "No se pudo enviar la confirmación al visitante (%s)",
                    sender_email,
                )
    finally:
        try:
            server.quit()
        except Exception:
            try:
                server.close()
            except Exception:
                pass
    return True

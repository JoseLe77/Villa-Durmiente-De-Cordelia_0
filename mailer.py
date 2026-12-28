"""Envío de correos del formulario de contacto mediante SMTP."""
import logging
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr

import config

logger = logging.getLogger(__name__)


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


def send_contact_message(name, email, phone, subject, message):
    """Envía el mensaje de contacto.

    Devuelve True si se entregó al SMTP y False si SMTP no está configurado
    (modo réplica local). Lanza excepción si SMTP está configurado y falla.
    """
    if not smtp_configured():
        logger.warning(
            "SMTP no configurado; mensaje de contacto aceptado sin envío (de=%s)",
            _clean_header(email),
        )
        return False

    from_addr = _clean_header(config.CONTACT_FROM or config.SMTP_USER, 254)
    to_addrs = _recipients()
    sender_email = _clean_header(email, 254)
    clean_subject = _clean_header(subject, 200) or "Consulta desde la web"
    clean_name = _clean_header(name, 120)
    clean_phone = _clean_header(phone, 50)

    msg = EmailMessage()
    msg["Subject"] = f"[Web] {clean_subject}"
    msg["From"] = formataddr((clean_name or "Villa Durmiente de Cordelia", from_addr))
    msg["To"] = ", ".join(to_addrs)
    if sender_email:
        msg["Reply-To"] = sender_email
    msg.set_content(
        "\n".join([
            f"Nombre: {clean_name}",
            f"Email: {sender_email}",
            f"Teléfono: {clean_phone}" if clean_phone else "Teléfono: (no indicado)",
            f"Asunto: {clean_subject}",
            "",
            str(message or "").strip(),
            "",
            "— Enviado desde el formulario de contacto de la web",
        ])
    )

    host = config.SMTP_HOST.strip()
    port = int(config.SMTP_PORT or 587)
    context = ssl.create_default_context()
    if port == 465:
        server = smtplib.SMTP_SSL(host, port, timeout=15, context=context)
    else:
        server = smtplib.SMTP(host, port, timeout=15)
    try:
        server.ehlo()
        if port != 465:
            try:
                server.starttls(context=context)
                server.ehlo()
            except smtplib.SMTPNotSupportedError:
                pass
        if config.SMTP_USER:
            server.login(config.SMTP_USER, config.SMTP_PASS)
        server.send_message(msg, from_addr=from_addr, to_addrs=to_addrs)
    finally:
        try:
            server.quit()
        except Exception:
            try:
                server.close()
            except Exception:
                pass
    return True

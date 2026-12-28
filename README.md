# Villa Durmiente de Cordelia (réplica en Flask + HTML + Tailwind + JS)

Réplica de la aplicación original (Angular 22 + Express + Node.js) en:
- **Backend**: Python 3 + Flask (módulos: `villa_data.py`, `pricing.py`, `bookings.py`, `auth.py`, `admin.py`, `admin_api.py`).
- **Frontend**: HTML con plantillas Jinja2, CSS generado con **Tailwind CDN** (config en `templates/base.html`) y JavaScript vanilla (`static/js/`).

## Requisitos

- Python 3.10+
- Dependencias: `pip install -r requirements.txt`

## Ejecución

```bash
pip install -r requirements.txt
cp .env.example .env   # opcional; usa valores por defecto
python app.py
```

Servidor en `http://localhost:5000`.

## Datos

La base de datos `villa.db` (SQLite) y los uploads se copiaron de la carpeta original.
Usuarios de prueba (contraseña `password123`):
- `admin@villadurmiente.local` (rol admin)
- `owner@villadurmiente.local` (rol owner)

## Estructura

```
├── app.py               # Flask app, rutas de páginas y APIs
├── villa_data.py        # acceso a datos, i18n, theme, settings
├── pricing.py          # cotización y disponibilidad
├── bookings.py         # creación/consulta de reservas, descuentos
├── auth.py             # login, sesiones, permisos
├── admin.py            # operaciones admin (contenido, usuarios, reseñas, media, reglas, iCal)
├── admin_api.py        # APIs REST de admin
├── templates/          # plantillas Jinja2 (base + páginas + admin)
├── static/js/          # JS vanilla (api, theme, idioma, login, reservas, admin)
├── uploads/            # imágenes
├── villa.db            # base de datos
└── public/ → static/   # favicon, logo, manifest, sw.js (copiados a static/)
```

## Rutas

Páginas: `/`, `/reservas`, `/galeria`, `/resenas`, `/donde-estamos`, `/tarifas`, `/normas`, `/contacto`, `/login`, `/admin/<tab>`.

APIs: `/api/bootstrap`, `/api/theme`, `/api/settings`, `/api/villas`, `/api/villas/<id>/quote`, `/api/reviews`, `/api/bookings` (GET/POST), `/api/auth/*`, `/api/admin/*`, `/api/owner/*`.

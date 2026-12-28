// Añade el enlace de WhatsApp desde /api/settings (si está configurado).
async function initWhatsApp() {
  try {
    const res = await fetch('/api/settings');
    if (!res.ok) return;
    const s = await res.json();
    if (s.whatsappUrl) {
      const el = document.getElementById('whatsapp-url');
      if (el) el.href = s.whatsappUrl;
    }
  } catch (e) { /* ignore */ }
}

// Actualiza el enlace de login/panel según la sesión activa (como header/footer de Angular).
async function initAuthNav() {
  try {
    const res = await fetch('/api/auth/me');
    if (!res.ok) return;
    const data = await res.json();
    const user = data && data.user;
    if (!user || !user.role) return;

    const isPanel = user.role === 'admin' || user.role === 'owner';
    document.querySelectorAll('.nav-login').forEach((link) => {
      link.href = isPanel ? link.dataset.panelHref : link.dataset.accountHref;
      const label = link.querySelector('.nav-login-label');
      if (label) {
        label.textContent = isPanel ? link.dataset.labelPanel : link.dataset.labelAccount;
      }
    });
  } catch (e) { /* ignore */ }
}

// Marca el idioma activo (ES / EN) en el selector del header.
function initLangActive() {
  const lang = getLang();
  document.querySelectorAll('[data-lang]').forEach((btn) => {
    const active = btn.dataset.lang === lang;
    btn.classList.toggle('underline', active);
    btn.classList.toggle('font-medium', active);
  });
}

// Menú móvil (hamburguesa + overlay).
function initMobileMenu() {
  const btn = document.getElementById('menu-toggle');
  const menu = document.getElementById('mobile-menu');
  if (!btn || !menu) return;
  const bars = btn.querySelectorAll('.menu-bar');

  const close = () => {
    menu.classList.add('hidden');
    btn.setAttribute('aria-expanded', 'false');
    if (bars[0]) bars[0].classList.remove('rotate-45', 'translate-y-2');
    if (bars[1]) bars[1].classList.remove('opacity-0');
    if (bars[2]) bars[2].classList.remove('-rotate-45', '-translate-y-2');
  };

  btn.addEventListener('click', () => {
    const open = menu.classList.toggle('hidden') === false;
    btn.setAttribute('aria-expanded', String(open));
    if (bars[0]) bars[0].classList.toggle('rotate-45', open);
    if (bars[0]) bars[0].classList.toggle('translate-y-2', open);
    if (bars[1]) bars[1].classList.toggle('opacity-0', open);
    if (bars[2]) bars[2].classList.toggle('-rotate-45', open);
    if (bars[2]) bars[2].classList.toggle('-translate-y-2', open);
  });

  menu.addEventListener('click', (e) => {
    if (e.target === menu) close();
  });
  menu.querySelectorAll('a').forEach((a) => a.addEventListener('click', close));
}

document.addEventListener('DOMContentLoaded', () => {
  initWhatsApp();
  initAuthNav();
  initLangActive();
  initMobileMenu();
});

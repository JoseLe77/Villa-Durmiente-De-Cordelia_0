// Aplica el tema (colores) desde /api/theme, igual que ThemeService de Angular:
// convierte los hex a tripleta RGB ("27 46 35") para las variables --c-* que usa
// Tailwind (rgb(var(--c-*) / <alpha-value>)), y deriva las variantes dark/light
// mezclando con negro/blanco.
function hexToRgb(hex) {
  let h = (hex || '').replace('#', '').trim();
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const num = parseInt(h || '000000', 16);
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

function triple(hex) {
  const { r, g, b } = hexToRgb(hex);
  return `${r} ${g} ${b}`;
}

function mix(hex, target, weight) {
  const a = hexToRgb(hex);
  const b = hexToRgb(target);
  const r = Math.round(a.r * (1 - weight) + b.r * weight);
  const g = Math.round(a.g * (1 - weight) + b.g * weight);
  const bl = Math.round(a.b * (1 - weight) + b.b * weight);
  return `#${[r, g, bl].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

const DEFAULT_THEME = {
  header: '#1B2E23',
  footer: '#122018',
  body: '#F4F1EA',
  primary: '#1B2E23',
  text: '#2C221E',
  headerText: '#F4F1EA',
  footerText: '#F4F1EA',
  surface: '#FAF9F6',
  accent: '#8C6D53',
  logoNegative: true,
};

async function initTheme() {
  let theme = {};
  try {
    const res = await fetch('/api/theme');
    if (res.ok) theme = await res.json();
  } catch (e) { /* usa defaults */ }

  const c = { ...DEFAULT_THEME, ...theme };
  const root = document.documentElement.style;

  root.setProperty('--c-header', triple(c.header));
  root.setProperty('--c-footer', triple(c.footer));
  root.setProperty('--c-body', triple(c.body));
  root.setProperty('--c-primary', triple(c.primary));
  root.setProperty('--c-text', triple(c.text));
  root.setProperty('--c-header-text', triple(c.headerText ?? c.header_text));
  root.setProperty('--c-footer-text', triple(c.footerText ?? c.footer_text));
  root.setProperty('--c-surface', triple(c.surface));
  root.setProperty('--c-accent', triple(c.accent));

  root.setProperty('--c-primary-dark', triple(mix(c.primary, '#000000', 0.2)));
  root.setProperty('--c-primary-light', triple(mix(c.primary, '#ffffff', 0.18)));
  root.setProperty('--c-body-dark', triple(mix(c.body, '#000000', 0.08)));
  root.setProperty('--c-accent-light', triple(mix(c.accent, '#ffffff', 0.35)));

  const logoNegative = c.logoNegative ?? c.logo_negative === 1 ?? false;
  if (logoNegative) {
    document.documentElement.dataset.logoNegative = 'true';
  } else {
    delete document.documentElement.dataset.logoNegative;
  }
  document.querySelectorAll('header img[src*="logo"]').forEach((img) => {
    img.classList.toggle('brightness-0', Boolean(logoNegative));
    img.classList.toggle('invert', Boolean(logoNegative));
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initTheme);
} else {
  initTheme();
}

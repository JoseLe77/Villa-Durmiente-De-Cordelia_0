// ============================================================================
// Villa Durmiente de Cordelia — Panel de administración / propietarios
// JavaScript vanilla, sin dependencias. 14 pestañas, API real y permisos.
// ============================================================================
(function () {
  'use strict';

  const bootstrap = window.ADMIN_BOOTSTRAP || {};
  let currentUser = bootstrap.user || null;
  const userLang = bootstrap.lang === 'en' ? 'en' : 'es';
  const CONTENT = Object.assign({}, bootstrap.content || {});
  const accessibleTabs = Array.isArray(bootstrap.tabs) ? bootstrap.tabs.slice() : [];
  let activeTab = accessibleTabs.includes(bootstrap.activeTab)
    ? bootstrap.activeTab
    : (accessibleTabs[0] || '');

  const contentEl = document.getElementById('admin-content');
  const toastsEl = document.getElementById('adm-toasts');
  const tabsEl = document.getElementById('admin-tabs');
  const logoutBtn = document.getElementById('admin-logout');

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

  const COLOR_FIELDS = [
    ['header', 'color_header', 'Cabecera'],
    ['footer', 'color_footer', 'Pie de página'],
    ['body', 'color_body', 'Fondo del sitio'],
    ['primary', 'color_primary', 'Color principal'],
    ['text', 'color_text', 'Texto'],
    ['headerText', 'color_header_text', 'Texto de cabecera'],
    ['footerText', 'color_footer_text', 'Texto del pie'],
    ['surface', 'color_surface', 'Superficie / tarjetas'],
    ['accent', 'color_accent', 'Acento'],
  ];

  const MEDIA_COLLECTIONS = [
    ['gallery', 'Galería'],
    ['home_hero', 'Portada'],
    ['villa', 'Villa'],
    ['location', 'Ubicación'],
  ];

  const OWNER_PERMISSION_TABS = [
    ['dashboard', 'tab_dashboard'],
    ['bookings', 'tab_bookings'],
    ['ical', 'tab_ical'],
    ['pricing', 'tab_pricing'],
    ['reviews', 'tab_reviews'],
    ['texts', 'tab_texts'],
    ['media', 'tab_media'],
    ['appearance', 'tab_appearance'],
  ];

  const TAB_RENDERERS = {};
  const actions = {};
  const forms = {};
  const inputHandlers = {};
  const changeHandlers = {};

  let renderSeq = 0;

  // ------------------------------------------------------------------ utilidades

  function isAdmin() {
    return !!(currentUser && currentUser.role === 'admin');
  }

  function t(key, fallback) {
    const entry = CONTENT[key];
    if (entry && typeof entry === 'object') {
      const value = entry[userLang] || entry.es || entry.en;
      if (value !== undefined && value !== null && value !== '') return value;
    } else if (typeof entry === 'string' && entry) {
      return entry;
    }
    return fallback !== undefined ? fallback : key;
  }

  function editLabel() {
    return userLang === 'en' ? 'Edit' : 'Editar';
  }

  function esc(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function locale() {
    return userLang === 'en' ? 'en-GB' : 'es-ES';
  }

  const euroFormatter = new Intl.NumberFormat(locale(), {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });

  function money(cents) {
    const n = Number(cents);
    return euroFormatter.format(Number.isFinite(n) ? n / 100 : 0);
  }

  function centsToInput(cents) {
    const n = Number(cents) || 0;
    const s = (n / 100).toFixed(2);
    return s.endsWith('.00') ? s.slice(0, -3) : s;
  }

  function parseEuro(value) {
    let s = String(value === undefined || value === null ? '' : value)
      .trim()
      .replace(/\s/g, '')
      .replace(/€/g, '');
    if (!s) return NaN;
    if (s.includes(',') && s.includes('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else if (s.includes(',')) {
      s = s.replace(',', '.');
    }
    const n = Number(s);
    if (!Number.isFinite(n)) return NaN;
    return Math.round(n * 100);
  }

  function dateFromValue(value) {
    if (!value) return null;
    const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0));
  }

  function fmtDate(value) {
    const d = dateFromValue(value);
    if (!d) return value || '—';
    return new Intl.DateTimeFormat(locale(), {
      day: 'numeric', month: 'short', year: 'numeric',
    }).format(d);
  }

  function fmtDateTime(value) {
    const d = dateFromValue(value);
    if (!d) return value || '—';
    return new Intl.DateTimeFormat(locale(), {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    }).format(d);
  }

  function todayIso() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function currentMonthKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }

  function addMonths(monthKey, delta) {
    const [y, m] = String(monthKey).split('-').map(Number);
    const total = y * 12 + (m - 1) + delta;
    const ny = Math.floor(total / 12);
    const nm = ((total % 12) + 12) % 12 + 1;
    return `${ny}-${String(nm).padStart(2, '0')}`;
  }

  function fmtMonth(monthKey) {
    const [y, m] = String(monthKey).split('-').map(Number);
    if (!y || !m) return monthKey || '';
    return new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric' })
      .format(new Date(y, m - 1, 1));
  }

  function fmtMonthShort(monthKey) {
    const [y, m] = String(monthKey).split('-').map(Number);
    if (!y || !m) return monthKey || '';
    return new Intl.DateTimeFormat(locale(), { month: 'short', year: '2-digit' })
      .format(new Date(y, m - 1, 1));
  }

  function optionTags(items, selected) {
    return items.map(([value, label]) => (
      `<option value="${esc(value)}"${String(value) === String(selected) ? ' selected' : ''}>${esc(label)}</option>`
    )).join('');
  }

  function badge(text, cls) {
    const tone = cls === 'pending' || cls === 'warn'
      ? 'bg-amber-100 text-amber-700'
      : cls === 'confirmed' || cls === 'ok'
        ? 'bg-green-100 text-green-700'
        : cls === 'cancelled' || cls === 'error'
          ? 'bg-red-100 text-red-700'
          : 'bg-forest/10 text-forest';
    return `<span class="inline-block text-[10px] uppercase tracking-widest px-2 py-0.5 ${tone}">${esc(text)}</span>`;
  }

  function alertBox(message, type) {
    const tone = type === 'error'
      ? 'text-red-700 bg-red-50 border-red-200'
      : type === 'ok'
        ? 'text-green-700 bg-green-50 border-green-200'
        : type === 'warn'
          ? 'text-amber-800 bg-amber-50 border-amber-200'
          : 'text-earth/70 bg-earth/5 border-earth/15';
    return `<div class="text-xs px-3 py-2 border ${tone}" role="${type === 'error' ? 'alert' : 'status'}">${esc(message)}</div>`;
  }

  function loadingBox(text) {
    return `<div class="text-xs text-earth/50 text-center py-8" role="status">${esc(text || t('loading', 'Cargando…'))}</div>`;
  }

  function emptyBox(text) {
    return `<div class="text-xs text-earth/50 text-center py-8">${esc(text || t('no_data', 'No hay datos.'))}</div>`;
  }

  function pageHead(title, subtitle, extra) {
    return `
      <div class="bg-sand-light p-6 md:p-8 border border-earth/10 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h2 class="font-serif text-2xl text-forest font-light mb-1">${esc(title)}</h2>
          ${subtitle ? `<p class="text-xs text-earth/70 font-light">${esc(subtitle)}</p>` : ''}
        </div>
        ${extra ? `<div class="flex items-center gap-3 flex-wrap">${extra}</div>` : ''}
      </div>`;
  }

  function statusBadge(status) {
    const cls = status === 'confirmed' ? 'confirmed'
      : status === 'cancelled' ? 'cancelled'
      : status === 'pending' ? 'pending' : 'neutral';
    const fallback = status === 'confirmed' ? 'Confirmada'
      : status === 'cancelled' ? 'Cancelada'
      : status === 'pending' ? 'Pendiente' : String(status || '—');
    const label = CONTENT['status_' + status] ? t('status_' + status, fallback) : fallback;
    return badge(label, cls);
  }

  function paymentBadge(status) {
    const cls = status === 'paid' ? 'ok'
      : status === 'failed' || status === 'expired' ? 'error'
      : status === 'pending' ? 'pending' : 'neutral';
    const label = CONTENT['payment_status_' + status]
      ? t('payment_status_' + status, status)
      : (status || '—');
    return badge(label, cls);
  }

  function currentTabToken(token, tab) {
    return token === renderSeq && activeTab === tab;
  }

  function applyQuery(url, params) {
    const qs = new URLSearchParams();
    Object.keys(params || {}).forEach((key) => {
      const value = params[key];
      if (value !== undefined && value !== null && value !== '') qs.set(key, value);
    });
    const s = qs.toString();
    return s ? `${url}?${s}` : url;
  }

  async function withBusy(button, fn) {
    if (!button) return fn();
    if (button.disabled) return undefined;
    const old = button.innerHTML;
    button.disabled = true;
    button.innerHTML = '…';
    try {
      return await fn();
    } finally {
      if (button.isConnected) {
        button.disabled = false;
        button.innerHTML = old;
      }
    }
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* fallback */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) {
      return false;
    }
  }

  function debounce(fn, wait) {
    let timer = null;
    return function () {
      const args = arguments;
      const ctx = this;
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(ctx, args), wait);
    };
  }

  // ------------------------------------------------------------------ API

  async function api(method, url, body) {
    const init = {
      method: method || 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    };
    if (body instanceof FormData) {
      init.body = body;
    } else if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch(url, init);
    } catch (e) {
      throw new Error(t('connection_error', 'No se pudo conectar con el servidor.'));
    }
    let data = null;
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      try { data = await res.json(); } catch (e) { data = null; }
    } else {
      const text = await res.text().catch(() => '');
      data = text ? { error: text } : null;
    }
    if (res.status === 401) {
      if (!window.__admRedirecting) {
        window.__admRedirecting = true;
        toast(t('login_error', 'La sesión ha caducado. Vuelve a iniciar sesión.'), 'error');
        setTimeout(() => { window.location.href = '/login'; }, 600);
      }
      const err = new Error((data && data.error) || 'Sesión caducada.');
      err.status = 401;
      err.code = data && data.code;
      throw err;
    }
    if (!res.ok) {
      let message = data && data.error ? String(data.error) : `HTTP ${res.status}`;
      if (data && Array.isArray(data.details) && data.details.length) {
        const extra = data.details.map((d) => {
          if (!d) return '';
          if (typeof d === 'string') return d;
          return `${d.path ? d.path + ': ' : ''}${d.message || ''}`;
        }).filter(Boolean).join(' · ');
        if (extra && !message.includes(extra)) message = `${message} (${extra})`;
      }
      const err = new Error(message);
      err.status = res.status;
      err.code = data && data.code;
      err.data = data;
      throw err;
    }
    return data;
  }

  // ------------------------------------------------------------------ toasts

  function toast(message, type, timeout) {
    if (!toastsEl) return;
    const div = document.createElement('div');
    div.className = 'bg-sand-light text-earth border border-earth/15 border-l-4 shadow-lg px-4 py-3 text-xs cursor-pointer '
      + (type === 'error' ? 'border-l-red-700' : type === 'warn' ? 'border-l-amber-600' : 'border-l-green-700');
    div.textContent = String(message || '');
    div.title = 'Cerrar';
    div.addEventListener('click', () => div.remove());
    toastsEl.appendChild(div);
    setTimeout(() => { if (div.isConnected) div.remove(); }, timeout || (type === 'error' ? 7000 : 4200));
  }

  function reportError(err) {
    if (!err || err.status === 401) return;
    toast((err && err.message) || 'Se produjo un error.', 'error');
  }

  // ------------------------------------------------------------------ tema

  function hexToRgb(hex) {
    let h = String(hex || '').replace('#', '').trim();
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

  function normalizeHex(value) {
    const s = String(value || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toUpperCase();
    if (/^#[0-9a-fA-F]{3}$/.test(s)) {
      return ('#' + s.slice(1).split('').map((c) => c + c).join('')).toUpperCase();
    }
    return null;
  }

  function themeCamel(theme) {
    const raw = theme || {};
    return {
      header: raw.header || DEFAULT_THEME.header,
      footer: raw.footer || DEFAULT_THEME.footer,
      body: raw.body || DEFAULT_THEME.body,
      primary: raw.primary || DEFAULT_THEME.primary,
      text: raw.text || DEFAULT_THEME.text,
      headerText: raw.headerText || raw.header_text || DEFAULT_THEME.headerText,
      footerText: raw.footerText || raw.footer_text || DEFAULT_THEME.footerText,
      surface: raw.surface || DEFAULT_THEME.surface,
      accent: raw.accent || DEFAULT_THEME.accent,
      logoNegative: raw.logoNegative !== undefined ? Boolean(raw.logoNegative) : true,
    };
  }

  function applyThemeToDocument(theme) {
    const c = themeCamel(theme);
    const root = document.documentElement.style;
    root.setProperty('--c-header', triple(c.header));
    root.setProperty('--c-footer', triple(c.footer));
    root.setProperty('--c-body', triple(c.body));
    root.setProperty('--c-primary', triple(c.primary));
    root.setProperty('--c-text', triple(c.text));
    root.setProperty('--c-header-text', triple(c.headerText));
    root.setProperty('--c-footer-text', triple(c.footerText));
    root.setProperty('--c-surface', triple(c.surface));
    root.setProperty('--c-accent', triple(c.accent));
    root.setProperty('--c-primary-dark', triple(mix(c.primary, '#000000', 0.2)));
    root.setProperty('--c-primary-light', triple(mix(c.primary, '#ffffff', 0.18)));
    root.setProperty('--c-body-dark', triple(mix(c.body, '#000000', 0.08)));
    root.setProperty('--c-accent-light', triple(mix(c.accent, '#ffffff', 0.35)));
    if (c.logoNegative) {
      document.documentElement.dataset.logoNegative = 'true';
    } else {
      delete document.documentElement.dataset.logoNegative;
    }
    document.querySelectorAll('header img[src*="logo"]').forEach((img) => {
      img.classList.toggle('brightness-0', c.logoNegative);
      img.classList.toggle('invert', c.logoNegative);
    });
  }

  // ------------------------------------------------------------------ navegación de pestañas

  function updateTabUi() {
    if (tabsEl) {
      tabsEl.querySelectorAll('[data-admin-tab]').forEach((btn) => {
        const isActive = btn.dataset.adminTab === activeTab;
        btn.classList.toggle('border-b-2', isActive);
        btn.classList.toggle('border-forest', isActive);
        btn.classList.toggle('text-forest', isActive);
        btn.classList.toggle('text-earth/60', !isActive);
        btn.setAttribute('aria-current', isActive ? 'page' : 'false');
      });
    }
    const container = document.getElementById('admin-container');
    if (container) {
      container.classList.add('max-w-[96rem]');
      container.classList.remove('max-w-6xl');
    }
  }

  async function renderTab(tab) {
    if (!contentEl || !accessibleTabs.includes(tab)) return;
    activeTab = tab;
    updateTabUi();
    const token = ++renderSeq;
    contentEl.dataset.tab = tab;
    contentEl.innerHTML = loadingBox(t('loading', 'Cargando…'));
    const renderer = TAB_RENDERERS[tab];
    if (!renderer) {
      contentEl.innerHTML = alertBox('Esta sección no está disponible.', 'error');
      return;
    }
    try {
      await renderer(token);
    } catch (err) {
      if (!currentTabToken(token, tab)) return;
      if (err && err.status === 401) return;
      contentEl.innerHTML = `
        <div class="space-y-6">
          ${alertBox((err && err.message) || 'No se pudieron cargar los datos.', 'error')}
          <div>
            <button type="button" class="inline-flex items-center justify-center px-4 py-2 text-[10px] uppercase tracking-widest border border-earth/30 hover:bg-earth/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed" data-action="retry-tab">
              ${esc(t('dashboard_retry', 'Reintentar'))}
            </button>
          </div>
        </div>`;
    }
  }

  function navigateTo(tab, push) {
    if (!accessibleTabs.includes(tab)) return;
    if (push && tab !== activeTab) {
      try {
        window.history.pushState({ tab }, '', '/admin/' + tab);
      } catch (e) { /* sin historial */ }
    }
    renderTab(tab);
  }

  actions['retry-tab'] = () => renderTab(activeTab);

  // ------------------------------------------------------------------ delegación de eventos

  function setupDelegation() {
    if (!contentEl) return;

    contentEl.addEventListener('click', (e) => {
      const el = e.target.closest('[data-action]');
      if (!el || !contentEl.contains(el)) return;
      const fn = actions[el.dataset.action];
      if (!fn) return;
      e.preventDefault();
      Promise.resolve()
        .then(() => fn(el, e))
        .catch(reportError);
    });

    contentEl.addEventListener('submit', (e) => {
      const form = e.target.closest('form[data-form]');
      if (!form) return;
      e.preventDefault();
      const fn = forms[form.dataset.form];
      if (!fn) return;
      Promise.resolve()
        .then(() => fn(form, e))
        .catch(reportError);
    });

    contentEl.addEventListener('input', (e) => {
      const el = e.target.closest('[data-input]');
      if (!el) return;
      const fn = inputHandlers[el.dataset.input];
      if (!fn) return;
      Promise.resolve()
        .then(() => fn(el, e))
        .catch(reportError);
    });

    contentEl.addEventListener('change', (e) => {
      const el = e.target.closest('[data-change]');
      if (!el) return;
      const fn = changeHandlers[el.dataset.change];
      if (!fn) return;
      Promise.resolve()
        .then(() => fn(el, e))
        .catch(reportError);
    });
  }

  function setupShell() {
    if (tabsEl) {
      tabsEl.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-admin-tab]');
        if (!btn) return;
        navigateTo(btn.dataset.adminTab, true);
      });
    }
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async () => {
        logoutBtn.disabled = true;
        try {
          await api('POST', '/api/auth/logout');
        } catch (e) { /* redirigimos igualmente */ }
        window.location.href = '/login';
      });
    }
    window.addEventListener('popstate', () => {
      const m = window.location.pathname.match(/^\/admin\/([^/]+)/);
      const tab = m ? m[1] : '';
      if (tab && accessibleTabs.includes(tab) && tab !== activeTab) {
        renderTab(tab);
      } else if (!tab) {
        navigateTo(activeTab, false);
      }
    });
  }

  async function init() {
    if (!contentEl) return;
    setupShell();
    setupDelegation();
    try {
      const me = await api('GET', '/api/auth/me');
      if (me && me.user) {
        currentUser = me.user;
        const nameEl = document.getElementById('adm-user-name');
        if (nameEl) nameEl.textContent = currentUser.name || currentUser.email || '';
      }
    } catch (e) {
      if (e && e.status === 401) return;
    }
    if (!accessibleTabs.includes(activeTab)) {
      if (!activeTab) {
        contentEl.innerHTML = alertBox('No tienes secciones disponibles.', 'error');
        return;
      }
    }
    if (currentUser && currentUser.theme) {
      applyThemeToDocument(currentUser.theme);
    }
    renderTab(activeTab);
  }

  // ==========================================================================
  // 1. Resumen (dashboard)
  // ==========================================================================

  const dashboardState = { month: currentMonthKey(), data: null };

  function isoLocalDate(d) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function dashDecimal(value) {
    return new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 }).format(Number(value) || 0);
  }

  function dashTrend(value) {
    if (value === null || value === undefined) return '—';
    return `${value > 0 ? '+' : ''}${dashDecimal(value)}%`;
  }

  function dashPoints(value) {
    if (value === null || value === undefined) return '—';
    return `${value > 0 ? '+' : ''}${dashDecimal(value)} pts`;
  }

  function dashTrendClass(value) {
    if (value === null || value === undefined || Number(value) === 0) return 'text-earth/50';
    return value > 0 ? 'text-green-700' : 'text-red-700';
  }

  function dashEuros(cents) {
    return new Intl.NumberFormat(locale(), {
      style: 'currency', currency: 'EUR', maximumFractionDigits: 0,
    }).format((Number(cents) || 0) / 100);
  }

  function dashDateRange(b) {
    const format = new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short' });
    return `${format.format(dateFromValue(b.checkIn))} – ${format.format(dateFromValue(b.checkOut))}`;
  }

  function dashTodayLabel() {
    return new Intl.DateTimeFormat(locale(), {
      day: 'numeric', month: 'long', year: 'numeric',
    }).format(new Date());
  }

  function dashShortMonth(monthKey) {
    const [y, m] = String(monthKey || '').split('-').map(Number);
    if (!y || !m) return monthKey || '';
    return new Intl.DateTimeFormat(locale(), { month: 'short' })
      .format(new Date(Date.UTC(y, m - 1, 1)));
  }

  function dashStatusClass(status) {
    if (status === 'pending') return 'bg-amber-100 text-amber-700';
    if (status === 'confirmed') return 'bg-green-100 text-green-700';
    return 'bg-red-100 text-red-700';
  }

  function dashCalendarHtml(monthKey, data) {
    const [year, monthNumber] = String(monthKey || '').split('-').map(Number);
    if (!year || !monthNumber) return '';
    const DAY_MS = 86400000;
    const dayNumber = (value) => {
      const [y, m, d] = String(value).slice(0, 10).split('-').map(Number);
      return Date.UTC(y, m - 1, d) / DAY_MS;
    };
    const firstDay = new Date(Date.UTC(year, monthNumber - 1, 1));
    const totalDays = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    const leading = (firstDay.getUTCDay() + 6) % 7;
    const monthStart = `${monthKey}-01`;
    const monthEnd = `${addMonths(monthKey, 1)}-01`;
    const occupied = new Set();
    const cal = (data && data.calendar) || {};
    if (cal.month === monthKey) {
      (cal.ranges || []).forEach((range) => {
        const startDay = Math.max(dayNumber(range.checkIn), dayNumber(monthStart));
        const endDay = Math.min(dayNumber(range.checkOut), dayNumber(monthEnd));
        for (let day = startDay; day < endDay; day += 1) {
          const date = new Date(day * DAY_MS);
          if (date.getUTCFullYear() === year && date.getUTCMonth() === monthNumber - 1) {
            occupied.add(date.getUTCDate());
          }
        }
      });
    }
    const weekdays = Array.from({ length: 7 }, (_, index) => (
      new Intl.DateTimeFormat(locale(), { weekday: 'short' }).format(
        new Date(Date.UTC(2024, 0, 1 + index)),
      )
    ));
    const today = todayIso();
    const cells = [];
    const prevDays = new Date(Date.UTC(year, monthNumber - 1, 0)).getUTCDate();
    for (let offset = leading - 1; offset >= 0; offset -= 1) {
      const day = prevDays - offset;
      cells.push({ day, inMonth: false, occupied: false, isToday: false });
    }
    for (let day = 1; day <= totalDays; day += 1) {
      const iso = `${year}-${String(monthNumber).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      cells.push({ day, inMonth: true, occupied: occupied.has(day), isToday: iso === today });
    }
    let nextDay = 1;
    while (cells.length % 7 !== 0) {
      cells.push({ day: nextDay, inMonth: false, occupied: false, isToday: false });
      nextDay += 1;
    }
    const cellsHtml = cells.map((cell) => {
      let cls = 'py-2 border border-transparent transition-colors';
      if (!cell.inMonth) cls += ' text-earth/20';
      if (cell.inMonth && cell.occupied) cls += ' bg-forest text-sand-light';
      if (cell.isToday) cls += ' ring-1 ring-earth-clay';
      if (cell.isToday || cell.occupied) cls += ' font-medium';
      const title = cell.occupied ? ` title="${esc(t('dashboard_calendar_occupied', 'Noche ocupada'))}"` : '';
      return `<div class="${cls}"${title}>${cell.day}</div>`;
    }).join('');
    return `
      <div class="grid grid-cols-7 gap-1 text-center text-[9px] uppercase tracking-wider text-earth/45 mb-2">
        ${weekdays.map((label) => `<span>${esc(label)}</span>`).join('')}
      </div>
      <div class="grid grid-cols-7 gap-1 text-center text-xs">${cellsHtml}</div>
      <div class="flex items-center gap-4 mt-4 text-[10px] text-earth/55">
        <span class="flex items-center gap-1.5">
          <span class="w-2.5 h-2.5 bg-forest"></span>${esc(t('dashboard_calendar_occupied', 'Noche ocupada'))}
        </span>
        <span class="flex items-center gap-1.5">
          <span class="w-2.5 h-2.5 border border-earth/30"></span>${esc(t('dashboard_calendar_free', 'Noche libre'))}
        </span>
      </div>`;
  }

  function dashboardHtml(data) {
    const d = data || {};
    const kpis = d.kpis || {};
    const monthlyRevenue = Array.isArray(d.monthlyRevenue) ? d.monthlyRevenue : [];
    const annual = d.annualOccupancy || {};
    const calendar = d.calendar || {};
    const month = calendar.month || dashboardState.month;
    const marketMax = Math.max(1, ...monthlyRevenue.map((m) => Number(m.cents) || 0));
    const barHeight = (cents) => Math.max(0, Math.round(((Number(cents) || 0) / marketMax) * 100));
    const donutRadius = 52;
    const donutCircumference = 2 * Math.PI * donutRadius;
    const pct = Number(annual.pct) || 0;
    const donutDash = `${(Math.min(100, Math.max(0, pct)) / 100) * donutCircumference} ${donutCircumference}`;

    const upcomingRows = (Array.isArray(d.upcomingBookings) ? d.upcomingBookings : []).map((b) => `
      <tr class="border-t border-earth/10">
        <td class="py-3 pr-3">
          <div class="text-forest">${esc(b.guestName || '—')}</div>
          <div class="text-[11px] text-earth/50">${esc(b.villaName || '')}</div>
        </td>
        <td class="py-3 pr-3 text-xs text-earth/70">${esc(dashDateRange(b))}</td>
        <td class="py-3 pr-3">
          <span class="inline-block text-[9px] uppercase tracking-widest px-2 py-1 ${dashStatusClass(b.status)}">${esc(t('status_' + b.status, b.status))}</span>
        </td>
        <td class="py-3 text-right text-xs text-earth/80">${esc(dashEuros(b.totalCents))}</td>
      </tr>`).join('');
    const recentRows = (Array.isArray(d.recentBookings) ? d.recentBookings : []).map((b) => `
      <div class="flex items-center justify-between gap-3 py-3 border-t border-earth/10 first:border-t-0">
        <div class="min-w-0">
          <p class="text-sm text-forest truncate">${esc(b.guestName || '—')}</p>
          <p class="text-[11px] text-earth/50 truncate">${esc(b.villaName || '')} · ${esc(dashDateRange(b))}</p>
        </div>
        <span class="shrink-0 text-[9px] uppercase tracking-widest px-2 py-1 ${dashStatusClass(b.status)}">${esc(t('status_' + b.status, b.status))}</span>
      </div>`).join('');

    return `
      <div class="space-y-6">
        <div class="flex flex-col md:flex-row md:items-end justify-between gap-3">
          <div>
            <h2 class="font-serif text-2xl md:text-3xl text-forest font-light">
              ${esc(t('dashboard_title', 'Resumen'))}
            </h2>
            <p class="text-xs text-earth/60 font-light mt-1">${esc(t('dashboard_subtitle', 'Actividad de reservas, ingresos y ocupación.'))}</p>
          </div>
          <p class="text-[10px] uppercase tracking-[0.3em] text-earth/50">${esc(dashTodayLabel())}</p>
        </div>

        <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <article class="bg-sand-light border border-earth/10 p-5 flex items-start justify-between gap-3">
            <div>
              <p class="text-[10px] uppercase tracking-[0.2em] text-earth/50">
                ${esc(t('dashboard_active_bookings', 'Reservas activas'))}
              </p>
              <p class="font-serif text-3xl text-forest mt-2 leading-none">${esc(kpis.activeBookings !== undefined ? kpis.activeBookings : 0)}</p>
              <p class="text-[11px] text-earth/60 mt-2">${esc(kpis.pendingBookings || 0)} ${esc(t('dashboard_pending', 'pendientes'))}</p>
            </div>
            <span class="w-10 h-10 rounded-full bg-forest/10 text-forest flex items-center justify-center">
              <svg viewBox="0 0 24 24" class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.6">
                <rect x="3" y="5" width="18" height="16" rx="2" />
                <path d="M3 10h18M8 3v4M16 3v4" />
              </svg>
            </span>
          </article>

          <article class="bg-sand-light border border-earth/10 p-5 flex items-start justify-between gap-3">
            <div>
              <p class="text-[10px] uppercase tracking-[0.2em] text-earth/50">
                ${esc(t('dashboard_new_clients', 'Nuevos clientes'))}
              </p>
              <p class="font-serif text-3xl text-forest mt-2 leading-none">${esc(kpis.newClients !== undefined ? kpis.newClients : 0)}</p>
              <p class="text-[11px] mt-2 ${dashTrendClass(kpis.newClientsChangePct)}">
                ${esc(dashTrend(kpis.newClientsChangePct))}
                <span class="text-earth/50">${esc(t('dashboard_vs_previous', 'vs. mes anterior'))}</span>
              </p>
            </div>
            <span class="w-10 h-10 rounded-full bg-forest/10 text-forest flex items-center justify-center">
              <svg viewBox="0 0 24 24" class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.6">
                <circle cx="9" cy="8" r="3" />
                <path d="M3 20c0-3 2.7-5 6-5s6 2 6 5" />
                <path d="M16 5a3 3 0 0 1 0 6M18 20c0-2.2-.9-3.9-2.5-4.6" />
              </svg>
            </span>
          </article>

          <article class="bg-sand-light border border-earth/10 p-5 flex items-start justify-between gap-3">
            <div>
              <p class="text-[10px] uppercase tracking-[0.2em] text-earth/50">
                ${esc(t('dashboard_revenue_month', 'Ingresos del mes'))}
              </p>
              <p class="font-serif text-3xl text-forest mt-2 leading-none">${esc(dashEuros(kpis.revenueCents))}</p>
              <p class="text-[11px] mt-2 ${dashTrendClass(kpis.revenueChangePct)}">
                ${esc(dashTrend(kpis.revenueChangePct))}
                <span class="text-earth/50">${esc(t('dashboard_vs_previous', 'vs. mes anterior'))}</span>
              </p>
            </div>
            <span class="w-10 h-10 rounded-full bg-forest/10 text-forest flex items-center justify-center">
              <svg viewBox="0 0 24 24" class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.6">
                <circle cx="12" cy="12" r="9" />
                <path d="M15 9.5c-.6-1-1.7-1.5-3-1.5-1.7 0-3 1-3 2.3 0 1.4 1.2 2 3 2.4 1.8.4 3 1 3 2.4 0 1.3-1.3 2.4-3 2.4-1.3 0-2.4-.5-3-1.5M12 6v12" />
              </svg>
            </span>
          </article>

          <article class="bg-sand-light border border-earth/10 p-5 flex items-start justify-between gap-3">
            <div>
              <p class="text-[10px] uppercase tracking-[0.2em] text-earth/50">
                ${esc(t('dashboard_occupancy', 'Ocupación actual'))}
              </p>
              <p class="font-serif text-3xl text-forest mt-2 leading-none">${esc(dashDecimal(kpis.occupancyPct !== undefined ? kpis.occupancyPct : 0))}%</p>
              <p class="text-[11px] mt-2 ${dashTrendClass(kpis.occupancyChangePts)}">
                ${esc(dashPoints(kpis.occupancyChangePts))}
                <span class="text-earth/50">${esc(t('dashboard_vs_previous', 'vs. mes anterior'))}</span>
              </p>
            </div>
            <span class="w-10 h-10 rounded-full bg-forest/10 text-forest flex items-center justify-center">
              <svg viewBox="0 0 24 24" class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.6">
                <path d="M4 20V10M10 20V5M16 20v-7M22 20H2" />
              </svg>
            </span>
          </article>
        </div>

        <div class="grid gap-6 xl:grid-cols-4">
          <section class="xl:col-span-2 bg-sand-light border border-earth/10 p-5 md:p-6">
            <div class="flex items-center justify-between mb-4">
              <h3 class="font-serif text-xl text-forest font-light">
                ${esc(t('dashboard_upcoming', 'Próximas reservas'))}
              </h3>
              <span class="text-[10px] uppercase tracking-widest text-earth/40">
                ${(d.upcomingBookings || []).length}
              </span>
            </div>
            <div class="overflow-x-auto">
              <table class="w-full text-sm font-light">
                <thead class="text-[10px] uppercase tracking-widest text-earth/50">
                  <tr>
                    <th class="py-2 text-left">${esc(t('dashboard_guest', 'Huésped'))}</th>
                    <th class="py-2 text-left">${esc(t('dashboard_dates', 'Fechas'))}</th>
                    <th class="py-2 text-left">${esc(t('dashboard_status', 'Estado'))}</th>
                    <th class="py-2 text-right">${esc(t('dashboard_total', 'Total'))}</th>
                  </tr>
                </thead>
                <tbody>
                  ${upcomingRows || `<tr><td colspan="4" class="py-6 text-center text-xs text-earth/50">${esc(t('dashboard_empty', 'No hay reservas para mostrar.'))}</td></tr>`}
                </tbody>
              </table>
            </div>
          </section>

          <section class="bg-sand-light border border-earth/10 p-5 md:p-6">
            <h3 class="font-serif text-xl text-forest font-light mb-4">
              ${esc(t('dashboard_monthly_revenue', 'Ingresos web mensuales'))}
            </h3>
            <div class="flex items-end gap-1.5 h-44">
              ${monthlyRevenue.map((point) => `
                <div class="flex-1 h-full flex flex-col justify-end items-center gap-1.5">
                  <div class="w-full bg-forest/70 hover:bg-forest transition-colors min-h-[2px]" style="height:${barHeight(point.cents)}%" title="${esc(dashShortMonth(point.month))}: ${esc(dashEuros(point.cents))}"></div>
                  <span class="text-[8px] uppercase tracking-wider text-earth/45">${esc(dashShortMonth(point.month))}</span>
                </div>`).join('')}
            </div>
          </section>

          <section class="bg-sand-light border border-earth/10 p-5 md:p-6 flex flex-col">
            <h3 class="font-serif text-xl text-forest font-light mb-4">
              ${esc(t('dashboard_annual_occupancy', 'Ocupación anual'))}
            </h3>
            <div class="flex-1 flex flex-col items-center justify-center gap-4">
              <svg viewBox="0 0 120 120" class="w-36 h-36" role="img" aria-label="${esc(dashDecimal(pct))}% ${esc(t('dashboard_occupied', 'ocupado'))}">
                <circle cx="60" cy="60" r="${donutRadius}" fill="none" stroke="rgb(var(--c-body-dark))" stroke-width="14" />
                <circle cx="60" cy="60" r="${donutRadius}" fill="none" stroke="rgb(var(--c-primary))" stroke-width="14" stroke-dasharray="${donutDash}" transform="rotate(-90 60 60)" />
                <text x="60" y="60" text-anchor="middle" font-size="18" font-family="Georgia, Cambria, serif" fill="rgb(var(--c-primary))">${esc(dashDecimal(pct))}%</text>
                <text x="60" y="74" text-anchor="middle" font-size="7" fill="rgb(var(--c-text))" opacity="0.55">${esc(t('dashboard_occupied', 'ocupado'))}</text>
              </svg>
              <div class="w-full space-y-1.5 text-[11px]">
                <div class="flex items-center justify-between gap-2">
                  <span class="flex items-center gap-2 text-earth/70">
                    <span class="w-2.5 h-2.5 rounded-full bg-forest"></span>
                    ${esc(t('dashboard_occupied', 'ocupado'))}
                  </span>
                  <span class="text-earth/60">${esc(annual.occupiedNights || 0)} ${esc(t('dashboard_nights', 'noches'))}</span>
                </div>
                <div class="flex items-center justify-between gap-2">
                  <span class="flex items-center gap-2 text-earth/70">
                    <span class="w-2.5 h-2.5 rounded-full bg-sand-dark"></span>
                    ${esc(t('dashboard_free', 'libres'))}
                  </span>
                  <span class="text-earth/60">${esc(annual.freeNights || 0)} ${esc(t('dashboard_nights', 'noches'))}</span>
                </div>
              </div>
            </div>
          </section>
        </div>

        <div class="grid gap-6 xl:grid-cols-5">
          <section class="xl:col-span-2 bg-sand-light border border-earth/10 p-5 md:p-6">
            <h3 class="font-serif text-xl text-forest font-light mb-3">
              ${esc(t('dashboard_recent', 'Reservas recientes'))}
            </h3>
            <div>
              ${recentRows || `<p class="text-xs text-earth/50 py-6 text-center">${esc(t('dashboard_empty', 'No hay reservas para mostrar.'))}</p>`}
            </div>
          </section>

          <section class="xl:col-span-3 bg-sand-light border border-earth/10 p-5 md:p-6">
            <div class="flex items-center justify-between mb-4">
              <h3 class="font-serif text-xl text-forest font-light">${esc(fmtMonth(month))}</h3>
              <div class="flex items-center gap-1">
                <button type="button" data-action="dashboard-prev-month" class="w-8 h-8 border border-earth/20 hover:bg-earth/10 transition-colors flex items-center justify-center" aria-label="${esc(t('dashboard_prev_month', 'Mes anterior'))}">‹</button>
                <button type="button" data-action="dashboard-next-month" class="w-8 h-8 border border-earth/20 hover:bg-earth/10 transition-colors flex items-center justify-center" aria-label="${esc(t('dashboard_next_month', 'Mes siguiente'))}">›</button>
              </div>
            </div>
            ${dashCalendarHtml(month, d)}
          </section>
        </div>
      </div>`;
  }

  async function renderDashboard(token) {
    const tab = 'dashboard';
    const data = await api('GET', applyQuery('/api/dashboard', { month: dashboardState.month }));
    if (!currentTabToken(token, tab)) return;
    dashboardState.data = data;
    const calMonth = data && data.calendar && data.calendar.month;
    if (calMonth && /^\d{4}-\d{2}$/.test(calMonth)) dashboardState.month = calMonth;
    contentEl.innerHTML = dashboardHtml(data || {});
  }

  actions['dashboard-prev-month'] = () => {
    dashboardState.month = addMonths(dashboardState.month, -1);
    return renderTab('dashboard');
  };

  actions['dashboard-next-month'] = () => {
    dashboardState.month = addMonths(dashboardState.month, 1);
    return renderTab('dashboard');
  };

  changeHandlers['dashboard-month'] = (el) => {
    if (!/^\d{4}-\d{2}$/.test(el.value || '')) return;
    dashboardState.month = el.value;
    return renderTab('dashboard');
  };

  TAB_RENDERERS.dashboard = renderDashboard;

  // ==========================================================================
  // 2. Textos (content_blocks)
  // ==========================================================================

  const textsState = {
    loaded: false,
    rows: [],
    saved: {},
    dirty: {},
    search: '',
    group: '',
    limit: 80,
  };

  function loadTextsRows(rows) {
    textsState.rows = (Array.isArray(rows) ? rows : []).map((r) => ({
      key: r.key,
      valueEs: r.valueEs !== undefined ? r.valueEs : '',
      valueEn: r.valueEn !== undefined ? r.valueEn : '',
      group: r.group || '',
    }));
    textsState.saved = {};
    textsState.dirty = {};
    textsState.rows.forEach((r) => {
      textsState.saved[r.key] = { valueEs: r.valueEs, valueEn: r.valueEn };
      CONTENT[r.key] = { es: r.valueEs, en: r.valueEn };
    });
  }

  function textsFiltered() {
    const q = textsState.search.trim().toLowerCase();
    return textsState.rows.filter((r) => {
      if (textsState.group && r.group !== textsState.group) return false;
      if (!q) return true;
      return [r.key, r.group, r.valueEs, r.valueEn]
        .some((v) => String(v || '').toLowerCase().includes(q));
    });
  }

  function refreshTextsDirtyUi() {
    const count = Object.keys(textsState.dirty).length;
    const saveBtn = contentEl ? contentEl.querySelector('[data-texts-save]') : null;
    if (saveBtn) saveBtn.disabled = count === 0;
  }

  function paintTexts() {
    if (!contentEl) return;
    const filtered = textsFiltered();
    const dirtyCount = Object.keys(textsState.dirty).length;

    const rowsHtml = filtered.length ? filtered.map((r) => `
      <div class="grid grid-cols-1 md:grid-cols-12 gap-3 py-3 items-start" data-text-row="${esc(r.key)}">
        <code class="md:col-span-3 text-[11px] text-earth/50 break-all pt-2">${esc(r.key)}</code>
        <textarea rows="2" aria-label="${esc(t('content_es', 'Español'))}" class="md:col-span-4 w-full bg-sand border border-earth/20 px-3 py-2 text-xs focus:outline-none focus:border-forest resize-y" data-input="texts-field" data-key="${esc(r.key)}" data-lang="valueEs">${esc(r.valueEs)}</textarea>
        <textarea rows="2" aria-label="${esc(t('content_en', 'Inglés'))}" class="md:col-span-4 w-full bg-sand border border-earth/20 px-3 py-2 text-xs focus:outline-none focus:border-forest resize-y" data-input="texts-field" data-key="${esc(r.key)}" data-lang="valueEn">${esc(r.valueEn)}</textarea>
      </div>`).join('') : `<p class="py-8 text-center text-xs text-earth/50">${esc(t('no_data', 'No hay datos.'))}</p>`;

    contentEl.innerHTML = `
      <div class="space-y-6 bg-sand-light p-6 md:p-8 border border-earth/10">
        <div class="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h2 class="font-serif text-2xl text-forest font-light mb-1">${esc(t('content_title', 'Textos'))}</h2>
            <p class="text-xs text-earth/70 font-light">${esc(t('content_desc', 'Edita los textos del sitio en español e inglés.'))}</p>
          </div>
          <div class="flex items-center gap-3">
            <input type="search" data-input="texts-search" value="${esc(textsState.search)}" placeholder="${esc(t('content_search', 'Buscar'))}" class="w-64 bg-sand border border-earth/20 px-3 py-2 text-xs focus:outline-none focus:border-forest" />
            ${isAdmin() ? `<button type="button" data-action="texts-reset" class="text-[11px] uppercase tracking-widest border border-earth/30 px-3 py-2 hover:bg-earth/10 transition-colors whitespace-nowrap">${esc(t('reset_defaults', 'Restablecer valores'))}</button>` : ''}
          </div>
        </div>

        <div class="hidden md:grid grid-cols-12 gap-3 text-[10px] uppercase tracking-widest text-earth/50 border-b border-earth/10 pb-2">
          <span class="col-span-3">${esc(t('content_key', 'Clave'))}</span>
          <span class="col-span-4">${esc(t('content_es', 'Español'))}</span>
          <span class="col-span-4">${esc(t('content_en', 'Inglés'))}</span>
        </div>

        <div class="divide-y divide-earth/10 max-h-[60vh] overflow-y-auto pr-1">
          ${rowsHtml}
        </div>

        <div class="flex items-center justify-end gap-4 pt-2">
          <span id="texts-saved-ok" class="text-xs text-green-700 hidden">✓ ${esc(t('saved_ok', 'Cambios guardados'))}</span>
          <button type="button" data-action="texts-save" data-texts-save ${dirtyCount === 0 ? 'disabled' : ''} class="px-8 py-3.5 bg-forest text-sand text-xs uppercase tracking-[0.2em] font-medium hover:bg-forest-light transition-all disabled:opacity-60 disabled:cursor-not-allowed">${esc(t('save_changes', 'Guardar cambios'))}</button>
        </div>
      </div>`;
    refreshTextsDirtyUi();
  }

  async function renderTexts(token) {
    if (!textsState.loaded) {
      const rows = await api('GET', '/api/admin/content');
      if (!currentTabToken(token, 'texts')) return;
      loadTextsRows(rows);
      textsState.loaded = true;
    }
    if (!currentTabToken(token, 'texts')) return;
    paintTexts();
  }

  inputHandlers['texts-field'] = (el) => {
    const key = el.dataset.key;
    const lang = el.dataset.lang;
    const row = textsState.rows.find((r) => r.key === key);
    if (!row || (lang !== 'valueEs' && lang !== 'valueEn')) return;
    row[lang] = el.value;
    const base = textsState.saved[key] || { valueEs: '', valueEn: '' };
    const isDirty = row.valueEs !== base.valueEs || row.valueEn !== base.valueEn;
    if (isDirty) textsState.dirty[key] = true;
    else delete textsState.dirty[key];

    const rowEl = Array.from(contentEl.querySelectorAll('[data-text-row]'))
      .find((node) => node.dataset.textRow === key);
    if (rowEl) {
      const badgeEl = rowEl.querySelector('[data-texts-dirty-badge]');
      if (badgeEl) badgeEl.classList.toggle('hidden', !isDirty);
    }
    refreshTextsDirtyUi();
  };

  let textsSearchTimer = null;
  inputHandlers['texts-search'] = (el) => {
    textsState.search = el.value || '';
    textsState.limit = 80;
    clearTimeout(textsSearchTimer);
    textsSearchTimer = setTimeout(() => {
      if (activeTab !== 'texts') return;
      paintTexts();
      const input = contentEl.querySelector('[data-input="texts-search"]');
      if (input) {
        input.focus();
        const len = input.value.length;
        try { input.setSelectionRange(len, len); } catch (e) { /* noop */ }
      }
    }, 260);
  };

  changeHandlers['texts-group'] = (el) => {
    textsState.group = el.value || '';
    textsState.limit = 80;
    if (activeTab === 'texts') paintTexts();
  };

  actions['texts-more'] = () => {
    textsState.limit += 80;
    paintTexts();
  };

  actions['texts-save'] = async (btn) => {
    const keys = Object.keys(textsState.dirty);
    if (!keys.length) return;
    const blocks = keys.map((key) => {
      const row = textsState.rows.find((r) => r.key === key);
      return {
        key,
        valueEs: row ? row.valueEs : '',
        valueEn: row ? row.valueEn : '',
        group: row ? (row.group || '') : '',
      };
    });
    try {
      await withBusy(btn, async () => {
        await api('PUT', '/api/admin/content', { blocks });
        blocks.forEach((b) => {
          textsState.saved[b.key] = { valueEs: b.valueEs, valueEn: b.valueEn };
          delete textsState.dirty[b.key];
          CONTENT[b.key] = { es: b.valueEs, en: b.valueEn };
        });
        refreshTextsDirtyUi();
        const ok = document.getElementById('texts-saved-ok');
        if (ok) { ok.classList.remove('hidden'); setTimeout(() => ok.classList.add('hidden'), 2500); }
        toast(t('saved_ok', 'Cambios guardados.'));
      });
    } finally {
      refreshTextsDirtyUi();
    }
  };

  actions['texts-reset'] = async (btn) => {
    if (!window.confirm('¿Restablecer todos los textos a sus valores por defecto? Se perderán los cambios guardados.')) return;
    await withBusy(btn, async () => {
      await api('POST', '/api/admin/content/reset');
      const rows = await api('GET', '/api/admin/content');
      loadTextsRows(rows);
      paintTexts();
      toast(t('reset_done', 'Textos restablecidos a los valores por defecto.'));
    });
  };

  TAB_RENDERERS.texts = renderTexts;

  // ==========================================================================
  // 3. Reservas (bookings)
  // ==========================================================================

  const bookingsState = {
    rows: [],
    villas: [],
    status: '',
    search: '',
    discountId: null,
  };

  function bookingsVillaName(villaId) {
    const v = (bookingsState.villas || []).find((item) => Number(item.id) === Number(villaId));
    return v ? v.name : `Villa #${villaId}`;
  }

  function bookingSourceLabel(source) {
    if (source === 'ical') return 'iCal';
    if (source === 'direct') return t('source_direct', 'Directa');
    if (source === 'airbnb') return t('source_airbnb', 'Airbnb');
    if (source === 'vrbo') return t('source_vrbo', 'Vrbo');
    return source || '—';
  }

  function filteredBookings() {
    const q = bookingsState.search.trim().toLowerCase();
    return bookingsState.rows.filter((b) => {
      if (bookingsState.status && b.status !== bookingsState.status) return false;
      if (!q) return true;
      return [
        b.id, b.guestName, b.guestEmail, b.guestPhone, b.source,
        bookingsVillaName(b.villaId), b.checkIn, b.checkOut,
      ].some((v) => String(v === undefined || v === null ? '' : v).toLowerCase().includes(q));
    });
  }

  function bookingDiscountForm(b) {
    const currentType = b.discountType && b.discountType !== 'none' ? b.discountType : 'percentage';
    const hasDiscount = b.discountType && b.discountType !== 'none';
    const currentValue = b.discountType === 'fixed'
      ? centsToInput(b.discountValue)
      : (b.discountType === 'percentage' ? String(b.discountValue || '') : (hasDiscount ? '' : '10'));
    const subtotal = b.subtotalCents !== undefined && b.subtotalCents !== null
      ? b.subtotalCents
      : (Number(b.totalCents) || 0) + (Number(b.discountCents) || 0);
    return `
      <form class="bg-sand-light p-6 border border-earth/10 space-y-4" data-form="booking-discount" data-id="${esc(b.id)}">
        <input type="hidden" name="bookingId" value="${esc(b.id)}" />
        <div class="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h3 class="font-serif text-xl text-forest font-light">Descuento reserva #${esc(b.id)}</h3>
            <p class="text-xs text-earth/60 mt-1">
              ${esc(b.guestName || '')} · Original ${esc(money(subtotal))}. Total actual ${esc(money(b.totalCents))}. Descuento actual ${esc(money(b.discountCents || 0))}.
            </p>
          </div>
          <button type="button" data-action="booking-close-discount" class="px-4 py-2 text-[10px] uppercase tracking-widest text-earth hover:underline">${esc(t('pricing_cancel', 'Cancelar'))}</button>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <label class="block text-[10px] uppercase tracking-widest text-earth/60">
            Tipo
            <select name="discountType" data-change="booking-discount-type" class="mt-1 w-full bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest">
              <option value="percentage"${currentType === 'percentage' ? ' selected' : ''}>Porcentaje (%)</option>
              <option value="fixed"${currentType === 'fixed' ? ' selected' : ''}>Importe (€)</option>
              <option value="none"${currentType === 'none' ? ' selected' : ''}>Sin descuento</option>
            </select>
          </label>
          <label class="block text-[10px] uppercase tracking-widest text-earth/60" data-discount-value-field${currentType === 'none' ? ' style="display:none"' : ''}>
            <span data-discount-value-label>${currentType === 'fixed' ? 'Importe (€)' : 'Porcentaje (%)'}</span>
            <input type="number" name="discountValue" min="0" step="${currentType === 'fixed' ? '0.01' : '1'}" value="${esc(currentValue)}"${currentType === 'none' ? ' disabled' : ''} class="mt-1 w-full bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest" />
          </label>
          <label class="sm:col-span-2 block text-[10px] uppercase tracking-widest text-earth/60">
            Motivo obligatorio
            <input type="text" name="reason" maxlength="500" required value="${esc(b.discountReason || '')}" placeholder="Ej. cliente habitual, compensación…" class="mt-1 w-full bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest" />
          </label>
        </div>
        <div class="flex justify-end gap-3">
          <button type="submit" class="px-5 py-2.5 bg-forest text-sand text-[10px] uppercase tracking-widest disabled:opacity-60">${esc(t('pricing_save', 'Guardar descuento'))}</button>
        </div>
      </form>`;
  }

  function paintBookings() {
    if (!contentEl) return;
    const rows = bookingsState.rows || [];
    const filtered = filteredBookings();
    const counts = {
      total: rows.length,
      pending: rows.filter((b) => b.status === 'pending').length,
      confirmed: rows.filter((b) => b.status === 'confirmed').length,
      cancelled: rows.filter((b) => b.status === 'cancelled').length,
    };
    const discountBooking = bookingsState.discountId
      ? rows.find((b) => Number(b.id) === Number(bookingsState.discountId))
      : null;
    if (!discountBooking && bookingsState.discountId) bookingsState.discountId = null;

    const statusItems = [
      ['', 'Todos los estados'],
      ['pending', t('status_pending', 'Pendiente')],
      ['confirmed', t('status_confirmed', 'Confirmada')],
      ['cancelled', t('status_cancelled', 'Cancelada')],
    ];

    const tableRows = filtered.map((b) => {
      const source = b.source || '';
      const isAirbnb = Boolean(b.isAirbnb) || source === 'airbnb'
        || /airbnb/i.test(String(b.guestName || ''));
      const paymentStatus = b.paymentStatus || 'unpaid';
      const locked = source !== 'direct'
        || !['pending', 'confirmed'].includes(b.status)
        || !['unpaid', 'failed', 'expired'].includes(paymentStatus);
      const discountTitle = locked
        ? 'Solo se puede modificar el descuento de reservas web directas no canceladas ni pagadas.'
        : 'Aplicar o quitar descuento';
      const discText = (b.discountCents || 0) > 0
        ? `<div class="text-xs text-earth/50">Descuento: <span class="font-medium">-${esc(money(b.discountCents))}</span>${b.discountType === 'percentage' ? ` (${esc(b.discountValue)}%)` : ''}${b.discountReason ? ` · ${esc(b.discountReason)}` : ''}</div>`
        : '';
      const webAndPromoText = [
        (b.webDiscountCents || 0) > 0
          ? `<div class="text-xs text-earth/50">${esc(userLang === 'en' ? 'Web discount' : 'Descuento web')}: -${esc(money(b.webDiscountCents))}${b.webDiscountPercent ? ` (${esc(b.webDiscountPercent)}%)` : ''}</div>`
          : '',
        b.promoCode
          ? `<div class="text-xs text-earth/50">${esc(userLang === 'en' ? 'Code' : 'Código')}: <span class="font-mono text-forest">${esc(b.promoCode)}</span>${(b.promoDiscountCents || 0) > 0 ? ` · -${esc(money(b.promoDiscountCents))}` : ''}${b.promoDiscountType === 'percent' && b.promoDiscountValue ? ` (${esc(b.promoDiscountValue)}%)` : ''}</div>`
          : '',
      ].filter(Boolean).join('');
      return `
        <tr class="border-t border-earth/10">
          <td class="p-3 whitespace-nowrap"><span class="font-medium">#${esc(b.id)}</span><div class="text-xs text-earth/50">${esc(fmtDate(b.createdAt))}</div></td>
          <td class="p-3">
            <div class="text-forest font-medium">${esc(b.guestName || '—')}</div>
            ${b.guestEmail ? `<div class="text-xs text-earth/60"><a class="hover:underline" href="mailto:${esc(b.guestEmail)}">${esc(b.guestEmail)}</a></div>` : ''}
            ${b.guestPhone ? `<div class="text-xs text-earth/60">${esc(b.guestPhone)}</div>` : ''}
            ${isAirbnb ? '' : `<div class="text-xs text-earth/50">${esc(b.guests || 0)} ${esc(t('label_guests', 'huéspedes'))} · ${esc(b.rooms || 4)} hab.</div>`}
          </td>
          <td class="p-3">
            <div>${esc(bookingsVillaName(b.villaId))}</div>
            <div class="text-xs text-earth/50">${esc(bookingSourceLabel(source))}</div>
          </td>
          <td class="p-3 whitespace-nowrap">
            ${esc(fmtDate(b.checkIn))} → ${esc(fmtDate(b.checkOut))}
            <div class="text-xs text-earth/50">${esc(b.nights || 0)} ${esc(t('dashboard_nights', 'noches'))}</div>
          </td>
          <td class="p-3 whitespace-nowrap">
            ${isAirbnb ? '<span class="text-earth/40">—</span>' : `
              <div class="font-medium">${esc(money(b.totalCents))}</div>
              ${(b.discountCents || 0) > 0 ? `<div class="text-xs text-earth/50">Subtotal: ${esc(money(b.subtotalCents))}</div>` : ''}
              ${webAndPromoText}
              ${discText}
              <div class="text-xs text-earth/50">Señal: ${esc(money(b.depositCents || 0))}</div>
              <div class="mt-1">${paymentBadge(b.paymentStatus)}</div>`}
          </td>
          <td class="p-3">
            ${isAirbnb ? statusBadge(b.status) : `
              <select data-change="booking-status" data-id="${esc(b.id)}" data-prev="${esc(b.status)}" aria-label="${esc(t('dashboard_status', 'Estado'))}" class="bg-sand border border-earth/20 px-2 py-1 text-xs focus:outline-none focus:border-forest">
                ${optionTags([
                  ['pending', t('status_pending', 'Pendiente')],
                  ['confirmed', t('status_confirmed', 'Confirmada')],
                  ['cancelled', t('status_cancelled', 'Cancelada')],
                ], b.status)}
              </select>`}
          </td>
          <td class="p-3 text-right">
            ${isAirbnb ? '<span class="text-earth/40">—</span>' : `
              <div class="space-y-2">
                <button type="button" data-action="booking-open-discount" data-id="${esc(b.id)}"${locked ? ' disabled' : ''} title="${esc(discountTitle)}" class="block ml-auto text-[10px] uppercase tracking-widest text-forest hover:underline disabled:opacity-40 disabled:cursor-not-allowed disabled:no-underline">Descuento</button>
                ${b.paymentStatus === 'paid' ? `<button type="button" data-action="booking-refund" data-id="${esc(b.id)}" class="text-[10px] uppercase tracking-widest text-red-700 hover:underline">Reembolsar</button>` : ''}
              </div>`}
          </td>
        </tr>`;
    }).join('');

    contentEl.innerHTML = `
      <div class="space-y-6">
        ${pageHead(t('tab_bookings', 'Reservas'), 'Gestión de reservas, estados y descuentos.')}

        <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <article class="bg-forest/5 border border-forest/20 p-5 flex items-start justify-between gap-3">
            <div>
              <p class="text-[10px] uppercase tracking-[0.2em] text-earth/50">${esc(t('stats_total', 'Total'))}</p>
              <p class="font-serif text-3xl text-forest mt-2 leading-none">${esc(counts.total)}</p>
              <p class="text-[11px] text-earth/60 mt-2">${esc(userLang === 'en' ? 'All bookings' : 'Todas las reservas')}</p>
            </div>
            <span class="w-10 h-10 rounded-full bg-forest/10 text-forest flex items-center justify-center shrink-0" aria-hidden="true">
              <svg viewBox="0 0 24 24" class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.6">
                <rect x="3" y="5" width="18" height="16" rx="2" />
                <path d="M3 10h18M8 3v4M16 3v4" />
              </svg>
            </span>
          </article>
          <article class="bg-amber-50 border border-amber-200 p-5 flex items-start justify-between gap-3">
            <div>
              <p class="text-[10px] uppercase tracking-[0.2em] text-amber-800">${esc(t('status_pending', 'Pendiente'))}</p>
              <p class="font-serif text-3xl text-amber-800 mt-2 leading-none">${esc(counts.pending)}</p>
              <p class="text-[11px] text-amber-700 mt-2">${esc(userLang === 'en' ? 'Awaiting confirmation' : 'Por confirmar')}</p>
            </div>
            <span class="w-10 h-10 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0" aria-hidden="true">
              <svg viewBox="0 0 24 24" class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.6">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7v5l3 2" />
              </svg>
            </span>
          </article>
          <article class="bg-green-50 border border-green-200 p-5 flex items-start justify-between gap-3">
            <div>
              <p class="text-[10px] uppercase tracking-[0.2em] text-green-800">${esc(t('status_confirmed', 'Confirmada'))}</p>
              <p class="font-serif text-3xl text-green-800 mt-2 leading-none">${esc(counts.confirmed)}</p>
              <p class="text-[11px] text-green-700 mt-2">${esc(userLang === 'en' ? 'Confirmed stays' : 'Estancias confirmadas')}</p>
            </div>
            <span class="w-10 h-10 rounded-full bg-green-100 text-green-700 flex items-center justify-center shrink-0" aria-hidden="true">
              <svg viewBox="0 0 24 24" class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.6">
                <circle cx="12" cy="12" r="9" />
                <path d="m8.5 12.5 2.5 2.5 4.5-5" />
              </svg>
            </span>
          </article>
          <article class="bg-red-50 border border-red-200 p-5 flex items-start justify-between gap-3">
            <div>
              <p class="text-[10px] uppercase tracking-[0.2em] text-red-800">${esc(t('status_cancelled', 'Cancelada'))}</p>
              <p class="font-serif text-3xl text-red-800 mt-2 leading-none">${esc(counts.cancelled)}</p>
              <p class="text-[11px] text-red-700 mt-2">${esc(userLang === 'en' ? 'Cancelled bookings' : 'Reservas canceladas')}</p>
            </div>
            <span class="w-10 h-10 rounded-full bg-red-100 text-red-700 flex items-center justify-center shrink-0" aria-hidden="true">
              <svg viewBox="0 0 24 24" class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.6">
                <circle cx="12" cy="12" r="9" />
                <path d="m9 9 6 6m0-6-6 6" />
              </svg>
            </span>
          </article>
        </div>

        ${discountBooking ? bookingDiscountForm(discountBooking) : ''}

        <div class="bg-sand-light border border-earth/10 p-4">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
            <label class="block text-[10px] uppercase tracking-widest text-earth/60">
              ${esc(t('content_search', 'Buscar'))}
              <input type="search" data-input="bookings-search" value="${esc(bookingsState.search)}" placeholder="Huésped, email, villa, ID…" class="mt-1 w-full bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest" />
            </label>
            <label class="block text-[10px] uppercase tracking-widest text-earth/60">
              ${esc(t('dashboard_status', 'Estado'))}
              <select data-change="bookings-status-filter" class="mt-1 w-full bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest">
                ${optionTags(statusItems, bookingsState.status)}
              </select>
            </label>
          </div>
        </div>

        ${filtered.length === 0 ? `
          <p class="text-xs text-earth/50 text-center py-6">${esc(t('dashboard_empty', 'No hay reservas para mostrar.'))}</p>` : `
          <div class="overflow-x-auto border border-earth/10 bg-sand-light">
            <table class="w-full text-sm font-light">
              <thead class="bg-sand-dark/40 text-xs uppercase tracking-widest text-earth/70">
                <tr>
                  <th class="p-3 text-left">ID</th>
                  <th class="p-3 text-left">${esc(t('dashboard_guest', 'Huésped'))}</th>
                  <th class="p-3 text-left">${esc(t('ical_villa', 'Villa'))}</th>
                  <th class="p-3 text-left">${esc(t('dashboard_dates', 'Fechas'))}</th>
                  <th class="p-3 text-left">${esc(t('pricing_price', 'Importe'))}</th>
                  <th class="p-3 text-left">${esc(t('dashboard_status', 'Estado'))}</th>
                  <th class="p-3 text-right">${esc(t('pricing_actions', 'Acciones'))}</th>
                </tr>
              </thead>
              <tbody>${tableRows}</tbody>
            </table>
          </div>`}
      </div>`;
  }

  async function renderBookings(token) {
    const [rows, villas] = await Promise.all([
      api('GET', '/api/admin/bookings'),
      api('GET', '/api/owner/villas'),
    ]);
    if (!currentTabToken(token, 'bookings')) return;
    bookingsState.rows = Array.isArray(rows) ? rows : [];
    bookingsState.villas = Array.isArray(villas) ? villas : [];
    paintBookings();
  }

  let bookingsSearchTimer = null;
  inputHandlers['bookings-search'] = (el) => {
    bookingsState.search = el.value || '';
    clearTimeout(bookingsSearchTimer);
    bookingsSearchTimer = setTimeout(() => {
      if (activeTab !== 'bookings') return;
      paintBookings();
      const input = contentEl.querySelector('[data-input="bookings-search"]');
      if (input) {
        input.focus();
        const len = input.value.length;
        try { input.setSelectionRange(len, len); } catch (e) { /* noop */ }
      }
    }, 240);
  };

  changeHandlers['bookings-status-filter'] = (el) => {
    bookingsState.status = el.value || '';
    if (activeTab === 'bookings') paintBookings();
  };

  changeHandlers['booking-status'] = async (el) => {
    const id = el.dataset.id;
    const next = el.value;
    const prev = el.dataset.prev || '';
    if (!id || next === prev) return;
    try {
      await api('PATCH', `/api/admin/bookings/${encodeURIComponent(id)}/status`, { status: next });
      toast('Estado de la reserva actualizado.');
      await renderTab('bookings');
    } catch (err) {
      el.value = prev;
      throw err;
    }
  };

  changeHandlers['booking-discount-type'] = (el) => {
    const form = el.closest('form');
    if (!form) return;
    const type = el.value;
    const field = form.querySelector('[data-discount-value-field]');
    const label = form.querySelector('[data-discount-value-label]');
    const input = form.querySelector('[name="discountValue"]');
    if (!field || !label || !input) return;
    const show = type !== 'none';
    field.style.display = show ? '' : 'none';
    input.disabled = !show;
    if (type === 'percentage') {
      label.textContent = 'Porcentaje (%)';
      input.min = '1';
      input.max = '100';
      input.step = '1';
    } else if (type === 'fixed') {
      label.textContent = 'Importe (€)';
      input.removeAttribute('max');
      input.min = '0.01';
      input.step = '0.01';
    }
  };

  actions['booking-open-discount'] = (btn) => {
    bookingsState.discountId = btn.dataset.id || null;
    paintBookings();
    const form = contentEl.querySelector('form[data-form="booking-discount"]');
    if (form) form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  actions['booking-close-discount'] = () => {
    bookingsState.discountId = null;
    paintBookings();
  };

  forms['booking-discount'] = async (form, event) => {
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const id = form.elements.bookingId.value;
    const type = form.elements.discountType.value;
    const reason = (form.elements.reason.value || '').trim();
    if (!reason) throw new Error('El motivo del descuento es obligatorio.');
    const body = { type, reason };
    if (type === 'percentage') {
      const value = Number.parseInt(form.elements.discountValue.value, 10);
      if (!Number.isInteger(value) || value < 1 || value > 100) {
        throw new Error('El porcentaje debe ser un entero entre 1 y 100.');
      }
      body.value = value;
    } else if (type === 'fixed') {
      const cents = parseEuro(form.elements.discountValue.value);
      if (!Number.isFinite(cents) || cents <= 0) {
        throw new Error('El importe del descuento debe ser mayor que cero.');
      }
      body.valueCents = cents;
    }
    await withBusy(submitBtn, async () => {
      await api('PATCH', `/api/admin/bookings/${encodeURIComponent(id)}/discount`, body);
      bookingsState.discountId = null;
      toast(type === 'none' ? 'Descuento eliminado.' : 'Descuento actualizado.');
      await renderTab('bookings');
    });
  };

  actions['booking-refund'] = async (btn) => {
    const id = btn.dataset.id;
    if (!window.confirm('¿Reembolsar la señal pagada de esta reserva? Esta acción no se puede deshacer.')) return;
    await withBusy(btn, async () => {
      await api('POST', `/api/admin/bookings/${encodeURIComponent(id)}/refund`);
      toast('Señal reembolsada.');
      await renderTab('bookings');
    });
  };

  TAB_RENDERERS.bookings = renderBookings;

  // ==========================================================================
  // 4. Apariencia (tema)
  // ==========================================================================

  const appearanceState = { draft: null };

  function updateAppearancePreview() {
    if (!contentEl || !appearanceState.draft) return;
    const c = appearanceState.draft;
    const preview = contentEl.querySelector('#appearance-preview');
    if (!preview) return;
    const set = (name, styles) => {
      preview.querySelectorAll(`[data-preview="${name}"]`).forEach((el) => {
        Object.assign(el.style, styles);
      });
    };
    set('header', { backgroundColor: c.header, color: c.headerText });
    set('headerText', { color: c.headerText });
    set('body', { backgroundColor: c.body, color: c.text });
    set('footer', { backgroundColor: c.footer, color: c.footerText });
    set('footerText', { color: c.footerText });
    set('surface', { backgroundColor: c.surface, color: c.text });
    set('text', { color: c.text });
    set('accent', { color: c.accent });
    set('primary', { backgroundColor: c.primary, color: c.surface });
  }

  function appearancePreviewHtml() {
    return `
      <div class="mt-2">
        <p class="text-[10px] uppercase tracking-widest text-earth/50 mb-2">${esc(t('appearance_preview', 'Vista previa'))}</p>
        <div id="appearance-preview" class="border border-earth/15 overflow-hidden" aria-label="${esc(t('appearance_preview', 'Vista previa'))}">
          <div class="bg-header text-headertext px-6 py-4 flex items-center justify-between" data-preview="header">
            <span class="font-serif tracking-widest uppercase text-sm" data-preview="headerText">${esc(t('brand_name', 'Villa Durmiente de Cordelia'))}</span>
            <span class="text-[10px] uppercase tracking-widest opacity-80" data-preview="headerText">${esc(t('book_now', 'Reservar'))}</span>
          </div>
          <div class="bg-sand px-6 py-8" data-preview="body">
            <h3 class="font-serif text-2xl text-forest font-light mb-2" data-preview="text">${esc(t('villa_title', 'La Villa'))}</h3>
            <p class="text-xs text-earth/70 font-light mb-4 max-w-md" data-preview="text">${esc(t('villa_desc', ''))}</p>
            <button type="button" class="px-5 py-2.5 bg-forest text-sand text-[10px] uppercase tracking-widest" data-preview="primary">${esc(t('book_villa', 'Reservar'))}</button>
          </div>
          <div class="bg-footer text-footertext px-6 py-4 text-[10px] uppercase tracking-widest opacity-90" data-preview="footer">
            <span data-preview="footerText">${esc(t('brand_name', 'Villa Durmiente de Cordelia'))} · ${esc(t('appearance_footer', 'Pie de página'))}</span>
          </div>
        </div>
      </div>`;
  }

  function paintAppearance() {
    if (!contentEl || !appearanceState.draft) return;
    const c = appearanceState.draft;
    const colorRows = COLOR_FIELDS.map(([field, key, fallback]) => `
      <div class="bg-sand border border-earth/10 p-4 flex items-center gap-4">
        <input type="color" value="${esc(c[field] || '#000000')}" data-input="appearance-color" data-field="${esc(field)}" aria-label="${esc(t(key, fallback))}" class="h-12 w-12 rounded-sm border border-earth/20 bg-transparent cursor-pointer" />
        <div class="flex-1 min-w-0">
          <p class="text-[10px] uppercase tracking-widest text-earth/60 mb-0.5">${esc(t(key, fallback))}</p>
          <input type="text" class="w-full bg-transparent border-b border-earth/15 px-0 py-0.5 text-xs font-mono text-earth/80 uppercase focus:outline-none focus:border-forest" maxlength="7" value="${esc(c[field] || '')}" data-input="appearance-hex" data-change="appearance-hex" data-field="${esc(field)}" aria-label="${esc(t(key, fallback))} (hex)" />
        </div>
      </div>`).join('');

    contentEl.innerHTML = `
      <form class="space-y-8 bg-sand-light p-6 md:p-8 border border-earth/10" id="appearance-form" data-form="appearance-save">
        <div>
          <h2 class="font-serif text-2xl text-forest font-light mb-1">${esc(t('appearance_title', 'Apariencia y Colores'))}</h2>
          <p class="text-xs text-earth/70 font-light">${esc(t('appearance_desc', 'Personaliza la paleta del sitio.'))}</p>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">${colorRows}</div>

        <div class="bg-sand border border-earth/10 p-4 flex items-start gap-4">
          <input type="checkbox" data-change="appearance-logo" ${c.logoNegative ? 'checked' : ''} class="mt-0.5 h-4 w-4 accent-forest cursor-pointer" aria-label="${esc(t('appearance_logo_negative', 'Logo en negativo'))}" />
          <div>
            <p class="text-[11px] uppercase tracking-widest text-earth/70">${esc(t('appearance_logo_negative', 'Logo en negativo'))}</p>
            <p class="text-[11px] text-earth/60 font-light">${esc(t('appearance_logo_hint', 'Activa el logo en blanco para fondos oscuros; desactívalo para mostrarlo en su color original.'))}</p>
          </div>
        </div>

        <div class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pt-2 border-t border-earth/10">
          <p class="text-[11px] text-earth/60 font-light max-w-xl">${esc(t('appearance_hint', 'Los colores se guardan y se aplican al header, footer, cuerpo, botones y tarjetas.'))}</p>
          <div class="flex items-center gap-4">
            <button type="button" data-action="appearance-reset" class="text-[11px] uppercase tracking-widest border border-earth/30 px-4 py-2 hover:bg-earth/10 transition-colors whitespace-nowrap">${esc(t('reset_defaults', 'Restablecer valores'))}</button>
            <button type="submit" class="px-6 py-3 bg-forest text-sand text-xs uppercase tracking-widest font-medium hover:bg-forest-light transition-all disabled:opacity-60 disabled:cursor-not-allowed">${esc(t('save_changes', 'Guardar cambios'))}</button>
          </div>
        </div>

        <div>
          ${appearancePreviewHtml()}
        </div>
      </form>`;
    updateAppearancePreview();
  }

  async function renderAppearance(token) {
    const theme = await api('GET', '/api/admin/theme');
    if (!currentTabToken(token, 'appearance')) return;
    appearanceState.draft = themeCamel(theme);
    paintAppearance();
  }

  inputHandlers['appearance-color'] = (el) => {
    if (!appearanceState.draft) return;
    const field = el.dataset.field;
    const value = normalizeHex(el.value);
    if (!field || !value) return;
    appearanceState.draft[field] = value;
    const hex = contentEl.querySelector(`[data-input="appearance-hex"][data-field="${field}"]`);
    if (hex) hex.value = value;
    updateAppearancePreview();
  };

  inputHandlers['appearance-hex'] = (el) => {
    if (!appearanceState.draft) return;
    const field = el.dataset.field;
    const value = normalizeHex(el.value);
    if (!field || !value) return;
    appearanceState.draft[field] = value;
    const picker = contentEl.querySelector(`[data-input="appearance-color"][data-field="${field}"]`);
    if (picker) picker.value = value;
    updateAppearancePreview();
  };

  changeHandlers['appearance-hex'] = (el) => {
    if (!appearanceState.draft) return;
    const field = el.dataset.field;
    const value = normalizeHex(el.value);
    if (value) {
      el.value = value;
      appearanceState.draft[field] = value;
    } else {
      el.value = appearanceState.draft[field] || '';
    }
    updateAppearancePreview();
  };

  changeHandlers['appearance-logo'] = (el) => {
    if (!appearanceState.draft) return;
    appearanceState.draft.logoNegative = Boolean(el.checked);
    updateAppearancePreview();
  };

  actions['appearance-reset'] = () => {
    appearanceState.draft = Object.assign({}, DEFAULT_THEME);
    paintAppearance();
    toast('Valores por defecto cargados. Pulsa «Guardar cambios» para aplicarlos.', 'warn');
  };

  forms['appearance-save'] = async (form, event) => {
    if (!appearanceState.draft) return;
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const payload = {};
    COLOR_FIELDS.forEach(([field]) => { payload[field] = appearanceState.draft[field]; });
    payload.logoNegative = Boolean(appearanceState.draft.logoNegative);
    await withBusy(submitBtn, async () => {
      const updated = await api('PUT', '/api/admin/theme', payload);
      appearanceState.draft = themeCamel(updated || payload);
      applyThemeToDocument(appearanceState.draft);
      paintAppearance();
      toast(t('saved_ok', 'Cambios guardados.'));
    });
  };

  TAB_RENDERERS.appearance = renderAppearance;

  // ==========================================================================
  // 5. Reseñas (reviews)
  // ==========================================================================

  const reviewsState = {
    rows: [],
    mode: null,
    editingId: null,
  };

  function reviewSourceOptions(selected) {
    return optionTags([
      ['airbnb', t('source_airbnb', 'Airbnb')],
      ['vrbo', t('source_vrbo', 'Vrbo')],
      ['direct', t('source_direct', 'Directa')],
    ], selected);
  }

  function reviewLangLabel(lang) {
    return lang === 'en' ? t('reviews_lang_en', 'Inglés') : t('reviews_lang_es', 'Español');
  }

  function reviewSourceBadge(source) {
    const label = source === 'airbnb'
      ? t('source_airbnb', 'Airbnb')
      : source === 'vrbo' ? t('source_vrbo', 'Vrbo') : t('source_direct', 'Directa');
    return badge(label, 'neutral');
  }

  function reviewFormHtml(review) {
    const r = review || {
      source: 'direct',
      author: '',
      authorLastName: '',
      authorEmail: '',
      rating: 5,
      text: '',
      lang: 'es',
      date: todayIso(),
      published: true,
    };
    const isEdit = Boolean(review);
    const fieldClass = 'w-full bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest';
    const labelClass = 'block text-[10px] uppercase tracking-widest text-earth/60 mb-1';
    return `
      <form class="bg-sand-light p-6 md:p-8 border border-earth/10 space-y-4" data-form="review-save"${isEdit ? ` data-id="${esc(review.id)}"` : ''}>
        <div class="flex items-center justify-between gap-3 flex-wrap">
          <h3 class="font-serif text-xl text-forest font-light">${esc(isEdit ? 'Editar reseña' : t('reviews_add_title', 'Añadir reseña'))}</h3>
          <button type="button" class="text-[10px] uppercase tracking-widest border border-earth/30 px-3 py-1.5 hover:bg-earth/10 transition-colors" data-action="review-cancel">${esc(t('pricing_cancel', 'Cancelar'))}</button>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="${labelClass}">${esc(t('reviews_field_source', 'Fuente'))}</label>
            <select class="${fieldClass}" name="source">${reviewSourceOptions(r.source)}</select>
          </div>
          <div>
            <label class="${labelClass}">${esc(t('reviews_field_author', 'Autor'))} *</label>
            <input type="text" class="${fieldClass}" name="author" maxlength="120" required value="${esc(r.author || '')}" />
          </div>
          <div>
            <label class="${labelClass}">${esc(t('reviews_field_last_name', 'Apellidos'))}</label>
            <input type="text" class="${fieldClass}" name="authorLastName" maxlength="120" value="${esc(r.authorLastName || '')}" />
          </div>
          <div class="sm:col-span-2">
            <label class="${labelClass}">${esc(t('reviews_field_email', 'Correo electrónico'))}</label>
            <input type="email" class="${fieldClass}" name="authorEmail" maxlength="200" value="${esc(r.authorEmail || '')}" />
          </div>
          <div>
            <label class="${labelClass}">${esc(t('reviews_field_rating', 'Puntuación'))} *</label>
            <select class="${fieldClass}" name="rating">
              ${optionTags([['5', '5 ★'], ['4', '4 ★'], ['3', '3 ★'], ['2', '2 ★'], ['1', '1 ★']], String(r.rating || 5))}
            </select>
          </div>
          <div>
            <label class="${labelClass}">${esc(t('reviews_field_date', 'Fecha'))} *</label>
            <input type="date" class="${fieldClass}" name="date" required value="${esc(r.date || todayIso())}" />
          </div>
          <div>
            <label class="${labelClass}">${esc(t('reviews_field_lang', 'Idioma'))}</label>
            <select class="${fieldClass}" name="lang">
              ${optionTags([['es', t('reviews_lang_es', 'Español')], ['en', t('reviews_lang_en', 'Inglés')]], r.lang || 'es')}
            </select>
          </div>
          <div class="flex items-end pb-2">
            <label class="inline-flex items-center gap-2 text-xs text-earth/80 cursor-pointer">
              <input type="checkbox" name="published" class="h-4 w-4 accent-forest"${r.published ? ' checked' : ''} />
              ${esc(t('reviews_field_published', 'Publicada'))}
            </label>
          </div>
          <div class="sm:col-span-2">
            <label class="${labelClass}">${esc(t('reviews_field_text', 'Texto'))} *</label>
            <textarea class="${fieldClass} resize-y" name="text" rows="3" required>${esc(r.text || '')}</textarea>
          </div>
        </div>
        <div class="flex justify-end">
          <button type="submit" class="px-6 py-3 bg-forest text-sand text-xs uppercase tracking-widest font-medium hover:bg-forest-light transition-all disabled:opacity-60 disabled:cursor-not-allowed">${esc(isEdit ? t('save_changes', 'Guardar cambios') : t('reviews_add_btn', 'Añadir reseña'))}</button>
        </div>
      </form>`;
  }

  function reviewImportHtml() {
    return `
      <form class="bg-sand-light p-6 md:p-8 border border-earth/10 space-y-4" data-form="review-import">
        <div class="flex items-center justify-between gap-3 flex-wrap">
          <h3 class="font-serif text-xl text-forest font-light">${esc(t('reviews_import_title', 'Importar CSV'))}</h3>
          <button type="button" class="text-[10px] uppercase tracking-widest border border-earth/30 px-3 py-1.5 hover:bg-earth/10 transition-colors" data-action="review-cancel">${esc(t('pricing_cancel', 'Cancelar'))}</button>
        </div>
        <p class="text-[11px] text-earth/60 font-light">${esc(t('reviews_import_hint', 'Una reseña por línea. La cabecera es opcional.'))}</p>
        <textarea rows="7" name="csv" required placeholder="source,author,author_last_name,author_email,rating,date,lang,text,published&#10;airbnb,María,G.,maria@example.com,5,2026-05-18,es,Una casa preciosa...,1" class="w-full bg-sand border border-earth/20 px-3 py-2 text-[11px] font-mono focus:outline-none focus:border-forest resize-y"></textarea>
        <div class="flex items-center justify-end">
          <button type="submit" class="px-6 py-3 bg-forest text-sand text-xs uppercase tracking-widest font-medium hover:bg-forest-light transition-all disabled:opacity-60 disabled:cursor-not-allowed">${esc(t('reviews_import_btn', 'Importar'))}</button>
        </div>
      </form>`;
  }

  function paintReviews() {
    if (!contentEl) return;
    const rows = reviewsState.rows || [];
    const total = rows.length;
    const average = total
      ? (rows.reduce((sum, r) => sum + (Number(r.rating) || 0), 0) / total).toFixed(1)
      : '0.0';
    const publishedCount = rows.filter((r) => r.published).length;

    let formHtml = '';
    if (reviewsState.mode === 'add') {
      formHtml = reviewFormHtml(null);
    } else if (reviewsState.mode === 'edit') {
      const review = rows.find((r) => String(r.id) === String(reviewsState.editingId));
      if (review) formHtml = reviewFormHtml(review);
      else reviewsState.mode = null;
    } else if (reviewsState.mode === 'import') {
      formHtml = reviewImportHtml();
    }

    const starsHtml = (rating) => {
      const n = Math.max(0, Math.min(5, Number(rating) || 0));
      return `<span class="inline-flex items-center gap-0.5 leading-none" aria-label="${esc(rating)} / 5">`
        + Array.from({ length: 5 }, (_, i) => `<span class="${i < n ? 'text-earth-clay' : 'text-earth/30'}">★</span>`).join('')
        + '</span>';
    };

    const listHtml = rows.length ? `
      <div class="divide-y divide-earth/10">${rows.map((r) => {
        const fullAuthor = [r.author, r.authorLastName].filter(Boolean).join(' ');
        return `
          <div class="py-4 flex flex-col md:flex-row md:items-start gap-4">
            <div class="flex-1 min-w-0">
              <div class="flex flex-wrap items-center gap-3 mb-1.5">
                ${reviewSourceBadge(r.source)}
                <span class="text-xs font-medium">${esc(fullAuthor || '—')}</span>
                ${starsHtml(r.rating)}
                <span class="text-[11px] text-earth/50">${esc(fmtDate(r.date))}</span>
                <span class="text-[10px] uppercase tracking-widest ${r.published ? 'text-green-700' : 'text-earth/40'}">
                  ${esc(r.published ? t('reviews_field_published', 'Publicada') : t('reviews_hide', 'Ocultar'))}
                </span>
                ${badge(reviewLangLabel(r.lang), 'neutral')}
                ${r.authorEmail ? `<a class="text-[11px] text-earth/50 hover:text-forest hover:underline" href="mailto:${esc(r.authorEmail)}">${esc(r.authorEmail)}</a>` : ''}
              </div>
              <p class="text-xs text-earth/70 font-light" title="${esc(r.text || '')}">${esc(r.text || '')}</p>
            </div>
            <div class="flex gap-2 shrink-0 flex-wrap">
              <button type="button" class="text-[10px] uppercase tracking-widest border border-earth/30 px-3 py-1.5 hover:bg-earth/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed" data-action="review-edit" data-id="${esc(r.id)}">${esc(editLabel())}</button>
              <button type="button" class="text-[10px] uppercase tracking-widest border border-earth/30 px-3 py-1.5 hover:bg-earth/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed" data-action="review-toggle" data-id="${esc(r.id)}">${esc(r.published ? t('reviews_hide', 'Ocultar') : t('reviews_show', 'Publicar'))}</button>
              <button type="button" class="text-[10px] uppercase tracking-widest border border-red-300 text-red-700 px-3 py-1.5 hover:bg-red-50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed" data-action="review-delete" data-id="${esc(r.id)}">${esc(t('reviews_delete', 'Eliminar'))}</button>
            </div>
          </div>`;
      }).join('')}</div>` : `<p class="text-xs text-earth/50 font-light py-6 text-center">${esc(t('reviews_none', 'No hay reseñas.'))}</p>`;

    contentEl.innerHTML = `
      <div class="space-y-8">
        ${pageHead(
          t('admin_reviews_title', 'Gestión de Reseñas'),
          t('admin_reviews_desc', 'Añade, importa y modera las reseñas de Airbnb, Vrbo y clientes directos.'),
          `<button type="button" class="px-6 py-3 bg-forest text-sand text-xs uppercase tracking-widest font-medium hover:bg-forest-light transition-all disabled:opacity-60 disabled:cursor-not-allowed" data-action="review-add">${esc(t('reviews_add_btn', 'Añadir reseña'))}</button>
           <button type="button" class="text-[10px] uppercase tracking-widest border border-earth/30 px-3 py-1.5 hover:bg-earth/10 transition-colors" data-action="review-import-open">${esc(t('reviews_import_btn', 'Importar CSV'))}</button>`
        )}

        <div class="grid gap-4 sm:grid-cols-3">
          <article class="bg-forest/5 border border-forest/20 p-5 flex items-start justify-between gap-3">
            <div>
              <p class="text-[10px] uppercase tracking-[0.2em] text-earth/50">${esc(t('tab_reviews', 'Reseñas'))}</p>
              <p class="font-serif text-3xl text-forest mt-2 leading-none">${esc(total)}</p>
              <p class="text-[11px] text-earth/60 mt-2">${esc(t('reviews_list_title', 'Reseñas registradas'))}</p>
            </div>
            <span class="w-10 h-10 rounded-full bg-forest/10 text-forest flex items-center justify-center shrink-0" aria-hidden="true">
              <svg viewBox="0 0 24 24" class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.6">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                <path d="M8 9h8M8 13h5" />
              </svg>
            </span>
          </article>
          <article class="bg-green-50 border border-green-200 p-5 flex items-start justify-between gap-3">
            <div>
              <p class="text-[10px] uppercase tracking-[0.2em] text-green-800">${esc(userLang === 'en' ? 'Published' : 'Publicadas')}</p>
              <p class="font-serif text-3xl text-green-800 mt-2 leading-none">${esc(publishedCount)}</p>
              <p class="text-[11px] text-green-700 mt-2">${esc(userLang === 'en' ? 'Visible on the website' : 'Visibles en la web')}</p>
            </div>
            <span class="w-10 h-10 rounded-full bg-green-100 text-green-700 flex items-center justify-center shrink-0" aria-hidden="true">
              <svg viewBox="0 0 24 24" class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.6">
                <circle cx="12" cy="12" r="9" />
                <path d="m8.5 12.5 2.5 2.5 4.5-5" />
              </svg>
            </span>
          </article>
          <article class="bg-amber-50 border border-amber-200 p-5 flex items-start justify-between gap-3">
            <div>
              <p class="text-[10px] uppercase tracking-[0.2em] text-amber-800">${esc(t('reviews_avg_label', 'Valoración media'))}</p>
              <p class="font-serif text-3xl text-amber-800 mt-2 leading-none">★ ${esc(average)} / 5</p>
              <p class="text-[11px] text-amber-700 mt-2">${esc(userLang === 'en' ? 'Based on all reviews' : 'Según todas las reseñas')}</p>
            </div>
            <span class="w-10 h-10 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0" aria-hidden="true">
              <svg viewBox="0 0 24 24" class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.6">
                <path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" />
              </svg>
            </span>
          </article>
        </div>

        ${formHtml}

        <div class="bg-sand-light p-6 md:p-8 border border-earth/10">
          <h3 class="font-serif text-xl text-forest font-light mb-4">${esc(t('reviews_list_title', 'Reseñas registradas'))} (${esc(total)})</h3>
          ${listHtml}
        </div>
      </div>`;
  }

  async function renderReviews(token) {
    const rows = await api('GET', '/api/admin/reviews');
    if (!currentTabToken(token, 'reviews')) return;
    reviewsState.rows = Array.isArray(rows) ? rows : [];
    paintReviews();
  }

  actions['review-add'] = () => {
    reviewsState.mode = 'add';
    reviewsState.editingId = null;
    paintReviews();
    const form = contentEl.querySelector('form[data-form="review-save"]');
    if (form) form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  actions['review-import-open'] = () => {
    reviewsState.mode = 'import';
    reviewsState.editingId = null;
    paintReviews();
    const form = contentEl.querySelector('form[data-form="review-import"]');
    if (form) form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  actions['review-cancel'] = () => {
    reviewsState.mode = null;
    reviewsState.editingId = null;
    paintReviews();
  };

  actions['review-edit'] = (btn) => {
    reviewsState.mode = 'edit';
    reviewsState.editingId = btn.dataset.id || null;
    paintReviews();
    const form = contentEl.querySelector('form[data-form="review-save"]');
    if (form) form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  actions['review-toggle'] = async (btn) => {
    const id = btn.dataset.id;
    const review = reviewsState.rows.find((r) => String(r.id) === String(id));
    if (!review) return;
    await withBusy(btn, async () => {
      await api('PUT', `/api/admin/reviews/${encodeURIComponent(id)}`, { published: !review.published });
      toast(review.published ? 'Reseña ocultada.' : 'Reseña publicada.');
      await renderTab('reviews');
    });
  };

  actions['review-delete'] = async (btn) => {
    const id = btn.dataset.id;
    if (!window.confirm('¿Eliminar esta reseña definitivamente?')) return;
    await withBusy(btn, async () => {
      await api('DELETE', `/api/admin/reviews/${encodeURIComponent(id)}`);
      toast('Reseña eliminada.');
      await renderTab('reviews');
    });
  };

  forms['review-save'] = async (form, event) => {
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const authorEmail = (form.elements.authorEmail.value || '').trim();
    if (authorEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(authorEmail)) {
      throw new Error('El correo electrónico no es válido.');
    }
    const payload = {
      source: form.elements.source.value,
      author: (form.elements.author.value || '').trim(),
      authorLastName: (form.elements.authorLastName.value || '').trim(),
      authorEmail,
      rating: Number.parseInt(form.elements.rating.value, 10),
      text: (form.elements.text.value || '').trim(),
      lang: form.elements.lang.value,
      date: form.elements.date.value,
      published: Boolean(form.elements.published.checked),
    };
    if (!payload.author) throw new Error('El autor es obligatorio.');
    if (!payload.text) throw new Error('El texto de la reseña es obligatorio.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(payload.date || '')) throw new Error('La fecha no es válida.');
    const editId = form.dataset.id;
    await withBusy(submitBtn, async () => {
      if (editId) {
        await api('PUT', `/api/admin/reviews/${encodeURIComponent(editId)}`, payload);
        toast('Reseña actualizada.');
      } else {
        await api('POST', '/api/admin/reviews', payload);
        toast('Reseña creada.');
      }
      reviewsState.mode = null;
      reviewsState.editingId = null;
      await renderTab('reviews');
    });
  };

  forms['review-import'] = async (form, event) => {
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const csv = form.elements.csv.value || '';
    if (!csv.trim()) throw new Error('Pega al menos una línea CSV.');
    await withBusy(submitBtn, async () => {
      const result = await api('POST', '/api/admin/reviews/import', { csv });
      const imported = result && result.imported ? result.imported : 0;
      const skipped = result && result.skipped ? result.skipped : 0;
      toast(`${imported} ${t('reviews_import_ok', 'reseñas importadas')}${skipped ? ` · ${skipped} omitidas` : ''}`);
      reviewsState.mode = null;
      await renderTab('reviews');
    });
  };

  TAB_RENDERERS.reviews = renderReviews;

  // ==========================================================================
  // 6. Precios y temporadas (pricing)
  // ==========================================================================

  const pricingState = {
    villas: [],
    villaId: null,
    data: null,
    editingRuleId: null,
    showRuleForm: false,
    quote: { checkIn: '', checkOut: '', guests: 2, rooms: 4, result: null, error: null },
  };

  function pricingVillaPrice(villa, rooms) {
    const rp = villa && villa.roomPrices ? villa.roomPrices : {};
    const value = rp[rooms] !== undefined ? rp[rooms] : rp[String(rooms)];
    return value !== undefined && value !== null ? value : 0;
  }

  function pricingRuleFormHtml(villa, rule) {
    const r = rule || {
      name: '',
      startDate: '',
      endDate: '',
      priceCents: '',
      price1RoomCents: null,
      price2RoomCents: null,
      price3RoomCents: null,
      minNights: villa.minNights || 1,
      priority: 0,
      active: true,
    };
    const isEdit = Boolean(rule);
    const roomValue = (cents) => (cents === null || cents === undefined ? '' : centsToInput(cents));
    const fieldClass = 'w-full bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest';
    const labelClass = 'block text-[10px] uppercase tracking-widest text-earth/60 mb-1';
    return `
      <form class="bg-sand-light p-6 md:p-8 border border-earth/10 space-y-4" data-form="pricing-rule"${isEdit ? ` data-id="${esc(rule.id)}"` : ''}>
        <h3 class="font-serif text-xl text-forest font-light">${esc(isEdit ? t('pricing_edit', 'Editar temporada') : t('pricing_add', 'Añadir temporada'))}</h3>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="sm:col-span-2">
            <label class="${labelClass}">${esc(t('pricing_name', 'Nombre de la temporada'))}</label>
            <input type="text" class="${fieldClass}" name="name" maxlength="120" required value="${esc(r.name || '')}" />
          </div>
          <div>
            <label class="${labelClass}">${esc(t('pricing_start', 'Inicio'))}</label>
            <input type="date" class="${fieldClass}" name="startDate" required value="${esc(r.startDate || '')}" />
          </div>
          <div>
            <label class="${labelClass}">${esc(t('pricing_end', 'Fin'))}</label>
            <input type="date" class="${fieldClass}" name="endDate" required value="${esc(r.endDate || '')}" />
          </div>
          <div>
            <label class="${labelClass}">${esc(t('pricing_price', 'Precio por noche'))} (€)</label>
            <input type="number" class="${fieldClass}" name="priceCents" min="0.01" step="0.01" required value="${esc(r.priceCents === '' || r.priceCents === null || r.priceCents === undefined ? '' : centsToInput(r.priceCents))}" />
          </div>
          <div>
            <label class="${labelClass}">${esc(t('rates_room_1_short', '1 habitación'))} (€, opcional)</label>
            <input type="number" class="${fieldClass}" name="price1RoomCents" min="0.01" step="0.01" value="${esc(roomValue(r.price1RoomCents))}" />
          </div>
          <div>
            <label class="${labelClass}">${esc(t('rates_room_2_short', '2 habitaciones'))} (€, opcional)</label>
            <input type="number" class="${fieldClass}" name="price2RoomCents" min="0.01" step="0.01" value="${esc(roomValue(r.price2RoomCents))}" />
          </div>
          <div>
            <label class="${labelClass}">${esc(t('rates_room_3_short', '3 habitaciones'))} (€, opcional)</label>
            <input type="number" class="${fieldClass}" name="price3RoomCents" min="0.01" step="0.01" value="${esc(roomValue(r.price3RoomCents))}" />
          </div>
          <div>
            <label class="${labelClass}">${esc(t('pricing_min_nights', 'Noches mínimas'))}</label>
            <input type="number" class="${fieldClass}" name="minNights" min="1" max="365" step="1" required value="${esc(r.minNights || 1)}" />
          </div>
          <div>
            <label class="${labelClass}">${esc(t('pricing_priority', 'Prioridad'))}</label>
            <input type="number" class="${fieldClass}" name="priority" min="0" max="1000" step="1" value="${esc(r.priority || 0)}" />
          </div>
          <div class="flex items-end pb-2">
            <label class="inline-flex items-center gap-2 text-xs text-earth/80 cursor-pointer">
              <input type="checkbox" name="active" class="h-4 w-4 accent-forest"${r.active ? ' checked' : ''} />
              ${esc(t('pricing_active', 'Activa'))}
            </label>
          </div>
        </div>
        <div class="flex justify-end gap-3">
          ${isEdit ? `<button type="button" class="text-[10px] uppercase tracking-widest border border-earth/30 px-4 py-2 hover:bg-earth/10" data-action="pricing-cancel-rule">${esc(t('pricing_cancel', 'Cancelar'))}</button>` : ''}
          <button type="submit" class="px-4 py-2.5 bg-forest text-sand text-[10px] uppercase tracking-widest font-medium hover:bg-forest-light disabled:opacity-60 disabled:cursor-not-allowed">${esc(t('pricing_save', 'Guardar cambios'))}</button>
        </div>
      </form>`;
  }

  function pricingQuoteResultHtml(villa) {
    const q = pricingState.quote;
    if (q.error) return alertBox(q.error, 'error');
    if (!q.result) return '';
    const r = q.result;
    const rows = (r.breakdown || []).slice(0, 31).map((d) => `
      <tr>
        <td class="p-2 whitespace-nowrap">${esc(fmtDate(d.date))}</td>
        <td class="p-2 text-earth/60 whitespace-nowrap">${esc(d.ruleName || t('pricing_base', 'Precio base'))}</td>
        <td class="p-2 text-right whitespace-nowrap">${esc(money(d.priceCents))}</td>
      </tr>`).join('');
    return `
      <div class="border border-earth/10">
        <div class="bg-sand px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm">
          <span>${esc(r.nights)} ${esc(t('pricing_quote_nights', 'noches'))} · ${esc(t('pricing_quote_min', 'Mínimo'))}: ${esc(r.minNights)} · Hab.: ${esc(r.rooms)}</span>
          <strong class="text-forest">${esc(t('pricing_quote_total', 'Total'))}: ${esc(money(r.totalCents))}</strong>
        </div>
        ${!r.available ? `<p class="text-xs text-red-700 px-4 py-2 border-t border-earth/10">${esc(t('pricing_quote_unavailable', 'No hay disponibilidad para esas fechas.'))}</p>` : ''}
        ${rows ? `
          <div class="max-h-64 overflow-y-auto border-t border-earth/10">
            <table class="w-full text-left text-[11px]">
              <thead class="bg-earth/5 uppercase tracking-widest text-[9px] text-earth/60">
                <tr>
                  <th class="p-2">${esc(t('pricing_quote_breakdown', 'Desglose'))}</th>
                  <th class="p-2">${esc(t('pricing_season', 'Temporada'))}</th>
                  <th class="p-2 text-right">${esc(t('rates_nightly_price', 'Precio noche'))}</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-earth/10">${rows}</tbody>
            </table>
          </div>
          ${(r.breakdown || []).length > 31 ? `<p class="text-[11px] text-earth/60 px-4 py-2 border-t border-earth/10">Mostrando los primeros 31 días de ${esc(r.breakdown.length)}.</p>` : ''}` : ''}
      </div>`;
  }

  function paintPricing() {
    if (!contentEl) return;
    const villas = pricingState.villas || [];
    if (!villas.length) {
      contentEl.innerHTML = `
        <div class="space-y-8">
          ${pageHead(t('pricing_title', 'Precios y temporadas'), t('pricing_desc', 'Tarifas base, temporadas y condiciones de reserva.'))}
          <div class="bg-sand-light p-6 border border-earth/10 text-xs text-earth/60">${esc(t('pricing_no_villa', 'No tienes ninguna villa asignada.'))}</div>
        </div>`;
      return;
    }
    const data = pricingState.data;
    if (!data || !data.villa) {
      contentEl.innerHTML = `
        <div class="space-y-8">
          ${pageHead(t('pricing_title', 'Precios y temporadas'), t('pricing_desc', 'Tarifas base, temporadas y condiciones de reserva.'))}
          ${emptyBox(t('pricing_loading', 'Cargando precios…'))}
        </div>`;
      return;
    }
    const v = data.villa;
    const rules = Array.isArray(data.rules) ? data.rules : [];
    const editingRule = pricingState.editingRuleId
      ? rules.find((r) => Number(r.id) === Number(pricingState.editingRuleId))
      : null;
    if (pricingState.editingRuleId && !editingRule) {
      pricingState.editingRuleId = null;
      pricingState.showRuleForm = false;
    }

    const villaOptions = villas.map((item) => [item.id, item.name]);
    const fieldClass = 'w-full bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest';
    const labelClass = 'block text-[10px] uppercase tracking-widest text-earth/60 mb-1';

    const rulesRows = rules.map((r) => `
      <tr${r.active ? '' : ' class="opacity-40"'}>
        <td class="p-2.5 font-medium whitespace-nowrap">${esc(r.name)}</td>
        <td class="p-2.5 whitespace-nowrap">${esc(r.startDate)}</td>
        <td class="p-2.5 whitespace-nowrap">${esc(r.endDate)}</td>
        <td class="p-2.5 whitespace-nowrap text-right">${esc(money(r.priceCents))}</td>
        <td class="p-2.5 whitespace-nowrap text-right">${r.price1RoomCents ? esc(money(r.price1RoomCents)) : '—'}</td>
        <td class="p-2.5 whitespace-nowrap text-right">${r.price2RoomCents ? esc(money(r.price2RoomCents)) : '—'}</td>
        <td class="p-2.5 whitespace-nowrap text-right">${r.price3RoomCents ? esc(money(r.price3RoomCents)) : '—'}</td>
        <td class="p-2.5 whitespace-nowrap text-center">${esc(r.minNights)}</td>
        <td class="p-2.5">
          <div class="flex gap-2">
            <button type="button" data-action="pricing-edit-rule" data-id="${esc(r.id)}" aria-label="${esc(t('pricing_edit', 'Editar'))}" class="inline-flex items-center justify-center w-8 h-8 border border-earth/30 text-earth hover:bg-earth/10 disabled:opacity-40 disabled:cursor-not-allowed">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M16.862 3.487a2.25 2.25 0 113.182 3.182L7.5 19.213l-4.082.897.897-4.082L16.862 3.487z" />
              </svg>
            </button>
            <button type="button" data-action="pricing-delete-rule" data-id="${esc(r.id)}" aria-label="${esc(t('pricing_delete', 'Eliminar'))}" class="inline-flex items-center justify-center w-8 h-8 border border-red-300 text-red-700 hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6M9 7V4a1 1 0 011-1h4a1 1 0 011 1v3M4 7h16" />
              </svg>
            </button>
          </div>
        </td>
      </tr>`).join('');

    const q = pricingState.quote;

    contentEl.innerHTML = `
      <div class="space-y-8">
        <div class="bg-sand-light p-6 md:p-8 border border-earth/10">
          <h2 class="font-serif text-2xl text-forest font-light mb-1">${esc(t('pricing_title', 'Precios y temporadas'))}</h2>
          <p class="text-xs text-earth/70 font-light">${esc(t('pricing_desc', 'Tarifas base, temporadas y condiciones de reserva.'))}</p>
          ${!isAdmin() ? `<p class="text-[11px] text-earth/50 mt-2">${esc(t('owner_hint', ''))}</p>` : ''}
        </div>

        <div class="bg-sand-light p-6 md:p-8 border border-earth/10 space-y-5">
          <div class="flex flex-col sm:flex-row sm:items-end gap-4">
            <div class="flex-1">
              <label class="${labelClass}">${esc(t('pricing_season', 'Temporada'))}</label>
              <select class="${fieldClass}" data-change="pricing-villa">
                ${optionTags(villaOptions, pricingState.villaId)}
              </select>
            </div>
          </div>
        </div>

        <div class="bg-sand-light p-6 md:p-8 border border-earth/10 space-y-5">
          <form data-form="pricing-base" class="space-y-3">
            <div class="flex flex-col sm:flex-row sm:items-end gap-4">
              <div class="flex-1">
                <label class="${labelClass}">${esc(t('pricing_base', 'Precio base por noche'))}</label>
                <div class="flex items-center gap-2">
                  <input type="number" class="w-28 bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest" name="basePrice" min="0.01" step="0.01" required value="${esc(centsToInput(v.basePriceCents))}" />
                  <span class="text-xs text-earth/60">€</span>
                </div>
              </div>
              <button type="submit" class="px-5 py-2.5 bg-forest text-sand text-[10px] uppercase tracking-widest font-medium hover:bg-forest-light transition-all disabled:opacity-60 disabled:cursor-not-allowed">${esc(t('save_changes', 'Guardar cambios'))}</button>
            </div>
            <p class="text-[11px] text-earth/50">${esc(t('pricing_base_hint', 'Se aplica a las noches que no caen en ninguna temporada.'))}</p>
          </form>

          <div class="border-t border-earth/10 pt-4 space-y-3">
            <h4 class="font-serif text-lg text-forest font-light">${esc(t('rates_by_rooms_title', 'Solo las habitaciones que necesites'))}</h4>
            <form data-form="pricing-tiers" class="space-y-3">
              <div class="grid grid-cols-1 sm:grid-cols-5 gap-3 items-end">
                <div>
                  <label class="${labelClass}">${esc(t('rates_room_1_short', '1 habitación'))} (€)</label>
                  <input type="number" class="${fieldClass}" name="price1RoomCents" min="0.01" step="0.01" required value="${esc(centsToInput(pricingVillaPrice(v, 1)))}" />
                </div>
                <div>
                  <label class="${labelClass}">${esc(t('rates_room_2_short', '2 habitaciones'))} (€)</label>
                  <input type="number" class="${fieldClass}" name="price2RoomCents" min="0.01" step="0.01" required value="${esc(centsToInput(pricingVillaPrice(v, 2)))}" />
                </div>
                <div>
                  <label class="${labelClass}">${esc(t('rates_room_3_short', '3 habitaciones'))} (€)</label>
                  <input type="number" class="${fieldClass}" name="price3RoomCents" min="0.01" step="0.01" required value="${esc(centsToInput(pricingVillaPrice(v, 3)))}" />
                </div>
                <div>
                  <label class="${labelClass}">${esc(t('pricing_min_nights', 'Mín. noches'))}</label>
                  <input type="number" class="${fieldClass}" name="minNights" min="1" max="365" step="1" required value="${esc(v.minNights || 1)}" />
                </div>
              </div>
              <div class="flex justify-end">
                <button type="submit" class="px-5 py-2.5 bg-forest text-sand text-[10px] uppercase tracking-widest font-medium hover:bg-forest-light transition-all disabled:opacity-60 disabled:cursor-not-allowed">${esc(t('pricing_save_tiers', 'Guardar tarifas'))}</button>
              </div>
              <p class="text-[11px] text-earth/50">${esc(t('rates_room_tier_note', 'La tarifa de 4 habitaciones se gestiona con el precio base.'))}</p>
            </form>
          </div>

          <div class="border-t border-earth/10 pt-4 space-y-3">
            <h4 class="font-serif text-lg text-forest font-light">${esc(t('rates_deposit', 'Abono de reserva'))}</h4>
            <form data-form="pricing-deposit">
              <div class="flex items-end gap-3">
                <div class="w-32">
                  <label class="${labelClass}">${esc(t('pricing_percent', 'Porcentaje (%)'))}</label>
                  <input type="number" class="${fieldClass}" name="depositPercent" min="0" max="100" step="1" required value="${esc(v.depositPercent || 0)}" />
                </div>
                <button type="submit" class="px-5 py-2.5 bg-forest text-sand text-[10px] uppercase tracking-widest font-medium hover:bg-forest-light transition-all disabled:opacity-60 disabled:cursor-not-allowed">${esc(t('pricing_save_deposit', 'Guardar abono'))}</button>
              </div>
              <p class="text-[11px] text-earth/50 mt-3">${esc(t('rates_deposit_desc', 'Porcentaje del total que se abona al reservar.'))}</p>
            </form>
          </div>

          <div class="border-t border-earth/10 pt-4 space-y-3">
            <h4 class="font-serif text-lg text-forest font-light">${esc(t('pricing_web_discount', 'Descuento web'))}</h4>
            <form data-form="pricing-discount">
              <div class="flex items-end gap-3">
                <div class="w-32">
                  <label class="${labelClass}">${esc(t('pricing_web_discount', 'Descuento web'))} (%)</label>
                  <input type="number" class="${fieldClass}" name="webDiscountPercent" min="0" max="100" step="1" required value="${esc(v.webDiscountPercent || 0)}" />
                </div>
                <button type="submit" class="px-5 py-2.5 bg-forest text-sand text-[10px] uppercase tracking-widest font-medium hover:bg-forest-light transition-all disabled:opacity-60 disabled:cursor-not-allowed">${esc(t('pricing_save_discount', 'Guardar descuento'))}</button>
              </div>
              <p class="text-[11px] text-earth/50 mt-3">${esc(t('rates_web_discount_desc', 'Descuento aplicado sobre el precio total por noche.'))}</p>
            </form>
          </div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] gap-8">
          ${pricingRuleFormHtml(v, editingRule)}

          <div class="bg-sand-light p-6 md:p-8 border border-earth/10">
            <h3 class="font-serif text-xl text-forest font-light mb-4">${esc(t('pricing_title', 'Precios y temporadas'))}</h3>
            ${rules.length === 0 ? `<p class="text-xs text-earth/50 py-6 text-center">${esc(t('pricing_none', 'No hay temporadas definidas.'))}</p>` : `
              <div class="overflow-x-auto">
                <table class="w-full text-left text-xs">
                  <thead class="bg-earth/10 uppercase tracking-widest text-[10px]">
                    <tr>
                      <th class="p-2.5 whitespace-nowrap">${esc(t('pricing_season', 'Temporada'))}</th>
                      <th class="p-2.5 whitespace-nowrap">${esc(t('pricing_start', 'Inicio'))}</th>
                      <th class="p-2.5 whitespace-nowrap">${esc(t('pricing_end', 'Fin'))}</th>
                      <th class="p-2.5 whitespace-nowrap text-right">${esc(t('rates_whole_house_short', 'Villa completa'))}</th>
                      <th class="p-2.5 whitespace-nowrap text-right">1 hab.</th>
                      <th class="p-2.5 whitespace-nowrap text-right">2 hab.</th>
                      <th class="p-2.5 whitespace-nowrap text-right">3 hab.</th>
                      <th class="p-2.5 whitespace-nowrap text-center">${esc(t('pricing_min_nights', 'Noches mínimas'))}</th>
                      <th class="p-2.5 whitespace-nowrap">${esc(t('pricing_actions', 'Acciones'))}</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-earth/10">${rulesRows}</tbody>
                </table>
              </div>`}
          </div>
        </div>

        <div class="bg-sand-light p-6 md:p-8 border border-earth/10 space-y-5">
          <h3 class="font-serif text-xl text-forest font-light">${esc(t('pricing_quote_title', 'Simulador de presupuesto'))}</h3>
          <form data-form="pricing-quote" class="space-y-5">
            <div class="grid grid-cols-1 sm:grid-cols-5 gap-3 items-end">
              <div>
                <label class="${labelClass}">${esc(t('pricing_quote_checkin', 'Entrada'))}</label>
                <input type="date" class="${fieldClass}" name="checkIn" required value="${esc(q.checkIn)}" />
              </div>
              <div>
                <label class="${labelClass}">${esc(t('pricing_quote_checkout', 'Salida'))}</label>
                <input type="date" class="${fieldClass}" name="checkOut" required value="${esc(q.checkOut)}" />
              </div>
              <div>
                <label class="${labelClass}">${esc(t('pricing_quote_guests', 'Huéspedes'))}</label>
                <input type="number" class="${fieldClass}" name="guests" min="1" max="${esc(v.maxGuests || 12)}" step="1" required value="${esc(q.guests || 2)}" />
              </div>
              <div>
                <label class="${labelClass}">Habitaciones</label>
                <select class="${fieldClass}" name="rooms">
                  ${optionTags([[4, t('rates_whole_house_short', 'Villa completa')], [1, t('rates_room_1_short', '1 habitación')], [2, t('rates_room_2_short', '2 habitaciones')], [3, t('rates_room_3_short', '3 habitaciones')]], q.rooms || 4)}
                </select>
              </div>
              <button type="submit" class="px-5 py-2.5 bg-forest text-sand text-[10px] uppercase tracking-widest font-medium hover:bg-forest-light transition-all disabled:opacity-60 disabled:cursor-not-allowed">${esc(t('pricing_quote_button', 'Calcular presupuesto'))}</button>
            </div>
            <div>${pricingQuoteResultHtml(v)}</div>
          </form>
        </div>
      </div>`;
  }

  async function renderPricing(token) {
    const villas = await api('GET', '/api/owner/villas');
    if (!currentTabToken(token, 'pricing')) return;
    pricingState.villas = Array.isArray(villas) ? villas : [];
    if (!pricingState.villas.length) {
      pricingState.data = null;
      pricingState.villaId = null;
      paintPricing();
      return;
    }
    if (!pricingState.villas.some((item) => Number(item.id) === Number(pricingState.villaId))) {
      pricingState.villaId = pricingState.villas[0].id;
      pricingState.editingRuleId = null;
      pricingState.showRuleForm = false;
      pricingState.quote = { checkIn: '', checkOut: '', guests: 2, rooms: 4, result: null, error: null };
    }
    const data = await api('GET', `/api/owner/pricing/${encodeURIComponent(pricingState.villaId)}`);
    if (!currentTabToken(token, 'pricing')) return;
    pricingState.data = data;
    paintPricing();
  }

  changeHandlers['pricing-villa'] = (el) => {
    const next = el.value;
    if (!next || Number(next) === Number(pricingState.villaId)) return;
    pricingState.villaId = next;
    pricingState.editingRuleId = null;
    pricingState.showRuleForm = false;
    pricingState.quote = { checkIn: '', checkOut: '', guests: 2, rooms: 4, result: null, error: null };
    return renderTab('pricing');
  };

  forms['pricing-base'] = async (form, event) => {
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const cents = parseEuro(form.elements.basePrice.value);
    if (!Number.isFinite(cents) || cents <= 0) throw new Error('El precio base debe ser mayor que cero.');
    await withBusy(submitBtn, async () => {
      await api('PATCH', `/api/owner/pricing/${encodeURIComponent(pricingState.villaId)}/base`, { basePriceCents: cents });
      toast(t('pricing_saved', 'Precios guardados.'));
      await renderTab('pricing');
    });
  };

  forms['pricing-discount'] = async (form, event) => {
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const value = Number.parseInt(form.elements.webDiscountPercent.value, 10);
    if (!Number.isInteger(value) || value < 0 || value > 100) throw new Error('El descuento web debe estar entre 0 y 100.');
    await withBusy(submitBtn, async () => {
      await api('PATCH', `/api/owner/pricing/${encodeURIComponent(pricingState.villaId)}/discount`, { webDiscountPercent: value });
      toast(t('pricing_saved', 'Precios guardados.'));
      await renderTab('pricing');
    });
  };

  forms['pricing-deposit'] = async (form, event) => {
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const value = Number.parseInt(form.elements.depositPercent.value, 10);
    if (!Number.isInteger(value) || value < 0 || value > 100) throw new Error('El abono debe estar entre 0 y 100.');
    await withBusy(submitBtn, async () => {
      await api('PATCH', `/api/owner/pricing/${encodeURIComponent(pricingState.villaId)}/deposit`, { depositPercent: value });
      toast(t('pricing_saved', 'Precios guardados.'));
      await renderTab('pricing');
    });
  };

  forms['pricing-tiers'] = async (form, event) => {
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const p1 = parseEuro(form.elements.price1RoomCents.value);
    const p2 = parseEuro(form.elements.price2RoomCents.value);
    const p3 = parseEuro(form.elements.price3RoomCents.value);
    const minNights = Number.parseInt(form.elements.minNights.value, 10);
    if (![p1, p2, p3].every((v) => Number.isFinite(v) && v > 0)) throw new Error('Los precios por habitación deben ser mayores que cero.');
    if (!Number.isInteger(minNights) || minNights < 1 || minNights > 365) throw new Error('La estancia mínima debe estar entre 1 y 365 noches.');
    await withBusy(submitBtn, async () => {
      await api('PATCH', `/api/owner/pricing/${encodeURIComponent(pricingState.villaId)}/room-tiers`, {
        price1RoomCents: p1,
        price2RoomCents: p2,
        price3RoomCents: p3,
        minNights,
      });
      toast(t('pricing_saved', 'Precios guardados.'));
      await renderTab('pricing');
    });
  };

  function optionalEuro(field) {
    const raw = String(field.value || '').trim();
    if (!raw) return null;
    const cents = parseEuro(raw);
    if (!Number.isFinite(cents) || cents <= 0) throw new Error('Los precios por habitación deben ser mayores que cero o quedar vacíos.');
    return cents;
  }

  forms['pricing-rule'] = async (form, event) => {
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const name = (form.elements.name.value || '').trim();
    const startDate = form.elements.startDate.value;
    const endDate = form.elements.endDate.value;
    const priceCents = parseEuro(form.elements.priceCents.value);
    const minNights = Number.parseInt(form.elements.minNights.value, 10);
    const priority = Number.parseInt(form.elements.priority.value || '0', 10);
    if (!name) throw new Error('El nombre de la temporada es obligatorio.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) throw new Error(t('pricing_invalid', 'Revisa las fechas y el precio.'));
    if (!(startDate < endDate)) throw new Error('La fecha de fin debe ser posterior al inicio.');
    if (!Number.isFinite(priceCents) || priceCents <= 0) throw new Error(t('pricing_invalid', 'Revisa las fechas y el precio.'));
    if (!Number.isInteger(minNights) || minNights < 1 || minNights > 365) throw new Error('La estancia mínima debe estar entre 1 y 365 noches.');
    const payload = {
      name,
      startDate,
      endDate,
      priceCents,
      price1RoomCents: optionalEuro(form.elements.price1RoomCents),
      price2RoomCents: optionalEuro(form.elements.price2RoomCents),
      price3RoomCents: optionalEuro(form.elements.price3RoomCents),
      minNights,
      priority: Number.isInteger(priority) && priority >= 0 && priority <= 1000 ? priority : 0,
      active: Boolean(form.elements.active.checked),
    };
    const editId = form.dataset.id;
    await withBusy(submitBtn, async () => {
      if (editId) {
        await api('PUT', `/api/owner/pricing/rules/${encodeURIComponent(editId)}`, payload);
      } else {
        await api('POST', `/api/owner/pricing/${encodeURIComponent(pricingState.villaId)}`, payload);
      }
      pricingState.editingRuleId = null;
      pricingState.showRuleForm = false;
      toast(t('pricing_saved', 'Precios guardados.'));
      await renderTab('pricing');
    });
  };

  actions['pricing-new-rule'] = () => {
    pricingState.editingRuleId = null;
    pricingState.showRuleForm = true;
    paintPricing();
    const form = contentEl.querySelector('form[data-form="pricing-rule"]');
    if (form) form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  actions['pricing-edit-rule'] = (btn) => {
    pricingState.editingRuleId = btn.dataset.id || null;
    pricingState.showRuleForm = true;
    paintPricing();
    const form = contentEl.querySelector('form[data-form="pricing-rule"]');
    if (form) form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  actions['pricing-cancel-rule'] = () => {
    pricingState.editingRuleId = null;
    pricingState.showRuleForm = false;
    paintPricing();
  };

  actions['pricing-delete-rule'] = async (btn) => {
    const id = btn.dataset.id;
    if (!window.confirm('¿Eliminar esta temporada? Las reservas existentes no se recalculan.')) return;
    await withBusy(btn, async () => {
      await api('DELETE', `/api/owner/pricing/rules/${encodeURIComponent(id)}`);
      if (Number(pricingState.editingRuleId) === Number(id)) {
        pricingState.editingRuleId = null;
        pricingState.showRuleForm = false;
      }
      toast(t('pricing_saved', 'Precios guardados.'));
      await renderTab('pricing');
    });
  };

  forms['pricing-quote'] = async (form, event) => {
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const q = pricingState.quote;
    q.checkIn = form.elements.checkIn.value;
    q.checkOut = form.elements.checkOut.value;
    q.guests = Number.parseInt(form.elements.guests.value, 10) || 1;
    q.rooms = Number.parseInt(form.elements.rooms.value, 10) || 4;
    q.result = null;
    q.error = null;
    if (!q.checkIn || !q.checkOut || !(q.checkIn < q.checkOut)) {
      q.error = 'La salida debe ser posterior a la entrada.';
      paintPricing();
      return;
    }
    await withBusy(submitBtn, async () => {
      try {
        const result = await api('GET', applyQuery(`/api/villas/${encodeURIComponent(pricingState.villaId)}/quote`, {
          checkIn: q.checkIn,
          checkOut: q.checkOut,
          guests: q.guests,
          rooms: q.rooms,
        }));
        q.result = result;
        q.error = null;
      } catch (err) {
        q.result = null;
        q.error = (err && err.message) || 'No se pudo calcular el presupuesto.';
      }
      if (activeTab === 'pricing') paintPricing();
    });
  };

  TAB_RENDERERS.pricing = renderPricing;

  // ==========================================================================
  // 7. Multimedia (media)
  // ==========================================================================

  const mediaState = {
    rows: [],
    villas: [],
    collection: '',
    editingId: null,
  };

  function mediaCollections() {
    const list = MEDIA_COLLECTIONS.slice();
    (mediaState.rows || []).forEach((r) => {
      if (r.collection && !list.some(([value]) => value === r.collection)) {
        list.push([r.collection, r.collection]);
      }
    });
    return list;
  }

  function mediaCollectionLabel(value) {
    const key = 'media_collection_' + value;
    const fallback = (MEDIA_COLLECTIONS.find(([v]) => v === value) || [value, value])[1];
    return t(key, fallback);
  }

  function mediaEditFormHtml(row) {
    const collections = mediaCollections();
    const fieldClass = 'w-full bg-sand border border-earth/20 px-2 py-1.5 text-xs focus:outline-none focus:border-forest';
    const labelClass = 'block text-[10px] uppercase tracking-widest text-earth/60 mb-1';
    return `
      <form class="space-y-3" data-form="media-save" data-id="${esc(row.id)}">
        <div>
          <label class="${labelClass}">${esc(t('media_alt_es', 'Texto alternativo (ES)'))}</label>
          <input type="text" class="${fieldClass}" name="altEs" maxlength="500" value="${esc(row.altEs || '')}" />
        </div>
        <div>
          <label class="${labelClass}">${esc(t('media_alt_en', 'Texto alternativo (EN)'))}</label>
          <input type="text" class="${fieldClass}" name="altEn" maxlength="500" value="${esc(row.altEn || '')}" />
        </div>
        <div class="grid grid-cols-[1fr_5.5rem] gap-2">
          <div>
            <label class="${labelClass}">${esc(t('media_collection', 'Colección'))}</label>
            <select class="${fieldClass}" name="collection">
              ${optionTags(collections, row.collection || 'gallery')}
            </select>
          </div>
          <div>
            <label class="${labelClass}">Orden</label>
            <input type="number" class="${fieldClass}" name="sortOrder" step="1" value="${esc(row.sortOrder || 0)}" />
          </div>
        </div>
        <div class="flex justify-between gap-2 pt-1">
          <button type="button" class="text-[10px] uppercase tracking-widest border border-earth/30 px-3 py-1.5 hover:bg-earth/10 transition-colors" data-action="media-cancel-edit">${esc(t('pricing_cancel', 'Cancelar'))}</button>
          <button type="submit" class="text-[10px] uppercase tracking-widest border border-earth/30 px-3 py-1.5 hover:bg-earth/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed">${esc(t('save_changes', 'Guardar'))}</button>
        </div>
      </form>`;
  }

  function paintMedia() {
    if (!contentEl) return;
    const collections = mediaCollections();
    const rows = (mediaState.rows || []).filter((r) => !mediaState.collection || r.collection === mediaState.collection);
    if (mediaState.editingId && !rows.some((r) => String(r.id) === String(mediaState.editingId))) {
      mediaState.editingId = null;
    }
    const filterItems = [['', 'Todas las colecciones']].concat(collections.map(([value, label]) => [value, mediaCollectionLabel(value) || label]));
    const villaItems = [['', 'Sin villa']].concat((mediaState.villas || []).map((v) => [v.id, v.name]));
    const fieldClass = 'w-full bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest';
    const labelClass = 'block text-[10px] uppercase tracking-widest text-earth/60 mb-1';

    const cards = rows.length ? rows.map((r) => {
      const editing = String(mediaState.editingId) === String(r.id);
      return `
        <div class="bg-sand-light border border-earth/10 overflow-hidden">
          <img src="${esc(r.url)}" alt="${esc(r.altEs || r.altEn || r.filename || '')}" loading="lazy" decoding="async" class="w-full h-44 object-cover bg-earth/10" />
          <div class="p-4 space-y-2">
            <div class="flex items-center justify-between gap-2">
              <p class="text-[10px] uppercase tracking-widest text-earth/40 truncate">${esc(r.filename || '')}</p>
              <span class="inline-block text-[10px] uppercase tracking-widest px-2 py-0.5 bg-forest/10 text-forest shrink-0">${esc(mediaCollectionLabel(r.collection))}</span>
            </div>
            ${editing ? mediaEditFormHtml(r) : `
              <p class="text-[11px] text-earth/60" style="min-height:1.2em">${esc(r.altEs || r.altEn || 'Sin texto alternativo')}</p>
              <div class="text-[11px] text-earth/50">
                #${esc(r.id)} · ${esc(r.width || '?')}×${esc(r.height || '?')} · Orden: ${esc(r.sortOrder || 0)}${r.villaId ? ` · Villa #${esc(r.villaId)}` : ''}
              </div>
              <div class="flex justify-between gap-2 pt-1">
                <button type="button" class="text-[10px] uppercase tracking-widest border border-earth/30 px-3 py-1.5 hover:bg-earth/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed" data-action="media-edit" data-id="${esc(r.id)}">${esc(editLabel())}</button>
                <button type="button" class="text-[10px] uppercase tracking-widest border border-red-300 text-red-700 px-3 py-1.5 hover:bg-red-50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed" data-action="media-delete" data-id="${esc(r.id)}">${esc(t('media_delete', 'Eliminar'))}</button>
              </div>`}
          </div>
        </div>`;
    }).join('') : '';

    contentEl.innerHTML = `
      <div class="space-y-8">
        ${pageHead(t('media_title', 'Multimedia'), t('media_desc', 'Sube y gestiona las imágenes de la galería, la villa y la portada.'))}

        <form class="bg-sand-light p-6 md:p-8 border border-earth/10 space-y-4" data-form="media-upload">
          <h3 class="font-serif text-xl text-forest font-light">${esc(t('media_upload', 'Subir imagen'))}</h3>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label class="${labelClass}">${esc(t('media_collection', 'Colección'))}</label>
              <select class="${fieldClass}" name="collection">
                ${optionTags(collections.map(([value]) => [value, mediaCollectionLabel(value)]), 'gallery')}
              </select>
            </div>
            <div>
              <label class="${labelClass}">${esc(t('media_file', 'Archivo'))}</label>
              <input type="file" name="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" required class="w-full text-xs text-earth/70 file:mr-3 file:px-3 file:py-2 file:border-0 file:bg-forest file:text-sand file:text-[10px] file:uppercase file:tracking-widest" />
            </div>
            <div>
              <label class="${labelClass}">${esc(t('media_alt_es', 'Texto alternativo (ES)'))}</label>
              <input type="text" class="${fieldClass}" name="altEs" maxlength="500" />
            </div>
            <div>
              <label class="${labelClass}">${esc(t('media_alt_en', 'Texto alternativo (EN)'))}</label>
              <input type="text" class="${fieldClass}" name="altEn" maxlength="500" />
            </div>
            <div>
              <label class="${labelClass}">${esc(t('ical_villa', 'Villa'))}</label>
              <select class="${fieldClass}" name="villaId">${optionTags(villaItems, '')}</select>
            </div>
            <div>
              <label class="${labelClass}">Orden</label>
              <input type="number" class="${fieldClass}" name="sortOrder" step="1" value="0" />
            </div>
          </div>
          <p class="text-[11px] text-earth/50">JPG, PNG, WEBP, GIF o AVIF · máx. 8 MB</p>
          <div class="flex justify-end">
            <button type="submit" class="px-6 py-2.5 bg-forest text-sand text-xs uppercase tracking-widest font-medium hover:bg-forest-light transition-all disabled:opacity-50 disabled:cursor-not-allowed">${esc(t('media_upload', 'Subir imagen'))}</button>
          </div>
        </form>

        <div class="bg-sand-light p-6 md:p-8 border border-earth/10">
          <div class="flex flex-col sm:flex-row sm:items-end gap-4">
            <div class="flex-1 max-w-xs">
              <label class="${labelClass}">${esc(t('media_collection', 'Colección'))}</label>
              <select class="${fieldClass}" data-change="media-filter">
                ${optionTags(filterItems, mediaState.collection)}
              </select>
            </div>
            <p class="text-[11px] text-earth/60">${esc(rows.length)} imágenes · ${esc(mediaState.rows.length)} en total</p>
          </div>
        </div>

        ${rows.length === 0 ? `<p class="text-xs text-earth/50 text-center py-6">${esc(t('media_empty', 'No hay imágenes en esta colección.'))}</p>` : `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">${cards}</div>`}
      </div>`;
  }

  async function renderMedia(token) {
    const [rows, villas] = await Promise.all([
      api('GET', '/api/admin/media'),
      api('GET', '/api/owner/villas'),
    ]);
    if (!currentTabToken(token, 'media')) return;
    mediaState.rows = Array.isArray(rows) ? rows : [];
    mediaState.villas = Array.isArray(villas) ? villas : [];
    paintMedia();
  }

  changeHandlers['media-filter'] = (el) => {
    mediaState.collection = el.value || '';
    if (activeTab === 'media') paintMedia();
  };

  actions['media-edit'] = (btn) => {
    mediaState.editingId = btn.dataset.id || null;
    paintMedia();
  };

  actions['media-cancel-edit'] = () => {
    mediaState.editingId = null;
    paintMedia();
  };

  actions['media-delete'] = async (btn) => {
    const id = btn.dataset.id;
    if (!window.confirm('¿Eliminar esta imagen y todas sus versiones? No se puede deshacer.')) return;
    await withBusy(btn, async () => {
      await api('DELETE', `/api/admin/media/${encodeURIComponent(id)}`);
      if (String(mediaState.editingId) === String(id)) mediaState.editingId = null;
      toast(t('media_deleted', 'Imagen eliminada.'));
      await renderTab('media');
    });
  };

  forms['media-upload'] = async (form, event) => {
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const fileInput = form.elements.file;
    const file = fileInput && fileInput.files && fileInput.files[0];
    if (!file) throw new Error('Selecciona una imagen para subir.');
    if (file.size > 8 * 1024 * 1024) throw new Error('La imagen no puede superar 8 MB.');
    const fd = new FormData();
    fd.append('file', file);
    fd.append('collection', form.elements.collection.value || 'gallery');
    fd.append('altEs', form.elements.altEs.value || '');
    fd.append('altEn', form.elements.altEn.value || '');
    const sortRaw = String(form.elements.sortOrder.value || '').trim();
    if (sortRaw !== '') fd.append('sortOrder', String(Number.parseInt(sortRaw, 10) || 0));
    const villaId = form.elements.villaId.value;
    if (villaId) fd.append('villaId', villaId);
    await withBusy(submitBtn, async () => {
      await api('POST', '/api/admin/media', fd);
      toast('Imagen subida correctamente.');
      await renderTab('media');
    });
  };

  forms['media-save'] = async (form, event) => {
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const id = form.dataset.id;
    const sortRaw = String(form.elements.sortOrder.value || '').trim();
    const payload = {
      altEs: form.elements.altEs.value || '',
      altEn: form.elements.altEn.value || '',
      collection: form.elements.collection.value || 'gallery',
      sortOrder: sortRaw === '' ? 0 : (Number.parseInt(sortRaw, 10) || 0),
    };
    await withBusy(submitBtn, async () => {
      await api('PUT', `/api/admin/media/${encodeURIComponent(id)}`, payload);
      mediaState.editingId = null;
      toast(t('media_saved', 'Imagen actualizada.'));
      await renderTab('media');
    });
  };

  TAB_RENDERERS.media = renderMedia;

  // ==========================================================================
  // 8. Calendarios iCal y Google Calendar
  // ==========================================================================

  const icalState = {
    feeds: [],
    villas: [],
    google: null,
    scheduler: null,
    showFeedForm: false,
    editingFeedId: null,
  };

  function icalText(es, en) {
    return userLang === 'en' ? en : es;
  }

  function icalVillaName(villaId) {
    const v = (icalState.villas || []).find((item) => Number(item.id) === Number(villaId));
    return v ? v.name : `Villa #${villaId}`;
  }

  function icalFeedFormHtml(feed) {
    const isEdit = Boolean(feed);
    const platforms = ['Airbnb', 'Vrbo', 'Booking', 'Direct'];
    const fieldClass = 'w-full bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest';
    const labelClass = 'block text-[10px] uppercase tracking-widest text-earth/60 mb-1';
    return `
      <form class="bg-sand-light p-6 md:p-8 border border-earth/10 space-y-4" data-form="ical-feed"${isEdit ? ` data-id="${esc(feed.id)}"` : ''}>
        <div class="flex items-center justify-between gap-3 flex-wrap">
          <h3 class="font-serif text-xl text-forest font-light">${esc(isEdit ? 'Editar calendario' : t('ical_add', 'Añadir calendario'))}</h3>
          ${isEdit ? `<button type="button" class="text-[10px] uppercase tracking-widest border border-earth/30 px-3 py-1.5 hover:bg-earth/10 transition-colors" data-action="ical-cancel-feed">${esc(t('pricing_cancel', 'Cancelar'))}</button>` : ''}
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
          ${isEdit ? `
            <div>
              <label class="${labelClass}">${esc(t('ical_villa', 'Villa'))}</label>
              <div class="text-sm py-2">${esc(icalVillaName(feed.villaId))}</div>
            </div>` : `
            <div>
              <label class="${labelClass}">${esc(t('ical_villa', 'Villa'))}</label>
              <select class="${fieldClass}" name="villaId" required>
                ${optionTags((icalState.villas || []).map((v) => [v.id, v.name]), (icalState.villas[0] || {}).id || '')}
              </select>
            </div>`}
          <div>
            <label class="${labelClass}">${esc(t('ical_platform', 'Plataforma'))}</label>
            <input type="text" class="${fieldClass}" name="platform" list="ical-platform-list" maxlength="80" required value="${esc(isEdit ? (feed.platform || '') : '')}" placeholder="Airbnb" />
            <datalist id="ical-platform-list">${platforms.map((p) => `<option value="${esc(p)}"></option>`).join('')}</datalist>
          </div>
          <div class="lg:col-span-2">
            <label class="${labelClass}">${esc(t('ical_url', 'URL del calendario externo'))}</label>
            <input type="url" class="${fieldClass}" name="url" maxlength="500" value="${esc(isEdit ? (feed.url || '') : '')}" placeholder="https://..." />
          </div>
          <button type="submit" class="px-5 py-2.5 bg-forest text-sand text-xs uppercase tracking-widest font-medium hover:bg-forest-light transition-all disabled:opacity-60 disabled:cursor-not-allowed">${esc(isEdit ? t('save_changes', 'Guardar cambios') : t('ical_add', 'Añadir calendario'))}</button>
        </div>
        <p class="text-[11px] text-earth/60">Debe ser una URL pública http(s). Se valida que no apunte a redes privadas o locales.</p>
      </form>`;
  }

  function icalStatusBadge(status) {
    if (status === 'ok') return badge('OK', 'ok');
    if (status === 'error') return badge(t('google_status_error', 'Error'), 'error');
    return badge(status || '—', 'neutral');
  }

  function googleStatusInfo(g) {
    const status = g.lastStatus || 'unconfigured';
    let label = t('google_status_unconfigured', 'Sin configurar');
    let cls = 'neutral';
    if (status === 'ok') { label = t('google_status_ok', 'Conectado'); cls = 'ok'; }
    else if (status === 'disabled') { label = t('google_status_disabled', 'Desactivado'); cls = 'neutral'; }
    else if (status === 'error') { label = t('google_status_error', 'Error'); cls = 'error'; }
    return badge(label, cls);
  }

  function googleStatusLabel(g) {
    const status = g.lastStatus || 'unconfigured';
    if (status === 'ok') return t('google_status_ok', 'Conectado');
    if (status === 'disabled') return t('google_status_disabled', 'Desactivado');
    if (status === 'error') return t('google_status_error', 'Error');
    return t('google_status_unconfigured', 'Sin configurar');
  }

  function googleStatusClass(g) {
    const status = g.lastStatus || 'unconfigured';
    if (status === 'ok') return 'bg-green-100 text-green-800';
    if (status === 'error') return 'bg-red-100 text-red-800';
    return 'bg-earth/10 text-earth/70';
  }

  function googleSectionHtml() {
    if (!isAdmin()) return '';
    const g = icalState.google;
    if (!g) return '';
    const fieldClass = 'w-full bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest';
    const labelClass = 'block text-[10px] uppercase tracking-widest text-earth/60 mb-1';
    return `
      <form class="bg-sand-light p-6 md:p-8 border border-earth/10 space-y-5" data-form="google-save">
        <div class="flex flex-col md:flex-row md:items-start md:justify-between gap-3">
          <div>
            <h2 class="font-serif text-2xl text-forest font-light mb-1">${esc(t('google_title', 'Google Calendar'))}</h2>
            <p class="text-xs text-earth/70 font-light">${esc(t('google_desc', 'Sincronización inmediata de reservas con el calendario del cliente mediante Google Apps Script.'))}</p>
          </div>
          <span class="inline-flex items-center text-[10px] uppercase tracking-widest px-3 py-1.5 font-medium whitespace-nowrap ${googleStatusClass(g)}">${esc(googleStatusLabel(g))}</span>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div class="md:col-span-2">
            <label class="${labelClass}">${esc(t('google_webhook', 'URL del Web App'))}</label>
            <input type="url" class="${fieldClass}" name="webhookUrl" maxlength="500" value="${esc(g.webhookUrl || '')}" placeholder="https://script.google.com/macros/s/.../exec" />
          </div>
          <div>
            <label class="${labelClass}">${esc(t('google_calendar_id', 'ID del calendario'))}</label>
            <input type="text" class="${fieldClass}" name="calendarId" maxlength="200" value="${esc(g.calendarId || 'primary')}" placeholder="primary" />
            <p class="text-[10px] text-earth/50 font-light mt-1">${esc(t('google_calendar_hint', 'Usa primary o el ID de un calendario dedicado.'))}</p>
          </div>
          <div>
            <label class="${labelClass}">${esc(t('google_secret', 'Secreto compartido'))}</label>
            <div class="flex gap-2">
              <input type="password" class="min-w-0 flex-1 bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest" name="webhookSecret" maxlength="200" autocomplete="off" spellcheck="false" value="" placeholder="${esc(g.hasSecret ? '••••••••' : '')}" />
              <button type="button" class="px-3 py-2 border border-earth/30 text-[10px] uppercase tracking-widest hover:bg-earth/10 whitespace-nowrap" data-action="google-generate-secret">${esc(t('google_generate', 'Generar secreto'))}</button>
            </div>
            <p class="text-[10px] text-earth/60 font-light mt-1">${esc(g.hasSecret ? t('google_secret_saved', 'Secreto guardado') : t('google_secret_hint', 'Cópialo antes de guardar: no se volverá a mostrar.'))}</p>
          </div>
        </div>

        <label class="inline-flex items-center gap-2 text-xs text-earth/80 font-light cursor-pointer">
          <input type="checkbox" name="enabled" class="accent-forest"${g.enabled ? ' checked' : ''} />
          ${esc(t('google_enabled', 'Activar sincronización'))}
        </label>

        <p class="text-[11px] text-earth/60 font-light leading-relaxed">${esc(t('google_help', 'Pega el código de docs/google-calendar-apps-script.md en Apps Script, despliégalo como Web App y pega aquí la URL /exec.'))}</p>

        <div class="grid grid-cols-2 md:grid-cols-4 gap-3 border-t border-earth/10 pt-4 text-[11px] text-earth/70">
          <div>
            <span class="block text-[9px] uppercase tracking-widest text-earth/45 mb-1">${esc(t('google_pending_jobs', 'Trabajos pendientes'))}</span>
            ${esc(g.pendingJobs || 0)}
          </div>
          <div>
            <span class="block text-[9px] uppercase tracking-widest text-earth/45 mb-1">${esc(t('google_bookings_pending', 'Reservas sin sincronizar'))}</span>
            ${esc(g.bookingsPending || 0)}
          </div>
          <div>
            <span class="block text-[9px] uppercase tracking-widest text-earth/45 mb-1">${esc(t('google_last_sync', 'Última sincronización'))}</span>
            ${esc(g.lastSyncAt ? fmtDateTime(g.lastSyncAt) : t('no_data', 'Sin datos'))}
          </div>
          <div>
            <span class="block text-[9px] uppercase tracking-widest text-earth/45 mb-1">${esc(t('google_status', 'Estado'))}</span>
            ${esc(googleStatusLabel(g))}
          </div>
        </div>

        ${g.lastError ? `<p class="text-[11px] text-red-700 bg-red-50 border border-red-200 px-3 py-2">${esc(g.lastError)}</p>` : ''}

        <div class="flex flex-wrap gap-2 justify-end">
          <button type="button" class="px-4 py-2 border border-earth/30 text-[10px] uppercase tracking-widest hover:bg-earth/10 disabled:opacity-60 disabled:cursor-not-allowed" data-action="google-test"${g.configured ? '' : ' disabled'}>${esc(t('google_test', 'Probar conexión'))}</button>
          <button type="button" class="px-4 py-2 border border-earth/30 text-[10px] uppercase tracking-widest hover:bg-earth/10 disabled:opacity-60 disabled:cursor-not-allowed" data-action="google-sync"${g.configured ? '' : ' disabled'}>${esc(t('google_sync_now', 'Sincronizar ahora'))}</button>
          <button type="submit" class="px-5 py-2 bg-forest text-sand text-[10px] uppercase tracking-widest hover:bg-forest-light transition-all disabled:opacity-60 disabled:cursor-not-allowed">${esc(t('save_changes', 'Guardar cambios'))}</button>
        </div>
      </form>`;
  }

  function icalSchedulerStatusInfo(s) {
    if (!s || !s.enabled) {
      return { label: icalText('Desactivado', 'Disabled'), cls: 'bg-earth/10 text-earth/70' };
    }
    if (s.lastStatus === 'ok') {
      return { label: icalText('Activo · OK', 'Active · OK'), cls: 'bg-green-100 text-green-800' };
    }
    if (s.lastStatus === 'partial') {
      return { label: icalText('Activo · Con errores', 'Active · With errors'), cls: 'bg-amber-100 text-amber-800' };
    }
    if (s.lastStatus === 'error') {
      return { label: icalText('Activo · Error', 'Active · Error'), cls: 'bg-red-100 text-red-800' };
    }
    return { label: icalText('Activo · Pendiente', 'Active · Pending'), cls: 'bg-forest/10 text-forest' };
  }

  function icalSchedulerSectionHtml() {
    if (!isAdmin()) return '';
    const s = icalState.scheduler;
    if (!s) return '';
    const fieldClass = 'w-full bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest';
    const labelClass = 'block text-[10px] uppercase tracking-widest text-earth/60 mb-1';
    const status = icalSchedulerStatusInfo(s);
    const noFeeds = !s.feedCount;
    return `
      <form class="bg-sand-light p-6 md:p-8 border border-earth/10 space-y-5" data-form="ical-scheduler">
        <div class="flex flex-col md:flex-row md:items-start md:justify-between gap-3">
          <div>
            <h2 class="font-serif text-2xl text-forest font-light mb-1">${esc(icalText('Sincronización automática iCal', 'Automatic iCal sync'))}</h2>
            <p class="text-xs text-earth/70 font-light">${esc(icalText('Sincroniza periódicamente los calendarios externos que tienen URL.', 'Periodically syncs external calendars that have a URL.'))}</p>
          </div>
          <span class="inline-flex items-center text-[10px] uppercase tracking-widest px-3 py-1.5 font-medium whitespace-nowrap ${status.cls}">${esc(status.label)}</span>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
          <div class="md:col-span-2">
            <label class="${labelClass}">${esc(icalText('Intervalo de sincronización (minutos)', 'Sync interval (minutes)'))}</label>
            <input type="number" class="${fieldClass}" name="intervalMinutes" min="${esc(s.minIntervalMinutes || 5)}" max="${esc(s.maxIntervalMinutes || 10080)}" step="1" required value="${esc(s.intervalMinutes || 60)}" />
            <p class="text-[10px] text-earth/50 font-light mt-1">${esc(icalText('Mínimo 5 minutos · Máximo 10080 minutos (7 días).', 'Minimum 5 minutes · Maximum 10080 minutes (7 days).'))}</p>
          </div>
          <label class="inline-flex items-center gap-2 text-xs text-earth/80 font-light cursor-pointer md:pb-2">
            <input type="checkbox" name="enabled" class="accent-forest"${s.enabled ? ' checked' : ''} />
            ${esc(icalText('Activar sincronización automática', 'Enable automatic sync'))}
          </label>
        </div>

        <div class="grid grid-cols-2 md:grid-cols-4 gap-3 border-t border-earth/10 pt-4 text-[11px] text-earth/70">
          <div>
            <span class="block text-[9px] uppercase tracking-widest text-earth/45 mb-1">${esc(icalText('Estado', 'Status'))}</span>
            ${esc(status.label)}
          </div>
          <div>
            <span class="block text-[9px] uppercase tracking-widest text-earth/45 mb-1">${esc(icalText('Última ejecución', 'Last run'))}</span>
            ${esc(s.lastRunAt ? fmtDateTime(s.lastRunAt) : t('no_data', 'Sin datos'))}
          </div>
          <div>
            <span class="block text-[9px] uppercase tracking-widest text-earth/45 mb-1">${esc(icalText('Próxima ejecución', 'Next run'))}</span>
            ${esc(s.nextRunAt ? fmtDateTime(s.nextRunAt) : '—')}
          </div>
          <div>
            <span class="block text-[9px] uppercase tracking-widest text-earth/45 mb-1">${esc(icalText('Calendarios con URL', 'Calendars with URL'))}</span>
            ${esc(s.feedCount !== undefined ? s.feedCount : 0)}
          </div>
        </div>

        <p class="text-[11px] text-earth/60 font-light leading-relaxed">${esc(icalText('Se sincronizan solo los calendarios con URL externa. El botón «Sincronizar ahora» de cada calendario sigue disponible para forzarlo manualmente.', 'Only calendars with an external URL are synced. Each calendar keeps its own “Sync now” button for a manual sync.'))}</p>

        ${s.lastError ? `<p class="text-[11px] text-red-700 bg-red-50 border border-red-200 px-3 py-2">${esc(s.lastError)}</p>` : ''}

        <div class="flex flex-wrap gap-2 justify-end">
          <button type="button" class="px-4 py-2 border border-earth/30 text-[10px] uppercase tracking-widest hover:bg-earth/10 disabled:opacity-60 disabled:cursor-not-allowed" data-action="ical-scheduler-run"${noFeeds ? ' disabled' : ''}>${esc(icalText('Sincronizar todos ahora', 'Sync all now'))}</button>
          <button type="submit" class="px-5 py-2 bg-forest text-sand text-[10px] uppercase tracking-widest hover:bg-forest-light transition-all disabled:opacity-60 disabled:cursor-not-allowed">${esc(t('save_changes', 'Guardar cambios'))}</button>
        </div>
      </form>`;
  }

  function paintIcal() {
    if (!contentEl) return;
    const feeds = icalState.feeds || [];
    const editingFeed = icalState.editingFeedId
      ? feeds.find((f) => Number(f.id) === Number(icalState.editingFeedId))
      : null;
    if (icalState.editingFeedId && !editingFeed) {
      icalState.editingFeedId = null;
      icalState.showFeedForm = false;
    }
    const origin = window.location.origin;

    const feedCards = feeds.length ? feeds.map((f) => {
      const exportUrl = origin + (f.exportPath || `/api/ical/${f.exportToken}.ics`);
      return `
        <div class="p-5 bg-sand-light border border-earth/10 space-y-3">
          <div class="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-3">
            <div class="min-w-0">
              <span class="text-xs font-medium text-forest block">${esc(f.platform || '—')} · ${esc(icalVillaName(f.villaId))}</span>
              ${f.url
                ? `<span class="text-[11px] text-earth/60 font-mono break-all block">${esc(f.url)}</span>`
                : `<span class="text-[11px] text-earth/50 block">Sin URL externa · solo exportación</span>`}
              <span class="text-[11px] text-earth/50 font-mono break-all block mt-1">
                ${esc(t('ical_export', 'URL de exportación'))}: ${esc(exportUrl)}
              </span>
              <span class="inline-flex items-center gap-2 mt-1">
                ${icalStatusBadge(f.lastStatus)}
              </span>
            </div>
            <span class="text-xs bg-green-100 text-green-800 px-3 py-1 font-light whitespace-nowrap">${esc(f.lastSyncAt ? fmtDateTime(f.lastSyncAt) : t('no_data', 'Sin datos'))}</span>
          </div>
          <div class="flex gap-2 justify-end flex-wrap">
            <button type="button" class="text-[10px] uppercase tracking-widest border border-earth/30 px-3 py-1.5 hover:bg-earth/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed" data-action="ical-copy" data-url="${esc(exportUrl)}">Copiar</button>
            <button type="button" class="text-[10px] uppercase tracking-widest border border-earth/30 px-3 py-1.5 hover:bg-earth/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed" data-action="ical-sync" data-id="${esc(f.id)}"${f.url ? '' : ' disabled'} title="${f.url ? '' : 'Añade una URL externa para poder importar'}">${esc(t('sync_now', 'Sincronizar ahora'))}</button>
            <button type="button" class="text-[10px] uppercase tracking-widest border border-earth/30 px-3 py-1.5 hover:bg-earth/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed" data-action="ical-edit-feed" data-id="${esc(f.id)}">${esc(editLabel())}</button>
            <button type="button" class="text-[10px] uppercase tracking-widest border border-red-300 text-red-700 px-3 py-1.5 hover:bg-red-50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed" data-action="ical-delete-feed" data-id="${esc(f.id)}">${esc(t('ical_delete', 'Eliminar'))}</button>
          </div>
        </div>`;
    }).join('') : `<p class="text-xs text-earth/50 text-center py-6">${esc(t('no_data', 'Sin datos'))}</p>`;

    contentEl.innerHTML = `
      <div class="space-y-8">
        ${googleSectionHtml()}

        ${pageHead(t('ical_title', 'Calendarios externos iCal'), t('ical_desc', 'Importa calendarios externos vía iCal y exporta la disponibilidad de la villa.'))}

        ${icalSchedulerSectionHtml()}

        ${!icalState.villas.length && isAdmin() ? `<div class="bg-sand-light p-6 border border-earth/10 text-xs text-earth/60">${esc(t('pricing_no_villa', 'No hay villas disponibles.'))}</div>` : icalFeedFormHtml(editingFeed)}

        <div class="space-y-4">${feedCards}</div>
      </div>`;
  }

  async function renderIcal(token) {
    const feeds = await api('GET', '/api/admin/ical');
    const villas = await api('GET', '/api/owner/villas');
    let google = null;
    let scheduler = null;
    if (isAdmin()) {
      [google, scheduler] = await Promise.all([
        api('GET', '/api/admin/google-calendar'),
        api('GET', '/api/admin/ical/scheduler'),
      ]);
    }
    if (!currentTabToken(token, 'ical')) return;
    icalState.feeds = Array.isArray(feeds) ? feeds : [];
    icalState.villas = Array.isArray(villas) ? villas : [];
    icalState.google = google;
    icalState.scheduler = scheduler;
    paintIcal();
  }

  actions['ical-new-feed'] = () => {
    icalState.editingFeedId = null;
    icalState.showFeedForm = true;
    paintIcal();
    const form = contentEl.querySelector('form[data-form="ical-feed"]');
    if (form) form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  actions['ical-edit-feed'] = (btn) => {
    icalState.editingFeedId = btn.dataset.id || null;
    icalState.showFeedForm = true;
    paintIcal();
    const form = contentEl.querySelector('form[data-form="ical-feed"]');
    if (form) form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  actions['ical-cancel-feed'] = () => {
    icalState.editingFeedId = null;
    icalState.showFeedForm = false;
    paintIcal();
  };

  actions['ical-copy'] = async (btn) => {
    const url = btn.dataset.url || '';
    const ok = await copyText(url);
    toast(ok ? 'URL copiada al portapapeles.' : 'No se pudo copiar. Selecciona la URL manualmente.', ok ? 'ok' : 'warn');
  };

  actions['ical-sync'] = async (btn) => {
    const id = btn.dataset.id;
    await withBusy(btn, async () => {
      const result = await api('POST', `/api/admin/ical/${encodeURIComponent(id)}/sync`);
      const imported = result && result.imported !== undefined ? result.imported : 0;
      toast(`Sincronización completada: ${imported} eventos procesados.`);
      await renderTab('ical');
    });
  };

  actions['ical-scheduler-run'] = async (btn) => {
    await withBusy(btn, async () => {
      const result = await api('POST', '/api/admin/ical/scheduler/run');
      const synced = result && result.synced !== undefined ? result.synced : 0;
      const failed = result && result.failed !== undefined ? result.failed : 0;
      const imported = result && result.imported !== undefined ? result.imported : 0;
      if (failed > 0) {
        toast(icalText(`Sincronización completada: ${synced} OK, ${failed} con error.`, `Sync finished: ${synced} OK, ${failed} failed.`), 'warn');
      } else {
        toast(icalText(`Sincronización completada: ${synced} calendario(s), ${imported} eventos procesados.`, `Sync finished: ${synced} calendar(s), ${imported} events processed.`));
      }
      await renderTab('ical');
    });
  };

  forms['ical-scheduler'] = async (form, event) => {
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const interval = Number.parseInt(form.elements.intervalMinutes.value, 10);
    if (!Number.isInteger(interval) || interval < 5 || interval > 10080) {
      throw new Error(icalText('El intervalo debe estar entre 5 y 10080 minutos.', 'Interval must be between 5 and 10080 minutes.'));
    }
    const payload = {
      enabled: Boolean(form.elements.enabled.checked),
      intervalMinutes: interval,
    };
    await withBusy(submitBtn, async () => {
      await api('PUT', '/api/admin/ical/scheduler', payload);
      toast(t('saved_ok', 'Cambios guardados.'));
      await renderTab('ical');
    });
  };

  actions['ical-delete-feed'] = async (btn) => {
    const id = btn.dataset.id;
    if (!window.confirm('¿Eliminar este calendario? Las reservas importadas previamente no se borran automáticamente.')) return;
    await withBusy(btn, async () => {
      await api('DELETE', `/api/admin/ical/${encodeURIComponent(id)}`);
      if (Number(icalState.editingFeedId) === Number(id)) {
        icalState.editingFeedId = null;
        icalState.showFeedForm = false;
      }
      toast('Calendario eliminado.');
      await renderTab('ical');
    });
  };

  forms['ical-feed'] = async (form, event) => {
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const platform = (form.elements.platform.value || '').trim();
    const url = (form.elements.url.value || '').trim();
    if (!platform) throw new Error('La plataforma es obligatoria.');
    if (url && !/^https?:\/\//i.test(url)) throw new Error('La URL debe empezar por http:// o https://.');
    const editId = form.dataset.id;
    await withBusy(submitBtn, async () => {
      if (editId) {
        await api('PUT', `/api/admin/ical/${encodeURIComponent(editId)}`, { platform, url });
      } else {
        const villaId = Number.parseInt(form.elements.villaId.value, 10);
        if (!Number.isInteger(villaId) || villaId <= 0) throw new Error('Selecciona una villa.');
        await api('POST', '/api/admin/ical', { villaId, platform, url });
      }
      icalState.showFeedForm = false;
      icalState.editingFeedId = null;
      toast(t('saved_ok', 'Cambios guardados.'));
      await renderTab('ical');
    });
  };

  actions['google-generate-secret'] = (btn) => {
    const form = btn.closest('form[data-form="google-save"]');
    if (!form) return;
    const bytes = new Uint8Array(24);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
    }
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    form.elements.webhookSecret.value = hex;
    form.elements.webhookSecret.focus();
    form.elements.webhookSecret.select();
    toast('Secreto generado. Cópialo y guárdalo antes de cerrar.', 'warn');
  };

  forms['google-save'] = async (form, event) => {
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const webhookUrl = (form.elements.webhookUrl.value || '').trim();
    const calendarId = (form.elements.calendarId.value || '').trim() || 'primary';
    const webhookSecret = (form.elements.webhookSecret.value || '').trim();
    const payload = {
      enabled: Boolean(form.elements.enabled.checked),
      webhookUrl,
      calendarId,
    };
    if (webhookSecret) payload.webhookSecret = webhookSecret;
    await withBusy(submitBtn, async () => {
      await api('PUT', '/api/admin/google-calendar', payload);
      toast(t('google_saved', 'Configuración guardada.'));
      await renderTab('ical');
    });
  };

  actions['google-test'] = async (btn) => {
    await withBusy(btn, async () => {
      try {
        const result = await api('POST', '/api/admin/google-calendar/test');
        const calendar = result && result.calendar;
        toast(`${t('google_connection_ok', 'Conexión correcta con Google Calendar.')}${calendar ? ` (${calendar})` : ''}`);
        await renderTab('ical');
      } catch (err) {
        if (err && err.status === 401) throw err;
        toast((err && err.message) || t('google_error', 'No se pudo conectar con Google Calendar.'), 'error');
        await renderTab('ical');
      }
    });
  };

  actions['google-sync'] = async (btn) => {
    if (!window.confirm(t('google_sync_confirm', 'Se encolarán todas las reservas pendientes y confirmadas. ¿Continuar?'))) return;
    await withBusy(btn, async () => {
      await api('POST', '/api/admin/google-calendar/sync');
      toast(t('google_sync_queued', 'Sincronización encolada.'));
      await renderTab('ical');
    });
  };

  TAB_RENDERERS.ical = renderIcal;

  // ==========================================================================
  // 8b. Marketing
  // ==========================================================================

  const marketingState = { data: null, templateLang: null };

  const MARKETING_TEMPLATE_FIELDS = [
    ['subject', 'Asunto', 'Subject', 'input'],
    ['kicker', 'Antetítulo', 'Kicker', 'input'],
    ['preheader', 'Texto de vista previa', 'Preheader', 'input'],
    ['title', 'Título', 'Title', 'input'],
    ['greeting', 'Saludo (con nombre)', 'Greeting (with name)', 'input'],
    ['greeting_anonymous', 'Saludo (sin nombre)', 'Greeting (without name)', 'input'],
    ['intro', 'Introducción', 'Intro', 'textarea'],
    ['discount_label', 'Etiqueta del descuento', 'Discount label', 'input'],
    ['discount_caption', 'Texto bajo el descuento', 'Discount caption', 'input'],
    ['conditions', 'Condiciones de la promoción', 'Promotion conditions', 'textarea'],
    ['code_label', 'Etiqueta del código', 'Code label', 'input'],
    ['code_instructions', 'Instrucciones del código', 'Code instructions', 'textarea'],
    ['contact_intro', 'Texto de contacto', 'Contact intro', 'input'],
    ['signoff', 'Despedida', 'Sign-off', 'input'],
    ['team', 'Firma', 'Team signature', 'input'],
  ];

  function marketingText(es, en) {
    return userLang === 'en' ? en : es;
  }

  function marketingDiscountLabel(type, value) {
    if (type === 'euros') return money(Number(value) || 0);
    return `${Number(value) || 0}%`;
  }

  function marketingParseEmails(value) {
    return String(value || '')
      .split(/[\s,;]+/)
      .map((item) => item.trim())
      .filter(Boolean);
  }

  function marketingValidEmail(email) {
    return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(email || ''));
  }

  function marketingGuestRows(guests) {
    if (!guests.length) {
      return `<tr><td colspan="5" class="py-8 text-center text-xs text-earth/50">${esc(marketingText('No hay huéspedes con correo electrónico en las reservas.', 'No guests with an email address in bookings.'))}</td></tr>`;
    }
    return guests.map((g) => {
      const search = `${g.name || ''} ${g.email || ''}`.toLowerCase();
      const promoText = g.promotionsCount
        ? marketingText(`${g.promotionsCount} envío(s) · ${fmtDate(g.lastPromotedAt)}`, `${g.promotionsCount} sent · ${fmtDate(g.lastPromotedAt)}`)
        : '—';
      return `
        <tr class="border-t border-earth/10" data-marketing-guest-row data-search="${esc(search)}">
          <td class="py-3 pl-3 pr-2 align-top w-8">
            <input type="checkbox" name="marketingGuest" value="${esc(g.email)}" data-change="marketing-recipient" class="mt-0.5 h-4 w-4 accent-forest" aria-label="${esc(g.email)}" />
          </td>
          <td class="py-3 pr-3">
            <div class="text-sm text-forest">${esc(g.name || marketingText('Sin nombre', 'No name'))}</div>
            <div class="text-[11px] text-earth/55 break-all">${esc(g.email)}</div>
          </td>
          <td class="py-3 pr-3 text-xs text-earth/70 whitespace-nowrap">${esc(g.bookingsCount)}</td>
          <td class="py-3 pr-3 text-xs text-earth/70 whitespace-nowrap">${esc(g.lastCheckIn ? fmtDate(g.lastCheckIn) : '—')}</td>
          <td class="py-3 pr-3 text-xs text-earth/70 whitespace-nowrap">${esc(promoText)}</td>
        </tr>`;
    }).join('');
  }

  function marketingTemplateFieldsHtml(tpl) {
    const values = tpl || {};
    const labelClass = 'block text-[10px] uppercase tracking-widest text-earth/60 mb-1';
    const fieldClass = 'w-full bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest';
    return MARKETING_TEMPLATE_FIELDS.map(([key, labelEs, labelEn, kind]) => {
      const label = marketingText(labelEs, labelEn);
      const value = values[key] || '';
      if (kind === 'textarea') {
        return `
          <label class="block md:col-span-2 ${labelClass}">
            ${esc(label)}
            <textarea class="${fieldClass} min-h-[84px] mt-1 normal-case tracking-normal" name="${esc(key)}" data-template-field required>${esc(value)}</textarea>
          </label>`;
      }
      return `
        <label class="block ${labelClass}">
          ${esc(label)}
          <input type="text" class="${fieldClass} mt-1 normal-case tracking-normal" name="${esc(key)}" data-template-field value="${esc(value)}" required />
        </label>`;
    }).join('');
  }

  function marketingTemplateSectionHtml(data) {
    const templates = data.emailTemplates || {};
    const lang = marketingState.templateLang || (userLang === 'en' ? 'en' : 'es');
    marketingState.templateLang = lang;
    const tpl = templates[lang] || templates.es || {};
    return `
      <form class="bg-sand-light p-6 md:p-8 border border-earth/10 space-y-5" data-form="marketing-template">
        <div class="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
          <div>
            <h3 class="font-serif text-xl text-forest font-light mb-1">${esc(marketingText('Texto del correo', 'Email text'))}</h3>
            <p class="text-xs text-earth/60 font-light">${esc(marketingText(
              'Personaliza el contenido del correo promocional. Puedes usar los marcadores {name}, {discount}, {brand} y {code}; el código es único para cada destinatario.',
              'Customise the promotional email content. You can use the placeholders {name}, {discount}, {brand} and {code}; the code is unique for each recipient.',
            ))}</p>
          </div>
          <label class="block text-[10px] uppercase tracking-widest text-earth/60 shrink-0">
            ${esc(marketingText('Idioma del correo', 'Email language'))}
            <select name="lang" data-change="marketing-template-lang" class="mt-1 w-full sm:w-44 bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest">
              <option value="es"${lang === 'es' ? ' selected' : ''}>Español</option>
              <option value="en"${lang === 'en' ? ' selected' : ''}>English</option>
            </select>
          </label>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          ${marketingTemplateFieldsHtml(tpl)}
        </div>
        <div class="flex justify-end border-t border-earth/10 pt-5">
          <button type="submit" class="px-5 py-2 bg-forest text-sand text-[10px] uppercase tracking-widest hover:bg-forest-light transition-all disabled:opacity-60 disabled:cursor-not-allowed">${esc(marketingText('Guardar texto del correo', 'Save email text'))}</button>
        </div>
      </form>`;
  }

  function marketingHistoryRows(promotions) {
    if (!promotions.length) {
      return `<tr><td colspan="6" class="py-8 text-center text-xs text-earth/50">${esc(marketingText('Aún no se ha enviado ninguna promoción.', 'No promotions sent yet.'))}</td></tr>`;
    }
    return promotions.map((p) => `
      <tr class="border-t border-earth/10">
        <td class="py-3 pr-3 text-xs text-earth/70 whitespace-nowrap">${esc(fmtDateTime(p.sentAt))}</td>
        <td class="py-3 pr-3">
          <div class="text-sm text-forest">${esc(p.name || '—')}</div>
          <div class="text-[11px] text-earth/55 break-all">${esc(p.email)}</div>
        </td>
        <td class="py-3 pr-3 text-xs text-earth/80 whitespace-nowrap">
          ${p.promoCode ? `<code class="font-mono text-[11px] tracking-wider text-forest">${esc(p.promoCode)}</code>` : '—'}
          ${p.promoCode ? (p.usedAt
            ? `<div class="text-[10px] text-earth/50 mt-1">${esc(marketingText(`Usado ${fmtDateTime(p.usedAt)}`, `Used ${fmtDateTime(p.usedAt)}`))}</div>`
            : `<div class="text-[10px] text-green-700 mt-1">${esc(marketingText('Sin usar', 'Unused'))}</div>`) : ''}
        </td>
        <td class="py-3 pr-3 text-xs text-earth/80 whitespace-nowrap">${esc(marketingDiscountLabel(p.discountType, p.discountValue))}</td>
        <td class="py-3 pr-3 text-xs text-earth/70 whitespace-nowrap">${esc(p.source === 'booking' ? marketingText('Huésped', 'Guest') : marketingText('Manual', 'Manual'))}</td>
        <td class="py-3 pr-3 text-xs">
          ${badge(p.status === 'sent' ? marketingText('Enviado', 'Sent') : marketingText('Fallido', 'Failed'), p.status === 'sent' ? 'ok' : 'error')}
          ${p.error ? `<div class="text-[10px] text-red-700 mt-1 max-w-[240px] break-words">${esc(p.error)}</div>` : ''}
        </td>
      </tr>`).join('');
  }

  function marketingHtml() {
    const data = marketingState.data || {};
    const guests = Array.isArray(data.guests) ? data.guests : [];
    const promotions = Array.isArray(data.promotions) ? data.promotions : [];
    const stats = data.stats || {};
    const fieldClass = 'w-full bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest';
    const labelClass = 'block text-[10px] uppercase tracking-widest text-earth/60 mb-1';
    return `
      <div class="space-y-6">
        ${pageHead(
          marketingText('Marketing', 'Marketing'),
          marketingText('Envía promociones con descuento a huéspedes y contactos.', 'Send discount promotions to guests and contacts.'),
        )}
        ${!data.smtpConfigured ? alertBox(
          marketingText('El servidor SMTP no está configurado. Configura el correo antes de enviar promociones.', 'The SMTP server is not configured. Set up email before sending promotions.'),
          'warn',
        ) : ''}

        ${marketingTemplateSectionHtml(data)}

        <form class="bg-sand-light p-6 md:p-8 border border-earth/10 space-y-6" data-form="marketing-send">
          <div>
            <h3 class="font-serif text-xl text-forest font-light mb-1">${esc(marketingText('Crear promoción', 'Create promotion'))}</h3>
            <p class="text-xs text-earth/60 font-light">${esc(marketingText('Elige el descuento y los destinatarios. Se enviará un correo individualizado a cada correo marcado con su propio código de un solo uso.', 'Choose the discount and recipients. An individual email will be sent to each ticked address with its own single-use code.'))}</p>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label class="${labelClass}">${esc(marketingText('Tipo de descuento', 'Discount type'))}</label>
              <select class="${fieldClass}" name="discountType" data-change="marketing-discount-type">
                <option value="percent">${esc(marketingText('Porcentaje (%)', 'Percentage (%)'))}</option>
                <option value="euros">${esc(marketingText('Importe fijo (€)', 'Fixed amount (€)'))}</option>
              </select>
            </div>
            <div>
              <label class="${labelClass}">${esc(marketingText('Valor del descuento', 'Discount value'))}</label>
              <div class="flex items-center gap-2">
                <input type="number" class="${fieldClass}" id="marketing-discount-value" name="discountValue" min="1" max="100" step="1" required placeholder="10" data-input="marketing-discount-value" />
                <span id="marketing-discount-unit" class="text-sm text-earth/70 w-5 shrink-0">%</span>
              </div>
            </div>
            <div class="flex items-end">
              <p id="marketing-discount-preview" class="text-sm text-forest font-light py-2">${esc(marketingText('Descuento: —', 'Discount: —'))}</p>
            </div>
          </div>

          <div class="border-t border-earth/10 pt-5 space-y-4">
            <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div>
                <h4 class="font-serif text-lg text-forest font-light">${esc(marketingText('Huéspedes que ya han reservado', 'Guests who have already booked'))}</h4>
                <p class="text-[11px] text-earth/55 font-light">${esc(marketingText('Marca los correos a los que quieres enviar la promoción.', 'Tick the emails you want to send the promotion to.'))}</p>
              </div>
              <div class="flex items-center gap-3 flex-wrap">
                <input type="search" class="${fieldClass} sm:w-56" data-input="marketing-search" placeholder="${esc(marketingText('Buscar huésped o correo…', 'Search guest or email…'))}" aria-label="${esc(marketingText('Buscar destinatario', 'Search recipient'))}" />
                <label class="inline-flex items-center gap-2 text-xs text-earth/75 font-light cursor-pointer whitespace-nowrap">
                  <input type="checkbox" id="marketing-select-all" data-change="marketing-select-all" class="h-4 w-4 accent-forest" />
                  ${esc(marketingText('Seleccionar todos', 'Select all'))}
                </label>
              </div>
            </div>
            <div class="overflow-x-auto max-h-[380px] overflow-y-auto border border-earth/10">
              <table class="w-full text-left text-sm font-light">
                <thead class="sticky top-0 bg-sand-light z-10">
                  <tr class="border-b border-earth/10 text-[10px] uppercase tracking-widest text-earth/60">
                    <th class="py-2 pl-3 pr-2 w-8"></th>
                    <th class="py-2 pr-3">${esc(marketingText('Huésped', 'Guest'))}</th>
                    <th class="py-2 pr-3 whitespace-nowrap">${esc(marketingText('Reservas', 'Bookings'))}</th>
                    <th class="py-2 pr-3 whitespace-nowrap">${esc(marketingText('Última entrada', 'Last check-in'))}</th>
                    <th class="py-2 pr-3 whitespace-nowrap">${esc(marketingText('Promociones', 'Promotions'))}</th>
                  </tr>
                </thead>
                <tbody>${marketingGuestRows(guests)}</tbody>
              </table>
            </div>
          </div>

          <div class="border-t border-earth/10 pt-5">
            <label class="${labelClass}">${esc(marketingText('Correos indicados manualmente', 'Manually entered emails'))}</label>
            <textarea class="${fieldClass} min-h-[92px]" name="manualEmails" data-input="marketing-manual" placeholder="${esc(marketingText('correo1@ejemplo.com, correo2@ejemplo.com', 'email1@example.com, email2@example.com'))}"></textarea>
            <p class="text-[11px] text-earth/50 font-light mt-1">${esc(marketingText('Separa varios correos con comas, punto y coma o saltos de línea. Se añadirán a los huéspedes marcados.', 'Separate multiple emails with commas, semicolons or line breaks. They will be added to the ticked guests.'))}</p>
          </div>

          <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-t border-earth/10 pt-5">
            <p class="text-xs text-earth/70 font-light" id="marketing-summary"></p>
            <div class="flex flex-wrap gap-2 justify-end">
              <button type="button" class="px-4 py-2 border border-earth/30 text-[10px] uppercase tracking-widest hover:bg-earth/10 transition-colors" data-action="marketing-reset">${esc(marketingText('Limpiar', 'Clear'))}</button>
              <button type="submit" class="px-5 py-2 bg-forest text-sand text-[10px] uppercase tracking-widest hover:bg-forest-light transition-all disabled:opacity-60 disabled:cursor-not-allowed">${esc(marketingText('Enviar promoción', 'Send promotion'))}</button>
            </div>
          </div>
        </form>

        <div class="bg-sand-light p-6 md:p-8 border border-earth/10">
          <div class="flex flex-col md:flex-row md:items-end md:justify-between gap-3 mb-4">
            <div>
              <h3 class="font-serif text-xl text-forest font-light mb-1">${esc(marketingText('Historial de promociones enviadas', 'Sent promotion history'))}</h3>
              <p class="text-xs text-earth/60 font-light">${esc(marketingText('Registro de a quién se le ha enviado cada promoción y su código de un solo uso.', 'Log of who each promotion has been sent to and its single-use code.'))}</p>
            </div>
            <p class="text-[10px] uppercase tracking-widest text-earth/50 whitespace-nowrap">${esc(marketingText(
              `${Number(stats.guestCount) || 0} huésped(es) · ${Number(stats.promotionCount) || 0} registro(s)`,
              `${Number(stats.guestCount) || 0} guest(s) · ${Number(stats.promotionCount) || 0} record(s)`,
            ))}</p>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full text-left">
              <thead>
                <tr class="border-b border-earth/10 text-[10px] uppercase tracking-widest text-earth/60">
                  <th class="pb-3 pr-3 whitespace-nowrap">${esc(marketingText('Fecha', 'Date'))}</th>
                  <th class="pb-3 pr-3">${esc(marketingText('Destinatario', 'Recipient'))}</th>
                  <th class="pb-3 pr-3 whitespace-nowrap">${esc(marketingText('Código', 'Code'))}</th>
                  <th class="pb-3 pr-3 whitespace-nowrap">${esc(marketingText('Descuento', 'Discount'))}</th>
                  <th class="pb-3 pr-3 whitespace-nowrap">${esc(marketingText('Origen', 'Source'))}</th>
                  <th class="pb-3 pr-3 whitespace-nowrap">${esc(marketingText('Estado', 'Status'))}</th>
                </tr>
              </thead>
              <tbody>${marketingHistoryRows(promotions)}</tbody>
            </table>
          </div>
        </div>
      </div>`;
  }

  function updateMarketingSummary() {
    const form = contentEl.querySelector('form[data-form="marketing-send"]');
    if (!form) return;
    const guestCount = form.querySelectorAll('input[name="marketingGuest"]:checked').length;
    const manualEmails = marketingParseEmails(form.elements.manualEmails.value);
    const uniqueManual = Array.from(new Set(manualEmails.map((e) => e.toLowerCase()))).length;
    const summaryEl = form.querySelector('#marketing-summary');
    if (summaryEl) {
      summaryEl.textContent = marketingText(
        `${guestCount} huésped(es) seleccionado(s) · ${uniqueManual} correo(s) manual(es) · Total: ${guestCount + uniqueManual} destinatario(s)`,
        `${guestCount} guest(s) selected · ${uniqueManual} manual email(s) · Total: ${guestCount + uniqueManual} recipient(s)`,
      );
    }
    const type = form.elements.discountType.value;
    const raw = (form.elements.discountValue.value || '').trim();
    const previewEl = form.querySelector('#marketing-discount-preview');
    if (previewEl) {
      let valueText = '—';
      if (raw) {
        if (type === 'euros') {
          const cents = parseEuro(raw);
          valueText = Number.isFinite(cents) ? money(cents) : '—';
        } else {
          const num = Number(raw);
          valueText = Number.isFinite(num) ? `${num}%` : '—';
        }
      }
      previewEl.textContent = marketingText(`Descuento: ${valueText}`, `Discount: ${valueText}`);
    }
    const selectAll = form.querySelector('#marketing-select-all');
    if (selectAll) {
      const boxes = Array.from(form.querySelectorAll('input[name="marketingGuest"]'));
      const checked = boxes.filter((cb) => cb.checked).length;
      selectAll.checked = boxes.length > 0 && checked === boxes.length;
      selectAll.indeterminate = checked > 0 && checked < boxes.length;
    }
  }

  function paintMarketing() {
    contentEl.innerHTML = marketingHtml();
    updateMarketingSummary();
  }

  async function renderMarketing(token) {
    const data = await api('GET', '/api/admin/marketing');
    if (!currentTabToken(token, 'marketing')) return;
    marketingState.data = data || {};
    if (!marketingState.templateLang) {
      marketingState.templateLang = userLang === 'en' ? 'en' : 'es';
    }
    paintMarketing();
  }

  changeHandlers['marketing-template-lang'] = (el) => {
    const form = el.closest('form');
    if (!form) return;
    const templates = (marketingState.data && marketingState.data.emailTemplates) || {};
    const tpl = templates[el.value] || {};
    marketingState.templateLang = el.value;
    form.querySelectorAll('[data-template-field]').forEach((field) => {
      field.value = tpl[field.name] || '';
    });
  };

  forms['marketing-template'] = async (form, event) => {
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const lang = form.elements.lang.value;
    const template = {};
    form.querySelectorAll('[data-template-field]').forEach((field) => {
      template[field.name] = field.value.trim();
    });
    await withBusy(submitBtn, async () => {
      await api('PUT', '/api/admin/marketing/email-template', { lang, template });
      marketingState.templateLang = lang;
      toast(marketingText('Texto del correo guardado.', 'Email text saved.'));
      await renderTab('marketing');
    });
  };

  changeHandlers['marketing-discount-type'] = (el) => {
    const form = el.closest('form');
    if (!form) return;
    const input = form.querySelector('#marketing-discount-value');
    const unit = form.querySelector('#marketing-discount-unit');
    if (!input) return;
    if (el.value === 'euros') {
      input.min = '1';
      input.max = '10000';
      input.step = '0.01';
      input.placeholder = '50';
      if (unit) unit.textContent = '€';
    } else {
      input.min = '1';
      input.max = '100';
      input.step = '1';
      input.placeholder = '10';
      if (unit) unit.textContent = '%';
    }
    updateMarketingSummary();
  };

  inputHandlers['marketing-discount-value'] = () => updateMarketingSummary();
  inputHandlers['marketing-manual'] = () => updateMarketingSummary();
  inputHandlers['marketing-search'] = (el) => {
    const q = (el.value || '').trim().toLowerCase();
    contentEl.querySelectorAll('[data-marketing-guest-row]').forEach((row) => {
      row.classList.toggle('hidden', Boolean(q) && !row.dataset.search.includes(q));
    });
  };
  changeHandlers['marketing-recipient'] = () => updateMarketingSummary();
  changeHandlers['marketing-select-all'] = (el) => {
    const form = el.closest('form');
    if (!form) return;
    form.querySelectorAll('input[name="marketingGuest"]').forEach((cb) => {
      cb.checked = el.checked;
    });
    updateMarketingSummary();
  };

  actions['marketing-reset'] = () => paintMarketing();

  forms['marketing-send'] = async (form, event) => {
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const type = form.elements.discountType.value;
    const rawValue = (form.elements.discountValue.value || '').trim();
    let discountValue;
    if (type === 'percent') {
      if (!/^\d+$/.test(rawValue)) {
        throw new Error(marketingText('El porcentaje debe ser un número entero entre 1 y 100.', 'Percentage must be a whole number between 1 and 100.'));
      }
      discountValue = Number.parseInt(rawValue, 10);
      if (discountValue < 1 || discountValue > 100) {
        throw new Error(marketingText('El porcentaje debe estar entre 1 y 100.', 'Percentage must be between 1 and 100.'));
      }
    } else {
      discountValue = parseEuro(rawValue);
      if (!Number.isFinite(discountValue) || discountValue < 1 || discountValue > 1000000) {
        throw new Error(marketingText('El importe debe ser mayor que 0 y como máximo 10000 €.', 'Amount must be greater than 0 and at most 10000 €.'));
      }
    }
    const bookingEmails = Array.from(form.querySelectorAll('input[name="marketingGuest"]:checked'))
      .map((cb) => cb.value);
    const manualRaw = marketingParseEmails(form.elements.manualEmails.value);
    const manualEmails = [];
    const invalid = [];
    const seenManual = new Set();
    manualRaw.forEach((email) => {
      if (!marketingValidEmail(email)) {
        invalid.push(email);
        return;
      }
      const key = email.toLowerCase();
      if (!seenManual.has(key)) {
        seenManual.add(key);
        manualEmails.push(email);
      }
    });
    if (invalid.length) {
      throw new Error(marketingText(`Correos no válidos: ${invalid.join(', ')}`, `Invalid emails: ${invalid.join(', ')}`));
    }
    const uniqueKeys = new Set([
      ...bookingEmails.map((e) => e.toLowerCase()),
      ...manualEmails.map((e) => e.toLowerCase()),
    ]);
    if (!uniqueKeys.size) {
      throw new Error(marketingText('Selecciona al menos un huésped o indica algún correo.', 'Select at least one guest or enter an email.'));
    }
    const label = type === 'euros' ? money(discountValue) : `${discountValue}%`;
    const confirmMsg = marketingText(
      `¿Enviar un descuento de ${label} a ${uniqueKeys.size} destinatario(s)? Cada uno recibirá su propio código de un solo uso.`,
      `Send a ${label} discount to ${uniqueKeys.size} recipient(s)? Each will receive their own single-use code.`,
    );
    if (!window.confirm(confirmMsg)) return;
    await withBusy(submitBtn, async () => {
      const result = await api('POST', '/api/admin/marketing/send', {
        discountType: type,
        discountValue,
        bookingEmails,
        manualEmails,
        lang: userLang,
      });
      const sent = Number(result && result.sent) || 0;
      const failed = Number(result && result.failed) || 0;
      if (failed > 0) {
        toast(marketingText(
          `Promoción enviada a ${sent} destinatario(s); ${failed} fallido(s).`,
          `Promotion sent to ${sent} recipient(s); ${failed} failed.`,
        ), 'warn');
      } else {
        toast(marketingText(
          `Promoción enviada a ${sent} destinatario(s).`,
          `Promotion sent to ${sent} recipient(s).`,
        ));
      }
      await renderTab('marketing');
    });
  };

  TAB_RENDERERS.marketing = renderMarketing;

  // ==========================================================================
  // 9. Usuarios y asignación de villas
  // ==========================================================================

  const usersState = {
    users: [],
    villas: [],
    showCreate: false,
    editingId: null,
  };

  function roleLabel(role) {
    if (role === 'admin') return t('role_admin', 'Administrador');
    if (role === 'owner') return t('role_owner', 'Propietario');
    return t('role_client', 'Cliente');
  }

  function roleBadge(role) {
    const cls = role === 'admin' ? 'ok' : role === 'owner' ? 'pending' : 'neutral';
    return badge(roleLabel(role), cls);
  }

  function userCreateFormHtml() {
    const fieldClass = 'w-full bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest';
    return `
      <form class="bg-sand-light p-6 md:p-8 border border-earth/10 space-y-4" data-form="user-create">
        <h3 class="font-serif text-xl text-forest font-light">${esc(t('users_create_title', 'Crear usuario'))}</h3>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <input type="text" class="${fieldClass}" name="name" minlength="2" maxlength="120" required placeholder="${esc(t('users_name', 'Nombre'))}" aria-label="${esc(t('users_name', 'Nombre'))}" />
          <input type="email" class="${fieldClass}" name="email" maxlength="200" required placeholder="${esc(t('users_email', 'Correo'))}" aria-label="${esc(t('users_email', 'Correo'))}" />
          <input type="password" class="${fieldClass}" name="password" minlength="8" maxlength="200" required autocomplete="new-password" placeholder="${esc(t('users_password', 'Contraseña'))}" aria-label="${esc(t('users_password', 'Contraseña'))}" />
          <select class="${fieldClass}" name="role" aria-label="${esc(t('users_role', 'Rol'))}">
            ${optionTags([['admin', t('role_admin', 'Administrador')], ['owner', t('role_owner', 'Propietario')]], 'admin')}
          </select>
          <button type="submit" class="px-5 py-2.5 bg-forest text-sand text-xs uppercase tracking-widest font-medium hover:bg-forest-light transition-all disabled:opacity-60 disabled:cursor-not-allowed">${esc(t('users_save', 'Guardar'))}</button>
        </div>
        <p class="text-[11px] text-earth/50">${esc(t('users_password_hint', 'Mínimo 8 caracteres.'))}</p>
      </form>`;
  }

  function userEditFormHtml(user) {
    const isSelf = currentUser && Number(currentUser.id) === Number(user.id);
    const fieldClass = 'w-full bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest';
    const labelClass = 'block text-[10px] uppercase tracking-widest text-earth/60 mb-1';
    return `
      <form class="bg-sand-light p-6 md:p-8 border border-earth/10 space-y-4" data-form="user-edit" data-id="${esc(user.id)}">
        <div class="flex items-center justify-between gap-3 flex-wrap">
          <h3 class="font-serif text-xl text-forest font-light">Editar usuario · ${esc(user.name || user.email)}</h3>
          <button type="button" class="text-[10px] uppercase tracking-widest border border-earth/30 px-3 py-1.5 hover:bg-earth/10 transition-colors" data-action="users-cancel-form">${esc(t('pricing_cancel', 'Cancelar'))}</button>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="${labelClass}">${esc(t('users_name', 'Nombre'))}</label>
            <input type="text" class="${fieldClass}" name="name" minlength="2" maxlength="120" required value="${esc(user.name || '')}" />
          </div>
          <div>
            <label class="${labelClass}">${esc(t('users_email', 'Correo'))}</label>
            <input type="email" class="${fieldClass}" name="email" maxlength="200" required value="${esc(user.email || '')}" />
          </div>
          <div>
            <label class="${labelClass}">${esc(t('users_role', 'Rol'))}</label>
            <select class="${fieldClass}" name="role">
              ${optionTags([
                ['admin', t('role_admin', 'Administrador')],
                ['owner', t('role_owner', 'Propietario')],
                ['client', t('role_client', 'Cliente')],
              ], user.role)}
            </select>
            ${isSelf ? '<span class="text-[11px] text-earth/60">No cambies tu propio rol si eres el único administrador.</span>' : ''}
          </div>
          <div>
            <label class="${labelClass}">${esc(t('users_password', 'Contraseña'))}</label>
            <input type="password" class="${fieldClass}" name="password" minlength="8" maxlength="200" autocomplete="new-password" placeholder="Dejar vacío para conservar" />
            <span class="text-[11px] text-earth/60">${esc(t('users_password_hint', 'Mínimo 8 caracteres.'))}</span>
          </div>
          <label class="inline-flex items-center gap-2 text-xs text-earth/80 cursor-pointer sm:col-span-2">
            <input type="checkbox" name="active" class="h-4 w-4 accent-forest"${user.active ? ' checked' : ''} />
            ${esc(t('users_active', 'Activo'))}
          </label>
        </div>
        <div class="flex justify-end">
          <button type="submit" class="px-5 py-2.5 bg-forest text-sand text-xs uppercase tracking-widest font-medium hover:bg-forest-light transition-all disabled:opacity-60 disabled:cursor-not-allowed">${esc(t('users_save', 'Guardar'))}</button>
        </div>
      </form>`;
  }

  function paintUsers() {
    if (!contentEl) return;
    const users = usersState.users || [];
    const villas = usersState.villas || [];
    const owners = users.filter((u) => u.role === 'owner');
    const editingUser = usersState.editingId
      ? users.find((u) => Number(u.id) === Number(usersState.editingId))
      : null;
    if (usersState.editingId && !editingUser) {
      usersState.editingId = null;
    }

    const rowsHtml = users.map((u) => {
      const isSelf = currentUser && Number(currentUser.id) === Number(u.id);
      return `
        <tr>
          <td class="p-3 font-medium">
            ${esc(u.name || '—')}
            ${isSelf ? '<span class="text-[9px] uppercase tracking-widest text-earth/40 ml-2">(tú)</span>' : ''}
          </td>
          <td class="p-3 text-earth/70 break-all">${esc(u.email || '')}</td>
          <td class="p-3">
            <select data-change="user-role" data-id="${esc(u.id)}" class="bg-sand border border-earth/20 px-2 py-1 text-xs focus:outline-none focus:border-forest">
              ${optionTags([['admin', t('role_admin', 'Administrador')], ['owner', t('role_owner', 'Propietario')]], u.role)}
            </select>
          </td>
          <td class="p-3">
            <input type="checkbox" data-change="user-active" data-id="${esc(u.id)}" class="h-4 w-4 accent-forest cursor-pointer"${u.active ? ' checked' : ''} />
          </td>
          <td class="p-3">
            <div class="flex items-center gap-2 flex-wrap">
              <button type="button" class="text-[10px] uppercase tracking-widest border border-earth/30 px-3 py-1.5 hover:bg-earth/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed" data-action="users-open-edit" data-id="${esc(u.id)}">${esc(editLabel())}</button>
              <button type="button" class="text-[10px] uppercase tracking-widest border border-red-300 text-red-700 px-3 py-1.5 hover:bg-red-50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed" data-action="user-delete" data-id="${esc(u.id)}"${isSelf ? ` disabled title="${esc(t('users_self', 'No puedes eliminar tu propia cuenta.'))}"` : ''}>${esc(t('users_delete', 'Eliminar'))}</button>
            </div>
          </td>
        </tr>`;
    }).join('');

    const ownerItemsBase = [['', 'Sin propietario (admin)']].concat(owners.map((o) => [o.id, `${o.name || o.email} · ${o.email}`]));

    const villasHtml = villas.map((v) => {
      const currentOwner = v.owner && v.owner.id ? String(v.owner.id) : '';
      return `
        <div class="p-5 bg-sand-light border border-earth/10 space-y-3">
          <div class="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3">
            <div>
              <strong class="text-xs font-medium text-forest">${esc(v.name || ('Villa #' + v.id))}</strong>
              <div class="text-[11px] text-earth/50 mt-1">#${esc(v.id)} · ${esc(v.slug || '')} · ${esc(money(v.basePriceCents || 0))}/${esc(t('per_night', 'noche'))} · ${v.active ? badge('Activa', 'ok') : badge('Inactiva', 'neutral')}</div>
            </div>
            <div class="w-full sm:w-80">
              <label class="block text-[10px] uppercase tracking-widest text-earth/60 mb-1">${esc(t('role_owner', 'Propietario'))}</label>
              <select class="w-full bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest" data-change="villa-owner" data-id="${esc(v.id)}">
                ${optionTags(ownerItemsBase, currentOwner)}
              </select>
            </div>
          </div>
        </div>`;
    }).join('');

    contentEl.innerHTML = `
      <div class="space-y-8">
        ${pageHead(
          t('users_title', 'Gestión de Usuarios'),
          t('users_desc', 'Listado de usuarios, roles y acceso al panel.')
        )}

        ${userCreateFormHtml()}
        ${editingUser ? userEditFormHtml(editingUser) : ''}

        <div class="bg-sand-light p-6 md:p-8 border border-earth/10">
          <div class="overflow-x-auto">
            <table class="w-full text-left text-xs">
              <thead class="bg-earth/10 uppercase tracking-widest text-[10px]">
                <tr>
                  <th class="p-3">${esc(t('users_name', 'Nombre'))}</th>
                  <th class="p-3">${esc(t('users_email', 'Correo'))}</th>
                  <th class="p-3">${esc(t('users_role', 'Rol'))}</th>
                  <th class="p-3">${esc(t('users_active', 'Activo'))}</th>
                  <th class="p-3">${esc(t('users_actions', 'Acciones'))}</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-earth/10">${rowsHtml || `<tr><td colspan="5" class="p-3 text-center text-xs text-earth/50">No hay usuarios.</td></tr>`}</tbody>
            </table>
          </div>
        </div>

        <div class="space-y-4">
          <div class="bg-sand-light p-6 md:p-8 border border-earth/10">
            <h3 class="font-serif text-xl text-forest font-light mb-1">Villas y propietarios</h3>
            <p class="text-[11px] text-earth/60">Asigna cada villa a un propietario. Los propietarios solo pueden gestionar las villas que tengan asignadas (las reservas, precios y calendarios se filtran por villa).</p>
          </div>
          ${villas.length ? `<div class="space-y-4">${villasHtml}</div>` : `<p class="text-xs text-earth/50 text-center py-6">No hay villas registradas.</p>`}
        </div>
      </div>`;
  }

  async function renderUsers(token) {
    const [users, villas] = await Promise.all([
      api('GET', '/api/admin/users'),
      api('GET', '/api/admin/villas'),
    ]);
    if (!currentTabToken(token, 'users')) return;
    usersState.users = Array.isArray(users) ? users : [];
    usersState.villas = Array.isArray(villas) ? villas : [];
    paintUsers();
  }

  actions['users-open-create'] = () => {
    usersState.showCreate = true;
    usersState.editingId = null;
    paintUsers();
    const form = contentEl.querySelector('form[data-form="user-create"]');
    if (form) form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  actions['users-open-edit'] = (btn) => {
    usersState.editingId = btn.dataset.id || null;
    usersState.showCreate = false;
    paintUsers();
    const form = contentEl.querySelector('form[data-form="user-edit"]');
    if (form) form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  actions['users-cancel-form'] = () => {
    usersState.showCreate = false;
    usersState.editingId = null;
    paintUsers();
  };

  actions['user-toggle'] = async (btn) => {
    const id = btn.dataset.id;
    const user = usersState.users.find((u) => Number(u.id) === Number(id));
    if (!user) return;
    if (user.active && !window.confirm(`¿Desactivar la cuenta de ${user.name || user.email}?`)) return;
    await withBusy(btn, async () => {
      await api('PUT', `/api/admin/users/${encodeURIComponent(id)}`, { active: !user.active });
      toast(t('users_updated', 'Usuario actualizado.'));
      await renderTab('users');
    });
  };

  actions['user-delete'] = async (btn) => {
    const id = btn.dataset.id;
    const user = usersState.users.find((u) => Number(u.id) === Number(id));
    if (!user) return;
    if (!window.confirm(`¿Eliminar definitivamente al usuario ${user.name || user.email}?`)) return;
    await withBusy(btn, async () => {
      await api('DELETE', `/api/admin/users/${encodeURIComponent(id)}`);
      toast(t('users_deleted', 'Usuario eliminado.'));
      await renderTab('users');
    });
  };

  forms['user-create'] = async (form, event) => {
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const payload = {
      name: (form.elements.name.value || '').trim(),
      email: (form.elements.email.value || '').trim().toLowerCase(),
      password: form.elements.password.value || '',
      role: form.elements.role.value,
    };
    if (payload.name.length < 2) throw new Error('El nombre debe tener al menos 2 caracteres.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(payload.email)) throw new Error('El correo electrónico no es válido.');
    if (payload.password.length < 8) throw new Error(t('users_password_hint', 'La contraseña debe tener al menos 8 caracteres.'));
    await withBusy(submitBtn, async () => {
      await api('POST', '/api/admin/users', payload);
      usersState.showCreate = false;
      toast(t('users_created', 'Usuario creado.'));
      await renderTab('users');
    });
  };

  forms['user-edit'] = async (form, event) => {
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const id = form.dataset.id;
    const payload = {
      name: (form.elements.name.value || '').trim(),
      email: (form.elements.email.value || '').trim().toLowerCase(),
      role: form.elements.role.value,
      active: Boolean(form.elements.active.checked),
    };
    const password = form.elements.password.value || '';
    if (payload.name.length < 2) throw new Error('El nombre debe tener al menos 2 caracteres.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(payload.email)) throw new Error('El correo electrónico no es válido.');
    if (password && password.length < 8) throw new Error('La nueva contraseña debe tener al menos 8 caracteres.');
    if (password) payload.password = password;
    await withBusy(submitBtn, async () => {
      await api('PUT', `/api/admin/users/${encodeURIComponent(id)}`, payload);
      usersState.editingId = null;
      toast(t('users_updated', 'Usuario actualizado.'));
      await renderTab('users');
    });
  };

  changeHandlers['user-role'] = async (el) => {
    const id = el.dataset.id;
    const user = usersState.users.find((u) => Number(u.id) === Number(id));
    if (!user) return;
    const previous = user.role;
    try {
      await api('PUT', `/api/admin/users/${encodeURIComponent(id)}`, { role: el.value });
      user.role = el.value;
      toast(t('users_updated', 'Usuario actualizado.'));
      await renderTab('users');
    } catch (err) {
      el.value = previous;
      throw err;
    }
  };

  changeHandlers['user-active'] = async (el) => {
    const id = el.dataset.id;
    const user = usersState.users.find((u) => Number(u.id) === Number(id));
    if (!user) return;
    const next = Boolean(el.checked);
    el.disabled = true;
    try {
      await api('PUT', `/api/admin/users/${encodeURIComponent(id)}`, { active: next });
      user.active = next;
      toast(t('users_updated', 'Usuario actualizado.'));
      await renderTab('users');
    } catch (err) {
      el.checked = !next;
      el.disabled = false;
      throw err;
    }
  };

  changeHandlers['villa-owner'] = async (el) => {
    const id = el.dataset.id;
    const villa = usersState.villas.find((v) => Number(v.id) === Number(id));
    if (!villa) return;
    const raw = el.value;
    const ownerId = raw ? Number.parseInt(raw, 10) : null;
    const prevOwner = villa.owner && villa.owner.id ? String(villa.owner.id) : '';
    const payload = {
      name: villa.name,
      descEs: villa.descEs || '',
      descEn: villa.descEn || '',
      maxGuests: villa.maxGuests,
      bedrooms: villa.bedrooms,
      bathrooms: villa.bathrooms,
      basePriceCents: villa.basePriceCents,
      active: Boolean(villa.active),
      ownerId: ownerId && Number.isInteger(ownerId) ? ownerId : null,
    };
    try {
      await api('PUT', `/api/admin/villas/${encodeURIComponent(id)}`, payload);
      toast('Propietario de la villa actualizado.');
      await renderTab('users');
    } catch (err) {
      el.value = prevOwner;
      throw err;
    }
  };

  TAB_RENDERERS.users = renderUsers;

  // ==========================================================================
  // 10. Ajustes del sitio (settings)
  // ==========================================================================

  const settingsState = { data: null };

  function paintSettings() {
    if (!contentEl) return;
    const s = settingsState.data || {};
    const fieldClass = 'w-full bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest';
    const labelClass = 'block text-[10px] uppercase tracking-widest text-earth/60 mb-1';
    const textField = (name, key, fallback, opts) => {
      const o = opts || {};
      return `
        <div${o.span ? ' class="md:col-span-2"' : ''}>
          <label class="${labelClass}">${esc(t(key, fallback))}</label>
          <input type="${o.type || 'text'}" class="${fieldClass}" name="${esc(name)}" maxlength="500"${o.required ? ' required' : ''}${o.placeholder ? ` placeholder="${esc(o.placeholder)}"` : ''}${o.step ? ` step="${esc(o.step)}"` : ''} value="${esc(s[name] !== null && s[name] !== undefined ? s[name] : '')}" />
        </div>`;
    };
    contentEl.innerHTML = `
      <div class="space-y-8">
        ${pageHead(t('settings_title', 'Ajustes del sitio'), t('settings_desc', 'Datos de contacto, ubicación y enlaces externos.'))}
        <form class="bg-sand-light p-6 md:p-8 border border-earth/10 space-y-5" data-form="settings-save">
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            ${textField('email', 'settings_email', 'Email', { type: 'email', required: true })}
            ${textField('phone', 'settings_phone', 'Teléfono', { required: true })}
            ${textField('addressEs', 'settings_address_es', 'Dirección (ES)', { required: true })}
            ${textField('addressEn', 'settings_address_en', 'Dirección (EN)', { required: true })}
            ${textField('latitude', 'settings_lat', 'Latitud', { type: 'number', step: '0.0001' })}
            ${textField('longitude', 'settings_lng', 'Longitud', { type: 'number', step: '0.0001' })}
            ${textField('mapsQuery', 'settings_maps_query', 'Consulta del mapa', { span: true, required: true })}
            ${textField('airbnbUrl', 'settings_airbnb', 'URL de Airbnb', { type: 'url', placeholder: 'https://…' })}
            ${textField('vrboUrl', 'settings_vrbo', 'URL de Vrbo', { type: 'url', placeholder: 'https://…' })}
            ${textField('escapadaruralUrl', 'settings_escapadarural', 'URL de Escapada Rural', { type: 'url', placeholder: 'https://…' })}
            <div class="md:col-span-2 flex flex-col md:flex-row gap-4">
              <div class="flex-1">
                <label class="${labelClass}">${esc(t('settings_instagram', 'URL de Instagram'))}</label>
                <input type="url" class="${fieldClass}" name="instagramUrl" maxlength="500" placeholder="https://…" value="${esc(s.instagramUrl || '')}" />
              </div>
              <div class="flex-1">
                <label class="${labelClass}">${esc(t('settings_tiktok', 'URL de TikTok'))}</label>
                <input type="url" class="${fieldClass}" name="tiktokUrl" maxlength="500" placeholder="https://…" value="${esc(s.tiktokUrl || '')}" />
              </div>
              <div class="flex-1">
                <label class="${labelClass}">${esc(t('settings_facebook', 'URL de Facebook'))}</label>
                <input type="url" class="${fieldClass}" name="facebookUrl" maxlength="500" placeholder="https://…" value="${esc(s.facebookUrl || '')}" />
              </div>
            </div>
            <div class="md:col-span-2">
              <label class="${labelClass}">${esc(t('settings_whatsapp', 'URL de WhatsApp'))}</label>
              <input type="url" class="${fieldClass}" name="whatsappUrl" maxlength="500" placeholder="https://wa.me/..." value="${esc(s.whatsappUrl || '')}" />
            </div>
          </div>
          <p class="text-[11px] text-earth/50">Los enlaces vacíos se ocultan en la web. Deben empezar por http:// o https://.</p>
          <div class="flex justify-end">
            <button type="submit" class="px-8 py-3 bg-forest text-sand text-xs uppercase tracking-widest font-medium hover:bg-forest-light transition-all disabled:opacity-60 disabled:cursor-not-allowed">${esc(t('save_changes', 'Guardar cambios'))}</button>
          </div>
        </form>
      </div>`;
  }

  async function renderSettings(token) {
    const data = await api('GET', '/api/admin/settings');
    if (!currentTabToken(token, 'settings')) return;
    settingsState.data = data || {};
    paintSettings();
  }

  forms['settings-save'] = async (form, event) => {
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const numberOrNull = (value, label) => {
      const raw = String(value || '').trim();
      if (!raw) return null;
      const n = Number(raw.replace(',', '.'));
      if (!Number.isFinite(n)) throw new Error(`${label} no es válido.`);
      return n;
    };
    const payload = {
      email: (form.elements.email.value || '').trim(),
      phone: (form.elements.phone.value || '').trim(),
      addressEs: (form.elements.addressEs.value || '').trim(),
      addressEn: (form.elements.addressEn.value || '').trim(),
      mapsQuery: (form.elements.mapsQuery.value || '').trim(),
      latitude: numberOrNull(form.elements.latitude.value, 'La latitud'),
      longitude: numberOrNull(form.elements.longitude.value, 'La longitud'),
      airbnbUrl: (form.elements.airbnbUrl.value || '').trim(),
      vrboUrl: (form.elements.vrboUrl.value || '').trim(),
      instagramUrl: (form.elements.instagramUrl.value || '').trim(),
      facebookUrl: (form.elements.facebookUrl.value || '').trim(),
      tiktokUrl: (form.elements.tiktokUrl.value || '').trim(),
      escapadaruralUrl: (form.elements.escapadaruralUrl.value || '').trim(),
      whatsappUrl: (form.elements.whatsappUrl.value || '').trim(),
    };
    await withBusy(submitBtn, async () => {
      const updated = await api('PUT', '/api/admin/settings', payload);
      settingsState.data = updated || payload;
      paintSettings();
      toast(t('settings_saved', 'Ajustes guardados.'));
    });
  };

  TAB_RENDERERS.settings = renderSettings;

  // ==========================================================================
  // 11. Pagos (Stripe y señal)
  // ==========================================================================

  const paymentsState = { data: null };

  function paintPayments() {
    if (!contentEl) return;
    const p = paymentsState.data || {};
    const stripe = p.stripe || {};
    const configured = Boolean(stripe.configured);
    const stripeStatus = !configured
      ? { label: 'Stripe sin configurar', cls: 'bg-red-100 text-red-700' }
      : stripe.mode === 'live'
        ? { label: 'Stripe conectado · live', cls: 'bg-green-100 text-green-700' }
        : { label: 'Stripe conectado · test', cls: 'bg-amber-100 text-amber-700' };
    const fieldClass = 'w-full bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest';
    const labelClass = 'block text-[10px] uppercase tracking-widest text-earth/60 mb-1';

    contentEl.innerHTML = `
      <div class="space-y-6">
        <div class="bg-sand-light p-6 md:p-8 border border-earth/10">
          <h2 class="font-serif text-2xl text-forest font-light mb-1">Pagos</h2>
          <p class="text-xs text-earth/70 font-light">Configura la señal online. Las credenciales de Stripe se gestionan en el servidor.</p>
        </div>

        <form class="bg-sand-light p-6 md:p-8 border border-earth/10 space-y-6" data-form="payments-save">
          <div class="flex flex-wrap items-center gap-3">
            <span class="text-[10px] uppercase tracking-widest px-2.5 py-1 ${stripeStatus.cls}">${esc(stripeStatus.label)}</span>
            <span class="text-[10px] text-earth/50">Webhook: ${stripe.webhookConfigured ? 'configurado' : 'sin configurar'}</span>
          </div>

          ${!configured ? `<p class="text-xs text-amber-800 bg-amber-50 border border-amber-200 px-3 py-2">Añade <code>STRIPE_SECRET_KEY</code> y <code>STRIPE_WEBHOOK_SECRET</code> en <code>.env</code> y reinicia el servidor. Mientras tanto, el cobro online queda apagado y las reservas siguen el flujo manual.</p>` : ''}
          ${configured && !stripe.webhookConfigured ? `<p class="text-xs text-amber-800 bg-amber-50 border border-amber-200 px-3 py-2">Falta <code>STRIPE_WEBHOOK_SECRET</code>: los pagos no se confirmarán automáticamente por webhook.</p>` : ''}

          <div class="space-y-4">
            <label class="flex items-start gap-3 text-sm text-earth/80 cursor-pointer">
              <input type="checkbox" name="enabled" class="mt-0.5"${p.enabled ? ' checked' : ''}${configured ? '' : ' disabled'} />
              <span>
                <strong class="text-forest font-medium">Activar cobro online de la señal</strong>
                <span class="block text-[11px] text-earth/55">Si está desactivado, la reserva se crea pendiente y se gestiona como hasta ahora.</span>
              </span>
            </label>

            <div class="border-t border-earth/10 pt-4">
              <p class="text-[11px] text-earth/50">Métodos de pago: configurados en Stripe Dashboard (tarjeta, Bizum, Apple Pay, Google Pay, PayPal y otros métodos habilitados/aptos). Stripe muestra los compatibles por operación.</p>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-earth/10 pt-4">
              <div>
                <label class="${labelClass}">Retención de la reserva (minutos)</label>
                <input type="number" class="${fieldClass}" name="holdMinutes" min="30" max="1440" step="1" required value="${esc(p.holdMinutes !== undefined ? p.holdMinutes : 30)}" />
                <p class="text-[11px] text-earth/50 mt-1">Stripe exige un mínimo de 30 minutos. Si no se paga, las fechas se liberan.</p>
              </div>
              <div>
                <label class="${labelClass}">Fianza en mano (€)</label>
                <input type="number" class="${fieldClass}" name="securityDepositCents" min="0" max="10000" step="0.01" required value="${esc(centsToInput(p.securityDepositCents !== undefined ? p.securityDepositCents : 30000))}" />
                <p class="text-[11px] text-earth/50 mt-1">Solo informativo: la fianza se entrega y devuelve en la llegada/salida.</p>
              </div>
            </div>

            <label class="flex items-start gap-3 text-sm text-earth/80 border-t border-earth/10 pt-4 cursor-pointer">
              <input type="checkbox" name="autoConfirm" class="mt-0.5"${p.autoConfirm ? ' checked' : ''} />
              <span>
                <strong class="text-forest font-medium">Confirmar la reserva al recibir el pago</strong>
                <span class="block text-[11px] text-earth/55">Si se desactiva, la señal se cobra pero el admin confirma manualmente.</span>
              </span>
            </label>
          </div>

          <div class="flex justify-end">
            <button type="submit" class="px-8 py-3 bg-forest text-sand text-xs uppercase tracking-widest font-medium hover:bg-forest-light transition-all disabled:opacity-60 disabled:cursor-not-allowed">${esc(t('save_changes', 'Guardar cambios'))}</button>
          </div>
        </form>
      </div>`;
  }

  async function renderPayments(token) {
    const data = await api('GET', '/api/admin/payment-settings');
    if (!currentTabToken(token, 'payments')) return;
    paymentsState.data = data || {};
    paintPayments();
  }

  forms['payments-save'] = async (form, event) => {
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const holdMinutes = Number.parseInt(form.elements.holdMinutes.value, 10);
    const depositCents = parseEuro(form.elements.securityDepositCents.value);
    if (!Number.isInteger(holdMinutes) || holdMinutes < 30 || holdMinutes > 1440) {
      throw new Error('Los minutos de retención deben estar entre 30 y 1440.');
    }
    if (!Number.isFinite(depositCents) || depositCents < 0 || depositCents > 1000000) {
      throw new Error('El importe debe estar entre 0 y 10.000 €.');
    }
    const payload = {
      enabled: Boolean(form.elements.enabled.checked),
      holdMinutes,
      autoConfirm: Boolean(form.elements.autoConfirm.checked),
      securityDepositCents: depositCents,
    };
    await withBusy(submitBtn, async () => {
      const updated = await api('PUT', '/api/admin/payment-settings', payload);
      paymentsState.data = updated || Object.assign({}, paymentsState.data, payload);
      paintPayments();
      toast(t('settings_saved', 'Ajustes guardados.'));
    });
  };

  TAB_RENDERERS.payments = renderPayments;

  // ==========================================================================
  // 12. Mi cuenta (perfil y contraseña)
  // ==========================================================================

  const accountState = { user: null };

  function paintAccount() {
    if (!contentEl) return;
    const u = accountState.user || currentUser || {};
    const fieldClass = 'w-full bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest';
    const labelClass = 'block text-[10px] uppercase tracking-widest text-earth/60 mb-1';
    contentEl.innerHTML = `
      <div class="space-y-6">
        <div class="bg-sand-light border border-earth/10 p-6 md:p-8">
          <h2 class="font-serif text-2xl text-forest font-light mb-1">${esc(t('tab_account', 'Mi cuenta'))}</h2>
          <p class="text-xs text-earth/60 font-light">${esc(t('account_subtitle', 'Consulta tus datos y actualiza tu contraseña.'))}</p>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div class="bg-sand-light border border-earth/10 p-5">
            <p class="text-[10px] uppercase tracking-widest text-earth/50 mb-1">${esc(t('account_name', 'Nombre'))}</p>
            <p class="text-sm text-forest">${esc(u.name || '')}</p>
          </div>
          <div class="bg-sand-light border border-earth/10 p-5">
            <p class="text-[10px] uppercase tracking-widest text-earth/50 mb-1">${esc(t('account_email', 'Correo'))}</p>
            <p class="text-sm text-forest break-all">${esc(u.email || '')}</p>
          </div>
          <div class="bg-sand-light border border-earth/10 p-5">
            <p class="text-[10px] uppercase tracking-widest text-earth/50 mb-1">${esc(t('account_role', 'Rol'))}</p>
            <p class="text-sm text-forest">${esc(roleLabel(u.role))}</p>
          </div>
        </div>

        <form class="bg-sand-light border border-earth/10 p-6 md:p-8" data-form="account-profile">
          <h2 class="font-serif text-2xl text-forest font-light mb-1">${esc(t('account_title', 'Datos de la cuenta'))}</h2>
          <p class="text-xs text-earth/60 font-light mb-6">${esc(t('account_profile_desc', 'Actualiza tu nombre visible en el panel.'))}</p>
          <div class="space-y-4 max-w-md">
            <div>
              <label class="${labelClass}">${esc(t('account_name', 'Nombre'))}</label>
              <input type="text" class="${fieldClass}" name="name" minlength="2" maxlength="120" required value="${esc(u.name || '')}" />
            </div>
            <button type="submit" class="px-6 py-3 bg-forest text-sand text-[10px] uppercase tracking-[0.2em] hover:bg-forest-light transition-colors disabled:opacity-50 disabled:cursor-not-allowed">${esc(t('save_changes', 'Guardar cambios'))}</button>
          </div>
        </form>

        <form class="bg-sand-light border border-earth/10 p-6 md:p-8" data-form="account-password">
          <h2 class="font-serif text-2xl text-forest font-light mb-1">${esc(t('password_title', 'Cambiar contraseña'))}</h2>
          <p class="text-xs text-earth/60 font-light mb-6">${esc(t('password_desc', 'Actualiza la contraseña con la que accedes al sitio.'))}</p>
          <div class="space-y-4 max-w-md">
            <div>
              <label class="${labelClass}">${esc(t('password_current', 'Contraseña actual'))}</label>
              <input type="password" class="${fieldClass}" name="currentPassword" required autocomplete="current-password" />
            </div>
            <div>
              <label class="${labelClass}">${esc(t('password_new', 'Nueva contraseña'))}</label>
              <input type="password" class="${fieldClass}" name="password" minlength="8" required autocomplete="new-password" />
            </div>
            <div>
              <label class="${labelClass}">${esc(t('password_confirm', 'Confirmar nueva contraseña'))}</label>
              <input type="password" class="${fieldClass}" name="confirmPassword" minlength="8" required autocomplete="new-password" />
            </div>
            <button type="submit" class="px-6 py-3 bg-forest text-sand text-[10px] uppercase tracking-[0.2em] hover:bg-forest-light transition-colors disabled:opacity-50 disabled:cursor-not-allowed">${esc(t('password_submit', 'Guardar contraseña'))}</button>
          </div>
        </form>
      </div>`;
  }

  async function renderAccount(token) {
    const data = await api('GET', '/api/me');
    if (!currentTabToken(token, 'account')) return;
    accountState.user = (data && data.user) || currentUser || {};
    if (data && data.user) {
      currentUser = data.user;
      const nameEl = document.getElementById('adm-user-name');
      if (nameEl) nameEl.textContent = currentUser.name || currentUser.email || '';
    }
    paintAccount();
  }

  forms['account-profile'] = async (form, event) => {
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const name = (form.elements.name.value || '').trim();
    if (name.length < 2) throw new Error('El nombre debe tener al menos 2 caracteres.');
    await withBusy(submitBtn, async () => {
      const data = await api('PUT', '/api/me', { name });
      if (data && data.user) {
        currentUser = data.user;
        accountState.user = data.user;
        const nameEl = document.getElementById('adm-user-name');
        if (nameEl) nameEl.textContent = currentUser.name || currentUser.email || '';
      }
      paintAccount();
      toast(t('saved_ok', 'Cambios guardados.'));
    });
  };

  forms['account-password'] = async (form, event) => {
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const currentPassword = form.elements.currentPassword.value || '';
    const password = form.elements.password.value || '';
    const confirmPassword = form.elements.confirmPassword.value || '';
    if (!currentPassword) throw new Error(t('password_required', 'Introduce tu contraseña actual.'));
    if (password.length < 8) throw new Error(t('password_min', 'La nueva contraseña debe tener al menos 8 caracteres.'));
    if (password !== confirmPassword) throw new Error(t('password_mismatch', 'Las contraseñas no coinciden.'));
    await withBusy(submitBtn, async () => {
      await api('PUT', '/api/me', { currentPassword, password });
      paintAccount();
      toast(t('password_success', 'Contraseña actualizada correctamente.'));
    });
  };

  TAB_RENDERERS.account = renderAccount;

  // ==========================================================================
  // 13. Permisos de propietarios
  // ==========================================================================

  const permissionsState = { owners: [] };

  function paintPermissions() {
    if (!contentEl) return;
    const owners = permissionsState.owners || [];
    const cards = owners.length ? owners.map((owner) => {
      const perms = Array.isArray(owner.permissions) ? owner.permissions : [];
      const checks = OWNER_PERMISSION_TABS.map(([perm, key]) => `
        <label class="flex items-center gap-3 border border-earth/15 bg-sand px-4 py-3 text-xs text-earth/80 cursor-pointer hover:border-forest/40 transition-colors">
          <input type="checkbox" name="permissions" value="${esc(perm)}" class="h-4 w-4 accent-forest"${perms.includes(perm) ? ' checked' : ''} />
          ${esc(t(key, perm))}
        </label>`).join('');
      return `
        <form class="bg-sand-light p-6 md:p-8 border border-earth/10 space-y-5" data-form="permissions-save" data-id="${esc(owner.id)}">
          <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
            <div>
              <h3 class="font-serif text-xl text-forest font-light">${esc(owner.name || '—')}</h3>
              <p class="text-xs text-earth/60 break-all">${esc(owner.email || '')}</p>
            </div>
            <span class="inline-flex items-center text-[10px] uppercase tracking-widest px-3 py-1.5 font-medium self-start ${owner.active ? 'bg-green-100 text-green-800' : 'bg-earth/10 text-earth/60'}">
              ${esc(owner.active ? t('permissions_active', 'Cuenta activa') : t('permissions_inactive', 'Cuenta desactivada'))}
            </span>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">${checks}</div>
          <div class="flex justify-end">
            <button type="submit" class="px-5 py-2 bg-forest text-sand text-[10px] uppercase tracking-widest hover:bg-forest-light transition-all disabled:opacity-60 disabled:cursor-not-allowed">${esc(t('save_changes', 'Guardar cambios'))}</button>
          </div>
        </form>`;
    }).join('') : `<p class="text-xs text-earth/50 py-10 text-center">${esc(t('permissions_empty', 'No hay usuarios con rol propietario.'))}</p>`;

    contentEl.innerHTML = `
      <div class="space-y-8">
        ${pageHead(t('permissions_title', 'Permisos de propietarios'), t('permissions_desc', 'Activa las secciones del panel a las que puede acceder cada propietario.'))}
        <p class="text-[11px] text-earth/70 bg-amber-50 border border-amber-200 px-4 py-3">${esc(t('permissions_global_warning', 'Textos, Apariencia, Reseñas y Multimedia afectan a todo el sitio, no solo a la villa del propietario.'))}</p>
        ${owners.length ? `<div class="space-y-4">${cards}</div>` : cards}
      </div>`;
  }

  async function renderPermissions(token) {
    const owners = await api('GET', '/api/admin/owner-permissions');
    if (!currentTabToken(token, 'permissions')) return;
    permissionsState.owners = Array.isArray(owners) ? owners : [];
    paintPermissions();
  }

  forms['permissions-save'] = async (form, event) => {
    const submitBtn = event && event.submitter ? event.submitter : form.querySelector('button[type="submit"]');
    const id = form.dataset.id;
    const permissions = Array.from(form.querySelectorAll('input[name="permissions"]:checked'))
      .map((input) => input.value);
    await withBusy(submitBtn, async () => {
      const result = await api('PUT', `/api/admin/owner-permissions/${encodeURIComponent(id)}`, { permissions });
      const owner = permissionsState.owners.find((o) => Number(o.id) === Number(id));
      if (owner) owner.permissions = (result && result.permissions) || permissions;
      toast(t('permissions_saved', 'Permisos guardados.'));
    });
  };

  TAB_RENDERERS.permissions = renderPermissions;

  // ==========================================================================
  // 14. Estadísticas (visitas y consultas)
  // ==========================================================================

  const currentYear = new Date().getFullYear();
  const statsState = {
    yearFrom: currentYear - 1,
    monthFrom: '',
    yearTo: currentYear,
    monthTo: '',
    summary: null,
    visits: null,
    availability: null,
    chart: null,
  };
  const STATS_YEARS = Array.from({ length: 15 }, (_, i) => currentYear - i);
  const STATS_MONTHS = [
    { value: '01', label: 'Enero' }, { value: '02', label: 'Febrero' }, { value: '03', label: 'Marzo' },
    { value: '04', label: 'Abril' }, { value: '05', label: 'Mayo' }, { value: '06', label: 'Junio' },
    { value: '07', label: 'Julio' }, { value: '08', label: 'Agosto' }, { value: '09', label: 'Septiembre' },
    { value: '10', label: 'Octubre' }, { value: '11', label: 'Noviembre' }, { value: '12', label: 'Diciembre' },
  ];

  function statsQueryParams() {
    const params = {};
    if (statsState.yearFrom) params.yearFrom = String(statsState.yearFrom);
    if (statsState.monthFrom) params.monthFrom = statsState.monthFrom;
    if (statsState.yearTo) params.yearTo = String(statsState.yearTo);
    if (statsState.monthTo) params.monthTo = statsState.monthTo;
    return params;
  }

  function renderStatsChart() {
    const canvas = document.getElementById('statsChart');
    if (!canvas || !window.Chart) return;
    if (statsState.chart) {
      statsState.chart.destroy();
      statsState.chart = null;
    }
    const visits = statsState.visits || {};
    const availability = statsState.availability || {};
    const visitsByDay = Array.isArray(visits.byDay) ? visits.byDay : [];
    const queriesByDay = Array.isArray(availability.byDay) ? availability.byDay : [];
    const labels = visitsByDay.map((d) => d.day);
    const queriesMap = new Map(queriesByDay.map((d) => [d.day, d.total]));
    statsState.chart = new window.Chart(canvas, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: t('stats_visits', 'Visitas'),
            data: visitsByDay.map((d) => d.total),
            borderColor: '#1B2E23',
            backgroundColor: 'rgba(27, 46, 35, 0.1)',
            tension: 0.4,
            fill: true,
          },
          {
            label: t('stats_queries', 'Consultas'),
            data: labels.map((day) => queriesMap.get(day) || 0),
            borderColor: '#8C6D53',
            backgroundColor: 'rgba(140, 109, 83, 0.1)',
            tension: 0.4,
            fill: true,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: { beginAtZero: true, ticks: { stepSize: 1 } },
        },
        plugins: { legend: { position: 'top' } },
      },
    });
  }

  function paintStats() {
    if (!contentEl) return;
    const s = statsState.summary || {};
    const visits = statsState.visits || {};
    const availability = statsState.availability || {};
    const visitsByDay = Array.isArray(visits.byDay) ? visits.byDay : [];
    const queriesByDay = Array.isArray(availability.byDay) ? availability.byDay : [];
    const queriedRanges = Array.isArray(availability.ranges) ? availability.ranges : [];
    const fieldBaseClass = 'bg-sand border border-earth/20 px-3 py-2 text-sm focus:outline-none focus:border-forest';
    const yearFieldClass = `${fieldBaseClass} w-28`;
    const monthFieldClass = `${fieldBaseClass} w-44`;
    const statsStr = (es, en) => (userLang === 'en' ? en : es);
    const yearOptions = (selected) => STATS_YEARS.map((y) => `<option value="${y}"${Number(selected) === Number(y) ? ' selected' : ''}>${y}</option>`).join('');
    const monthOptions = (selected) => `<option value=""${!selected ? ' selected' : ''}>${esc(t('stats_all_months', 'Todos los meses'))}</option>`
      + STATS_MONTHS.map((m) => `<option value="${m.value}"${selected === m.value ? ' selected' : ''}>${m.label}</option>`).join('');
    const dayRows = (rows) => rows.length
      ? rows.map((item) => `
          <tr class="border-b border-earth/10 py-3">
            <td class="text-earth/80">${esc(item.day)}</td>
            <td class="text-right text-forest font-medium">${esc(item.total)}</td>
          </tr>`).join('')
      : `<tr><td colspan="2" class="py-6 text-center text-xs text-earth/50">${esc(t('no_data', 'No hay datos.'))}</td></tr>`;
    const rangeRows = (rows) => rows.length
      ? rows.map((item) => `
          <tr class="border-b border-earth/10 py-3">
            <td class="py-2 text-earth/80 whitespace-nowrap">${esc(fmtDate(item.checkIn))}</td>
            <td class="py-2 text-earth/80 whitespace-nowrap">${esc(fmtDate(item.checkOut))}</td>
            <td class="py-2 text-earth/70">${esc(item.nights)}</td>
            <td class="py-2 text-right text-forest font-medium">${esc(item.total)}</td>
            <td class="py-2 text-right text-earth/60 whitespace-nowrap">${esc(fmtDateTime(item.lastQueriedAt))}</td>
          </tr>`).join('')
      : `<tr><td colspan="5" class="py-6 text-center text-xs text-earth/50">${esc(t('no_data', 'No hay datos.'))}</td></tr>`;

    if (statsState.chart) {
      statsState.chart.destroy();
      statsState.chart = null;
    }

    contentEl.innerHTML = `
      <div class="space-y-8">
        <div>
          <h2 class="font-serif text-2xl text-forest font-light mb-1">${esc(t('stats_title', 'Estadísticas'))}</h2>
          <p class="text-xs text-earth/70 font-light">${esc(t('stats_desc', 'Resumen de visitas al sitio y consultas de disponibilidad.'))}</p>
        </div>

        <div class="bg-sand-light border border-earth/10 p-6 md:p-8">
          <div class="flex flex-wrap items-end gap-4 mb-6">
            <div class="flex items-end gap-2">
              <div>
                <label class="block text-[10px] uppercase tracking-widest text-earth/60 mb-1">${esc(t('stats_from', 'Desde'))}</label>
                <div class="flex gap-2">
                  <select data-change="stats-year-from" class="${yearFieldClass}" aria-label="${esc(t('stats_from', 'Desde'))} año">${yearOptions(statsState.yearFrom)}</select>
                  <select data-change="stats-month-from" class="${monthFieldClass}" aria-label="${esc(t('stats_from', 'Desde'))} mes">${monthOptions(statsState.monthFrom)}</select>
                </div>
              </div>
            </div>
            <div class="flex h-[38px] items-center text-earth/40 text-xs" aria-hidden="true">→</div>
            <div class="flex items-end gap-2">
              <div>
                <label class="block text-[10px] uppercase tracking-widest text-earth/60 mb-1">${esc(t('stats_to', 'Hasta'))}</label>
                <div class="flex gap-2">
                  <select data-change="stats-year-to" class="${yearFieldClass}" aria-label="${esc(t('stats_to', 'Hasta'))} año">${yearOptions(statsState.yearTo)}</select>
                  <select data-change="stats-month-to" class="${monthFieldClass}" aria-label="${esc(t('stats_to', 'Hasta'))} mes">${monthOptions(statsState.monthTo)}</select>
                </div>
              </div>
            </div>
            <button type="button" data-action="stats-reset" class="text-[10px] uppercase tracking-widest border border-earth/30 px-4 py-2 hover:bg-earth/10 transition-colors">${esc(t('stats_reset', 'Restablecer'))}</button>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-6 mb-8">
          <div class="bg-sand-light border border-earth/10 p-6">
            <p class="text-[10px] uppercase tracking-widest text-earth/60 mb-2">${esc(t('stats_total_visits', 'Visitas totales'))}</p>
            <p class="font-serif text-3xl text-forest font-light">${esc(s.totalVisits !== undefined ? s.totalVisits : 0)}</p>
          </div>
          <div class="bg-sand-light border border-earth/10 p-6">
            <p class="text-[10px] uppercase tracking-widest text-earth/60 mb-2">${esc(t('stats_total_queries', 'Consultas de disponibilidad'))}</p>
            <p class="font-serif text-3xl text-forest font-light">${esc(s.totalAvailabilityQueries !== undefined ? s.totalAvailabilityQueries : 0)}</p>
          </div>
          <div class="bg-sand-light border border-earth/10 p-6">
            <p class="text-[10px] uppercase tracking-widest text-earth/60 mb-2">${esc(t('stats_emails_captured', 'Emails capturados'))}</p>
            <p class="font-serif text-3xl text-forest font-light">${esc(s.emailsCaptured !== undefined ? s.emailsCaptured : 0)}</p>
          </div>
        </div>

        <div class="bg-sand-light border border-earth/10 p-6 md:p-8 mb-8">
          <h3 class="font-serif text-xl text-forest font-light mb-4">${esc(t('stats_evolution', 'Evolución'))}</h3>
          <div class="relative h-64 w-full"><canvas id="statsChart"></canvas></div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <div class="bg-sand-light border border-earth/10 p-6 md:p-8">
            <h3 class="font-serif text-xl text-forest font-light mb-4">${esc(t('stats_visits_by_day', 'Visitas por día'))}</h3>
            <div class="overflow-x-auto">
              <table class="w-full text-sm font-light">
                <thead>
                  <tr class="border-b border-earth/10 text-[10px] uppercase tracking-widest text-earth/60">
                    <th class="pb-3 text-left">${esc(t('stats_day', 'Día'))}</th>
                    <th class="pb-3 text-right">${esc(t('stats_visits', 'Visitas'))}</th>
                  </tr>
                </thead>
                <tbody>${dayRows(visitsByDay)}</tbody>
              </table>
            </div>
          </div>
          <div class="bg-sand-light border border-earth/10 p-6 md:p-8">
            <h3 class="font-serif text-xl text-forest font-light mb-4">${esc(t('stats_queries_by_day', 'Consultas por día'))}</h3>
            <div class="overflow-x-auto">
              <table class="w-full text-sm font-light">
                <thead>
                  <tr class="border-b border-earth/10 text-[10px] uppercase tracking-widest text-earth/60">
                    <th class="pb-3 text-left">${esc(t('stats_day', 'Día'))}</th>
                    <th class="pb-3 text-right">${esc(t('stats_queries', 'Consultas'))}</th>
                  </tr>
                </thead>
                <tbody>${dayRows(queriesByDay)}</tbody>
              </table>
            </div>
          </div>
        </div>

        <div class="bg-sand-light border border-earth/10 p-6 md:p-8">
          <h3 class="font-serif text-xl text-forest font-light mb-1">${esc(statsStr('Días de reserva consultados', 'Requested stay dates'))}</h3>
          <p class="text-xs text-earth/60 font-light mb-4">${esc(statsStr('Rangos de fechas consultados por los visitantes en el periodo seleccionado.', 'Date ranges queried by visitors in the selected period.'))}</p>
          <div class="overflow-x-auto">
            <table class="w-full text-sm font-light">
              <thead>
                <tr class="border-b border-earth/10 text-[10px] uppercase tracking-widest text-earth/60">
                  <th class="pb-3 text-left">${esc(t('label_checkin', 'Entrada'))}</th>
                  <th class="pb-3 text-left">${esc(t('label_checkout', 'Salida'))}</th>
                  <th class="pb-3 text-left">${esc(statsStr('Noches', 'Nights'))}</th>
                  <th class="pb-3 text-right">${esc(t('stats_queries', 'Consultas'))}</th>
                  <th class="pb-3 text-right">${esc(statsStr('Última consulta', 'Last inquiry'))}</th>
                </tr>
              </thead>
              <tbody>${rangeRows(queriedRanges)}</tbody>
            </table>
          </div>
        </div>
      </div>`;
    renderStatsChart();
  }

  async function renderStats(token) {
    const params = statsQueryParams();
    const [summary, visits, availability] = await Promise.all([
      api('GET', applyQuery('/api/admin/stats/summary', params)),
      api('GET', applyQuery('/api/admin/stats/visits', params)),
      api('GET', applyQuery('/api/admin/stats/availability', params)),
    ]);
    if (!currentTabToken(token, 'stats')) return;
    statsState.summary = summary || {};
    statsState.visits = visits || {};
    statsState.availability = availability || {};
    paintStats();
  }

  const statsChange = (field) => async (el) => {
    statsState[field] = el.value;
    await renderTab('stats');
  };
  changeHandlers['stats-year-from'] = statsChange('yearFrom');
  changeHandlers['stats-month-from'] = statsChange('monthFrom');
  changeHandlers['stats-year-to'] = statsChange('yearTo');
  changeHandlers['stats-month-to'] = statsChange('monthTo');

  actions['stats-reset'] = () => {
    const now = new Date();
    statsState.yearFrom = now.getFullYear() - 1;
    statsState.monthFrom = '';
    statsState.yearTo = now.getFullYear();
    statsState.monthTo = '';
    return renderTab('stats');
  };

  TAB_RENDERERS.stats = renderStats;

  // ------------------------------------------------------------------ arranque

  init();
})();

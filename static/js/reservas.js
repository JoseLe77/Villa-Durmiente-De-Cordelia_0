// Reservas: calendario de disponibilidad, búsqueda/cotización y modal de reserva
// (port fiel de cabins.component.ts, availability-calendar*.ts y cabins-booking-modal.component.ts).
(function () {
  let data = {};
  const dataEl = document.getElementById('reservas-data');
  if (dataEl) {
    try { data = JSON.parse(dataEl.textContent || '{}'); } catch (e) { data = {}; }
  }
  const villa = data.villa || null;
  const settings = data.settings || {};
  const initial = data.initial || {
    checkIn: '', checkOut: '', rooms: 4, adults: 2, children: 0,
  };
  const query = data.query || {};
  const lang = data.lang || 'es';
  const i18n = data.i18n || {};

  function t(key) {
    return i18n[key] !== undefined ? i18n[key] : key;
  }
  function euros(cents) {
    return (Number(cents || 0) / 100).toFixed(2) + '\u00A0€';
  }

  // ------------------------------------------------------------ estado
  const state = {
    checkIn: initial.checkIn,
    checkOut: initial.checkOut,
    rooms: Number(initial.rooms) || 4,
    adults: Number(initial.adults) || 2,
    children: Number(initial.children) || 0,
    activeImageId: villa && villa.images && villa.images.length ? villa.images[0].id : null,
    availabilityState: 'idle',
    quote: null,
    availabilityError: '',
    emailForQuery: '',
    bookingModalOpen: false,
    booking: false,
    bookingError: '',
    promoCode: '',
    bookingSuccess: false,
    bookingReference: null,
    paymentNotice: '',
    // calendario
    today: todayString(),
    currentMonth: '',
    viewMonth: '',
    ranges: [],
    selectedStart: initial.checkIn,
    selectedEnd: initial.checkOut,
    hoverDate: '',
    calendarError: '',
    calendarLoading: false,
    blocked: new Set(),
  };
  state.currentMonth = monthStart(state.today);
  state.viewMonth = state.currentMonth;

  // ------------------------------------------------------------ helpers fecha
  function parseDate(value) {
    const parts = String(value || '').split('-').map(Number);
    return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  }
  function formatDate(date) {
    return date.toISOString().slice(0, 10);
  }
  function todayString() {
    const now = new Date();
    return formatDate(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())));
  }
  function monthStart(value) {
    return String(value).slice(0, 7) + '-01';
  }
  function addDays(value, days) {
    const date = parseDate(value);
    date.setUTCDate(date.getUTCDate() + days);
    return formatDate(date);
  }
  function addMonths(value, months) {
    const date = parseDate(value);
    return formatDate(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1)));
  }
  function capitalize(value) {
    return value.charAt(0).toUpperCase() + value.slice(1);
  }

  // ------------------------------------------------------------ límites y opciones
  const FALLBACK_LIMITS = { 1: 3, 2: 6, 3: 9, 4: 12 };
  function roomMaxGuests(roomCount) {
    const limits = (villa && villa.roomMaxGuests) || {};
    const value = limits[roomCount] !== undefined ? limits[roomCount] : limits[String(roomCount)];
    return value !== undefined && value !== null ? value : (FALLBACK_LIMITS[roomCount] || roomCount * 3);
  }
  function guestOptions() {
    const max = roomMaxGuests(state.rooms);
    return Array.from({ length: max }, (_, i) => i + 1);
  }
  function childOptions() {
    const max = roomMaxGuests(state.rooms);
    return Array.from({ length: max + 1 }, (_, i) => i);
  }
  function onRoomsChange() {
    const max = roomMaxGuests(state.rooms);
    if (state.adults + state.children > max) {
      state.adults = Math.max(1, Math.min(state.adults, max));
      state.children = Math.max(0, max - state.adults);
    }
  }

  function villaTitle() {
    const rooms = state.rooms;
    return rooms === 4 ? t('rates_whole_house_short') : t('rates_room_' + rooms);
  }
  function villaCapacity() {
    const rooms = state.rooms;
    return '(' + t('rates_up_to') + ' ' + roomMaxGuests(rooms) + ' ' + t('rates_guests') + ')';
  }
  function villaName() {
    return villaTitle() + ' ' + villaCapacity();
  }
  function priceLabel() {
    const price = state.quote ? state.quote.averageCents : ((villa && villa.basePriceCents) || 0);
    if (!price) return '';
    return euros(price) + ' / ' + t('per_night');
  }

  function srcset(image) {
    if (!image || !image.variants || !image.variants.length) return '';
    return image.variants
      .filter((v) => v && v.url && v.width)
      .map((v) => v.url + ' ' + v.width + 'w')
      .join(', ');
  }

  // ------------------------------------------------------------ referencias DOM
  const el = (id) => document.getElementById(id);
  const checkinInput = el('checkin-input');
  const checkoutInput = el('checkout-input');
  const roomsInput = el('rooms-input');
  const adultsInput = el('adults-input');
  const childrenInput = el('children-input');
  const searchBtn = el('search-availability-btn');
  const calendarGrid = el('calendar-grid');
  const calendarLoading = el('calendar-loading');
  const calendarHint = el('calendar-hint');
  const calendarPrev = el('calendar-prev');
  const calendarNext = el('calendar-next');
  const modal = el('booking-modal');
  const modalFirstName = el('modal-first-name');
  const modalLastName = el('modal-last-name');
  const modalEmail = el('modal-email');
  const modalPromoCode = el('modal-promo-code');
  const modalPromoLines = el('modal-promo-lines');
  const modalPhone = el('modal-phone');
  const modalCheckin = el('modal-checkin');
  const modalCheckout = el('modal-checkout');
  const modalRooms = el('modal-rooms');
  const modalAdults = el('modal-adults');
  const modalChildren = el('modal-children');
  const modalNotes = el('modal-notes');
  let lastFocused = null;

  // ------------------------------------------------------------ render buscador
  function fillSelect(select, options, value) {
    if (!select) return;
    select.innerHTML = '';
    options.forEach((option) => {
      const opt = document.createElement('option');
      opt.value = String(option.value !== undefined ? option.value : option);
      opt.textContent = String(option.label !== undefined ? option.label : option);
      if (Number(opt.value) === Number(value)) opt.selected = true;
      select.appendChild(opt);
    });
  }

  function renderSearchControls() {
    if (checkinInput) checkinInput.value = state.checkIn;
    if (checkoutInput) checkoutInput.value = state.checkOut;
    fillSelect(roomsInput, [1, 2, 3, 4].map((n) => ({
      value: n,
      label: n + ' ' + t('rooms_abbr') + ' (' + t('rates_up_to') + ' ' + roomMaxGuests(n) + ' ' + t('guests_abbr') + ')',
    })), state.rooms);
    fillSelect(adultsInput, guestOptions(), state.adults);
    fillSelect(childrenInput, childOptions(), state.children);
    if (searchBtn) searchBtn.disabled = state.availabilityState === 'checking';
  }

  // ------------------------------------------------------------ render villas
  function renderVillaImages() {
    const wrap = el('villa-main-image-wrap');
    const thumbs = el('villa-thumbs');
    if (!wrap || !thumbs || !villa) return;
    const images = villa.images || [];
    const active = images.find((img) => img.id === state.activeImageId) || images[0] || null;
    const ss = active ? srcset(active) : '';
    wrap.innerHTML = '';
    if (active) {
      const img = document.createElement('img');
      img.src = active.url;
      if (ss) img.setAttribute('srcset', ss);
      if (active.width) img.setAttribute('width', active.width);
      if (active.height) img.setAttribute('height', active.height);
      img.alt = villaName();
      img.loading = 'lazy';
      img.decoding = 'async';
      img.setAttribute('sizes', '(max-width: 1024px) 100vw, 58vw');
      img.className = 'w-full h-full object-cover filter brightness-95 transition-all duration-500';
      wrap.appendChild(img);
    }
    thumbs.innerHTML = '';
    images.slice(0, 3).forEach((image) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'h-24 overflow-hidden border-2' + (active && active.id === image.id ? ' border-forest' : '');
      btn.addEventListener('click', () => {
        state.activeImageId = image.id;
        renderVillaImages();
      });
      const img = document.createElement('img');
      img.src = image.url;
      const thumbSs = srcset(image);
      if (thumbSs) img.setAttribute('srcset', thumbSs);
      if (image.width) img.setAttribute('width', image.width);
      if (image.height) img.setAttribute('height', image.height);
      img.alt = villaName();
      img.loading = 'lazy';
      img.decoding = 'async';
      img.setAttribute('sizes', '33vw');
      img.className = 'w-full h-full object-cover';
      btn.appendChild(img);
      thumbs.appendChild(btn);
    });
  }

  function renderVillaInfo() {
    if (!villa) return;
    const nameEl = el('villa-name');
    const capacityEl = el('villa-capacity');
    const priceEl = el('villa-price-label');
    const amenitiesEl = el('villa-amenities');
    if (nameEl) nameEl.textContent = villaTitle();
    if (capacityEl) capacityEl.textContent = villaCapacity();
    if (priceEl) priceEl.textContent = priceLabel();
    if (amenitiesEl) {
      amenitiesEl.innerHTML = '';
      (villa.amenities || []).forEach((amenity) => {
        const p = document.createElement('p');
        p.textContent = '• ' + (lang === 'en' ? amenity.labelEn : amenity.labelEs);
        amenitiesEl.appendChild(p);
      });
    }
  }

  // ------------------------------------------------------------ render banners disponibilidad
  function showBanner(id, visible, text) {
    const node = el(id);
    if (!node) return;
    node.classList.toggle('hidden', !visible);
    if (text !== undefined) node.textContent = text;
  }

  function renderAvailability() {
    const s = state.availabilityState;
    if (searchBtn) searchBtn.disabled = s === 'checking';
    showBanner('avail-checking', s === 'checking');
    if (s === 'ok' && state.quote) {
      const q = state.quote;
      showBanner('avail-ok', true,
        '✨ ' + t('availability_ok') + ' · ' + q.nights + ' ' + t('pricing_quote_nights') +
        ' · ' + t('pricing_quote_total') + ': ' + euros(q.totalCents));
    } else {
      showBanner('avail-ok', false, '');
    }
    showBanner('avail-busy', s === 'busy');
    showBanner('avail-error', s === 'error', state.availabilityError);

    // banner de reserva exitosa
    const banner = el('booking-success-banner');
    const refEl = el('booking-ref');
    const noticeEl = el('payment-notice');
    if (banner) banner.classList.toggle('hidden', !state.bookingSuccess);
    if (refEl) {
      refEl.classList.toggle('hidden', state.bookingReference === null || state.bookingReference === undefined);
      refEl.textContent = state.bookingReference !== null && state.bookingReference !== undefined
        ? '#' + state.bookingReference : '';
    }
    if (noticeEl) {
      noticeEl.classList.toggle('hidden', !state.paymentNotice);
      noticeEl.textContent = state.paymentNotice || '';
    }
    renderModalState();
  }

  // ------------------------------------------------------------ render modal
  function renderModalState() {
    const s = state.availabilityState;
    showBanner('modal-checking', s === 'checking');
    showBanner('modal-busy', s === 'busy');
    showBanner('modal-error', s === 'error', state.availabilityError);
    const modalSearch = el('modal-search-btn');
    if (modalSearch) modalSearch.disabled = s === 'checking';
    const quoteWrap = el('modal-quote-wrap');
    const quoteText = el('modal-quote-text');
    const depositText = el('modal-deposit-text');
    if (state.quote) {
      const q = state.quote;
      if (quoteWrap) quoteWrap.classList.remove('hidden');
      if (quoteText) quoteText.textContent = q.nights + ' ' + t('pricing_quote_nights') + ' · ' + t('pricing_quote_total') + ': ' + euros(q.totalCents);
      if (modalPromoLines) {
        modalPromoLines.innerHTML = '';
        const lines = [];
        if ((q.webDiscountPercent || 0) > 0 || (q.webDiscountCents || 0) > 0) {
          lines.push(t('web_discount_label') + ' (' + (q.webDiscountPercent || 0) + '%): -' + euros(q.webDiscountCents || 0));
        }
        if (q.promoApplied) {
          const detail = q.promoDiscountType === 'percent' ? ' (' + (q.promoDiscountValue || 0) + '%)' : '';
          lines.push(t('promo_discount_label') + (q.promoCode ? ' ' + q.promoCode : '') + detail + ': -' + euros(q.promoDiscountCents || 0));
        }
        lines.forEach((line) => {
          const p = document.createElement('p');
          p.textContent = line;
          modalPromoLines.appendChild(p);
        });
        modalPromoLines.classList.toggle('hidden', lines.length === 0);
      }
      if (depositText) depositText.textContent = t('deposit_payment_note')
        .replace('{percent}', q.depositPercent)
        .replace('{amount}', euros(q.depositCents));
    } else if (quoteWrap) {
      quoteWrap.classList.add('hidden');
      if (modalPromoLines) modalPromoLines.classList.add('hidden');
    }
    const errorEl = el('modal-booking-error');
    if (errorEl) {
      errorEl.classList.toggle('hidden', !state.bookingError);
      errorEl.textContent = state.bookingError || '';
    }
    const confirmBtn = el('modal-confirm-btn');
    if (confirmBtn) confirmBtn.disabled = state.booking;
    if (modal) modal.classList.toggle('hidden', !state.bookingModalOpen);
  }

  function renderModalControls() {
    if (modalCheckin) modalCheckin.value = state.checkIn;
    if (modalCheckout) modalCheckout.value = state.checkOut;
    fillSelect(modalRooms, [1, 2, 3, 4].map((n) => ({ value: n, label: n + ' ' + t('rooms_abbr') })), state.rooms);
    fillSelect(modalAdults, guestOptions(), state.adults);
    fillSelect(modalChildren, childOptions(), state.children);
  }

  // ------------------------------------------------------------ calendario
  function rebuildBlocked() {
    const dates = new Set();
    state.ranges.forEach((range) => {
      let cursor = range.checkIn;
      for (let i = 0; i < 400 && cursor < range.checkOut; i++) {
        dates.add(cursor);
        cursor = addDays(cursor, 1);
      }
    });
    state.blocked = dates;
  }

  function weekDays() {
    const formatter = new Intl.DateTimeFormat(lang, { weekday: 'short' });
    return Array.from({ length: 7 }, (_, i) => capitalize(formatter.format(parseDate(addDays('2024-01-01', i)))));
  }

  function rangeFree(checkIn, checkOut) {
    if (checkIn >= checkOut) return false;
    let cursor = checkIn;
    for (let i = 0; i < 400 && cursor < checkOut; i++) {
      if (state.blocked.has(cursor)) return false;
      cursor = addDays(cursor, 1);
    }
    return cursor >= checkOut;
  }

  function cellClass(cell) {
    const base = 'h-9 w-full text-[11px] font-light transition-colors text-center tabular-nums';
    if (cell.past) return base + ' text-earth/20 cursor-not-allowed';
    if (!cell.date) return base;
    const start = state.selectedStart;
    const preview = !state.selectedEnd && state.hoverDate > start ? state.hoverDate : '';
    const end = state.selectedEnd || preview;
    const isStart = cell.date === start;
    const isEnd = Boolean(end && cell.date === end);
    const inRange = Boolean(start && end && cell.date > start && cell.date < end);
    if (isStart || isEnd) return base + ' bg-forest text-sand font-medium';
    if (cell.blocked) return base + ' bg-earth/15 text-earth/50 line-through';
    if (inRange) return base + ' bg-forest/15 text-forest';
    return base + ' text-earth hover:bg-forest/10';
  }

  function buildMonth(start) {
    const first = parseDate(start);
    const year = first.getUTCFullYear();
    const month = first.getUTCMonth();
    const offset = (first.getUTCDay() + 6) % 7;
    const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const total = Math.ceil((offset + days) / 7) * 7;
    const cells = [];
    for (let index = 0; index < total; index++) {
      const day = index - offset + 1;
      if (day < 1 || day > days) {
        cells.push({ key: start + '-empty-' + index, date: null, day: null, past: false, blocked: false });
        continue;
      }
      const date = formatDate(new Date(Date.UTC(year, month, day)));
      cells.push({
        key: date,
        date,
        day,
        past: date < state.today,
        blocked: state.blocked.has(date),
      });
    }
    const label = new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric' }).format(parseDate(start));
    return { key: start, label: capitalize(label), cells };
  }

  function calendarHintText() {
    if (state.calendarError) return state.calendarError;
    if (!state.selectedStart) return t('calendar_select_checkin');
    if (!state.selectedEnd) return t('calendar_select_checkout');
    return t('calendar_range_selected');
  }

  function renderCalendar() {
    if (!calendarGrid) return;
    const canPrev = state.viewMonth > state.currentMonth;
    const canNext = state.viewMonth < addMonths(state.currentMonth, 11);
    if (calendarPrev) calendarPrev.disabled = !canPrev;
    if (calendarNext) calendarNext.disabled = !canNext;
    if (calendarLoading) calendarLoading.classList.toggle('hidden', !state.calendarLoading);
    if (calendarHint) {
      calendarHint.textContent = calendarHintText();
      calendarHint.classList.toggle('text-red-700', Boolean(state.calendarError));
      calendarHint.classList.toggle('text-earth/60', !state.calendarError);
    }

    const months = [0, 1].map((offset) => buildMonth(addMonths(state.viewMonth, offset)));
    const days = weekDays();
    calendarGrid.innerHTML = '';
    months.forEach((month, index) => {
      const col = document.createElement('div');
      if (index > 0) col.className = 'hidden md:block';
      const label = document.createElement('p');
      label.className = 'text-center text-xs uppercase tracking-[0.2em] text-forest font-medium mb-4';
      label.textContent = month.label;
      col.appendChild(label);
      const week = document.createElement('div');
      week.className = 'grid grid-cols-7 gap-1 mb-2';
      days.forEach((day) => {
        const span = document.createElement('span');
        span.className = 'text-center text-[9px] uppercase tracking-widest text-earth/45';
        span.textContent = day;
        week.appendChild(span);
      });
      col.appendChild(week);
      const grid = document.createElement('div');
      grid.className = 'grid grid-cols-7 gap-1';
      month.cells.forEach((cell) => {
        if (cell.date) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.dataset.date = cell.date;
          btn.disabled = cell.past;
          btn.setAttribute('aria-label', cell.date);
          btn.className = cellClass(cell);
          btn.textContent = String(cell.day);
          grid.appendChild(btn);
        } else {
          const span = document.createElement('span');
          span.className = 'h-9';
          grid.appendChild(span);
        }
      });
      col.appendChild(grid);
      calendarGrid.appendChild(col);
    });
  }

  function updateCalendarCellClasses() {
    if (!calendarGrid) return;
    calendarGrid.querySelectorAll('button[data-date]').forEach((btn) => {
      const date = btn.dataset.date;
      btn.className = cellClass({
        date,
        past: date < state.today,
        blocked: state.blocked.has(date),
      });
    });
  }

  function setStart(date) {
    if (state.blocked.has(date)) {
      state.calendarError = t('calendar_invalid_range');
      return;
    }
    state.selectedStart = date;
    state.selectedEnd = '';
    state.calendarError = '';
  }

  function setEnd(start, date) {
    if (!rangeFree(start, date)) {
      state.calendarError = t('calendar_invalid_range');
      return;
    }
    state.selectedStart = start;
    state.selectedEnd = date;
    state.calendarError = '';
    // rangeSelected
    state.checkIn = start;
    state.checkOut = date;
    syncInputsFromState();
    void searchAvailability();
  }

  function pickDate(date) {
    if (date < state.today) return;
    const start = state.selectedStart;
    const end = state.selectedEnd;
    if (start && !end) {
      if (date <= start) {
        setStart(date);
        renderCalendar();
        return;
      }
      setEnd(start, date);
      renderCalendar();
      return;
    }
    if (start && end) {
      if (date > start && date < end) {
        setEnd(start, date);
        renderCalendar();
        return;
      }
      if (date === end) {
        state.selectedEnd = '';
        state.calendarError = '';
        renderCalendar();
        return;
      }
      setStart(date);
      renderCalendar();
      return;
    }
    setStart(date);
    renderCalendar();
  }

  async function loadCalendar() {
    if (!villa) return;
    state.calendarLoading = true;
    state.calendarError = '';
    renderCalendar();
    try {
      const from = state.currentMonth;
      const to = addMonths(from, 12);
      const res = await fetch('/api/villas/' + villa.id + '/calendar?from=' + encodeURIComponent(from) + '&to=' + encodeURIComponent(to));
      const payload = await res.json();
      if (!res.ok) throw new Error('calendar');
      state.ranges = payload.ranges || [];
      rebuildBlocked();
    } catch (e) {
      state.calendarError = t('connection_error');
    } finally {
      state.calendarLoading = false;
      renderCalendar();
    }
  }

  // ------------------------------------------------------------ disponibilidad
  function errorMessage(api) {
    if (api && api.code === 'min_nights') {
      const min = api.details && api.details.minNights;
      return t('error_min_nights').replace('{min}', min === undefined || min === null ? '' : min);
    }
    if (api && api.code === 'invalid_rooms') return t('error_invalid_rooms');
    if (api && api.code === 'invalid_guests') return t('error_invalid_guests');
    if (api && (api.code === 'invalid_range' || api.code === 'invalid_date')) return t('error_invalid_range');
    if (api && api.code === 'not_available') return t('availability_busy');
    if (api && api.code === 'promo_code_invalid') return t('promo_code_invalid');
    if (api && api.code === 'promo_code_used') return t('promo_code_used');
    if (api && api.code === 'promo_code_email_mismatch') return t('promo_code_email_mismatch');
    if (api && api.code === 'promo_email_required') return t('promo_email_required');
    if (api && api.code === 'validation_error') return t('error_invalid_data');
    if (api && api.error) return api.error;
    return t('availability_error');
  }

  async function searchAvailability() {
    if (!villa) return;
    state.availabilityState = 'checking';
    state.quote = null;
    state.availabilityError = '';
    renderAvailability();
    renderVillaInfo();
    try {
      const params = new URLSearchParams({
        checkIn: state.checkIn,
        checkOut: state.checkOut,
        guests: String(state.adults + state.children),
        rooms: String(state.rooms),
      });
      const promoCode = (modalPromoCode ? modalPromoCode.value.trim() : state.promoCode) || '';
      const guestEmail = modalEmail ? modalEmail.value.trim() : '';
      if (promoCode && guestEmail) {
        params.set('promoCode', promoCode);
        params.set('guestEmail', guestEmail);
      }
      const res = await fetch('/api/villas/' + villa.id + '/quote?' + params.toString());
      let payload = null;
      try { payload = await res.json(); } catch (e) { payload = null; }
      if (!res.ok) {
        const err = new Error('quote');
        err.api = payload;
        throw err;
      }
      state.quote = payload;
      state.availabilityState = payload.available ? 'ok' : 'busy';
      if (state.emailForQuery) {
        const body = {
          villaId: villa.id,
          checkIn: state.checkIn,
          checkOut: state.checkOut,
          rooms: state.rooms,
          adults: state.adults,
          children: state.children,
          email: state.emailForQuery,
        };
        fetch('/api/availability-queries', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }).catch(() => {});
      }
    } catch (error) {
      state.availabilityError = errorMessage(error && error.api);
      state.availabilityState = 'error';
    }
    renderAvailability();
    renderVillaInfo();
    renderSearchControls();
    renderModalControls();
  }

  function syncInputsFromState() {
    if (checkinInput) checkinInput.value = state.checkIn;
    if (checkoutInput) checkoutInput.value = state.checkOut;
    if (modalCheckin) modalCheckin.value = state.checkIn;
    if (modalCheckout) modalCheckout.value = state.checkOut;
    updatePlatformLinks();
  }

  // ------------------------------------------------------------ enlaces plataformas
  function platformUrl(base, params) {
    const url = (base || '').trim();
    if (!url) return '';
    try {
      const parsed = new URL(url);
      Object.entries(params).forEach(([key, value]) => parsed.searchParams.set(key, value));
      return parsed.toString();
    } catch (e) {
      return url;
    }
  }
  function updatePlatformLinks() {
    const airbnb = el('airbnb-link');
    if (airbnb) {
      airbnb.href = platformUrl(settings.airbnbUrl, {
        check_in: state.checkIn, check_out: state.checkOut,
        adults: String(state.adults), children: String(state.children),
      });
    }
    const vrbo = el('vrbo-link');
    if (vrbo) {
      vrbo.href = platformUrl(settings.vrboUrl, {
        chkin: state.checkIn, chkout: state.checkOut,
        adults: String(state.adults), children: String(state.children),
      });
    }
    const er = el('escapadarural-link');
    if (er) {
      er.href = platformUrl(settings.escapadaruralUrl, {
        datein: state.checkIn, dateout: state.checkOut,
        capacity: String(state.adults + state.children),
      });
    }
  }

  // ------------------------------------------------------------ modal reserva
  function openBookingModal() {
    state.bookingSuccess = false;
    state.bookingReference = null;
    state.bookingError = '';
    state.bookingModalOpen = true;
    lastFocused = document.activeElement;
    renderModalControls();
    if (modalPromoCode) modalPromoCode.value = state.promoCode || '';
    renderAvailability();
    renderSearchControls();
    setTimeout(() => {
      if (modalFirstName) modalFirstName.focus();
    }, 0);
    // original: siempre vuelve a consultar disponibilidad
    void searchAvailability();
  }

  function closeBookingModal() {
    state.bookingModalOpen = false;
    renderAvailability();
    const target = lastFocused;
    lastFocused = null;
    setTimeout(() => { if (target && target.focus) target.focus(); }, 0);
  }

  async function confirmBooking() {
    if (!villa) return;
    if (!modalFirstName.value.trim() || !modalLastName.value.trim() ||
        !modalEmail.value.trim() || !modalPhone.value.trim()) {
      state.bookingError = t('booking_error');
      renderModalState();
      return;
    }
    state.booking = true;
    state.bookingError = '';
    renderModalState();
    try {
      const promoCode = modalPromoCode ? modalPromoCode.value.trim().toUpperCase() : '';
      state.promoCode = promoCode;
      const bookingBody = {
        villaId: villa.id,
        guestFirstName: modalFirstName.value.trim(),
        guestLastName: modalLastName.value.trim(),
        guestEmail: modalEmail.value.trim(),
        guestPhone: modalPhone.value.trim(),
        guests: state.adults + state.children,
        rooms: state.rooms,
        adults: state.adults,
        children: state.children,
        checkIn: state.checkIn,
        checkOut: state.checkOut,
        notes: modalNotes.value.trim(),
      };
      if (promoCode) bookingBody.promoCode = promoCode;
      const res = await fetch('/api/bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bookingBody),
      });
      let payload = null;
      try { payload = await res.json(); } catch (e) { payload = null; }
      if (!res.ok) {
        const err = new Error('booking');
        err.api = payload;
        throw err;
      }
      if (payload.checkoutUrl) {
        window.location.assign(payload.checkoutUrl);
        return;
      }
      state.bookingSuccess = true;
      state.bookingReference = payload.id;
      state.bookingModalOpen = false;
      state.promoCode = '';
      if (modalPromoCode) modalPromoCode.value = '';
      state.availabilityState = 'ok';
      renderAvailability();
      await loadCalendar();
      await searchAvailability();
    } catch (error) {
      state.bookingError = errorMessage(error && error.api);
      renderModalState();
    } finally {
      state.booking = false;
      renderModalState();
    }
  }

  async function pollPayment(sessionId) {
    for (let attempt = 0; attempt < 12; attempt += 1) {
      try {
        const res = await fetch('/api/bookings/payment-status?session_id=' + encodeURIComponent(sessionId));
        if (res.ok) {
          const status = await res.json();
          if (status.paymentStatus === 'paid') {
            state.bookingSuccess = true;
            state.bookingReference = status.bookingId;
            state.paymentNotice = status.status === 'confirmed' ? t('payment_success') : t('payment_pending');
            renderAvailability();
            await loadCalendar();
            await searchAvailability();
            return;
          }
          if (status.paymentStatus === 'expired' || status.paymentStatus === 'failed') {
            state.bookingSuccess = false;
            state.bookingError = t('payment_error');
            renderAvailability();
            return;
          }
        }
      } catch (e) {
        // El webhook puede tardar unos segundos; seguimos consultando.
      }
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    state.paymentNotice = t('payment_pending');
    renderAvailability();
  }

  // ------------------------------------------------------------ eventos
  function bindEvents() {
    if (calendarGrid) {
      calendarGrid.addEventListener('click', (event) => {
        const btn = event.target.closest('button[data-date]');
        if (!btn || btn.disabled) return;
        pickDate(btn.dataset.date);
      });
      calendarGrid.addEventListener('mouseover', (event) => {
        const btn = event.target.closest('button[data-date]');
        if (!btn) return;
        if (state.hoverDate !== btn.dataset.date) {
          state.hoverDate = btn.dataset.date;
          updateCalendarCellClasses();
        }
      });
      calendarGrid.addEventListener('mouseleave', () => {
        if (state.hoverDate) {
          state.hoverDate = '';
          updateCalendarCellClasses();
        }
      });
    }
    if (calendarPrev) calendarPrev.addEventListener('click', () => {
      const next = addMonths(state.viewMonth, -1);
      if (next < state.currentMonth || next > addMonths(state.currentMonth, 11)) return;
      state.viewMonth = next;
      renderCalendar();
    });
    if (calendarNext) calendarNext.addEventListener('click', () => {
      const next = addMonths(state.viewMonth, 1);
      if (next < state.currentMonth || next > addMonths(state.currentMonth, 11)) return;
      state.viewMonth = next;
      renderCalendar();
    });

    [checkinInput, checkoutInput].forEach((input) => {
      if (!input) return;
      input.addEventListener('change', () => {
        if (checkinInput) state.checkIn = checkinInput.value;
        if (checkoutInput) state.checkOut = checkoutInput.value;
        state.selectedStart = state.checkIn;
        state.selectedEnd = state.checkOut;
        state.calendarError = '';
        updatePlatformLinks();
        renderCalendar();
        renderModalControls();
      });
    });
    if (roomsInput) roomsInput.addEventListener('change', () => {
      state.rooms = Number(roomsInput.value);
      onRoomsChange();
      renderSearchControls();
      renderModalControls();
      renderVillaInfo();
      updatePlatformLinks();
    });
    if (adultsInput) adultsInput.addEventListener('change', () => {
      state.adults = Number(adultsInput.value);
      renderModalControls();
      updatePlatformLinks();
    });
    if (childrenInput) childrenInput.addEventListener('change', () => {
      state.children = Number(childrenInput.value);
      renderModalControls();
      updatePlatformLinks();
    });
    if (searchBtn) searchBtn.addEventListener('click', () => { void searchAvailability(); });

    const openBtn = el('open-booking-modal');
    if (openBtn) openBtn.addEventListener('click', openBookingModal);
    const bookVillaBtn = el('book-villa-btn');
    if (bookVillaBtn) bookVillaBtn.addEventListener('click', openBookingModal);
    const closeBtn = el('modal-close-btn');
    if (closeBtn) closeBtn.addEventListener('click', closeBookingModal);
    const modalSearch = el('modal-search-btn');
    if (modalSearch) modalSearch.addEventListener('click', () => {
      state.emailForQuery = modalEmail ? modalEmail.value.trim() : '';
      void searchAvailability();
    });
    const confirmBtn = el('modal-confirm-btn');
    if (confirmBtn) confirmBtn.addEventListener('click', () => { void confirmBooking(); });

    if (modalPromoCode) {
      modalPromoCode.addEventListener('input', () => {
        state.promoCode = modalPromoCode.value.trim();
      });
      modalPromoCode.addEventListener('change', () => {
        state.promoCode = modalPromoCode.value.trim().toUpperCase();
        modalPromoCode.value = state.promoCode;
        const email = modalEmail ? modalEmail.value.trim() : '';
        if ((state.promoCode && email) || (state.quote && state.quote.promoApplied)) {
          void searchAvailability();
        } else {
          renderModalState();
        }
      });
    }
    if (modalEmail) {
      modalEmail.addEventListener('change', () => {
        const code = modalPromoCode ? modalPromoCode.value.trim() : '';
        if (code || (state.quote && state.quote.promoApplied)) {
          void searchAvailability();
        }
      });
    }

    [modalCheckin, modalCheckout].forEach((input) => {
      if (!input) return;
      input.addEventListener('change', () => {
        state.checkIn = modalCheckin ? modalCheckin.value : state.checkIn;
        state.checkOut = modalCheckout ? modalCheckout.value : state.checkOut;
        if (checkinInput) checkinInput.value = state.checkIn;
        if (checkoutInput) checkoutInput.value = state.checkOut;
        state.selectedStart = state.checkIn;
        state.selectedEnd = state.checkOut;
        state.calendarError = '';
        updatePlatformLinks();
        renderSearchControls();
        renderCalendar();
      });
    });
    if (modalRooms) modalRooms.addEventListener('change', () => {
      state.rooms = Number(modalRooms.value);
      onRoomsChange();
      renderSearchControls();
      renderModalControls();
      renderVillaInfo();
      updatePlatformLinks();
    });
    if (modalAdults) modalAdults.addEventListener('change', () => {
      state.adults = Number(modalAdults.value);
      renderSearchControls();
      updatePlatformLinks();
    });
    if (modalChildren) modalChildren.addEventListener('change', () => {
      state.children = Number(modalChildren.value);
      renderSearchControls();
      updatePlatformLinks();
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && state.bookingModalOpen) closeBookingModal();
    });
  }

  // ------------------------------------------------------------ init
  function init() {
    // query params ?pago=ok|cancelado
    if (query.pago === 'ok') {
      state.bookingSuccess = true;
      state.paymentNotice = t('payment_pending');
      if (query.sessionId) void pollPayment(query.sessionId);
    } else if (query.pago === 'cancelado') {
      state.bookingError = t('payment_cancelled');
    }

    bindEvents();
    renderSearchControls();
    renderModalControls();
    renderVillaInfo();
    renderVillaImages();
    updatePlatformLinks();
    renderAvailability();
    renderCalendar();
    void loadCalendar();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

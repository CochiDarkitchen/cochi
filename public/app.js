/* Cochi — carta digital simple. Catálogo y configuración editables en public/data/. Sin base de datos. */
(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const CART_KEY = 'cochi-cart-v1';
  const INTRO_KEY = 'cochi-intro-seen-v2';
  const INTRO_EVERY_MS = 7 * 24 * 60 * 60 * 1000; // la intro completa se ve una vez por semana en cada teléfono
  const CUSTOMER_KEY = 'cochi-customer-v1';
  const LAST_ORDER_KEY = 'cochi-last-order-v1';
  const store = {
    get(key, fallback = null) { try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; } },
    set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* sin almacenamiento */ } },
    remove(key) { try { localStorage.removeItem(key); } catch { /* sin almacenamiento */ } }
  };
  const normalizeText = value => String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('es');
  const slugOf = value => normalizeText(value).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'otros';
  const defaultConfig = {
    whatsappNumber: '584242246392',
    orderModes: ['delivery', 'pickup'],
    deliveryFeeUSD: null,
    usdToVes: 887.302,
    exchangeRateDate: '2026-10-27',
    exchangeRateName: 'Tasa BCV actualizada por Cochi'
  };

  let config = { ...defaultConfig };
  let products = [];
  let cart = [];
  let rate = null;
  let activeCategory = 'Todo';
  let activeSearch = '';
  let activeQuickFilter = '';
  let cartPreviousFocus = null;
  let editingCartKey = null;
  let modalProduct = null;
  let modalQuantity = 1;
  let lastToastTimer = null;
  let productDialogLastFocus = null;
  let contentApi = null;
  let couponsOn = false, coupon = null;
  let extras = { announcements: [], upsells: [], flyers: [], testimonials: [] };
  const MOTION_KEY = 'cochi-motion-off';
  let reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches || (() => { try { return localStorage.getItem(MOTION_KEY) === '1'; } catch { return false; } })();
  let pendingOrder = null;
  let installEvent = null;

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  }
  function safeAssetPath(value) {
    const url = String(value || '').trim();
    if (!url) return '';
    if (url.startsWith('/') && !url.startsWith('//')) return url;
    try {
      const parsed = new URL(url, window.location.href);
      return ['https:', 'http:'].includes(parsed.protocol) ? parsed.href : '';
    } catch { return ''; }
  }
  function activeThemeIsotipo(fallback = '/assets/brand/cochi-isotipo-red.png') {
    const themeConfig = config?.theme || {};
    const preset = document.documentElement.dataset.cochiTheme || themeConfig.preset || 'original';
    const customIso = safeAssetPath(themeConfig.isotipo);
    if (customIso) return customIso;
    if (preset === 'navidad') return '/assets/brand/cochi-isotipo-navidad.png';
    if (preset === 'black-friday') return '/assets/brand/cochi-isotipo-black-friday.png';
    return fallback;
  }
  function applyTheme(themeConfig = {}) {
    const allowed = ['original', 'black-friday', 'navidad', 'ano-nuevo', 'san-valentin'];
    const preset = allowed.includes(themeConfig.preset) ? themeConfig.preset : 'original';
    const root = document.documentElement;
    root.dataset.cochiTheme = preset;
    const defaultHeaderLogo = ['navidad', 'ano-nuevo'].includes(preset)
      ? '/assets/brand/cochi-logo-cream.png'
      : '/assets/brand/cochi-logo-red.png';
    const headerLogo = safeAssetPath(themeConfig.logoHeader) || defaultHeaderLogo;
    const footerLogo = safeAssetPath(themeConfig.logoFooter) || '/assets/brand/cochi-logo-cream.png';
    document.querySelectorAll('[data-cochi-logo="header"]').forEach(img => { img.src = headerLogo; });
    document.querySelectorAll('[data-cochi-logo="footer"]').forEach(img => { img.src = footerLogo; });
    const presetIso = preset === 'black-friday'
      ? '/assets/brand/cochi-isotipo-black-friday.png'
      : preset === 'navidad'
        ? '/assets/brand/cochi-isotipo-navidad.png'
        : '';
    const isotipo = safeAssetPath(themeConfig.isotipo) || presetIso;
    root.dataset.cochiIso = isotipo.includes('navidad') ? 'navidad' : isotipo.includes('black-friday') ? 'black-friday' : 'default';
    document.querySelectorAll('[data-cochi-isotipo]').forEach(img => { img.src = isotipo || img.dataset.defaultSrc || img.src; });
    const cssVariables = {
      primary:'--cochi-red', primaryDark:'--cochi-red-deep', cream:'--cochi-cream', background:'--paper', surface:'--paper-light',
      text:'--ink', mutedText:'--ink-soft', dulcePink:'--dulce-pink', dulcePinkLight:'--dulce-pink-light', dulceChocolate:'--dulce-chocolate',
      green:'--green', white:'--white', redInk:'--red-ink', announcementBg:'--theme-announcement-bg', announcementText:'--theme-announcement-text',
      announcementDot:'--theme-announcement-dot', headerStripeStart:'--theme-header-stripe-start', headerStripeEnd:'--theme-header-stripe-end',
      featureGradientStart:'--theme-feature-gradient-start', featureGradientEnd:'--theme-feature-gradient-end'
    };
    Object.values(cssVariables).forEach(name => root.style.removeProperty(name));
    root.style.removeProperty('--line');
    const custom = themeConfig.customColors && typeof themeConfig.customColors === 'object' ? themeConfig.customColors[preset] : null;
    const validHex = value => typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);
    if (custom && typeof custom === 'object') {
      Object.entries(cssVariables).forEach(([key, variable]) => {
        const value = custom[key];
        if (validHex(value)) root.style.setProperty(variable, value.toUpperCase());
      });
      if (validHex(custom.border)) root.style.setProperty('--line', `color-mix(in srgb, ${custom.border.toUpperCase()} 18%, transparent)`);
    }
    const defaultBackgrounds = { original: '#f5f0dc', 'black-friday': '#0a0a0a', navidad: '#173d2b', 'ano-nuevo': '#11192c', 'san-valentin': '#f5e6e8' };
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.content = validHex(custom?.background) ? custom.background.toUpperCase() : defaultBackgrounds[preset];
  }
  function currencyUSD(value) {
    return '$' + Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function currencyVES(value) {
    return 'Bs. ' + Number(value || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function formatDate(dateText) {
    if (!dateText || !/^\d{4}-\d{2}-\d{2}$/.test(dateText)) return '';
    const [year, month, day] = dateText.split('-').map(Number);
    return new Intl.DateTimeFormat('es-VE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Caracas' }).format(new Date(Date.UTC(year, month - 1, day, 12)));
  }
  function todayInCaracas() {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Caracas', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  }
  const DAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  const DEFAULT_SCHEDULE = [0, 1, 2, 3, 4, 5, 6].map(day => ({ day, open: [5, 6, 0].includes(day), from: '00:00', to: '23:59' }));
  const scheduleList = () => (Array.isArray(config.schedule) && config.schedule.length === 7 ? config.schedule : DEFAULT_SCHEDULE);
  const endOf = d => (d.to === '23:59' ? '24:00' : d.to);
  function fmtHour(hhmm) { const [h, m] = hhmm.split(':').map(Number); return new Intl.DateTimeFormat('es-VE', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' }).format(new Date(Date.UTC(2000, 0, 1, h, m))); }
  function isOrderDay(date = new Date()) {
    if (config.ordersPaused) return false;
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Caracas', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date).map(x => [x.type, x.value]));
    const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), time = `${p.hour}:${p.minute}`;
    const list = scheduleList(), today = list.find(d => d.day === day), prev = list.find(d => d.day === (day + 6) % 7);
    const inToday = today && today.open && (today.from < endOf(today) ? time >= today.from && time < endOf(today) : time >= today.from);
    const inPrev = prev && prev.open && endOf(prev) <= prev.from && time < endOf(prev);
    return Boolean(inToday || inPrev);
  }
  function scheduleSummary() {
    const groups = [];
    [1, 2, 3, 4, 5, 6, 0].map(n => scheduleList().find(d => d.day === n)).filter(d => d && d.open).forEach(d => {
      const key = `${d.from}-${d.to}`; let g = groups.find(x => x.key === key);
      if (!g) { g = { key, from: d.from, to: d.to, days: [] }; groups.push(g); }
      g.days.push(DAY_NAMES[d.day]);
    });
    if (!groups.length) return 'por ahora no tiene días de pedidos';
    const join = a => (a.length > 1 ? `${a.slice(0, -1).join(', ')} y ${a[a.length - 1]}` : a[0]);
    return groups.map(g => `de ${join(g.days)}${g.from === '00:00' && g.to === '23:59' ? '' : `, de ${fmtHour(g.from)} a ${fmtHour(g.to)}`}`).join('; ');
  }
  // Evita el doble punto cuando el horario termina en "p. m." o "a. m.".
  const sentence = text => (/[.!?]$/.test(String(text).trim()) ? String(text).trim() : `${String(text).trim()}.`);
  // Estado en vivo: "Abierto ahora · hasta las 10:00 p. m." o "Cerrado · abrimos el viernes a las 12:30 p. m."
  function caracasNow(date = new Date()) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Caracas', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date).map(x => [x.type, x.value]));
    return { day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), minutes: Number(p.hour) * 60 + Number(p.minute) };
  }
  const toMinutes = hhmm => { const [h, m] = String(hhmm || '00:00').split(':').map(Number); return h * 60 + m; };
  function liveStatus() {
    if (config.ordersPaused) return { open: false, title: 'Pedidos en pausa', detail: 'Vuelve pronto' };
    const list = scheduleList();
    if (!list.some(d => d.open)) return { open: false, title: 'Cerrado', detail: 'Pronto anunciaremos el horario' };
    const now = caracasNow();
    if (isOrderDay()) {
      const today = list.find(d => d.day === now.day), prev = list.find(d => d.day === (now.day + 6) % 7);
      const inPrevOvernight = prev && prev.open && toMinutes(endOf(prev)) <= toMinutes(prev.from) && now.minutes < toMinutes(endOf(prev));
      const closing = inPrevOvernight ? prev.to : today?.to;
      if (!closing || closing === '23:59') return { open: true, title: 'Abierto ahora', detail: 'Recibimos pedidos todo el día' };
      return { open: true, title: 'Abierto ahora', detail: `Pedidos hasta las ${fmtHour(closing)}` };
    }
    for (let offset = 0; offset < 8; offset++) {
      const day = (now.day + offset) % 7, entry = list.find(d => d.day === day);
      if (!entry || !entry.open) continue;
      if (offset === 0 && toMinutes(entry.from) <= now.minutes) continue;
      const when = offset === 0 ? 'hoy' : offset === 1 ? 'mañana' : `el ${DAY_NAMES[day]}`;
      return { open: false, reserve: true, title: 'Reservas abiertas', detail: entry.from === '00:00' ? `Entregas ${when} · Agenda hoy tu pedido` : `Abrimos ${when} a las ${fmtHour(entry.from)} · Reserva hoy` };
    }
    return { open: false, reserve: true, title: 'Reservas abiertas', detail: 'Agenda tu pedido entre semana' };
  }
  function renderLiveStatus() {
    const state = liveStatus();
    $$('[data-live-status]').forEach(el => {
      el.classList.toggle('is-open', state.open); el.classList.toggle('is-reserve', Boolean(state.reserve)); el.classList.toggle('is-closed', !state.open && !state.reserve); el.hidden = false;
      el.innerHTML = `<i aria-hidden="true"></i><strong>${escapeHtml(state.title)}</strong><span>${escapeHtml(state.detail)}</span>`;
    });
  }
  function cartRequiresReservation() {
    if (!isOrderDay()) return true;
    return cart.some(line => productAvailability(productFromCatalog(line.slug) || {}).isReservationOnly);
  }
  function orderScheduleMessage() {
    if (config.ordersPaused) return 'Cochi pausó los pedidos por ahora. Puedes explorar el menú y volver pronto.';
    if (cart.some(line => productAvailability(productFromCatalog(line.slug) || {}).isReservationOnly)) {
      return '📅 Tu pedido incluye un plato de día especial (ej. domingo). Al continuar podrás elegir el día y la hora de tu reserva.';
    }
    return `📅 Reserva entre semana disponible: ${sentence(`Cochi entrega pedidos ${scheduleSummary()}`)} Arma tu pedido hoy y elige el día y la hora de tu reserva al continuar.`;
  }
  function updateScheduleNotice() {
    const note = $('#orderScheduleNote');
    const mustReserve = cartRequiresReservation();
    if (note) {
      note.hidden = !config.ordersPaused && !mustReserve;
      note.textContent = orderScheduleMessage();
      note.classList.toggle('is-closed', Boolean(config.ordersPaused));
      note.classList.toggle('is-reserve', !config.ordersPaused && mustReserve);
    }
    $$('[data-schedule]').forEach(el => { el.textContent = sentence(el.dataset.schedule === 'work' ? `Trabajamos ${scheduleSummary()}` : `Pedidos ${scheduleSummary()}`); });
    renderLiveStatus();
    const button = $('#startCheckout');
    if (button) {
      const needsReview = cart.some(line => line.needsReview || !productAvailability(productFromCatalog(line.slug) || {}).canOrder);
      button.disabled = Boolean(config.ordersPaused) || cart.length === 0 || needsReview;
      button.setAttribute('aria-describedby', 'orderScheduleNote');
      button.innerHTML = config.ordersPaused
        ? 'Pedidos en pausa temporal'
        : mustReserve
          ? 'Reservar mi pedido <svg class="ico" aria-hidden="true"><use href="#i-arrow"/></svg>'
          : 'Continuar con mis datos <svg class="ico" aria-hidden="true"><use href="#i-arrow"/></svg>';
    }
  }

  function businessDaysElapsed(fromDate, toDate = todayInCaracas()) {
    if (!fromDate || fromDate >= toDate) return 0;
    const start = new Date(fromDate + 'T12:00:00Z');
    const end = new Date(toDate + 'T12:00:00Z');
    let count = 0;
    const cursor = new Date(start);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    while (cursor <= end && count < 45) {
      const day = cursor.getUTCDay();
      if (day !== 0 && day !== 6) count++;
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return count;
  }
  function rateIsStale(rateObject) {
    return !rateObject?.effectiveDate || Boolean(rateObject.stale) || businessDaysElapsed(rateObject.effectiveDate) > 0;
  }
  function getConvertedPrice(usd) {
    if (!rate || !Number.isFinite(Number(rate.usdVES)) || Number(rate.usdVES) <= 0) return null;
    return Number(usd || 0) * Number(rate.usdVES);
  }
  function cartRateText() { return rate ? `Tasa ${currencyVES(rate.usdVES).replace('Bs. ', '')} · ${formatDate(rate.effectiveDate)}${rateIsStale(rate) ? ' (por verificar)' : ''}` : ''; }
  function rateLabel() {
    if (!rate) return 'La conversión a bolívares no está disponible. El equipo de Cochi confirmará el monto por WhatsApp.';
    const status = rateIsStale(rate) ? 'Tasa Cochi por verificar' : 'Tasa manual de Cochi';
    return `${status}: 1 USD = ${currencyVES(rate.usdVES)} · fecha ${formatDate(rate.effectiveDate)}.`;
  }
  function formatPriceBlock(usd) {
    let result = `<strong>${currencyUSD(usd)}</strong>`;
    const ves = getConvertedPrice(usd);
    if (ves !== null) {
      const staleClass = rateIsStale(rate) ? ' price-stale' : '';
      result += `<small class="price-ves${staleClass}">${currencyVES(ves)}${rateIsStale(rate) ? ' · tasa anterior' : ''}</small>`;
    } else {
      result += '<small>Conversión Bs. no disponible</small>';
    }
    return result;
  }
  function normalizeProduct(row) {
    return {
      id: String(row.id ?? row.slug ?? ''),
      slug: String(row.slug ?? row.id ?? ''),
      name: String(row.name ?? ''),
      category: String(row.category ?? 'Otros'),
      description: String(row.description ?? ''),
      price_usd: Number(row.price_usd ?? row.price ?? 0),
      image: String(row.image ?? ''),
      available: row.available !== false,
      availability_days: Array.isArray(row.availability_days) ? row.availability_days.map(Number) : [],
      is_visible: row.is_visible !== false,
      is_coming_soon: Boolean(row.is_coming_soon),
      featured: Boolean(row.featured),
      brand: row.brand === 'dulce' ? 'dulce' : 'cochi',
      tag: String(row.tag ?? '').slice(0, 16),
      serves: String(row.serves ?? '').slice(0, 32),
      discount_pct: Math.max(0, Math.min(90, Number(row.discount_pct || 0))),
      sort_order: Number(row.sort_order ?? 999),
      options: Array.isArray(row.options) ? row.options : []
    };
  }
  const DEFAULT_DAILY_DISCOUNT = {
    enabled: true,
    badge: '🔥 DESCUENTO POR EL DÍA DE HOY · % BF',
    title: 'Descuento por el día de hoy',
    subtitle: 'Aprovecha hoy precios especiales por tiempo limitado en nuestros platos seleccionados. El descuento se aplica directo a tu pedido.',
    percent: 15,
    slugs: ['shawarma-cesar', 'bandeja-3-carnes', 'arroz-mega-box', 'costilla-medio-kilo-sola']
  };
  function dailyDiscountConfig() {
    const raw = config.dailyDiscount && typeof config.dailyDiscount === 'object' ? config.dailyDiscount : {};
    return {
      enabled: raw.enabled !== undefined ? Boolean(raw.enabled) : DEFAULT_DAILY_DISCOUNT.enabled,
      badge: String(raw.badge || DEFAULT_DAILY_DISCOUNT.badge).trim(),
      title: String(raw.title || DEFAULT_DAILY_DISCOUNT.title).trim(),
      subtitle: String(raw.subtitle || DEFAULT_DAILY_DISCOUNT.subtitle).trim(),
      percent: Number.isFinite(Number(raw.percent)) && Number(raw.percent) > 0 ? Math.min(90, Number(raw.percent)) : DEFAULT_DAILY_DISCOUNT.percent,
      slugs: Array.isArray(raw.slugs) ? raw.slugs : DEFAULT_DAILY_DISCOUNT.slugs
    };
  }
  function dailyDiscountOnlyPct(product) {
    if (!product || product.is_coming_soon) return 0;
    const dd = dailyDiscountConfig();
    if (!dd.enabled) return 0;
    if (Number(product.discount_pct) > 0) return Math.min(90, Number(product.discount_pct));
    if (Array.isArray(dd.slugs) && dd.slugs.includes(product.slug)) return dd.percent;
    return 0;
  }
  const DEFAULT_HAPPY_HOUR = {
    enabled: true,
    badge: '🍹 HAPPY HOUR COCHI · DESCUENTO POR HORA',
    title: 'Happy Hour en Cochi',
    subtitle: 'Se activa automáticamente al llegar la hora programada. ¡Aprovecha el descuento especial durante este horario!',
    percent: 20,
    from: '17:00',
    to: '23:30',
    days: [4, 5, 6, 0],
    showTeaser: true,
    slugs: ['shawarma-mixto', 'tenders-alitas-combo', 'churrasco-pollo', 'papas-grandes']
  };
  function happyHourConfig() {
    const raw = config.happyHour && typeof config.happyHour === 'object' ? config.happyHour : {};
    return {
      enabled: raw.enabled !== undefined ? Boolean(raw.enabled) : DEFAULT_HAPPY_HOUR.enabled,
      badge: String(raw.badge || DEFAULT_HAPPY_HOUR.badge).trim(),
      title: String(raw.title || DEFAULT_HAPPY_HOUR.title).trim(),
      subtitle: String(raw.subtitle || DEFAULT_HAPPY_HOUR.subtitle).trim(),
      percent: Number.isFinite(Number(raw.percent)) && Number(raw.percent) > 0 ? Math.min(90, Number(raw.percent)) : DEFAULT_HAPPY_HOUR.percent,
      from: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(raw.from || '')) ? String(raw.from) : DEFAULT_HAPPY_HOUR.from,
      to: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(raw.to || '')) ? String(raw.to) : DEFAULT_HAPPY_HOUR.to,
      days: Array.isArray(raw.days) ? raw.days.map(Number) : DEFAULT_HAPPY_HOUR.days,
      showTeaser: raw.showTeaser !== undefined ? Boolean(raw.showTeaser) : true,
      slugs: Array.isArray(raw.slugs) ? raw.slugs : DEFAULT_HAPPY_HOUR.slugs
    };
  }
  function happyHourState() {
    const hh = happyHourConfig();
    const now = caracasNow();
    const prevDay = (now.day + 6) % 7;
    const isDay = !hh.days.length || hh.days.includes(now.day);
    const isPrevDay = !hh.days.length || hh.days.includes(prevDay);
    const fromMin = toMinutes(hh.from);
    const toMin = toMinutes(hh.to === '23:59' ? '24:00' : hh.to);
    let isActiveNow = false;
    let endsInMin = 0;
    if (hh.enabled) {
      if (fromMin < toMin) {
        isActiveNow = isDay && now.minutes >= fromMin && now.minutes < toMin;
        if (isActiveNow) endsInMin = toMin - now.minutes;
      } else {
        const inTodayLate = isDay && now.minutes >= fromMin;
        const inPrevOvernight = isPrevDay && now.minutes < toMin;
        isActiveNow = inTodayLate || inPrevOvernight;
        if (inTodayLate) endsInMin = (1440 - now.minutes) + toMin;
        else if (inPrevOvernight) endsInMin = toMin - now.minutes;
      }
    }
    const isUpcomingToday = Boolean(hh.enabled && isDay && !isActiveNow && now.minutes < fromMin);
    const startsInMin = isUpcomingToday ? (fromMin - now.minutes) : 0;
    return { ...hh, isDay, isActiveNow, isUpcomingToday, startsInMin, endsInMin };
  }
  function productHappyHourPct(product) {
    if (!product || product.is_coming_soon) return 0;
    const st = happyHourState();
    if (!st.isActiveNow) return 0;
    return Array.isArray(st.slugs) && st.slugs.includes(product.slug) ? st.percent : 0;
  }
  function productDiscountKind(product) {
    const hhPct = productHappyHourPct(product);
    const ddPct = dailyDiscountOnlyPct(product);
    if (hhPct > 0 && hhPct >= ddPct) return 'happy-hour';
    if (ddPct > 0) return 'daily';
    return '';
  }
  function productDailyDiscountPct(product) {
    return Math.max(dailyDiscountOnlyPct(product), productHappyHourPct(product));
  }
  function effectiveProductPrice(product) {
    const base = Number(product?.price_usd || 0);
    const pct = productDailyDiscountPct(product);
    return pct > 0 ? Math.round(base * (100 - pct)) / 100 : base;
  }
  function productDailySaving(product) {
    return Math.max(0, Math.round((Number(product?.price_usd || 0) - effectiveProductPrice(product)) * 100) / 100);
  }
  const DEFAULT_SERVES = {
    'costilla-medio-kilo-sola': '2 personas', 'costilla-kilo-sola': '3–4 personas',
    'bandeja-3-carnes': '2–3 personas', 'bandeja-costilla-lomito': '2 personas', 'bandeja-costilla-pollo': '2 personas',
    'arroz-mega-box': '2 personas', 'arroz-especial-alitas': '1–2 personas', 'arroz-especial-costillas': '1–2 personas',
    'pollo-medio': '2 personas', 'pollo-entero': '3–4 personas',
    'ensalada-cesar': '1–2 personas', 'ensalada-cesar-pollo': '1–2 personas', 'papas-grandes': '2 personas',
    'refresco-litro': '2–3 personas', 'refresco-dos-litros': '4–5 personas'
  };
  function productServes(product) {
    if (!product) return '1 persona';
    if (product.serves && String(product.serves).trim()) return String(product.serves).trim();
    if (DEFAULT_SERVES[product.slug]) return DEFAULT_SERVES[product.slug];
    if (/kilo|entero/i.test(product.name)) return '3–4 personas';
    if (/mega|medio|bandeja/i.test(product.name)) return '2 personas';
    return '1 persona';
  }
  function productServesRange(product) {
    const label = productServes(product);
    const nums = (label.match(/\d+/g) || []).map(Number).filter(n => n > 0);
    if (!nums.length) return [1, 1];
    return [nums[0], nums[nums.length - 1]];
  }
  function cartDinersSummary() {
    let minTotal = 0, maxTotal = 0;
    cart.forEach(line => {
      const p = productFromCatalog(line.slug);
      if (!p) return;
      const cat = normalizeText(p.category);
      if (/bebida|postre|dulce/.test(cat) || p.brand === 'dulce') return;
      const isSide = /adicional/.test(cat) || /papas-pequenas/.test(p.slug);
      const [lo, hi] = productServesRange(p);
      const factor = isSide ? 0.35 : 1;
      minTotal += lo * line.quantity * factor;
      maxTotal += hi * line.quantity * factor;
    });
    const lo = Math.max(1, Math.round(minTotal || 1));
    const hi = Math.max(lo, Math.round(maxTotal || lo));
    return lo === hi ? `${lo} ${lo === 1 ? 'persona' : 'personas'}` : `${lo} a ${hi} personas`;
  }
  function productFromCatalog(slug) {
    return products.find(product => product.slug === slug || product.id === slug);
  }
  function productAvailability(product) {
    if (product.is_coming_soon) return { canOrder: false, type: 'soon', label: 'PRÓXIMAMENTE', reason: 'Todavía no está disponible para comprar.' };
    if (product.available === false) return { canOrder: false, type: 'out', label: 'AGOTADO', reason: 'Este producto está agotado temporalmente.' };
    if (Array.isArray(product.availability_days) && product.availability_days.length) {
      const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Caracas', weekday: 'short' }).format(new Date());
      const day = ({ Sun:0, Mon:1, Tue:2, Wed:3, Thu:4, Fri:5, Sat:6 })[weekday];
      if (!product.availability_days.includes(day)) {
        const names = product.availability_days.map(d => ({ 0: 'domingo', 1: 'lunes', 2: 'martes', 3: 'miércoles', 4: 'jueves', 5: 'viernes', 6: 'sábado' }[d])).filter(Boolean);
        return { canOrder: true, isReservationOnly: true, type: 'day', label: `RESERVA · ${names.join(' / ').toUpperCase()}`, reason: `Disponible para reservar para el ${names.join(' / ')}.` };
      }
    }
    return { canOrder: true, type: 'available', label: '', reason: '' };
  }
  function defaultGraphic(product, large = false) {
    const dulce = product.brand === 'dulce';
    const red = ['Costillas a la BBQ', 'Tenders y alitas'].includes(product.category);
    const cls = dulce ? ' product-card__graphic--dulce' : red ? ' product-card__graphic--red' : '';
    const fallbackIso = red ? '/assets/brand/cochi-isotipo-cream.png' : '/assets/brand/cochi-isotipo-red.png';
    const icon = dulce ? '/assets/brand/dulce-isotipo-chocolate.png' : activeThemeIsotipo(fallbackIso);
    const wm = !large && product.category ? `<span class="product-card__watermark" aria-hidden="true">${escapeHtml(product.category)}</span>` : '';
    return `<div class="product-card__graphic${cls}"><img src="${icon}" alt="" ${large ? 'width="140" height="150"' : 'width="66" height="72"'}>${wm}</div>`;
  }
  function imageBlock(product, klass = '') {
    const safe = safeAssetPath(product.image);
    if (safe) {
      return `<div class="${klass}"><img src="${escapeHtml(safe)}" alt="${escapeHtml(`Fotografía de referencia de ${product.name}, tomada de los recursos promocionales de Cochi`)}" loading="lazy" decoding="async" width="720" height="540"></div>`;
    }
    return `<div class="${klass}">${defaultGraphic(product, true)}</div>`;
  }
  function productPriceMarkup(product, includeUSD = true) {
    const price = effectiveProductPrice(product);
    const pct = productDailyDiscountPct(product);
    const ves = getConvertedPrice(price);
    let html = `<div class="product-price">${pct > 0 ? `<small class="price-old">Antes <s>${currencyUSD(product.price_usd)}</s></small>` : ''}<strong>${currencyUSD(price)}</strong>`;
    // El aviso de tasa por verificar se muestra una sola vez arriba del menú, no en cada plato.
    if (ves !== null) html += `<small class="price-ves">${currencyVES(ves)}</small>`;
    html += '</div>';
    return html;
  }
  function renderDailyDiscount() {
    const section = $('#descuento-hoy'), grid = $('#dailyDiscountGrid');
    if (!section || !grid) return;
    const dd = dailyDiscountConfig();
    const dealProducts = dd.enabled ? products.filter(p => p.is_visible && !p.is_coming_soon && dailyDiscountOnlyPct(p) > 0) : [];
    section.hidden = !dealProducts.length;
    $$('[data-daily-discount-nav]').forEach(el => { el.hidden = !dealProducts.length; });
    if (!dealProducts.length) { grid.innerHTML = ''; return; }
    const badgeEl = $('#dailyDiscountBadge'), titleEl = $('#dailyDiscountTitle'), subEl = $('#dailyDiscountSubtitle'), timerEl = $('#dailyDiscountCountdown');
    if (badgeEl) badgeEl.textContent = dd.badge;
    if (titleEl) {
      const words = dd.title.split(/\s+/);
      titleEl.innerHTML = words.length > 2 ? `${escapeHtml(words.slice(0, -2).join(' '))} <em>${escapeHtml(words.slice(-2).join(' '))}.</em>` : `${escapeHtml(dd.title)}`;
    }
    if (subEl) subEl.textContent = dd.subtitle;
    if (timerEl) {
      const now = caracasNow();
      const leftMin = Math.max(15, 24 * 60 - now.minutes);
      const hrs = Math.floor(leftMin / 60), mins = leftMin % 60;
      timerEl.textContent = `⏳ Termina hoy en ${hrs} h ${mins} min`;
    }
    grid.innerHTML = dealProducts.map(product => {
      const pct = productDailyDiscountPct(product);
      const price = effectiveProductPrice(product);
      const saving = productDailySaving(product);
      const ves = getConvertedPrice(price);
      const serves = productServes(product);
      const [, maxP] = productServesRange(product);
      const photo = safeAssetPath(product.image);
      const media = photo
        ? `<img src="${escapeHtml(photo)}" alt="${escapeHtml(product.name)}" width="520" height="360" loading="lazy">`
        : defaultGraphic(product);
      return `<article class="deal-card" data-product-card="${escapeHtml(product.slug)}">
        <div class="deal-card__media">${media}
          <span class="deal-card__ribbon">🔥 HOY -${pct}%</span>
          <span class="deal-card__save">Ahorras ${currencyUSD(saving)}</span>
        </div>
        <div class="deal-card__body">
          <div class="deal-card__meta"><span>${escapeHtml(product.category)}</span><span>${maxP >= 2 ? '👥' : '👤'} ${escapeHtml(serves)}</span></div>
          <h3><button type="button" class="product-card__open" data-product-slug="${escapeHtml(product.slug)}">${escapeHtml(product.name)}</button></h3>
          <p>${escapeHtml(product.description)}</p>
          <div class="deal-card__foot">
            <div class="deal-card__prices">
              <span class="deal-card__old">Antes <s>${currencyUSD(product.price_usd)}</s></span>
              <strong class="deal-card__now">Hoy ${currencyUSD(price)}</strong>
              ${ves !== null ? `<small class="deal-card__ves">${currencyVES(ves)}</small>` : ''}
            </div>
            <div class="product-card__action" data-card-action="${escapeHtml(product.slug)}">${cardActionMarkup(product)}</div>
          </div>
        </div>
      </article>`;
    }).join('');
  }
  let lastHappyHourActive = null;
  function renderHappyHour() {
    const section = $('#happy-hour'), grid = $('#happyHourGrid'), box = $('#happyHourBox');
    if (!section || !grid) return;
    const st = happyHourState();
    const hhProducts = st.enabled ? products.filter(p => p.is_visible && !p.is_coming_soon && Array.isArray(st.slugs) && st.slugs.includes(p.slug)) : [];
    const shouldShow = hhProducts.length > 0 && (st.isActiveNow || (st.showTeaser && st.isUpcomingToday));
    section.hidden = !shouldShow;
    $$('[data-happy-hour-nav]').forEach(el => { el.hidden = !shouldShow; });
    if (!shouldShow) { grid.innerHTML = ''; return; }
    if (box) box.classList.toggle('is-upcoming', !st.isActiveNow);
    const badgeEl = $('#happyHourBadge'), titleEl = $('#happyHourTitle'), subEl = $('#happyHourSubtitle'), timerEl = $('#happyHourTimer');
    if (badgeEl) badgeEl.textContent = st.badge;
    if (titleEl) {
      const words = st.title.split(/\s+/);
      titleEl.innerHTML = words.length > 1 ? `${escapeHtml(words.slice(0, -1).join(' '))} <em>${escapeHtml(words[words.length - 1])}.</em>` : `${escapeHtml(st.title)}`;
    }
    if (subEl) {
      subEl.textContent = st.isActiveNow
        ? `${st.subtitle} (Horario activo: ${fmtHour(st.from)} a ${fmtHour(st.to)}).`
        : `Programado para hoy de ${fmtHour(st.from)} a ${fmtHour(st.to)}. Apenas llegue la hora, el -${st.percent}% se activará automáticamente.`;
    }
    if (timerEl) {
      if (st.isActiveNow) {
        const hrs = Math.floor(st.endsInMin / 60), mins = st.endsInMin % 60;
        timerEl.textContent = `⚡ ACTIVO AHORA · Termina a las ${fmtHour(st.to)} (${hrs ? `${hrs} h ` : ''}${mins} min)`;
      } else {
        const hrs = Math.floor(st.startsInMin / 60), mins = st.startsInMin % 60;
        timerEl.textContent = `⏰ Se activa solo a las ${fmtHour(st.from)} (en ${hrs ? `${hrs} h ` : ''}${mins} min)`;
      }
    }
    grid.innerHTML = hhProducts.map(product => {
      const pct = st.percent;
      const hhPrice = Math.round(Number(product.price_usd || 0) * (100 - pct)) / 100;
      const saving = Math.max(0, Math.round((Number(product.price_usd || 0) - hhPrice) * 100) / 100);
      const ves = getConvertedPrice(hhPrice);
      const serves = productServes(product);
      const [, maxP] = productServesRange(product);
      const photo = safeAssetPath(product.image);
      const media = photo
        ? `<img src="${escapeHtml(photo)}" alt="${escapeHtml(product.name)}" width="520" height="360" loading="lazy">`
        : defaultGraphic(product);
      return `<article class="deal-card deal-card--happy${st.isActiveNow ? '' : ' is-teaser'}" data-product-card="${escapeHtml(product.slug)}">
        <div class="deal-card__media">${media}
          <span class="deal-card__ribbon deal-card__ribbon--happy">🍹 HAPPY HOUR -${pct}%</span>
          <span class="deal-card__save">${st.isActiveNow ? `Ahorras ${currencyUSD(saving)}` : `Desde las ${fmtHour(st.from)}`}</span>
        </div>
        <div class="deal-card__body">
          <div class="deal-card__meta"><span>${escapeHtml(product.category)}</span><span>${maxP >= 2 ? '👥' : '👤'} ${escapeHtml(serves)}</span></div>
          <h3><button type="button" class="product-card__open" data-product-slug="${escapeHtml(product.slug)}">${escapeHtml(product.name)}</button></h3>
          <p>${escapeHtml(product.description)}</p>
          <div class="deal-card__foot">
            <div class="deal-card__prices">
              <span class="deal-card__old">Normal <s>${currencyUSD(product.price_usd)}</s></span>
              <strong class="deal-card__now">${st.isActiveNow ? `Ahora ${currencyUSD(hhPrice)}` : `Happy Hour ${currencyUSD(hhPrice)}`}</strong>
              ${ves !== null ? `<small class="deal-card__ves">${currencyVES(ves)}</small>` : ''}
            </div>
            <div class="product-card__action" data-card-action="${escapeHtml(product.slug)}">${cardActionMarkup(product)}</div>
          </div>
        </div>
      </article>`;
    }).join('');
  }
  function renderFeatured() {
    const target = $('#featuredGrid');
    if (!target) return;
    const featured = products.filter(p => p.is_visible && p.brand === 'cochi' && p.featured && !p.is_coming_soon).sort((a,b) => a.sort_order - b.sort_order).slice(0,3);
    if (!featured.length) {
      target.innerHTML = '<p class="section-heading__aside">Los favoritos se están preparando.</p>';
      return;
    }
    target.innerHTML = featured.map((product, index) => {
      const availability = productAvailability(product);
      const image = safeAssetPath(product.image);
      const picture = image
        ? `<div class="featured-card__image"><img src="${escapeHtml(image)}" alt="${escapeHtml(`Fotografía promocional de ${product.name}`)}" loading="lazy" width="760" height="650"></div>`
        : `<div class="featured-card__placeholder">${defaultGraphic(product, true)}</div>`;
      const light = !image && index === 0 ? ' featured-card--light' : '';
      const dark = !image && index !== 0 ? ' featured-card--dark' : '';
      return `<article class="featured-card${light}${dark}">${picture}<div class="featured-card__top"><span class="featured-card__tag">${product.tag ? escapeHtml(product.tag.toUpperCase()) : index === 0 ? 'UN CLÁSICO' : index === 1 ? 'PARA ANTOJARSE' : 'DE LA CASA'}</span><span class="featured-card__number">0${index + 1}</span></div><div class="featured-card__copy"><p>${escapeHtml(product.category.toUpperCase())}</p><h3>${escapeHtml(product.name)}</h3><div class="featured-card__bottom"><span class="featured-card__price">${currencyUSD(product.price_usd)}</span><button type="button" class="round-add" data-product-slug="${escapeHtml(product.slug)}" ${availability.canOrder ? '' : 'disabled'} aria-label="Elegir ${escapeHtml(product.name)}">+</button></div></div></article>`;
    }).join('');
    prepReveal($$('.featured-card', target));
  }
  function getMenuProducts() {
    return products.filter(p => p.is_visible && p.brand !== 'dulce' && !p.is_coming_soon).sort((a,b) => a.sort_order - b.sort_order);
  }
  const QUICK_FILTER_LABELS = { 'descuento-hoy': '🏷️ Descuento de hoy', 'happy-hour': '🍹 Happy Hour', favoritos: '🔥 Favoritos', individual: '👤 1 persona', compartir: '👥 2+ personas', promo: '🍟 Con promo', economicos: '💸 Hasta $8', dulce: '🍫 Postres' };
  function matchesQuickFilter(product, qf = activeQuickFilter) {
    if (!qf) return true;
    if (qf === 'descuento-hoy') return dailyDiscountOnlyPct(product) > 0;
    if (qf === 'happy-hour') return productHappyHourPct(product) > 0 || (happyHourState().enabled && (happyHourState().slugs || []).includes(product.slug));
    if (qf === 'favoritos') return Boolean(product.featured);
    if (qf === 'promo') return Boolean(ruleForProduct(product)) || productDailyDiscountPct(product) > 0;
    if (qf === 'individual') return productServesRange(product)[1] === 1;
    if (qf === 'compartir') return productServesRange(product)[1] >= 2;
    if (qf === 'economicos') return effectiveProductPrice(product) > 0 && effectiveProductPrice(product) <= 8;
    if (qf === 'dulce') return product.brand === 'dulce' || /postre|dulce/i.test(product.category);
    return true;
  }
  function updateQuickFilterButtons() {
    const bar = $('#quickFilters');
    if (bar) $$('.qf-chip', bar).forEach(btn => {
      const on = btn.dataset.qf === activeQuickFilter;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', String(on));
    });
    const clearBtn = $('#menuSearchClear');
    if (clearBtn) clearBtn.hidden = !activeSearch;
  }
  function renderCategories() {
    const target = $('#categoryList');
    if (!target) return;
    const allProducts = getMenuProducts();
    const cats = [...new Set(allProducts.map(p => p.category))];
    if (activeCategory !== 'Todo' && !cats.includes(activeCategory)) activeCategory = 'Todo';
    const buttons = [{ name: 'Todo', count: allProducts.length }, ...cats.map(name => ({ name, count: allProducts.filter(p => p.category === name).length }))];
    const prevLeft = target.scrollLeft;
    target.innerHTML = buttons.map(item => `<button type="button" class="category-chip${activeCategory === item.name ? ' is-active' : ''}" data-category="${escapeHtml(item.name)}" aria-pressed="${activeCategory === item.name ? 'true' : 'false'}">${escapeHtml(item.name)} <span class="category-chip__count">${item.count}</span></button>`).join('');
    target.scrollLeft = prevLeft;
  }
  // Marca la categoría visible sin volver a dibujar el menú (barra fija + seguimiento del scroll).
  function setActiveChip(name) {
    activeCategory = name;
    const list = $('#categoryList'); if (!list) return;
    $$('.category-chip', list).forEach(chip => { const on = chip.dataset.category === name; chip.classList.toggle('is-active', on); chip.setAttribute('aria-pressed', String(on)); });
    const chip = $('.category-chip.is-active', list);
    if (chip) list.scrollTo({ left: Math.max(0, chip.offsetLeft - (list.clientWidth - chip.offsetWidth) / 2), behavior: reducedMotion ? 'auto' : 'smooth' });
  }
  let spyPausedUntil = 0;
  const stickyOffset = () => ($('#top')?.offsetHeight || 70) + ($('.menu-controls')?.offsetHeight || 0) + 10;
  function goToCategory(name) {
    if (activeSearch || activeQuickFilter) { activeSearch = ''; activeQuickFilter = ''; const input = $('#menuSearch'); if (input) input.value = ''; updateQuickFilterButtons(); renderProducts(); }
    const target = name === 'Todo' ? $('#menu') : document.getElementById(`cat-${slugOf(name)}`);
    setActiveChip(name);
    if (!target) return;
    spyPausedUntil = Date.now() + 1100;
    const top = name === 'Todo' ? target.getBoundingClientRect().top + window.scrollY - ($('#top')?.offsetHeight || 70) : target.getBoundingClientRect().top + window.scrollY - stickyOffset();
    window.scrollTo({ top: Math.max(0, top), behavior: reducedMotion ? 'auto' : 'smooth' });
  }
  function spyCategory() {
    if (Date.now() < spyPausedUntil || activeSearch || activeQuickFilter) return;
    const groups = $$('.menu-group'); if (!groups.length) return;
    const line = stickyOffset() + 30;
    let current = 'Todo';
    groups.forEach(group => { if (group.getBoundingClientRect().top <= line) current = group.dataset.menuGroup; });
    if (current !== activeCategory) setActiveChip(current);
  }
  // Un toque y listo: los platos sin opciones (ni promo asociada) se añaden directo desde el menú.
  const quickAddable = product => Boolean(product) && !(product.options || []).length && !ruleForProduct(product);
  const plainKey = slug => lineKey(slug, [], '');
  const cardQuantity = slug => cart.filter(line => line.slug === slug && !line.promo && !line.selections.length && !line.note).reduce((sum, line) => sum + line.quantity, 0);
  const totalProductInCart = slug => cart.filter(line => line.slug === slug && !line.promo).reduce((sum, line) => sum + line.quantity, 0);
  function cardActionMarkup(product) {
    if (product.is_coming_soon) return '';
    const state = productAvailability(product), name = escapeHtml(product.name), slug = escapeHtml(product.slug);
    if (!state.canOrder) return `<button type="button" class="product-card__add" disabled aria-label="${escapeHtml(state.reason)}">${state.type === 'day' ? 'No disponible hoy' : 'Agotado'}</button>`;
    const quick = quickAddable(product), qty = quick ? cardQuantity(product.slug) : 0;
    if (qty > 0) return `<div class="card-stepper" role="group" aria-label="Cantidad de ${name} en tu pedido"><button type="button" data-card-qty="-1" data-slug="${slug}" aria-label="Quitar un ${name}">−</button><output aria-live="polite">${qty}</output><button type="button" data-card-qty="1" data-slug="${slug}" aria-label="Añadir otro ${name}">+</button></div>`;
    if (quick) return `<button type="button" class="product-card__add" data-quick-add="${slug}" aria-label="Añadir ${name} al pedido">Añadir <span aria-hidden="true">+</span></button>`;
    const inCartCount = totalProductInCart(product.slug);
    return inCartCount > 0
      ? `<button type="button" class="product-card__add product-card__add--in-cart" data-product-slug="${slug}" aria-label="Elegir opciones de ${name} (${inCartCount} en tu pedido)"><b class="product-card__qty-pill">${inCartCount}</b> Elegir <span aria-hidden="true">+</span></button>`
      : `<button type="button" class="product-card__add" data-product-slug="${slug}" aria-label="Elegir opciones de ${name}">Elegir <span aria-hidden="true">+</span></button>`;
  }
  function refreshCardActions() {
    const active = document.activeElement;
    const focusKey = active?.dataset?.cardQty ? `[data-card-qty="${active.dataset.cardQty}"][data-slug="${CSS.escape(active.dataset.slug)}"]` : active?.dataset?.quickAdd ? `[data-card-qty="1"][data-slug="${CSS.escape(active.dataset.quickAdd)}"]` : '';
    $$('[data-card-action]').forEach(box => { const product = productFromCatalog(box.dataset.cardAction); if (product) box.innerHTML = cardActionMarkup(product); });
    $$('[data-product-card]').forEach(card => card.classList.toggle('is-in-cart', cart.some(line => line.slug === card.dataset.productCard)));
    if (focusKey && active && !document.contains(active)) { const next = $(focusKey) || $(`[data-quick-add="${CSS.escape(active.dataset.slug || active.dataset.quickAdd || '')}"]`); next?.focus({ preventScroll: true }); }
  }
  function badgesMarkup(product, state) {
    const pct = productDailyDiscountPct(product);
    const kind = productDiscountKind(product);
    const dealBadge = pct > 0 ? `<span class="product-badge product-badge--deal">${kind === 'happy-hour' ? `🍹 HAPPY HOUR -${pct}%` : `🔥 HOY -${pct}%`}</span>` : '';
    const status = state.label ? `<span class="product-badge ${state.type === 'out' ? 'product-badge--out' : state.type === 'soon' ? 'product-badge--soon' : 'product-badge--sunday'}">${escapeHtml(state.label)}</span>` : '';
    return `<div class="product-card__badges">${dealBadge || tagBadge(product)}${product.featured ? '<span class="product-badge">FAVORITO</span>' : '<span></span>'}${status}</div>`;
  }
  function productMetaPills(product) {
    if (product.is_coming_soon) return '';
    const pills = [];
    const serves = productServes(product);
    const [, maxP] = productServesRange(product);
    pills.push(`<span class="product-card__pill product-card__pill--serves" title="Rendimiento aproximado del platillo">${maxP >= 2 ? '👥' : '👤'} Comen: ${escapeHtml(serves)}</span>`);
    const dealPct = productDailyDiscountPct(product);
    const kind = productDiscountKind(product);
    if (dealPct > 0) {
      pills.push(`<span class="product-card__pill product-card__pill--deal">${kind === 'happy-hour' ? '🍹 Happy Hour' : '🔥 Descuento de hoy'} · Ahorras ${currencyUSD(productDailySaving(product))}</span>`);
    }
    const promo = ruleForProduct(product);
    const promoProd = promo ? productFromCatalog(promo.add_slug) : null;
    if (promo && promoProd && productAvailability(promoProd).canOrder) {
      pills.push(`<span class="product-card__pill product-card__pill--promo">+ ${escapeHtml(promoProd.name)} por ${currencyUSD(promoPrice(promo))}</span>`);
    }
    if ((product.options || []).length > 0) {
      pills.push('<span class="product-card__pill">A tu gusto</span>');
    }
    return pills.length ? `<div class="product-card__pills">${pills.join('')}</div>` : '';
  }
  function renderProductCard(product) {
    const state = productAvailability(product);
    const photo = safeAssetPath(product.image);
    const visual = `<div class="product-card__visual${photo ? '' : ' product-card__visual--empty'}">${photo ? `<img src="${escapeHtml(photo)}" alt="${escapeHtml(`Fotografía promocional de ${product.name}`)}" loading="lazy" decoding="async" width="600" height="420">` : defaultGraphic(product)}${badgesMarkup(product, state)}</div>`;
    const coming = product.is_coming_soon;
    return `<article class="product-card${product.brand === 'dulce' ? ' product-card--dulce' : ''}${!state.canOrder && !coming ? ' product-card--unavailable' : ''}${photo ? ' has-photo' : ''}" data-product-card="${escapeHtml(product.slug)}">
      ${visual}<div class="product-card__content"><p class="product-card__category">${escapeHtml(product.category)}</p><h3 class="product-card__title"><button type="button" class="product-card__open" data-product-slug="${escapeHtml(product.slug)}" ${state.canOrder ? '' : 'aria-disabled="true"'}>${escapeHtml(product.name)}</button></h3><p class="product-card__desc">${escapeHtml(product.description)}</p>${productMetaPills(product)}<div class="product-card__bottom">${coming ? '<div class="product-price"><strong>Muy pronto</strong><small>Estamos preparando algo</small></div>' : productPriceMarkup(product)}<div class="product-card__action" data-card-action="${escapeHtml(product.slug)}">${cardActionMarkup(product)}</div></div></div></article>`;
  }
  function renderRepeat() {
    const last = store.get(LAST_ORDER_KEY);
    const lines = Array.isArray(last?.lines) ? last.lines.filter(line => productFromCatalog(line.slug)) : [];
    const html = !lines.length || cart.length ? '' : (() => {
      const names = lines.slice(0, 3).map(line => `${line.quantity}× ${productFromCatalog(line.slug).name}`).join(', ') + (lines.length > 3 ? '…' : '');
      const when = last.at ? new Intl.DateTimeFormat('es-VE', { day: 'numeric', month: 'long', timeZone: 'America/Caracas' }).format(new Date(last.at)) : '';
      return `<div class="repeat-card"><span class="repeat-card__icon" aria-hidden="true"><img src="${escapeHtml(activeThemeIsotipo('/assets/brand/cochi-isotipo-cream.png'))}" alt="" width="34" height="36"></span><div class="repeat-card__copy"><strong>¿Lo de siempre?</strong><span>Tu último pedido${when ? ` (${escapeHtml(when)})` : ''}: ${escapeHtml(names)}</span></div><button type="button" class="button button--cream repeat-card__btn" data-repeat-order>Repetir pedido</button></div>`;
    })();
    $$('[data-repeat-slot]').forEach(slot => { slot.innerHTML = html; slot.hidden = !html; });
  }
  function repeatLastOrder() {
    const last = store.get(LAST_ORDER_KEY);
    const lines = hydrateCart(last?.lines || []);
    const usable = lines.filter(line => !line.needsReview && productAvailability(productFromCatalog(line.slug) || {}).canOrder);
    if (!usable.length) { showToast('Los productos de tu último pedido no están disponibles hoy.', false); return; }
    usable.forEach(line => { const same = cart.find(item => item.key === line.key); if (same) same.quantity = Math.min(99, same.quantity + line.quantity); else cart.push(line); });
    saveCart(); renderCart(); haptic(); openCart();
    const skipped = lines.length - usable.length;
    showToast(skipped ? `Listo. ${skipped} producto(s) no están disponibles hoy y no se añadieron.` : 'Tu pedido de siempre ya está en el carrito.', !skipped);
  }
  function renderProducts() {
    const target = $('#productGrid');
    if (!target) return;
    renderCategories();
    updateQuickFilterButtons();
    const all = getMenuProducts();
    $('#menuStatus').textContent = rate ? (rateIsStale(rate) ? `${rateLabel()} Los montos en Bs. son una referencia.` : rateLabel()) : 'Los precios base están en USD. La conversión a bolívares no está disponible temporalmente.';
    $('#menuStatus').classList.toggle('is-warning', Boolean(rate && rateIsStale(rate)));
    const empty = `<div class="empty-filter"><strong>No encontramos ese antojo.</strong><p>Prueba con otra palabra o vuelve a ver todas las categorías.</p><button type="button" class="button button--cream" data-category="Todo">Ver todo el menú</button></div>`;
    if (activeSearch || activeQuickFilter) {
      const q = normalizeText(activeSearch);
      const list = all.filter(p => matchesQuickFilter(p) && (!q || normalizeText(`${p.name} ${p.description} ${p.category} ${p.tag}`).includes(q)));
      const filterDesc = [activeQuickFilter ? QUICK_FILTER_LABELS[activeQuickFilter] : '', activeSearch ? `“${escapeHtml(activeSearch)}”` : ''].filter(Boolean).join(' + ');
      target.classList.remove('is-grouped');
      target.innerHTML = list.length ? `<div class="menu-results-bar"><p class="menu-results" role="status">${list.length} ${list.length === 1 ? 'opción' : 'opciones'} para ${filterDesc}</p><button type="button" class="menu-results__reset" data-category="Todo">Ver todo el menú ×</button></div><div class="product-grid">${list.map(renderProductCard).join('')}</div>` : empty;
    } else {
      const cats = [...new Set(all.map(p => p.category))];
      target.classList.add('is-grouped');
      target.innerHTML = all.length ? cats.map(cat => {
        const items = all.filter(p => p.category === cat), id = `cat-${slugOf(cat)}`;
        return `<section class="menu-group" id="${id}" data-menu-group="${escapeHtml(cat)}" aria-labelledby="${id}-title"><header class="menu-group__head"><h3 id="${id}-title">${escapeHtml(cat)}</h3><span>${items.length} ${items.length === 1 ? 'opción' : 'opciones'}</span></header><div class="product-grid">${items.map(renderProductCard).join('')}</div></section>`;
      }).join('') : empty;
    }
    refreshCardActions();
    prepReveal($$('.product-card', target));
  }
  function renderDulceFeatured() {
    const target = $('#dulceFeatured');
    if (!target) return;
    const dulceItems = products
      .filter(p => p.is_visible && p.brand === 'dulce' && (!p.is_coming_soon || p.price_usd > 0))
      .sort((a, b) => a.sort_order - b.sort_order);
    if (!dulceItems.length) {
      target.hidden = true;
      return;
    }
    target.hidden = false;
    target.innerHTML = dulceItems.map((product, idx) => {
      const photo = safeAssetPath(product.image);
      const badge = product.tag ? escapeHtml(product.tag.toUpperCase()) : idx === 0 ? 'EL CLÁSICO DULCE' : 'PURO CHOCOLATE';
      const serves = productServes(product);
      const [, maxP] = productServesRange(product);
      const ves = getConvertedPrice(product.price_usd);
      const thumb = photo
        ? `<div class="dulce-product__thumb dulce-product__thumb--photo"><img src="${escapeHtml(photo)}" alt="${escapeHtml(product.name)}" width="76" height="76" loading="lazy"></div>`
        : `<div class="dulce-product__thumb"><img src="/assets/brand/dulce-isotipo-chocolate.png" alt="" width="58" height="62"></div>`;
      return `<article class="dulce-product" data-product-card="${escapeHtml(product.slug)}">${thumb}<div class="dulce-product__text"><span>${badge} · <i>${maxP >= 2 ? '👥' : '👤'} ${escapeHtml(serves)}</i></span><strong><button type="button" class="product-card__open" data-product-slug="${escapeHtml(product.slug)}">${escapeHtml(product.name)}</button></strong><small>${escapeHtml(product.description)}</small><div class="dulce-product__bottom"><b>${currencyUSD(product.price_usd)}${ves !== null ? ` <em>· ${currencyVES(ves)}</em>` : ''}</b><div class="product-card__action" data-card-action="${escapeHtml(product.slug)}">${cardActionMarkup(product)}</div></div></div></article>`;
    }).join('');
  }

  function lineKey(slug, selections, note) {
    const selected = (selections || []).map(s => `${s.groupId}:${s.choiceId}:${s.quantity || 1}`).sort().join('|');
    return `${slug}::${selected}::${String(note || '').trim().toLocaleLowerCase('es')}`;
  }
  function getSelectedCurrentOptions(product, selectedOptions) {
    const result = [];
    let needsReview = false;
    const saved = Array.isArray(selectedOptions) ? selectedOptions : [];
    (product.options || []).forEach(group => {
      const groupSaved = saved.filter(item => item.groupId === group.id);
      groupSaved.forEach(item => {
        const choice = (group.choices || []).find(c => c.id === item.choiceId);
        if (!choice) { needsReview = true; return; }
        result.push({
          groupId: group.id, groupName: group.name,
          choiceId: choice.id, choiceLabel: choice.label,
          price_usd: Number(choice.price_usd || 0), quantity: group.type === 'multiple' ? Math.max(1, Number(item.quantity || 1)) : 1
        });
      });
      if (group.required && result.filter(s => s.groupId === group.id).length < Math.max(1, Number(group.min || 1))) needsReview = true;
    });
    return { selections: result, needsReview };
  }
  function hydrateCart(saved) {
    const result = [];
    if (!Array.isArray(saved)) return result;
    saved.forEach(item => {
      const product = productFromCatalog(item.slug);
      if (!product || product.is_coming_soon) return;
      const normalized = getSelectedCurrentOptions(product, item.selections);
      const note = String(item.note || '').slice(0, 400);
      const line = { slug: product.slug, quantity: Math.max(1, Math.min(99, Number(item.quantity || 1))), selections: normalized.selections, note, needsReview: normalized.needsReview };
      line.key = lineKey(line.slug, line.selections, line.note);
      if (item.promo && upsellRule(item.promo)) { line.promo = String(item.promo); line.key += `::promo:${line.promo}`; }
      const existing = result.find(c => c.key === line.key);
      if (existing) existing.quantity = Math.min(99, existing.quantity + line.quantity); else result.push(line);
    });
    return result;
  }
  function saveCart() {
    try { localStorage.setItem(CART_KEY, JSON.stringify(cart.map(({ slug, quantity, selections, note, promo }) => ({ slug, quantity, selections, note, promo })))); } catch { /* el carrito sigue funcionando en memoria */ }
  }
  function loadCart() {
    try { cart = hydrateCart(JSON.parse(localStorage.getItem(CART_KEY) || '[]')); }
    catch { cart = []; }
    saveCart();
  }
  function choiceCurrent(product, selection) {
    const group = (product.options || []).find(g => g.id === selection.groupId);
    return group?.choices?.find(c => c.id === selection.choiceId);
  }
  function lineUnitPrice(line) {
    if (line.promo) { const rule = upsellRule(line.promo); if (rule) return promoPrice(rule); }
    const product = productFromCatalog(line.slug);
    if (!product) return 0;
    let total = effectiveProductPrice(product);
    (line.selections || []).forEach(sel => {
      const choice = choiceCurrent(product, sel);
      if (choice) total += Number(choice.price_usd || 0) * (Number(sel.quantity || 1));
    });
    return total;
  }
  function cartProductTotal() {
    return cart.reduce((sum, line) => sum + lineUnitPrice(line) * line.quantity, 0);
  }
  function couponDiscount() {
    if (!coupon) return 0;
    const sub = cartProductTotal();
    return Math.round(Math.min(sub, coupon.type === 'percent' ? sub * coupon.value / 100 : coupon.value) * 100) / 100;
  }
  function couponLabel() { return coupon ? (coupon.type === 'percent' ? `${coupon.value}% de descuento` : `${currencyUSD(coupon.value)} de descuento`) : ''; }
  async function couponCall(path, extra = {}) {
    let response;
    try {
      response = await fetch(`/api/coupon/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: coupon?.code || $('#couponCode').value, phone: String(new FormData($('#checkoutForm')).get('customerPhone') || ''), subtotal: cartProductTotal(), ...extra }) });
    } catch { throw new Error('No se pudo validar el cupón. Revisa tu conexión e inténtalo otra vez.'); }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || 'No se pudo validar el cupón.');
    return body.coupon;
  }
  async function applyCoupon() {
    const input = $('#couponCode'), msg = $('#couponMsg');
    if (!input.value.trim()) { msg.textContent = 'Escribe tu código de cupón.'; return; }
    msg.textContent = 'Revisando cupón...';
    try { coupon = await couponCall('check', { code: input.value }); input.value = coupon.code; msg.textContent = `Cupón aplicado: ${couponLabel()} en productos.`; }
    catch (error) { coupon = null; msg.textContent = error.message; }
    renderCheckoutSummary();
  }
  function cartFee(mode = getSelectedMode()) {
    if (mode !== 'delivery' || config.deliveryFeeUSD === null || config.deliveryFeeUSD === undefined || config.deliveryFeeUSD === '') return null;
    const num = Number(config.deliveryFeeUSD);
    return Number.isFinite(num) && num >= 0 ? num : null;
  }
  function cartGrandTotal(mode = getSelectedMode()) {
    const fee = cartFee(mode);
    return cartProductTotal() - couponDiscount() + (fee === null ? 0 : fee);
  }
  function cartPromoSavings() {
    return cart.reduce((sum, line) => {
      if (line.promo) {
        const rule = upsellRule(line.promo);
        return sum + (rule ? promoSaving(rule) * line.quantity : 0);
      }
      const product = productFromCatalog(line.slug);
      return sum + (product ? productDailySaving(product) * line.quantity : 0);
    }, 0);
  }
  function setDrawerStep(step) {
    const order = ['cart', 'checkout', 'confirm'];
    const idx = Math.max(0, order.indexOf(step));
    const stepsEl = $('#drawerSteps');
    if (stepsEl) {
      $$('.drawer-step', stepsEl).forEach((el, i) => {
        el.classList.toggle('is-active', i === idx);
        el.classList.toggle('is-done', i < idx);
      });
    }
    const views = { cart: $('#cartView'), checkout: $('#checkoutView'), confirm: $('#confirmView') };
    Object.entries(views).forEach(([key, view]) => {
      if (!view) return;
      const show = key === step;
      view.hidden = !show;
      if (show) { view.classList.remove('view-enter'); void view.offsetWidth; view.classList.add('view-enter'); }
    });
  }
  function renderCart() {
    if (normalizePromos()) saveCart();
    const count = cart.reduce((sum, item) => sum + item.quantity, 0);
    $$('[data-cart-count]').forEach(el => { el.textContent = String(count); el.setAttribute('aria-label', `${count} unidades en el pedido`); });
    $('#mobileOrderBar')?.classList.toggle('is-visible', count > 0);
    document.body.classList.toggle('has-cart', count > 0);
    const mobileTotal = $('#mobileOrderBar [data-mobile-total]');
    if (mobileTotal) mobileTotal.textContent = count > 0 ? `${currencyUSD(cartProductTotal())} · 🍽️ ${cartDinersSummary()}` : currencyUSD(0);
    const empty = cart.length === 0;
    renderCartUpsells(); renderCartSuggestions(); refreshCardActions(); renderRepeat();
    $('#cartEmpty').hidden = !empty;
    $('#cartLines').hidden = empty;
    $('#cartBottom').hidden = empty;
    const dinersBar = $('#cartDinersBar'), keepBtn = $('#keepShoppingBtn');
    if (dinersBar) dinersBar.hidden = empty;
    if (keepBtn) keepBtn.hidden = empty;
    $('#startCheckout').disabled = empty || Boolean(config.ordersPaused);
    const savingsEl = $('#cartSavingsBanner');
    if (empty) {
      $('#cartLines').innerHTML = '';
      $('#cartSubtotalUsd').textContent = currencyUSD(0);
      $('#cartSubtotalVes').textContent = '—';
      $('#cartRateNote').textContent = cartRateText();
      if (savingsEl) savingsEl.hidden = true;
      updateScheduleNotice();
      return;
    }
    if (dinersBar) {
      dinersBar.innerHTML = `<span class="cart-diners-bar__item">🛍️ <strong>${count}</strong> ${count === 1 ? 'unidad' : 'unidades'}</span><span class="cart-diners-bar__sep" aria-hidden="true">·</span><span class="cart-diners-bar__item">🍽️ Alcanza aprox. para <strong>${escapeHtml(cartDinersSummary())}</strong></span>`;
    }
    const totalSavings = cartPromoSavings() + couponDiscount();
    if (savingsEl) {
      savingsEl.hidden = totalSavings <= 0;
      if (totalSavings > 0) savingsEl.innerHTML = `<svg class="ico spark" aria-hidden="true"><use href="#i-spark"/></svg> ¡Estás ahorrando <strong>${currencyUSD(totalSavings)}</strong> en este pedido!`;
    }
    $('#cartLines').innerHTML = cart.map(line => {
      const product = productFromCatalog(line.slug);
      if (!product) return '';
      const serves = productServes(product);
      const [, maxP] = productServesRange(product);
      const dealPct = !line.promo ? productDailyDiscountPct(product) : 0;
      const dealSaving = !line.promo ? productDailySaving(product) : 0;
      const optionText = line.selections.map(s => `${escapeHtml(s.groupName)}: ${escapeHtml(s.choiceLabel)}${s.quantity > 1 ? ` x${s.quantity}` : ''}`).join(' · ');
      const detailParts = [];
      if (optionText) detailParts.push(optionText);
      if (line.note) detailParts.push(`Nota: ${escapeHtml(line.note)}`);
      if (dealPct > 0 && dealSaving > 0) detailParts.push(`🔥 Descuento por el día de hoy (-${dealPct}%): ahorras ${currencyUSD(dealSaving)} c/u`);
      if (line.promo) { const promoRule = upsellRule(line.promo); if (promoRule && promoSaving(promoRule) > 0) detailParts.push(`Promo con tu pedido: ahorras ${currencyUSD(promoSaving(promoRule))} c/u`); }
      if (line.needsReview) detailParts.push('<strong style="color:#b30e08">Revisa las opciones antes de continuar.</strong>');
      const lineUsd = lineUnitPrice(line) * line.quantity;
      const lineVes = getConvertedPrice(lineUsd);
      return `<article class="cart-line" data-cart-line="${escapeHtml(line.key)}"><div class="cart-line__thumb" aria-hidden="true">${upsellThumb(product)}</div><div class="cart-line__body"><div class="cart-line__name">${escapeHtml(product.name)}${line.promo ? '<span class="promo-tag">PROMO</span>' : dealPct > 0 ? `<span class="promo-tag">HOY -${dealPct}%</span>` : ''}<span class="cart-line__serves">${maxP >= 2 ? '👥' : '👤'} ${escapeHtml(serves)}</span></div>${detailParts.length ? `<div class="cart-line__details">${detailParts.join('<br>')}</div>` : ''}<div class="cart-line__actions"><div class="qty-stepper"><button type="button" data-line-qty="-1" data-line-key="${escapeHtml(line.key)}" aria-label="Disminuir cantidad">−</button><span>${line.quantity}</span><button type="button" data-line-qty="1" data-line-key="${escapeHtml(line.key)}" aria-label="Aumentar cantidad">+</button></div><span class="cart-line__unit">${currencyUSD(lineUnitPrice(line))} c/u</span>${line.promo ? '' : `<button type="button" class="line-edit" data-edit-line="${escapeHtml(line.key)}">Editar</button>`}<button type="button" class="cart-line__remove" data-remove-line="${escapeHtml(line.key)}">Quitar</button></div></div><div class="cart-line__total"><strong>${currencyUSD(lineUsd)}</strong>${lineVes !== null ? `<small>${currencyVES(lineVes)}</small>` : ''}</div></article>`;
    }).join('');
    const total = cartProductTotal();
    $('#cartSubtotalUsd').textContent = currencyUSD(total);
    const ves = getConvertedPrice(total);
    $('#cartSubtotalVes').textContent = ves === null ? 'No disponible' : currencyVES(ves);
    $('#cartSubtotalVesRow').hidden = ves === null;
    $('#cartRateNote').textContent = cartRateText();
    updateScheduleNotice();
    if ($('#checkoutView').hidden === false) renderCheckoutSummary();
  }
  function haptic() { try { navigator.vibrate?.(12); } catch { /* sin vibración */ } }
  function addProductToCart(product, selections, note, quantity, promoRuleToAdd = null, fromRect = null) {
    const state = productAvailability(product);
    if (!state.canOrder) { showToast(state.reason || 'Este producto no está disponible.', false); return; }
    const normalized = getSelectedCurrentOptions(product, selections);
    if (normalized.needsReview) { showToast('Completa las opciones obligatorias para continuar.', false); return; }
    const line = { slug: product.slug, quantity: Math.max(1, Math.min(99, Number(quantity || 1))), selections: normalized.selections, note: String(note || '').trim().slice(0, 400), needsReview: false };
    line.key = lineKey(line.slug, line.selections, line.note);
    const existing = cart.find(item => item.key === line.key);
    if (existing) existing.quantity = Math.min(99, existing.quantity + line.quantity); else cart.push(line);
    const from = fromRect || $('#saveProductToCart')?.getBoundingClientRect();
    if (promoRuleToAdd) addPromoUnits(promoRuleToAdd, line.quantity);
    saveCart(); renderCart(); haptic();
    if ($('#productDialog').open) closeProductDialog();
    if (!$('#cartDrawer').classList.contains('is-open')) flyToCart(from);
    showToast(promoRuleToAdd ? `${product.name} y ${productFromCatalog(promoRuleToAdd.add_slug)?.name || 'tu promo'} añadidos al pedido.` : `${product.name} añadido al pedido.`);
  }
  function quickAdd(slug, sourceEl) {
    const product = productFromCatalog(slug);
    if (!product) return;
    if (!quickAddable(product)) { openProductDialog(slug); return; }
    addProductToCart(product, [], '', 1, null, sourceEl?.getBoundingClientRect());
  }
  function changeCardQuantity(slug, delta) {
    const key = plainKey(slug);
    if (delta > 0 && !cart.some(line => line.key === key)) { quickAdd(slug); return; }
    changeCartQuantity(key, delta);
    if (delta > 0) haptic();
  }
  // "Completa tu pedido": bebidas, adicionales y postres que se suman con un toque desde el carrito.
  function renderCartSuggestions() {
    const box = $('#cartSuggest'); if (!box) return;
    const fits = p => p.is_visible && !p.is_coming_soon && quickAddable(p) && productAvailability(p).canOrder && !cart.some(line => line.slug === p.slug)
      && (p.brand === 'dulce' || /bebida|adicional|extra|acompa|contorno|postre|dulce|refresco/.test(normalizeText(p.category)));
    const items = cart.length ? products.filter(fits).sort((a, b) => a.price_usd - b.price_usd).slice(0, 8) : [];
    box.hidden = !items.length;
    box.innerHTML = items.length ? `<p class="cart-suggest__title">Completa tu pedido</p><div class="cart-suggest__row">${items.map(p => `<button type="button" class="suggest-chip" data-quick-add="${escapeHtml(p.slug)}" aria-label="Añadir ${escapeHtml(p.name)} por ${currencyUSD(p.price_usd)}"><span class="suggest-chip__img">${upsellThumb(p)}</span><span class="suggest-chip__name">${escapeHtml(p.name)}</span><span class="suggest-chip__price">${currencyUSD(p.price_usd)}</span><span class="suggest-chip__plus" aria-hidden="true">+</span></button>`).join('')}</div>` : '';
  }
  function clearCart() {
    cart = []; coupon = null; saveCart(); renderCart();
  }
  function changeCartQuantity(key, delta) {
    const line = cart.find(item => item.key === key);
    if (!line) return;
    line.quantity += delta;
    if (line.quantity <= 0) cart = cart.filter(item => item.key !== key);
    else line.quantity = Math.min(99, line.quantity);
    saveCart(); renderCart();
  }
  function removeCartLine(key) {
    cart = cart.filter(line => line.key !== key);
    saveCart(); renderCart(); showToast('Producto eliminado del pedido.');
  }

  function openProductDialog(slug, editKey = null) {
    const product = productFromCatalog(slug);
    if (!product) return;
    const availability = productAvailability(product);
    if (!availability.canOrder) { showToast(availability.reason || 'Este producto aún no se puede pedir.', false); return; }
    modalProduct = product;
    editingCartKey = editKey;
    productDialogLastFocus = document.activeElement;
    const line = editKey ? cart.find(item => item.key === editKey) : null;
    modalQuantity = line?.quantity || 1;
    const imgPath = safeAssetPath(product.image);
    const visual = imgPath
      ? `<div class="product-dialog__visual"><img src="${escapeHtml(imgPath)}" alt="${escapeHtml(`Fotografía promocional de ${product.name}`)}" width="720" height="580"></div>`
      : `<div class="product-dialog__visual product-dialog__visual--empty">${defaultGraphic(product, true)}</div>`;
    let groupsHtml = '';
    (product.options || []).forEach(group => {
      const savedGroup = (line?.selections || []).filter(s => s.groupId === group.id);
      const type = group.type === 'multiple' ? 'multiple' : 'single';
      const minimum = Number(group.min ?? (group.required ? 1 : 0));
      const maximum = Number(group.max ?? (type === 'single' ? 1 : 99));
      groupsHtml += `<fieldset class="option-group" data-option-group-block="${escapeHtml(group.id)}"><div class="option-group__head"><strong>${escapeHtml(group.name)}</strong><span class="option-group__status" data-option-status="${escapeHtml(group.id)}" data-default-label="${group.required ? 'OBLIGATORIO' : 'OPCIONAL'}${maximum < 99 ? ` · máx. ${maximum}` : ''}">${group.required ? 'OBLIGATORIO' : 'OPCIONAL'}${maximum < 99 ? ` · máx. ${maximum}` : ''}</span></div>`;
      if (!Array.isArray(group.choices) || !group.choices.length) groupsHtml += '<p class="cart-line__details">Opciones por configurar.</p>';
      (group.choices || []).forEach((choice, index) => {
        const saved = savedGroup.find(s => s.choiceId === choice.id);
        const checked = Boolean(saved);
        const choicePrice = Number(choice.price_usd || 0);
        if (type === 'single') {
          groupsHtml += `<label class="option-choice"><input type="radio" name="opt-${escapeHtml(group.id)}" value="${escapeHtml(choice.id)}" data-option-group="${escapeHtml(group.id)}" data-option-choice="${escapeHtml(choice.id)}" ${checked ? 'checked' : ''}><span class="option-choice__text">${escapeHtml(choice.label)}</span>${choicePrice ? `<span class="option-choice__price">+${currencyUSD(choicePrice)}</span>` : ''}</label>`;
        } else {
          const qty = checked ? Number(saved.quantity || 1) : 0;
          groupsHtml += `<div class="option-choice"><input type="checkbox" aria-label="Seleccionar ${escapeHtml(choice.label)}" data-option-multi="true" data-option-group="${escapeHtml(group.id)}" data-option-choice="${escapeHtml(choice.id)}" ${checked ? 'checked' : ''}><span class="option-choice__text">${escapeHtml(choice.label)}${choicePrice ? `<small class="option-choice__price"> +${currencyUSD(choicePrice)}</small>` : ''}</span><div class="option-choice__qty"><button type="button" data-option-qty-step="-1" data-option-group="${escapeHtml(group.id)}" data-option-choice="${escapeHtml(choice.id)}" aria-label="Disminuir ${escapeHtml(choice.label)}">−</button><span data-option-qty-current="${escapeHtml(group.id)}:${escapeHtml(choice.id)}">${qty}</span><button type="button" data-option-qty-step="1" data-option-group="${escapeHtml(group.id)}" data-option-choice="${escapeHtml(choice.id)}" aria-label="Aumentar ${escapeHtml(choice.label)}">+</button></div></div>`;
        }
      });
      groupsHtml += `<input type="hidden" data-option-min="${escapeHtml(group.id)}" value="${minimum}"><input type="hidden" data-option-max="${escapeHtml(group.id)}" value="${maximum}"></fieldset>`;
    });
    const rule = !editKey ? ruleForProduct(product) : null;
    const upProduct = rule ? productFromCatalog(rule.add_slug) : null;
    const upsellBlock = rule && upProduct && productAvailability(upProduct).canOrder
      ? `<label class="upsell-card"><input type="checkbox" id="upsellCheck" data-upsell-rule="${escapeHtml(rule.id)}"><span class="upsell-card__img">${upsellThumb(upProduct)}</span><span class="upsell-card__copy"><strong>${escapeHtml(rule.title)}</strong><small>${escapeHtml(upProduct.name)} por ${currencyUSD(promoPrice(rule))}${promoSaving(rule) > 0 ? ` <s>${currencyUSD(upProduct.price_usd)}</s>` : ''}</small></span>${promoSaving(rule) > 0 ? `<span class="upsell-card__save">Ahorras ${currencyUSD(promoSaving(rule))}</span>` : ''}<span class="upsell-card__tick"><svg class="ico" aria-hidden="true"><use href="#i-check"/></svg></span></label>` : '';
    const effPrice = effectiveProductPrice(product);
    const dealPct = productDailyDiscountPct(product);
    const ves = getConvertedPrice(effPrice);
    const servesText = productServes(product);
    const [, maxServes] = productServesRange(product);
    const servesBadge = `<span class="dialog-serves">${maxServes >= 2 ? '👥' : '👤'} Comen: ${escapeHtml(servesText)}</span>`;
    const dealTag = dealPct > 0 ? `<span class="dialog-tag">🔥 DESCUENTO DE HOY -${dealPct}%</span>` : (product.tag ? `<span class="dialog-tag">${escapeHtml(product.tag)}</span>` : '');
    $('#productDialogContent').innerHTML = `<div class="product-dialog-content">${visual}<div class="product-dialog__copy"><p class="product-card__category">${escapeHtml(product.category)}${dealTag}</p><h2 id="productDialogTitle">${escapeHtml(product.name)}</h2><p>${escapeHtml(product.description)}</p><div class="dialog-meta-row">${servesBadge}<button type="button" class="share-link" data-share-product="${escapeHtml(product.slug)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/></svg> Compartir este plato</button></div><div class="product-dialog__price">${dealPct > 0 ? `<small class="price-old">Antes <s>${currencyUSD(product.price_usd)}</s></small>` : ''}<strong>${currencyUSD(effPrice)}</strong>${ves === null ? '' : `<small>${currencyVES(ves)}</small>`}</div><div id="productDialogOptionGroups">${groupsHtml}</div>${upsellBlock}<label class="product-dialog__note"><span>Observaciones de este producto <small>(opcional)</small></span><textarea id="productNote" maxlength="400" rows="3" placeholder="Ej. detalles para preparar este producto">${escapeHtml(line?.note || '')}</textarea></label><p class="product-dialog__error" id="productDialogError" hidden></p><div class="product-dialog__foot"><div class="product-dialog__quantity"><button type="button" id="modalQtyMinus" aria-label="Disminuir cantidad">−</button><output id="modalQtyValue">${modalQuantity}</output><button type="button" id="modalQtyPlus" aria-label="Aumentar cantidad">+</button></div><button type="button" class="button button--red" id="saveProductToCart">${editKey ? 'Guardar cambios' : 'Añadir al pedido'} <svg class="ico" aria-hidden="true"><use href="#i-arrow"/></svg></button></div></div></div>`;
    const dialog = $('#productDialog');
    if (!dialog.open) dialog.showModal();
    $('#modalQtyMinus').addEventListener('click', () => { modalQuantity = Math.max(1, modalQuantity - 1); $('#modalQtyValue').textContent = modalQuantity; updateDialogTotal(); });
    $('#modalQtyPlus').addEventListener('click', () => { modalQuantity = Math.min(99, modalQuantity + 1); $('#modalQtyValue').textContent = modalQuantity; updateDialogTotal(); });
    $('#saveProductToCart').addEventListener('click', saveModalProduct);
    updateDialogTotal();
    lockScroll();
  }
  // El botón principal de la ficha muestra lo que costará la línea: "Añadir · $18.00".
  function updateDialogTotal() {
    const button = $('#saveProductToCart'); if (!button || !modalProduct) return;
    const { selections } = selectionsFromModal();
    (modalProduct.options || []).forEach(group => {
      const badge = $(`[data-option-status="${CSS.escape(group.id)}"]`, $('#productDialogContent'));
      const block = $(`[data-option-group-block="${CSS.escape(group.id)}"]`, $('#productDialogContent'));
      if (!badge || !block) return;
      const count = selections.filter(s => s.groupId === group.id).length;
      const min = Number($(`[data-option-min="${CSS.escape(group.id)}"]`, block)?.value ?? (group.required ? 1 : 0));
      const max = Number($(`[data-option-max="${CSS.escape(group.id)}"]`, block)?.value ?? (group.type === 'single' ? 1 : 99));
      const ok = count >= Math.max(1, min) && count <= max;
      badge.classList.toggle('is-complete', ok);
      block.classList.remove('is-invalid');
      badge.textContent = ok ? '✓ LISTO' : (badge.dataset.defaultLabel || (group.required ? 'OBLIGATORIO' : 'OPCIONAL'));
    });
    let total = (effectiveProductPrice(modalProduct) + selections.reduce((sum, s) => sum + Number(s.price_usd || 0) * Number(s.quantity || 1), 0)) * modalQuantity;
    const upsell = $('#upsellCheck');
    if (upsell?.checked) { const rule = upsellRule(upsell.dataset.upsellRule); if (rule) total += promoPrice(rule) * modalQuantity; }
    button.innerHTML = `${editingCartKey ? 'Guardar' : 'Añadir'} · ${currencyUSD(total)} <svg class="ico" aria-hidden="true"><use href="#i-arrow"/></svg>`;
  }
  async function shareProduct(slug) {
    const product = productFromCatalog(slug); if (!product) return;
    const url = `${location.origin}/#producto=${encodeURIComponent(product.slug)}`;
    const text = `Mira esto en Cochi: ${product.name} (${currencyUSD(product.price_usd)})`;
    if (navigator.share) { try { await navigator.share({ title: `${product.name} · Cochi`, text, url }); } catch { /* el cliente canceló */ } return; }
    try { await navigator.clipboard.writeText(`${text} ${url}`); showToast('Enlace copiado. Pégalo en WhatsApp o en tus redes.'); }
    catch { showToast(url); }
  }
  function openDeepLink() {
    const match = /^#producto=([\w-]+)/.exec(location.hash || '');
    if (!match) return;
    const product = productFromCatalog(decodeURIComponent(match[1]));
    history.replaceState(null, '', location.pathname + location.search);
    if (!product) return;
    const card = $(`[data-product-card="${CSS.escape(product.slug)}"]`);
    card?.scrollIntoView({ block: 'center' });
    if (productAvailability(product).canOrder) openProductDialog(product.slug);
    else showToast(productAvailability(product).reason || 'Este producto no está disponible hoy.', false);
  }
  function optionInputChange(event) {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    if (input.id === 'upsellCheck') { input.closest('.upsell-card')?.classList.toggle('is-on', input.checked); updateDialogTotal(); return; }
    if (input.dataset.optionMulti) {
      const key = `${input.dataset.optionGroup}:${input.dataset.optionChoice}`;
      const qty = $(`[data-option-qty-current="${CSS.escape(key)}"]`, $('#productDialogContent'));
      if (qty) qty.textContent = input.checked ? String(Math.max(1, Number(qty.textContent || 0))) : '0';
    }
    updateDialogTotal();
  }
  function optionQuantityClick(event) {
    const button = event.target.closest('[data-option-qty-step]');
    if (!button) return;
    const group = button.dataset.optionGroup;
    const choice = button.dataset.optionChoice;
    const key = `${group}:${choice}`;
    const output = $(`[data-option-qty-current="${CSS.escape(key)}"]`, $('#productDialogContent'));
    const checkbox = $(`[data-option-multi][data-option-group="${CSS.escape(group)}"][data-option-choice="${CSS.escape(choice)}"]`, $('#productDialogContent'));
    if (!output || !checkbox) return;
    let qty = Math.max(0, Math.min(99, Number(output.textContent || 0) + Number(button.dataset.optionQtyStep)));
    output.textContent = String(qty);
    checkbox.checked = qty > 0;
    updateDialogTotal();
  }
  function selectionsFromModal() {
    const selections = [];
    let error = '', invalidGroupId = '';
    for (const group of (modalProduct.options || [])) {
      const block = $(`[data-option-group-block="${CSS.escape(group.id)}"]`, $('#productDialogContent'));
      if (!block) continue;
      const groupMin = Number($(`[data-option-min="${CSS.escape(group.id)}"]`, block)?.value ?? (group.required ? 1 : 0));
      const groupMax = Number($(`[data-option-max="${CSS.escape(group.id)}"]`, block)?.value ?? (group.type === 'single' ? 1 : 99));
      const selected = [];
      if (group.type === 'multiple') {
        $$(`[data-option-multi][data-option-group="${CSS.escape(group.id)}"]:checked`, block).forEach(input => {
          const choice = (group.choices || []).find(c => c.id === input.dataset.optionChoice);
          if (!choice) return;
          const key = `${group.id}:${choice.id}`;
          const qty = Number($(`[data-option-qty-current="${CSS.escape(key)}"]`, block)?.textContent || 1);
          if (qty > 0) selected.push({ groupId: group.id, groupName: group.name, choiceId: choice.id, choiceLabel: choice.label, price_usd: Number(choice.price_usd || 0), quantity: qty });
        });
      } else {
        const input = $(`[data-option-group="${CSS.escape(group.id)}"]:checked`, block);
        if (input) {
          const choice = (group.choices || []).find(c => c.id === input.dataset.optionChoice);
          if (choice) selected.push({ groupId: group.id, groupName: group.name, choiceId: choice.id, choiceLabel: choice.label, price_usd: Number(choice.price_usd || 0), quantity: 1 });
        }
      }
      const selectedChoiceCount = selected.length;
      if (!error && selectedChoiceCount < groupMin) { error = `Selecciona al menos ${groupMin} opción${groupMin === 1 ? '' : 'es'} en “${group.name}”.`; invalidGroupId = group.id; }
      else if (!error && selectedChoiceCount > groupMax) { error = `Selecciona como máximo ${groupMax} opción${groupMax === 1 ? '' : 'es'} en “${group.name}”.`; invalidGroupId = group.id; }
      selections.push(...selected);
    }
    return { selections, error, invalidGroupId };
  }
  function saveModalProduct() {
    const { selections, error, invalidGroupId } = selectionsFromModal();
    const errorNode = $('#productDialogError');
    if (error) {
      errorNode.textContent = error; errorNode.hidden = false;
      if (invalidGroupId) {
        const block = $(`[data-option-group-block="${CSS.escape(invalidGroupId)}"]`, $('#productDialogContent'));
        if (block) {
          block.classList.remove('is-invalid'); void block.offsetWidth; block.classList.add('is-invalid');
          block.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' });
        }
      }
      return;
    }
    errorNode.hidden = true;
    const note = $('#productNote')?.value || '';
    const product = modalProduct;
    if (editingCartKey) {
      const oldLine = cart.find(item => item.key === editingCartKey);
      if (oldLine) cart = cart.filter(item => item.key !== editingCartKey);
      const newLine = { slug: product.slug, quantity: modalQuantity, selections, note: note.trim().slice(0,400), needsReview: false };
      newLine.key = lineKey(newLine.slug, newLine.selections, newLine.note);
      const duplicate = cart.find(item => item.key === newLine.key);
      if (duplicate) duplicate.quantity = Math.min(99, duplicate.quantity + newLine.quantity); else cart.push(newLine);
      saveCart(); renderCart(); closeProductDialog(); showToast('Cambios guardados en tu pedido.');
    } else { const upsellInput = $('#upsellCheck'); addProductToCart(product, selections, note, modalQuantity, upsellInput?.checked ? upsellRule(upsellInput.dataset.upsellRule) : null); }
  }
  function closeProductDialog() {
    const dialog = $('#productDialog');
    if (dialog.open) dialog.close();
    modalProduct = null; editingCartKey = null;
    if (!$('#cartDrawer').classList.contains('is-open')) unlockScroll();
    if (productDialogLastFocus?.focus) productDialogLastFocus.focus();
  }

  function openCart() {
    cartPreviousFocus = document.activeElement;
    $('#cartDrawer').inert = false; setPageInert(true);
    const backdrop = $('#cartBackdrop');
    const drawer = $('#cartDrawer');
    backdrop.hidden = false;
    requestAnimationFrame(() => { backdrop.classList.add('is-open'); drawer.classList.add('is-open'); drawer.setAttribute('aria-hidden','false'); $('#closeCart').focus({ preventScroll: true }); });
    lockScroll();
    setDrawerStep('cart');
    renderCart(); $('#closeCart').focus({ preventScroll: true });
  }
  function closeCart() {
    const backdrop = $('#cartBackdrop');
    const drawer = $('#cartDrawer');
    backdrop.classList.remove('is-open'); drawer.classList.remove('is-open'); drawer.inert = true; setPageInert(false); drawer.setAttribute('aria-hidden','true');
    window.setTimeout(() => { if (!drawer.classList.contains('is-open')) backdrop.hidden = true; }, reducedMotion ? 10 : 420);
    if (!$('#productDialog').open) unlockScroll();
    if (cartPreviousFocus?.focus) cartPreviousFocus.focus({ preventScroll: true });
  }
  function getSelectedMode() {
    return $('input[name="orderMode"]:checked', $('#checkoutForm'))?.value || (config.orderModes.includes('delivery') ? 'delivery' : config.orderModes[0] || 'delivery');
  }
  function renderModes() {
    const target = $('#modeOptions');
    const modes = Array.isArray(config.orderModes) && config.orderModes.length ? config.orderModes : ['delivery','pickup'];
    const icons = {
      delivery: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h11v11H3zM14 10h4l3 3v4h-7z"/><circle cx="7" cy="19" r="1.5"/><circle cx="18" cy="19" r="1.5"/></svg>',
      pickup: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10h16l-1.4 10H5.4L4 10ZM3 10l2-6h14l2 6M9 10V4m6 6V4"/></svg>'
    };
    target.innerHTML = modes.map((mode, index) => `<label class="mode-option"><input type="radio" name="orderMode" value="${escapeHtml(mode)}" ${index === 0 ? 'checked' : ''}><span>${icons[mode] || ''}${mode === 'delivery' ? 'Entrega a domicilio' : mode === 'pickup' ? 'Retiro' : escapeHtml(mode)}</span></label>`).join('');
    updateDeliveryFields();
  }
  function getSelectedTiming() {
    if (cartRequiresReservation()) return 'reserve';
    return $('input[name="orderTiming"]:checked', $('#checkoutForm'))?.value || 'today';
  }
  function populateReservationDays() {
    const select = $('#reservationDaySelect'); if (!select) return;
    const mustSunday = cart.some(line => {
      const p = productFromCatalog(line.slug);
      return p && Array.isArray(p.availability_days) && p.availability_days.length === 1 && p.availability_days[0] === 0;
    });
    const list = scheduleList();
    const options = [];
    const fmt = new Intl.DateTimeFormat('es-VE', { timeZone: 'America/Caracas', weekday: 'long', day: 'numeric', month: 'long' });
    const wkFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Caracas', weekday: 'short' });
    for (let offset = 0; offset <= 7; offset++) {
      if (offset === 0 && !isOrderDay()) continue;
      const d = new Date(Date.now() + offset * 86400000);
      const dayNum = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(wkFmt.format(d));
      if (mustSunday && dayNum !== 0) continue;
      const isOpenSched = list.find(x => x.day === dayNum)?.open;
      const rawLabel = fmt.format(d);
      const capLabel = rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1);
      const tag = offset === 0 ? 'Hoy' : offset === 1 ? 'Mañana' : (!isOpenSched ? 'Entre semana · Reserva' : '');
      const label = tag ? `${capLabel} (${tag})` : capLabel;
      options.push({ value: capLabel, label, isOpenSched, dayNum });
    }
    const prev = select.value;
    select.innerHTML = options.map(o => `<option value="${escapeHtml(o.value)}">${escapeHtml(o.label)}</option>`).join('');
    if (prev && options.some(o => o.value === prev)) select.value = prev;
    else {
      const firstWeekend = options.find(o => o.isOpenSched);
      if (firstWeekend) select.value = firstWeekend.value;
    }
  }
  function updateTimingFields() {
    const form = $('#checkoutForm'); if (!form) return;
    const mustReserve = cartRequiresReservation();
    const todayOpt = $('#timingTodayOption');
    const todayInput = $('input[name="orderTiming"][value="today"]', form);
    const reserveInput = $('input[name="orderTiming"][value="reserve"]', form);
    if (todayOpt && todayInput && reserveInput) {
      todayInput.disabled = mustReserve;
      todayOpt.classList.toggle('is-disabled', mustReserve);
      if (mustReserve) reserveInput.checked = true;
    }
    populateReservationDays();
    const isRes = getSelectedTiming() === 'reserve';
    const box = $('#reservationBox'), lead = $('#reservationLead');
    if (box) box.hidden = !isRes;
    if (lead) {
      lead.textContent = !isOrderDay()
        ? '📅 Estás reservando en un día entre semana. Elige para qué día y hora deseas programar tu pedido con Cochi.'
        : '📅 Elige el día y la hora estimada en que deseas recibir o retirar tu reserva.';
    }
  }
  function updateDeliveryFields() {
    const mode = getSelectedMode();
    $('#deliveryFields').hidden = mode !== 'delivery';
    const address = $('[name="address"]', $('#checkoutForm'));
    const sector = $('[name="sector"]', $('#checkoutForm'));
    address.required = mode === 'delivery'; sector.required = mode === 'delivery';
    if (mode !== 'delivery') {
      address.removeAttribute('aria-invalid'); sector.removeAttribute('aria-invalid');
    }
  }
  function renderCheckoutSummary() {
    const couponBox = $('#couponBox'); if (couponBox) couponBox.hidden = !couponsOn; if (!couponsOn) coupon = null;
    const subtotal = cartProductTotal();
    const mode = getSelectedMode();
    const isRes = getSelectedTiming() === 'reserve';
    const resDay = $('#reservationDaySelect')?.value || '';
    const resTime = $('#reservationTimeSelect')?.value || '';
    const fee = cartFee(mode);
    const grand = cartGrandTotal(mode);
    const vesSubtotal = getConvertedPrice(subtotal);
    const vesTotal = getConvertedPrice(grand);
    let rows = `<div class="checkout-summary__row"><span>Productos (${cart.reduce((a,b)=>a+b.quantity,0)} uds. · 🍽️ ${escapeHtml(cartDinersSummary())})</span><strong>${currencyUSD(subtotal)}</strong></div>`;
    if (isRes && resDay) rows += `<div class="checkout-summary__row"><span>📅 Reserva para</span><strong>${escapeHtml(resDay)} · ${escapeHtml(resTime)}</strong></div>`;
    if (coupon) rows += `<div class="checkout-summary__row"><span>Cupón ${escapeHtml(coupon.code)}</span><strong>-${currencyUSD(couponDiscount())}</strong></div>`;
    if (mode === 'delivery') {
      if (fee === null) rows += '<div class="checkout-summary__row"><span>Entrega</span><strong>Por confirmar</strong></div>';
      else rows += `<div class="checkout-summary__row"><span>Entrega</span><strong>${currencyUSD(fee)}</strong></div>`;
    }
    rows += `<div class="checkout-summary__row checkout-summary__total"><span>${fee === null && mode === 'delivery' ? 'Estimado de productos*' : 'Estimado del pedido'}</span><strong>${currencyUSD(grand)}</strong></div>`;
    if (vesTotal !== null) rows += `<div class="checkout-summary__row"><span>Estimado en Bs.</span><strong>${currencyVES(vesTotal)}</strong></div>`;
    if (fee === null && mode === 'delivery') rows += '<p class="rate-footnote">*Es una referencia, no el monto final. Cochi confirmará el total y la entrega por WhatsApp.</p>';
    else rows += '<p class="rate-footnote">El monto definitivo se confirma por WhatsApp antes de pagar.</p>'; 
    if (vesSubtotal !== null && rateIsStale(rate)) rows += '<p class="rate-footnote">Aviso: se está usando una tasa BCV anterior. Verifica el importe en bolívares antes de enviar.</p>';
    $('#checkoutSummary').innerHTML = rows;
  }
  function validateCheckout(form) {
    if (config.ordersPaused) return { ok:false, message:orderScheduleMessage() };
    const data = new FormData(form);
    const name = String(data.get('customerName') || '').trim();
    const mode = String(data.get('orderMode') || getSelectedMode());
    const address = String(data.get('address') || '').trim();
    const sector = String(data.get('sector') || '').trim();
    const error = $('#checkoutError');
    const invalidFields = [];
    if (!name) invalidFields.push(['customerName','Escribe tu nombre y apellido.']);
    if (String(data.get('customerPhone') || '').replace(/\D/g, '').length < 7) invalidFields.push(['customerPhone','Escribe un teléfono válido para poder contactarte.']);
    if (!cart.length) return { ok:false, message:'Tu carrito está vacío. Añade algún producto antes de continuar.' };
    if (mode === 'delivery' && !address) invalidFields.push(['address','Escribe la dirección donde se entregará el pedido.']);
    if (mode === 'delivery' && !sector) invalidFields.push(['sector','Escribe el sector o la urbanización.']);
    const unavailable = cart.find(line => {
      const product = productFromCatalog(line.slug);
      return !product || line.needsReview || !productAvailability(product).canOrder;
    });
    if (unavailable) return { ok:false, message:'Hay un producto agotado o con opciones por revisar. Edita el carrito antes de continuar.' };
    if (invalidFields.length) {
      invalidFields.forEach(([name, message]) => {
        const field = $(`[name="${name}"]`, form);
        field?.setAttribute('aria-invalid','true'); field?.setAttribute('aria-describedby','checkoutError');
      });
      const first = $(`[name="${invalidFields[0][0]}"]`, form);
      first?.focus();
      return { ok:false, message:invalidFields[0][1] };
    }
    $$('input,textarea', form).forEach(el => { el.removeAttribute('aria-invalid'); el.removeAttribute('aria-describedby'); });
    error.hidden = true;
    return { ok:true, data };
  }
  function newOrderId() {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Caracas', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const v = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `CH-${v.month}${v.day}-${Math.floor(1000 + Math.random() * 9000)}`;
  }
  function buildWhatsAppMessage(data, orderId = newOrderId()) {
    const fullName = String(data.get('customerName') || '').trim();
    const phone = String(data.get('customerPhone') || '').trim();
    const mode = String(data.get('orderMode') || getSelectedMode());
    const isRes = getSelectedTiming() === 'reserve';
    const resDay = String(data.get('reservationDay') || $('#reservationDaySelect')?.value || '').trim();
    const resTime = String(data.get('reservationTime') || $('#reservationTimeSelect')?.value || '').trim();
    const address = String(data.get('address') || '').trim();
    const sector = String(data.get('sector') || '').trim();
    const reference = String(data.get('reference') || '').trim();
    const orderNotes = String(data.get('orderNotes') || '').trim();
    const modeLabel = mode === 'delivery' ? 'Entrega a domicilio' : mode === 'pickup' ? 'Retiro' : mode;
    const when = new Intl.DateTimeFormat('es-VE', { timeZone: 'America/Caracas', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date());
    const line = '------------------------------';
    const rows = [isRes ? `*RESERVA COCHI Nº ${orderId}*` : `*PEDIDO COCHI Nº ${orderId}*`, when, line, '', '*CLIENTE*', `Nombre: ${fullName}`];
    if (phone) rows.push(`Teléfono: ${phone}`);
    rows.push(`Modalidad: ${modeLabel}`);
    if (isRes && resDay) rows.push(`*Reserva programada para:* ${resDay}${resTime ? ` a las ${resTime}` : ''}`);
    if (mode === 'delivery') {
      if (address) rows.push(`Dirección: ${address}`);
      if (sector) rows.push(`Sector: ${sector}`);
      if (reference) rows.push(`Referencia: ${reference}`);
    }
    rows.push('', line, '*DETALLE DEL PEDIDO*', '');
    let n = 0;
    cart.forEach(item => {
      const product = productFromCatalog(item.slug);
      if (!product) return;
      n += 1;
      const dealPct = !item.promo ? productDailyDiscountPct(product) : 0;
      const promoNote = item.promo && upsellRule(item.promo) ? ' (promo)' : dealPct > 0 ? ` (descuento de hoy -${dealPct}%)` : '';
      rows.push(`${n}. ${item.quantity} x ${product.name}${promoNote} = ${currencyUSD(lineUnitPrice(item) * item.quantity)}`);
      const options = item.selections.map(sel => `${sel.groupName}: ${sel.choiceLabel}${sel.quantity > 1 ? ` x${sel.quantity}` : ''}`);
      if (options.length) rows.push(`   ${options.join(' | ')}`);
      if (item.note.trim()) rows.push(`   Nota: ${item.note.trim()}`);
    });
    const units = cart.reduce((sum, item) => sum + item.quantity, 0);
    rows.push('', line, '*RESUMEN*', `Productos (${units} uds.): ${currencyUSD(cartProductTotal())}`);
    if (coupon) rows.push(`Cupón ${coupon.code} (${couponLabel()}): -${currencyUSD(couponDiscount())}`, `*Productos con descuento: ${currencyUSD(cartProductTotal() - couponDiscount())}*`);
    rows.push(mode === 'delivery' ? 'El costo de entrega, el total final y el monto en Bs. te los confirma Cochi por este chat.' : 'El total final y el monto en Bs. te los confirma Cochi por este chat.');
    rows.push('', line, '*CONFIRMACIÓN Y PAGO*', 'El monto final, la disponibilidad y los datos de pago se confirman directamente por este chat.', 'La preparación del pedido comienza únicamente después de que Cochi reciba el depósito acordado.');
    if (orderNotes) rows.push('', '*NOTAS ADICIONALES*', orderNotes);
    rows.push('', sentence(`Cochi recibe pedidos ${scheduleSummary()}`), '¡Gracias por pedir en Cochi!');
    return rows.join('\n');
  }
  async function handleCheckoutSubmit(event) {
    event.preventDefault();
    const validation = validateCheckout(event.currentTarget);
    if (!validation.ok) {
      $('#checkoutError').textContent = validation.message;
      $('#checkoutError').hidden = false;
      return;
    }
    const number = String(config.whatsappNumber || defaultConfig.whatsappNumber).replace(/\D/g,'');
    if (number.length < 10) {
      $('#checkoutError').textContent = 'El contacto de WhatsApp no parece estar configurado correctamente. Avísanos por otro canal para poder ayudarte.';
      $('#checkoutError').hidden = false;
      return;
    }
    if (coupon) {
      try { coupon = await couponCall('check'); }
      catch (error) { coupon = null; $('#couponMsg').textContent = error.message; renderCheckoutSummary(); $('#checkoutError').textContent = error.message; $('#checkoutError').hidden = false; return; }
    }
    pendingOrder = { data: validation.data, number, orderId: newOrderId() };
    showConfirm();
  }
  function showConfirm() {
    renderConfirm();
    setDrawerStep('confirm'); $('#confirmFallback').hidden = true; $('#newOrderAfterSend').hidden = true;
    $('#cartDrawer').scrollTop = 0;
    $('#confirmTitle').focus({ preventScroll: true });
  }
  function renderConfirm() {
    const data = pendingOrder.data, mode = String(data.get('orderMode') || getSelectedMode());
    const badge = $('#confirmOrderBadge'); if (badge) badge.textContent = pendingOrder.orderId ? `Nº ${pendingOrder.orderId}` : '';
    $('#confirmLines').innerHTML = cart.map(line => {
      const product = productFromCatalog(line.slug); if (!product) return '';
      const extra = [...line.selections.map(s => `${escapeHtml(s.groupName)}: ${escapeHtml(s.choiceLabel)}${s.quantity > 1 ? ` x${s.quantity}` : ''}`), line.note ? `Nota: ${escapeHtml(line.note)}` : ''].filter(Boolean).join(' · ');
      return `<li><span class="confirm-lines__qty">${line.quantity}x</span><span class="confirm-lines__name">${escapeHtml(product.name)}${line.promo ? '<span class="promo-tag">PROMO</span>' : ''}${extra ? `<small>${extra}</small>` : ''}</span><span class="confirm-lines__price">${currencyUSD(lineUnitPrice(line) * line.quantity)}</span></li>`;
    }).join('');
    const total = cartProductTotal(), ves = getConvertedPrice(total - couponDiscount()), fee = cartFee(mode);
    const isRes = getSelectedTiming() === 'reserve';
    const resDay = String(data.get('reservationDay') || $('#reservationDaySelect')?.value || '').trim();
    const resTime = String(data.get('reservationTime') || $('#reservationTimeSelect')?.value || '').trim();
    $('#confirmTotals').innerHTML = `<div><dt>Productos (🍽️ ${escapeHtml(cartDinersSummary())})</dt><dd>${currencyUSD(total)}</dd></div>${coupon ? `<div><dt>Cupón ${escapeHtml(coupon.code)}</dt><dd>-${currencyUSD(couponDiscount())}</dd></div>` : ''}${ves === null ? '' : `<div><dt>Estimado en Bs.</dt><dd>${currencyVES(ves)}</dd></div>`}${mode === 'delivery' ? `<div><dt>Entrega</dt><dd>${fee === null ? 'Se confirma por WhatsApp' : currencyUSD(fee)}</dd></div>` : ''}`;
    const rows = [['Nombre', data.get('customerName')], ['Teléfono', data.get('customerPhone')], ['Correo', data.get('customerEmail')], ['Modalidad', mode === 'delivery' ? 'Entrega a domicilio' : 'Retiro'], ...(isRes && resDay ? [['📅 Reserva', `${resDay}${resTime ? ` · ${resTime}` : ''}`]] : [['Cuándo', 'Para hoy mismo']]), ...(mode === 'delivery' ? [['Dirección', data.get('address')], ['Sector', data.get('sector')], ['Referencia', data.get('reference')]] : []), ['Notas', data.get('orderNotes')]];
    $('#confirmData').innerHTML = rows.filter(([, value]) => String(value || '').trim()).map(([label, value]) => `<div><dt>${label}</dt><dd>${escapeHtml(String(value).trim())}</dd></div>`).join('');
    const pay = String(config.paymentInfo || '').trim();
    $('#confirmPay').hidden = !pay; $('#confirmPayText').textContent = pay;
  }
  // Datos del cliente guardados solo en su propio teléfono (no salen de su navegador).
  const CUSTOMER_FIELDS = ['customerName', 'customerPhone', 'customerEmail', 'address', 'sector', 'reference'];
  function prefillCustomer() {
    const saved = store.get(CUSTOMER_KEY), form = $('#checkoutForm'), note = $('#savedDataNote');
    if (!saved || typeof saved !== 'object') { if (note) note.hidden = true; return; }
    let filled = false;
    CUSTOMER_FIELDS.forEach(name => { const input = $(`[name="${name}"]`, form); if (input && !input.value && saved[name]) { input.value = String(saved[name]).slice(0, Number(input.maxLength) > 0 ? input.maxLength : 220); filled = true; } });
    const mode = $(`input[name="orderMode"][value="${CSS.escape(String(saved.orderMode || ''))}"]`, form);
    if (mode) { mode.checked = true; updateDeliveryFields(); }
    if (note) note.hidden = !filled && !mode;
  }
  function rememberCustomer(data) {
    if (data.get('rememberMe') !== 'yes') { store.remove(CUSTOMER_KEY); return; }
    store.set(CUSTOMER_KEY, Object.fromEntries([...CUSTOMER_FIELDS, 'orderMode'].map(name => [name, String(data.get(name) || '').trim()])));
  }
  function forgetCustomer() {
    store.remove(CUSTOMER_KEY);
    const form = $('#checkoutForm');
    CUSTOMER_FIELDS.forEach(name => { const input = $(`[name="${name}"]`, form); if (input) input.value = ''; });
    $('#savedDataNote').hidden = true;
    showToast('Listo. Borramos tus datos de este teléfono.');
  }
  async function sendPendingOrder() {
    if (!pendingOrder) return;
    rememberCustomer(pendingOrder.data);
    store.set(LAST_ORDER_KEY, { at: new Date().toISOString(), orderId: pendingOrder.orderId, lines: cart.filter(line => !line.promo).map(({ slug, quantity, selections, note }) => ({ slug, quantity, selections, note })) });
    if (coupon && !pendingOrder.redeemed) {
      const button = $('#confirmSend'); button.disabled = true;
      try { coupon = await couponCall('redeem', { orderId: pendingOrder.orderId, phone: String(pendingOrder.data.get('customerPhone') || '') }); pendingOrder.redeemed = true; }
      catch (error) {
        coupon = null; $('#couponMsg').textContent = error.message; renderCheckoutSummary();
        $('#confirmView').hidden = true; $('#checkoutView').hidden = false; $('#checkoutError').textContent = error.message; $('#checkoutError').hidden = false;
        return;
      } finally { button.disabled = false; }
    }
    // Registro privado del pedido: si falla el almacenamiento, no impedimos que el cliente abra WhatsApp.
    try {
      const formData = pendingOrder.data;
      const orderItems = cart.map(item => {
        const product = productFromCatalog(item.slug);
        if (!product) return null;
        return {
          slug: product.slug, brand: product.brand === 'dulce' ? 'dulce' : 'cochi',
          name: product.name, quantity: item.quantity, unitPrice: lineUnitPrice(item),
          lineTotal: lineUnitPrice(item) * item.quantity, promo: item.promo || '', note: item.note || '',
          options: (item.selections || []).map(selection => ({
            groupName: selection.groupName || (product.options || []).find(group => group.id === selection.groupId)?.name || 'Opción',
            choiceLabel: selection.choiceLabel || choiceCurrent(product, selection)?.label || '',
            quantity: Number(selection.quantity || 1)
          }))
        };
      }).filter(Boolean);
      const registration = await fetch('/api/orders', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: pendingOrder.orderId, name: formData.get('customerName'), phone: formData.get('customerPhone'),
          email: formData.get('customerEmail'), address: formData.get('address'), sector: formData.get('sector'),
          reference: formData.get('reference'), mode: formData.get('orderMode'), notes: formData.get('orderNotes'),
          isReservation: getSelectedTiming() === 'reserve',
          reservationDay: getSelectedTiming() === 'reserve' ? String(formData.get('reservationDay') || $('#reservationDaySelect')?.value || '') : '',
          reservationTime: getSelectedTiming() === 'reserve' ? String(formData.get('reservationTime') || $('#reservationTimeSelect')?.value || '') : '',
          marketingConsent: formData.get('marketingConsent') === 'yes', marketingChannel: 'whatsapp',
          items: orderItems,
          productsTotal: cartProductTotal(), discount: couponDiscount(), couponCode: coupon?.code || '',
          total: Math.max(0, cartProductTotal() - couponDiscount()),
          rateUsdToVes: rate?.usdVES || null, rateDate: rate?.effectiveDate || ''
        })
      });
      if (!registration.ok) throw new Error(`El registro respondió ${registration.status}.`);
    } catch (error) { console.warn('No se pudo registrar el pedido en el panel:', error); }
    const url = `https://wa.me/${pendingOrder.number}?text=${encodeURIComponent(buildWhatsAppMessage(pendingOrder.data, pendingOrder.orderId))}`;
    $('#confirmFallbackLink').href = url; $('#confirmFallback').hidden = false; $('#newOrderAfterSend').hidden = false;
    const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.matchMedia('(pointer: coarse)').matches;
    if (isMobile) { window.location.assign(url); return; }
    let opened = null;
    try { opened = window.open(url, '_blank'); if (opened) opened.opener = null; } catch { opened = null; }
    if (!opened) window.location.assign(url);
  }
  async function copyPaymentInfo() {
    const text = $('#confirmPayText').textContent;
    try { await navigator.clipboard.writeText(text); showToast('Datos de pago copiados.'); }
    catch { const range = document.createRange(); range.selectNodeContents($('#confirmPayText')); const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range); showToast('Selecciona y copia los datos de pago.', false); }
  }

  function showToast(message, positive = true) {
    const region = $('#toastRegion');
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.innerHTML = `<span class="toast__tick" aria-hidden="true">${positive ? '<svg class="ico" aria-hidden="true"><use href="#i-check"/></svg>' : '!'}</span><span>${escapeHtml(message)}</span>`;
    region.appendChild(toast);
    window.setTimeout(() => toast.remove(), 3400);
  }
  function readJSONResponse(response) {
    return response.json().then(data => {
      if (!response.ok) throw new Error(data?.error || `HTTP ${response.status}`);
      return data;
    });
  }
  async function loadConfig() {
    try {
      const settings = contentApi?.settings || await fetch('/data/settings.json', { cache: 'no-store' }).then(readJSONResponse);
      config = { ...defaultConfig, ...settings };
      applyTheme(config.theme || {});
    } catch {
      config = { ...defaultConfig };
      applyTheme({});
    }
    if (!Array.isArray(config.orderModes) || !config.orderModes.length) config.orderModes = ['delivery', 'pickup'];
    const usdVES = Number(config.usdToVes);
    const effectiveDate = String(config.exchangeRateDate || '');
    rate = Number.isFinite(usdVES) && usdVES > 0 && /^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)
      ? { usdVES, effectiveDate, source: config.exchangeRateName || 'Tasa manual de Cochi', stale: false, manual: true }
      : null;
  }
  async function loadProducts() {
    let localProducts = [];
    try { localProducts = contentApi?.products || await fetch('/data/products.json', { cache: 'no-store' }).then(readJSONResponse); }
    catch { localProducts = []; }
    products = (Array.isArray(localProducts) ? localProducts : [])
      .map(normalizeProduct)
      .filter(product => product.slug && product.name)
      .sort((a,b) => a.sort_order - b.sort_order);
  }

  /* ---------- Accesibilidad, WhatsApp flotante y app instalable ---------- */
  // Mantiene el foco del teclado dentro del carrito mientras está abierto.
  function trapDrawerFocus(event) {
    const drawer = $('#cartDrawer');
    if (event.key !== 'Tab' || !drawer.classList.contains('is-open')) return;
    const items = $$('a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select,textarea,[tabindex]:not([tabindex="-1"])', drawer).filter(el => el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (event.shiftKey && (document.activeElement === first || !drawer.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && (document.activeElement === last || !drawer.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
  }
  function setPageInert(on) { ['#top', 'main', '.site-footer', '.skip-link', '#waFab'].forEach(sel => { const el = $(sel); if (el) el.inert = on; }); }
  function setupFab() {
    const fab = $('#waFab'); if (!fab) return;
    const number = String(config.whatsappNumber || '').replace(/\D/g, '');
    if (number.length < 10) return;
    fab.href = `https://wa.me/${number}?text=${encodeURIComponent('¡Hola, Cochi! Tengo una duda sobre el menú.')}`;
    fab.hidden = false;
  }
  function applyMotionPreference() {
    document.documentElement.classList.toggle('motion-off', reducedMotion);
    const button = $('#motionToggle'); if (!button) return;
    const manual = (() => { try { return localStorage.getItem(MOTION_KEY) === '1'; } catch { return false; } })();
    button.setAttribute('aria-pressed', String(manual));
    button.textContent = manual ? 'Reanudar animaciones' : 'Pausar animaciones';
    button.hidden = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  function setupMotionToggle() {
    $('#motionToggle')?.addEventListener('click', () => {
      let manual = false; try { manual = localStorage.getItem(MOTION_KEY) === '1'; } catch { /* sin almacenamiento */ }
      manual = !manual;
      try { localStorage.setItem(MOTION_KEY, manual ? '1' : '0'); } catch { /* sin almacenamiento */ }
      reducedMotion = manual || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      applyMotionPreference(); showToast(manual ? 'Animaciones en pausa.' : 'Animaciones activadas.');
    });
    applyMotionPreference();
  }
  function setupInstall() {
    const button = $('#installBtn');
    const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (!button || standalone) return;
    if (isIOS) button.hidden = false;
    window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); installEvent = event; button.hidden = false; });
    window.addEventListener('appinstalled', () => { installEvent = null; button.hidden = true; showToast('Cochi quedó instalada en tu celular.'); });
    button.addEventListener('click', async () => {
      if (installEvent) { installEvent.prompt(); await installEvent.userChoice.catch(() => {}); installEvent = null; button.hidden = true; }
      else if (isIOS) showToast('En tu iPhone: toca el botón Compartir y elige "Añadir a pantalla de inicio".');
    });
  }
  function registerServiceWorker() {
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('/sw.js').catch(() => { /* la app funciona igual sin service worker */ });
  }

  /* ---------- Sugerencias al pedir (promos) ---------- */
  function inWindow(item) { const today = todayInCaracas(); return (!item.start || today >= item.start) && (!item.end || today <= item.end); }
  function tagBadge(product) { return product.tag ? `<span class="product-badge product-badge--tag">${escapeHtml(product.tag)}</span>` : ''; }
  function upsellRules() {
    const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Caracas' }));
    const day = now.getDay(), hm = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;
    return (extras.upsells || []).filter(rule => {
      if (!rule || rule.active === false || !inWindow(rule) || !productFromCatalog(rule.add_slug)) return false;
      if (Array.isArray(rule.days) && rule.days.length && !rule.days.includes(day)) return false;
      if (rule.start_time && rule.end_time) {
        const inside = rule.start_time <= rule.end_time ? hm >= rule.start_time && hm <= rule.end_time : hm >= rule.start_time || hm <= rule.end_time;
        if (!inside) return false;
      }
      return true;
    });
  }
  function upsellRule(id) { return (extras.upsells || []).find(rule => rule && rule.id === id); }
  function promoPrice(rule) { const product = productFromCatalog(rule.add_slug); return product ? Math.min(Number(rule.price_usd), Number(product.price_usd)) : 0; }
  function promoSaving(rule) { const product = productFromCatalog(rule.add_slug); return product ? Math.max(0, Number(product.price_usd) - promoPrice(rule)) : 0; }
  function ruleForProduct(product) { return upsellRules().find(rule => (rule.when_categories || []).includes(product.category) && rule.add_slug !== product.slug); }
  function promoUnits(rule) { return cart.filter(line => line.promo === rule.id).reduce((sum, line) => sum + line.quantity, 0); }
  function promoAllowed(rule) {
    const units = cart.filter(line => !line.promo).reduce((sum, line) => { const product = productFromCatalog(line.slug); return sum + (product && (rule.when_categories || []).includes(product.category) ? line.quantity : 0); }, 0);
    return units * Math.max(1, Number(rule.max_per_item || 1));
  }
  function addPromoUnits(rule, quantity) {
    const product = productFromCatalog(rule.add_slug);
    if (!product || quantity < 1 || !productAvailability(product).canOrder) return false;
    const key = `${lineKey(product.slug, [], '')}::promo:${rule.id}`;
    const existing = cart.find(line => line.key === key);
    if (existing) existing.quantity = Math.min(99, existing.quantity + quantity);
    else cart.push({ slug: product.slug, quantity: Math.min(99, quantity), selections: [], note: '', needsReview: false, promo: rule.id, key });
    return true;
  }
  // Mantiene el carrito coherente: la promo solo vale mientras haya productos que la activen.
  function normalizePromos() {
    let changed = false;
    cart.filter(line => line.promo).forEach(line => {
      const rule = upsellRule(line.promo);
      if (!rule || rule.active === false || !inWindow(rule) || rule.add_slug !== line.slug) { delete line.promo; line.key = lineKey(line.slug, line.selections, line.note); changed = true; }
    });
    const merged = [];
    cart.forEach(line => { const same = merged.find(item => item.key === line.key); if (same) { same.quantity = Math.min(99, same.quantity + line.quantity); changed = true; } else merged.push(line); });
    cart = merged;
    upsellRules().forEach(rule => {
      let excess = promoUnits(rule) - promoAllowed(rule);
      if (excess <= 0) return;
      changed = true;
      for (let i = cart.length - 1; i >= 0 && excess > 0; i--) {
        if (cart[i].promo !== rule.id) continue;
        const cut = Math.min(excess, cart[i].quantity); cart[i].quantity -= cut; excess -= cut;
        if (cart[i].quantity <= 0) cart.splice(i, 1);
      }
    });
    return changed;
  }
  function upsellThumb(product) {
    const img = safeAssetPath(product.image);
    return img ? `<img src="${escapeHtml(img)}" alt="" width="52" height="52" loading="lazy">` : `<img src="${escapeHtml(activeThemeIsotipo('/assets/brand/cochi-isotipo-red.png'))}" alt="" width="34" height="36">`;
  }
  function renderCartUpsells() {
    const box = $('#cartUpsells');
    if (!box) return;
    const items = upsellRules().map(rule => ({ rule, product: productFromCatalog(rule.add_slug), remaining: promoAllowed(rule) - promoUnits(rule) }))
      .filter(item => item.remaining > 0 && productAvailability(item.product).canOrder);
    box.hidden = !items.length;
    box.innerHTML = items.map(({ rule, product, remaining }) => `<div class="upsell-strip"><span class="upsell-card__img">${upsellThumb(product)}</span><div class="upsell-card__copy"><strong>${escapeHtml(rule.title)}</strong><small>${escapeHtml(product.name)} a ${currencyUSD(promoPrice(rule))}${promoSaving(rule) > 0 ? ` <s>${currencyUSD(product.price_usd)}</s> · ahorras ${currencyUSD(promoSaving(rule))} c/u` : ''}</small></div><button type="button" class="upsell-add" data-upsell-add="${escapeHtml(rule.id)}">Agregar${remaining > 1 ? ` ${remaining}` : ''}</button></div>`).join('');
  }

  /* ---------- Contenido editable desde el panel admin ---------- */
  async function loadContent() {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 4500);
      const data = await fetch('/api/content', { cache: 'no-store', signal: controller.signal }).then(readJSONResponse).finally(() => window.clearTimeout(timer));
      couponsOn = Boolean(data && data.couponsEnabled);
      contentApi = data && Array.isArray(data.products) && data.products.length ? data : null;
    } catch { contentApi = null; }
    let fallback = {};
    try { fallback = await fetch('/data/extras.json', { cache: 'no-store' }).then(readJSONResponse); } catch { fallback = {}; }
    const pick = key => Array.isArray(contentApi?.[key]) ? contentApi[key] : (Array.isArray(fallback[key]) ? fallback[key] : []);
    extras = { announcements: pick('announcements'), upsells: pick('upsells'), flyers: pick('flyers'), testimonials: pick('testimonials') };
  }
  function flyerLink(link) {
    const value = String(link || '');
    if (value.startsWith('product:')) return { type: 'product', value: value.slice(8) };
    if (value.startsWith('https://')) return { type: 'url', value };
    return { type: 'anchor', value };
  }
  function renderFlyers() {
    const section = $('#flyers'), track = $('#flyersTrack');
    const items = (extras.flyers || []).filter(f => f && f.active !== false && inWindow(f) && safeAssetPath(f.image));
    section.hidden = !items.length;
    $$('[data-flyers-nav]').forEach(link => { link.hidden = !items.length; });
    if (!items.length) { track.innerHTML = ''; return; }
    track.innerHTML = items.map((flyer, index) => {
      const target = flyerLink(flyer.link);
      const label = escapeHtml(flyer.linkLabel || 'Ver más');
      const aria = escapeHtml(`${flyer.linkLabel || 'Ver más'}: ${flyer.title || 'flyer'}`);
      const until = flyer.end ? `<span class="flyer-card__until">Válido hasta el ${formatDate(flyer.end)}</span>` : '';
      const cta = !flyer.link ? '' : target.type === 'product'
        ? `<button type="button" class="flyer-card__cta" aria-label="${aria}" data-product-slug="${escapeHtml(target.value)}">${label} <svg class="ico" aria-hidden="true"><use href="#i-arrow"/></svg></button>`
        : `<a class="flyer-card__cta" aria-label="${aria}" href="${escapeHtml(target.value)}"${target.type === 'url' ? ' target="_blank" rel="noopener noreferrer"' : ''}>${label} <svg class="ico" aria-hidden="true"><use href="#i-arrow"/></svg></a>`;
      return `<article class="flyer-card" role="listitem" style="--tilt:${index % 2 ? 1.2 : -1.2}deg"><div class="flyer-card__media"><img src="${escapeHtml(safeAssetPath(flyer.image))}" alt="${escapeHtml(flyer.title || 'Flyer de Cochi')}" width="720" height="900" loading="lazy">${flyer.badge ? `<span class="flyer-card__badge">${escapeHtml(flyer.badge)}</span>` : ''}</div><div class="flyer-card__body">${flyer.title ? `<h3>${escapeHtml(flyer.title)}</h3>` : ''}${flyer.text ? `<p>${escapeHtml(flyer.text)}</p>` : ''}${until}${cta}</div></article>`;
    }).join('');
    prepReveal($$('.flyer-card', track));
  }
  function renderTestimonials() {
    const section = $('#comentarios'), grid = $('#testimonialsGrid');
    const items = (extras.testimonials || []).filter(t => t && t.active !== false && t.text);
    section.hidden = !items.length;
    if (!items.length) { grid.innerHTML = ''; return; }
    grid.innerHTML = items.map(t => `<figure class="quote-card"><blockquote>${escapeHtml(t.text)}</blockquote>${t.name ? `<figcaption>${escapeHtml(t.name)}</figcaption>` : ''}</figure>`).join('');
    prepReveal($$('.quote-card', grid));
  }
  function renderAnnouncements() {
    const list = (extras.announcements || []).map(a => String(a).trim()).filter(Boolean);
    const track = $('.announcement__track');
    if (!list.length || !track) return;
    const items = Array.from({ length: Math.ceil(10 / list.length) }, () => list).flat();
    const dot = '<span class="announcement__dot"></span>';
    const set = `<div class="announcement__set">${items.map(a => `<span>${escapeHtml(a)}</span>`).join(dot)}${dot}</div>`;
    track.innerHTML = set + set;
    const reader = $('.announcement .sr-only'); if (reader) reader.textContent = list.join(' · ');
  }
  function setupIntro() {
    const intro = $('#intro');
    return new Promise(resolve => {
      const finish = () => { document.body.classList.add('is-ready'); resolve(); };
      // Se salta automáticamente solo cuando el cliente entra directo al enlace de un plato compartido.
      const seen = /^#producto=/.test(location.hash || '');
      if (!intro || seen) { intro?.remove(); finish(); return; }
      document.documentElement.classList.add('is-intro'); setPageInert(true);
      let done = false;
      const onKey = event => { if (['Escape', 'Enter', ' '].includes(event.key)) { event.preventDefault(); dismiss(); } };
      document.addEventListener('keydown', onKey);
      const dismiss = () => {
        if (done) return; done = true;
        intro.classList.add('is-hidden');
        document.documentElement.classList.remove('is-intro'); setPageInert(false); document.removeEventListener('keydown', onKey);
        try { localStorage.setItem(INTRO_KEY, String(Date.now())); } catch { /* no storage */ }
        window.setTimeout(finish, reducedMotion ? 0 : 450);
        window.setTimeout(() => intro.remove(), reducedMotion ? 5 : 1000);
      };
      window.setTimeout(dismiss, reducedMotion ? 180 : 3950);
      $('#skipIntro')?.addEventListener('click', event => { event.stopPropagation(); dismiss(); });
      intro.addEventListener('click', dismiss, { once: true });
    });
  }
  let revealObserver = null, revealReady = false, lockedY = 0;
  function prepReveal(nodes) {
    nodes.forEach((node, i) => {
      node.classList.add('reveal', 'reveal--pop'); node.style.setProperty('--i', i % 6);
      if (revealReady) revealObserver ? revealObserver.observe(node) : node.classList.add('is-revealed');
    });
  }
  function setupReveal() {
    revealReady = true;
    const items = $$('.reveal');
    if (!('IntersectionObserver' in window) || reducedMotion) { items.forEach(item => item.classList.add('is-revealed')); return; }
    revealObserver = new IntersectionObserver(entries => entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      const el = entry.target; el.classList.add('is-revealed'); revealObserver.unobserve(el);
      window.setTimeout(() => el.classList.add('is-done'), 1500);
    }), { threshold: 0.12, rootMargin: '0px 0px -25px 0px' });
    items.forEach(item => revealObserver.observe(item));
  }
  function lockScroll() {
    if (document.body.classList.contains('locked')) return;
    lockedY = window.scrollY; document.body.style.top = `-${lockedY}px`; document.body.classList.add('locked');
  }
  function unlockScroll() {
    if (!document.body.classList.contains('locked')) return;
    document.body.classList.remove('locked'); document.body.style.top = '';
    window.scrollTo({ top: lockedY, behavior: 'instant' });
  }
  function splitWords(root, counter = { n: 0 }) {
    Array.from(root.childNodes).forEach(node => {
      if (node.nodeType === 3) {
        const frag = document.createDocumentFragment();
        node.textContent.split(/(\s+)/).forEach(token => {
          if (!token) return;
          if (/^\s+$/.test(token)) { frag.appendChild(document.createTextNode(token)); return; }
          const wrap = document.createElement('span'), inner = document.createElement('span');
          wrap.className = 'w'; inner.textContent = token; inner.style.setProperty('--i', counter.n++); wrap.appendChild(inner); frag.appendChild(wrap);
        });
        node.replaceWith(frag);
      } else if (node.nodeType === 1 && node.tagName !== 'BR') splitWords(node, counter);
    });
  }
  function splitHeadings() {
    $$('.hero h1, .section-heading h2, .menu-title-row h2, .dulce-copy h2, .sunday-copy h2, .attitude-copy h2').forEach(el => splitWords(el));
  }
  function bump(el) { if (!el) return; el.classList.remove('is-bump'); void el.offsetWidth; el.classList.add('is-bump'); }
  function flyToCart(from) {
    const bar = $('#mobileOrderBar button');
    const target = bar && bar.offsetParent !== null ? bar : $('.cart-trigger');
    bump(target);
    if (reducedMotion || !from || !target.animate) return;
    const to = target.getBoundingClientRect();
    const x0 = from.left + from.width / 2 - 22, y0 = from.top + from.height / 2 - 23;
    const x1 = to.left + to.width / 2 - 22, y1 = to.top + to.height / 2 - 23;
    const dot = document.createElement('img');
    dot.src = activeThemeIsotipo('/assets/brand/cochi-isotipo-red.png'); dot.alt = ''; dot.className = 'fly-dot';
    document.body.appendChild(dot);
    dot.animate([
      { transform: `translate(${x0}px,${y0}px) scale(.6) rotate(0deg)`, opacity: 1 },
      { transform: `translate(${(x0 + x1) / 2}px,${Math.min(y0, y1) - 110}px) scale(1.3) rotate(170deg)`, opacity: 1, offset: .5 },
      { transform: `translate(${x1}px,${y1}px) scale(.3) rotate(340deg)`, opacity: .9 }
    ], { duration: 780, easing: 'cubic-bezier(.45,0,.25,1)' }).onfinish = () => dot.remove();
  }
  function setupScrollFx() {
    let ticking = false;
    const update = () => {
      ticking = false;
      if (document.body.classList.contains('locked')) return;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      document.documentElement.style.setProperty('--sp', max > 0 ? Math.min(1, window.scrollY / max).toFixed(4) : 0);
      $('#top')?.classList.toggle('is-scrolled', window.scrollY > 12);
      document.documentElement.style.setProperty('--header-h', `${$('#top')?.offsetHeight || 70}px`);
      spyCategory();
    };
    window.addEventListener('resize', () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
    window.addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
    update();
  }
  function setupEvents() {
    // Se registran una sola vez (antes se sumaban cada vez que se abría la ficha y las cantidades saltaban de a dos).
    $('#productDialogContent').addEventListener('click', optionQuantityClick);
    $('#productDialogContent').addEventListener('change', optionInputChange);
    document.addEventListener('click', event => {
      const openButton = event.target.closest('[data-open-cart]');
      if (openButton) { event.preventDefault(); closeMobileNav(); openCart(); return; }
      const quickButton = event.target.closest('[data-quick-add]');
      if (quickButton) { event.preventDefault(); quickAdd(quickButton.dataset.quickAdd, quickButton); return; }
      const cardQty = event.target.closest('[data-card-qty]');
      if (cardQty) { changeCardQuantity(cardQty.dataset.slug, Number(cardQty.dataset.cardQty)); return; }
      const shareButton = event.target.closest('[data-share-product]');
      if (shareButton) { shareProduct(shareButton.dataset.shareProduct); return; }
      if (event.target.closest('[data-repeat-order]')) { repeatLastOrder(); return; }
      const productButton = event.target.closest('[data-product-slug],[data-add-product]');
      if (productButton && !productButton.disabled) {
        event.preventDefault();
        const slug = productButton.dataset.productSlug || productButton.dataset.addProduct;
        openProductDialog(slug);
        return;
      }
      const catButton = event.target.closest('[data-category]');
      if (catButton) { goToCategory(catButton.dataset.category || 'Todo'); return; }
      const qfButton = event.target.closest('[data-qf]');
      if (qfButton) {
        const qf = qfButton.dataset.qf || '';
        if (qf === 'dulce') {
          $('#cochi-dulce')?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
          return;
        }
        activeQuickFilter = activeQuickFilter === qf ? '' : qf;
        renderProducts();
        return;
      }
      const stepTarget = event.target.closest('[data-step-target]');
      if (stepTarget && stepTarget.classList.contains('is-done')) {
        const target = stepTarget.dataset.stepTarget;
        if (target === 'cart') setDrawerStep('cart');
        else if (target === 'checkout') setDrawerStep('checkout');
        return;
      }
      const filterButton = event.target.closest('[data-filter-category]');
      if (filterButton) { event.preventDefault(); goToCategory(filterButton.dataset.filterCategory || 'Todo'); return; }
      const qtyButton = event.target.closest('[data-line-qty]');
      if (qtyButton) { changeCartQuantity(qtyButton.dataset.lineKey, Number(qtyButton.dataset.lineQty)); return; }
      const removeButton = event.target.closest('[data-remove-line]');
      if (removeButton) { removeCartLine(removeButton.dataset.removeLine); return; }
      const upsellAdd = event.target.closest('[data-upsell-add]');
      if (upsellAdd) {
        const rule = upsellRule(upsellAdd.dataset.upsellAdd);
        if (rule && addPromoUnits(rule, promoAllowed(rule) - promoUnits(rule))) { saveCart(); renderCart(); showToast(`${productFromCatalog(rule.add_slug).name} agregado con promo.`); }
        return;
      }
      const editButton = event.target.closest('[data-edit-line]');
      if (editButton) {
        const line = cart.find(item => item.key === editButton.dataset.editLine);
        if (line) openProductDialog(line.slug, line.key);
        return;
      }
    });
    $('#closeCart').addEventListener('click', closeCart);
    $('#cartBackdrop').addEventListener('click', closeCart);
    $('#exploreFromCart').addEventListener('click', () => { closeCart(); $('#menu').scrollIntoView({ behavior:reducedMotion?'auto':'smooth' }); });
    $('#keepShoppingBtn')?.addEventListener('click', () => { closeCart(); $('#menu').scrollIntoView({ behavior:reducedMotion?'auto':'smooth' }); });
    $('#startCheckout').addEventListener('click', () => {
      if (config.ordersPaused) { showToast(orderScheduleMessage(), false); return; }
      if (!cart.length) return;
      if (cart.some(line => line.needsReview || !productAvailability(productFromCatalog(line.slug) || {}).canOrder)) {
        showToast('Edita los productos marcados y verifica su disponibilidad.', false); return;
      }
      setDrawerStep('checkout');
      renderModes(); updateTimingFields(); prefillCustomer(); renderCheckoutSummary(); $('#checkoutError').hidden = true;
      $('#checkoutView').scrollTop = 0;
      $('[name="customerName"]', $('#checkoutForm')).focus({ preventScroll:true });
    });
    $('#backToCart').addEventListener('click', () => { setDrawerStep('cart'); });
    $('#backToData').addEventListener('click', () => { setDrawerStep('checkout'); $('#cartDrawer').scrollTop = 0; $('#checkoutForm [name="customerName"]')?.focus({ preventScroll: true }); });
    $('#confirmSend').addEventListener('click', sendPendingOrder);
    $('#forgetData').addEventListener('click', forgetCustomer);
    $('#clearCart').addEventListener('click', () => { if (window.confirm('¿Vaciar tu pedido? Se quitarán todos los productos.')) { clearCart(); showToast('Tu pedido quedó vacío.'); } });
    $('#newOrderAfterSend').addEventListener('click', () => { clearCart(); pendingOrder = null; closeCart(); showToast('¡Gracias por pedir en Cochi! Guardamos tu pedido para repetirlo cuando quieras.'); });
    $('#couponApply').addEventListener('click', applyCoupon);
    $('#couponCode').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); applyCoupon(); } });
    $('#couponCode').addEventListener('input', () => { if (coupon && coupon.code !== $('#couponCode').value.trim().toUpperCase()) { coupon = null; $('#couponMsg').textContent = ''; renderCheckoutSummary(); } });
    $('#copyPay').addEventListener('click', copyPaymentInfo);
    $('#checkoutForm').addEventListener('submit', handleCheckoutSubmit);
    $('#checkoutForm').addEventListener('change', event => {
      if (event.target.name === 'orderMode') { updateDeliveryFields(); renderCheckoutSummary(); }
      if (event.target.name === 'orderTiming' || event.target.name === 'reservationDay' || event.target.name === 'reservationTime') {
        if (event.target.name === 'orderTiming') updateTimingFields();
        renderCheckoutSummary();
      }
    });
    $('#menuSearch').addEventListener('input', event => { activeSearch = event.target.value.trim(); renderProducts(); });
    $('#menuSearchClear')?.addEventListener('click', () => { activeSearch = ''; const input = $('#menuSearch'); if (input) { input.value = ''; input.focus(); } renderProducts(); });
    $('#mobileMenuToggle').addEventListener('click', () => {
      const nav = $('#mobileNav'); const expanded = $('#mobileMenuToggle').getAttribute('aria-expanded') === 'true';
      $('#mobileMenuToggle').setAttribute('aria-expanded', String(!expanded));
      nav.hidden = expanded;
    });
    $$('#mobileNav a').forEach(link => link.addEventListener('click', closeMobileNav));
    $('#productDialog').addEventListener('click', event => {
      if (event.target === $('#productDialog')) closeProductDialog();
    });
    $('#productDialog').addEventListener('close', () => {
      modalProduct = null; editingCartKey = null;
      if (!$('#cartDrawer').classList.contains('is-open')) unlockScroll();
    });
    $('.dialog-close-form').addEventListener('submit', event => { event.preventDefault(); closeProductDialog(); });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        if ($('#cartDrawer').classList.contains('is-open')) closeCart();
        if ($('#productDialog').open) closeProductDialog();
        closeMobileNav();
      }
    });
    setupScrollFx();
    $('#currentYear').textContent = new Date().getFullYear();
  }
  function closeMobileNav() {
    const nav = $('#mobileNav');
    if (!nav) return;
    nav.hidden = true; $('#mobileMenuToggle').setAttribute('aria-expanded','false');
  }

  async function boot() {
    const introDone = setupIntro();
    setupInstall(); setupMotionToggle();
    document.addEventListener('keydown', trapDrawerFocus);
    splitHeadings();
    setupEvents();
    updateScheduleNotice();
    await loadContent();
    await loadConfig();
    await loadProducts();
    loadCart();
    lastHappyHourActive = happyHourState().isActiveNow;
    renderDailyDiscount(); renderHappyHour(); renderFeatured(); renderProducts(); renderDulceFeatured(); renderCart(); renderModes();
    renderFlyers(); renderTestimonials(); renderAnnouncements();
    $$('[data-price-of]').forEach(el => { const p = productFromCatalog(el.dataset.priceOf); if (p) el.textContent = currencyUSD(effectiveProductPrice(p)).replace('.00', ''); });
    updateScheduleNotice();
    window.setInterval(() => {
      updateScheduleNotice();
      renderDailyDiscount();
      renderHappyHour();
      const nowActive = happyHourState().isActiveNow;
      if (nowActive !== lastHappyHourActive) {
        lastHappyHourActive = nowActive;
        renderProducts();
        renderCart();
        $$('[data-price-of]').forEach(el => { const p = productFromCatalog(el.dataset.priceOf); if (p) el.textContent = currencyUSD(effectiveProductPrice(p)).replace('.00', ''); });
        showToast(nowActive ? '🍹 ¡Empezó el Happy Hour en Cochi! Precios con descuento activados.' : 'El horario de Happy Hour terminó por hoy.');
      }
    }, 30 * 1000); // activa o cierra el Happy Hour y el horario justo al minuto exacto
    await introDone;
    setupReveal();
    setupFab();
    openDeepLink();
    registerServiceWorker();
    // Sincroniza el carrito entre pestañas del mismo navegador.
    window.addEventListener('storage', event => {
      if (event.key === CART_KEY) { try { cart = hydrateCart(JSON.parse(event.newValue || '[]')); renderCart(); } catch {} }
    });
  }

  document.addEventListener('DOMContentLoaded', () => { boot().catch(error => { console.error('Cochi boot:', error); showToast('No se pudo cargar parte del menú. Actualiza la página e inténtalo otra vez.', false); }); });
})();

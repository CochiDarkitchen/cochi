(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Ordenadas por uso diario: lo que el equipo toca cada día va primero.
  const TABS = [['inicio', 'Inicio'], ['comandas', 'Comandas'], ['dulce', 'Cochi Dulce'], ['clientes', 'Clientes · Exportar'], ['estadisticas', 'Estadísticas'], ['productos', 'Productos'], ['tasa', 'Tasa y datos'], ['ofertas', 'Ofertas y avisos'], ['temas', 'Temas'], ['qr', 'QR y enlaces'], ['horario', 'Horario'], ['cupones', 'Cupones'], ['flyers', 'Flyers'], ['comentarios', 'Comentarios']];
  /* ---------- Estados de la comanda ---------- */
  const ACTIVE_STATUSES = ['confirmed', 'preparing', 'ready', 'delivered'];
  const hasTotal = o => o.finalTotalUSD !== null && o.finalTotalUSD !== undefined;
  const isConfirmed = o => ACTIVE_STATUSES.includes(o.status) && hasTotal(o);
  const isCancelled = o => o.status === 'cancelled';
  const isPending = o => !isConfirmed(o) && !isCancelled(o);
  const stageOf = o => (isCancelled(o) ? 'cancelled' : isPending(o) ? 'pending' : o.status);
  const STAGE_LABEL = { pending: 'Pendiente', confirmed: 'Confirmada', preparing: 'En preparación', ready: '¡Orden lista!', delivered: '¡Orden lista!', cancelled: 'Cancelada' };
  const stageLabel = o => (['ready', 'delivered'].includes(stageOf(o)) ? (o.mode === 'pickup' ? '¡Lista para retirar!' : '¡Orden lista · En camino!') : STAGE_LABEL[stageOf(o)]);
  const STAGE_CHIP = { pending: 'soon', confirmed: 'on', preparing: 'prep', ready: 'on', delivered: 'on', cancelled: 'off' };
  const NEXT_STAGE = { confirmed: 'preparing', preparing: 'ready' };
  const nextLabel = (o, stage) => (stage === 'preparing' ? 'Pasar a: en preparación' : '✅ ¡Marcar orden lista!');
  // Teléfonos venezolanos: 0412... o 412... se convierten a 58412... para que WhatsApp los abra bien.
  function waPhone(phone) {
    const digits = String(phone || '').replace(/\D/g, '');
    if (/^0\d{10}$/.test(digits)) return `58${digits.slice(1)}`;
    if (/^4\d{9}$/.test(digits)) return `58${digits}`;
    return digits;
  }
  const firstName = name => String(name || '').trim().split(/\s+/)[0] || '';
  function orderMessage(order, kind) {
    const hi = `¡Hola${firstName(order.name) ? ` ${firstName(order.name)}` : ''}!`;
    const total = hasTotal(order) ? Number(order.finalTotalUSD) : Number(order.total || 0);
    const rate = orderRate(order), bsText = rate > 0 ? ` (Bs. ${fmtBs(total * rate)})` : '';
    const pay = String(data?.settings?.paymentInfo || '').trim();
    const messages = {
      received: `${hi} Recibimos tu pedido ${order.id} en Cochi. En un momento te confirmamos el total${order.mode === 'pickup' ? '' : ' con el delivery'}.`,
      total: `${hi} Tu pedido ${order.id} quedó en ${moneyText(total)}${bsText}${order.mode === 'pickup' ? '' : ', con delivery incluido'}.${pay ? `\n\nDatos para el depósito:\n${pay}` : ''}\n\nApenas recibamos el depósito empezamos a prepararlo. ¡Gracias por pedir en Cochi!`,
      preparing: `${hi} Ya estamos preparando tu pedido ${order.id}. Te avisamos apenas ${order.mode === 'pickup' ? 'esté listo para retirar' : 'esté listo y salga para tu dirección'}.`,
      ready: order.mode === 'pickup' ? `${hi} ¡Tu orden ${order.id} de Cochi ya está lista para retirar! Te esperamos.` : `${hi} ¡Tu orden ${order.id} de Cochi ya está lista y va en camino! ¡Prepárate para el antojo!`,
      thanks: `${hi} Gracias por pedir en Cochi. ¿Qué tal estuvo todo? Tu opinión nos ayuda muchísimo.`
    };
    return messages[kind] || '';
  }
  const WA_FOR_STAGE = { pending: ['received', 'Avisar que lo recibimos'], confirmed: ['total', 'Enviar total y datos de pago'], preparing: ['preparing', 'Avisar: en preparación'], ready: ['ready', '📲 Avisar: ¡Tu orden está lista!'], delivered: ['thanks', 'Pedir opinión'] };
  const SOUND_KEY = 'cochi-admin-sound';
  let soundOn = (() => { try { return localStorage.getItem(SOUND_KEY) !== '0'; } catch { return true; } })();
  let knownOrderIds = null, pollTimer = null, orderFilter = 'todas', comandasDatePeriod = 'todas', comandasCustomDate = '', orderQuery = '', ordersToday = false, productFilter = 'todos', productCatFilter = 'todas', stockQuery = '', compactOrders = false, selectedOrderId = null, customerSort = 'recientes';
  function beep() {
    if (!soundOn) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [[880, 0], [1175, 0.18], [1568, 0.36]].forEach(([freq, at]) => {
        const osc = ctx.createOscillator(), gain = ctx.createGain();
        osc.frequency.value = freq; osc.type = 'sine'; osc.connect(gain); gain.connect(ctx.destination);
        gain.gain.setValueAtTime(0.0001, ctx.currentTime + at); gain.gain.exponentialRampToValueAtTime(0.35, ctx.currentTime + at + 0.02); gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.16);
        osc.start(ctx.currentTime + at); osc.stop(ctx.currentTime + at + 0.18);
      });
      setTimeout(() => ctx.close(), 900);
    } catch { /* sin audio */ }
  }
  function updateTitle() { const n = orders.filter(isPending).length; document.title = n ? `(${n}) Panel Cochi` : 'Panel Cochi'; }
  const isToday = value => value && new Date(value).toLocaleDateString('en-CA', { timeZone: 'America/Caracas' }) === today();
  const userIsBusy = () => Boolean(preview) || Boolean(editorState) || (document.activeElement && $('#panel')?.contains(document.activeElement) && document.activeElement.matches('input,textarea,select'));

  /* ---------- Respaldo local en navegador para ventas y clientes manuales ---------- */
  const LOCAL_ORDERS_KEY = 'cochi_local_orders_v1';
  const LOCAL_CUSTOMERS_KEY = 'cochi_local_customers_v1';
  const LOCAL_DELETED_ORDERS_KEY = 'cochi_deleted_orders_v1';
  function readLocalList(key) {
    try { const parsed = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
  }
  function writeLocalList(key, arr) {
    try { localStorage.setItem(key, JSON.stringify(arr)); } catch { /* sin almacenamiento */ }
  }
  function mergeOrdersWithLocal(serverList) {
    const deleted = new Set(readLocalList(LOCAL_DELETED_ORDERS_KEY).map(String));
    const map = new Map();
    (Array.isArray(serverList) ? serverList : []).forEach(o => {
      if (o && o.id && !deleted.has(String(o.id))) map.set(String(o.id), o);
    });
    readLocalList(LOCAL_ORDERS_KEY).forEach(lo => {
      if (!lo || !lo.id || deleted.has(String(lo.id))) return;
      const prev = map.get(String(lo.id));
      if (!prev || String(lo.updatedAt || lo.createdAt || '') >= String(prev.updatedAt || prev.createdAt || '')) {
        map.set(String(lo.id), lo);
      }
    });
    return [...map.values()].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }
  function saveOrderLocally(order) {
    if (!order || !order.id) return;
    const deleted = readLocalList(LOCAL_DELETED_ORDERS_KEY).filter(id => String(id) !== String(order.id));
    writeLocalList(LOCAL_DELETED_ORDERS_KEY, deleted);
    const list = readLocalList(LOCAL_ORDERS_KEY).filter(o => String(o?.id) !== String(order.id));
    list.unshift(order);
    writeLocalList(LOCAL_ORDERS_KEY, list.slice(0, 1500));
  }
  function removeOrderLocally(orderId) {
    const deleted = [...new Set([...readLocalList(LOCAL_DELETED_ORDERS_KEY).map(String), String(orderId)])];
    writeLocalList(LOCAL_DELETED_ORDERS_KEY, deleted.slice(-500));
    writeLocalList(LOCAL_ORDERS_KEY, readLocalList(LOCAL_ORDERS_KEY).filter(o => String(o?.id) !== String(orderId)));
  }
  function mergeCustomersWithLocal(serverList) {
    const map = new Map();
    const keyOf = c => String(c?.phone || '').replace(/\D/g, '').slice(-10) || String(c?.id || '');
    (Array.isArray(serverList) ? serverList : []).forEach(c => { if (c) map.set(keyOf(c), c); });
    readLocalList(LOCAL_CUSTOMERS_KEY).forEach(lc => {
      if (!lc) return;
      const k = keyOf(lc);
      const prev = map.get(k);
      if (!prev || String(lc.updatedAt || '') >= String(prev.updatedAt || '')) {
        map.set(k, { ...(prev || {}), ...lc, orders: prev?.orders?.length ? prev.orders : (lc.orders || []) });
      }
    });
    return [...map.values()];
  }
  function saveCustomerLocally(cust) {
    if (!cust) return;
    const norm = String(cust.phone || '').replace(/\D/g, '').slice(-10);
    const list = readLocalList(LOCAL_CUSTOMERS_KEY).filter(c => {
      const cn = String(c?.phone || '').replace(/\D/g, '').slice(-10);
      return !(String(c?.id) === String(cust.id) || (norm && cn === norm));
    });
    list.unshift(cust);
    writeLocalList(LOCAL_CUSTOMERS_KEY, list.slice(0, 1000));
  }

  async function pollOrders() {
    if (!['inicio', 'comandas'].includes(tab)) return;
    try {
      const fresh = mergeOrdersWithLocal(storage !== 'none' ? ((await api('orders')).orders || []) : []);
      const newOnes = knownOrderIds ? fresh.filter(o => !knownOrderIds.has(String(o.id))) : [];
      knownOrderIds = new Set(fresh.map(o => String(o.id)));
      orders = fresh; updateTitle();
      if (newOnes.length) { beep(); toast(newOnes.length === 1 ? `Nuevo pedido de ${newOnes[0].name} (${newOnes[0].id}).` : `${newOnes.length} pedidos nuevos.`); }
      if (!userIsBusy()) render();
    } catch (error) { if (error.status === 401) showLogin('Tu sesión venció. Entra de nuevo.'); }
  }
  function startPolling() { if (!pollTimer) pollTimer = setInterval(pollOrders, 30000); }
  // Archivo CSV que abre bien en Excel en español (separado por punto y coma, con acentos).
  function downloadCsv(filename, rows) {
    const cell = value => { const text = String(value ?? '').replace(/\r?\n/g, ' '); return /[";]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
    const blob = new Blob(['\uFEFF' + rows.map(row => row.map(cell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = filename; document.body.appendChild(link); link.click();
    setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 15000);
  }
  function downloadExcelHtml(filename, html) {
    const blob = new Blob([html], { type: 'application/vnd.ms-excel;charset=utf-8' });
    const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = filename; document.body.appendChild(link); link.click();
    setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 15000);
  }
  const csvNumber = n => (Number(n) || 0).toFixed(2).replace('.', ',');
  const yesterday = () => new Date(Date.now() - 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Caracas' });
  let customerExportFilter = 'all', salesReportPeriod = 'hoy', salesReportStatus = 'validas', salesCustomDate = yesterday(), customerCustomDate = yesterday(), dulcePeriod = 'esta_semana', currentReportHtml = '', currentReportFilename = 'reporte-cochi.html';
  let editorState = null;
  const SOURCE_LABELS = { whatsapp: '💬 WhatsApp', llamada: '📞 Llamada', mostrador: '🏪 En persona / Mostrador', web: '🌐 Menú Web' };
  const sourceLabel = s => SOURCE_LABELS[s] || '💬 WhatsApp';
  function caracasDayString(value) {
    if (!value) return '';
    try { return new Date(value).toLocaleDateString('en-CA', { timeZone: 'America/Caracas' }); } catch { return ''; }
  }
  const orderDay = caracasDayString;
  function weekdayLabel(value) {
    if (!value) return '—';
    try {
      const d = /^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? new Date(`${value}T12:00:00-04:00`) : new Date(value);
      if (Number.isNaN(d.getTime())) return '—';
      const raw = new Intl.DateTimeFormat('es-VE', { timeZone: 'America/Caracas', weekday: 'long' }).format(d);
      return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : '—';
    } catch { return '—'; }
  }
  function dateShort(value) {
    if (!value) return '—';
    try {
      const d = /^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? new Date(`${value}T12:00:00-04:00`) : new Date(value);
      if (Number.isNaN(d.getTime())) return '—';
      return new Intl.DateTimeFormat('es-VE', { timeZone: 'America/Caracas', day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
    } catch { return '—'; }
  }
  function timeShort(value) {
    if (!value) return '';
    try {
      const d = new Date(value);
      if (Number.isNaN(d.getTime())) return '';
      return new Intl.DateTimeFormat('es-VE', { timeZone: 'America/Caracas', hour: '2-digit', minute: '2-digit', hour12: true }).format(d);
    } catch { return ''; }
  }
  function formatYmdWithDay(ymd) {
    if (!ymd) return '';
    return `${weekdayLabel(ymd)} ${dateShort(ymd)}`;
  }
  function dayRelativeTag(value) {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? String(value) : caracasDayString(value);
    if (!d) return '';
    if (d === today()) return 'HOY';
    if (d === yesterday()) return 'AYER';
    return '';
  }
  function fullDayDateTime(value) {
    if (!value) return 'Fecha no disponible';
    const rel = dayRelativeTag(value);
    const t = timeShort(value);
    return `${rel ? `[${rel}] ` : ''}${weekdayLabel(value)} ${dateShort(value)}${t ? ` · ${t}` : ''}`;
  }
  function dayBadgeHtml(value) {
    if (!value) return '<span class="day-badge">Sin fecha</span>';
    const rel = dayRelativeTag(value);
    const cls = rel === 'HOY' ? ' day-badge--today' : rel === 'AYER' ? ' day-badge--yesterday' : '';
    return `<span class="day-badge${cls}">${rel ? `<b>${rel}</b> · ` : ''}${esc(weekdayLabel(value))} ${esc(dateShort(value))}</span>`;
  }
  function salesReportRange(period = salesReportPeriod, customTarget = '') {
    const t = today(), y = yesterday();
    const now = new Date();
    const wk = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Caracas', weekday: 'short' }).format(now);
    const dayIdx = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(wk);
    const friOffset = dayIdx === 5 ? 0 : dayIdx === 6 ? -1 : dayIdx === 0 ? -2 : -(dayIdx + 2);
    const shiftDate = offset => new Date(now.getTime() + offset * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Caracas' });
    const friDate = shiftDate(friOffset);
    const sunDate = shiftDate(dayIdx >= 1 && dayIdx <= 4 ? (7 - dayIdx) : (friOffset + 2));
    const monthPrefix = t.slice(0, 7);
    const monthName = new Intl.DateTimeFormat('es-VE', { timeZone: 'America/Caracas', month: 'long', year: 'numeric' }).format(now);
    if (period === 'hoy') return { id: 'hoy', dateDefault: t, label: `Hoy · ${formatYmdWithDay(t)}`, match: o => caracasDayString(o.createdAt) === t };
    if (period === 'ayer') return { id: 'ayer', dateDefault: y, label: `Ayer · ${formatYmdWithDay(y)}`, match: o => caracasDayString(o.createdAt) === y };
    if (period === 'fecha') {
      const target = customTarget || salesCustomDate || y;
      return { id: 'fecha', dateDefault: target, label: `Día ${formatYmdWithDay(target)}`, match: o => caracasDayString(o.createdAt) === target };
    }
    if (period === 'finde') return { id: 'finde', dateDefault: t, label: `Este fin de semana (${formatYmdWithDay(friDate)} al ${formatYmdWithDay(sunDate)})`, match: o => { const d = caracasDayString(o.createdAt); return d >= friDate && d <= sunDate; } };
    if (period === 'mes') return { id: 'mes', dateDefault: t, label: `Este mes (${monthName})`, match: o => caracasDayString(o.createdAt).startsWith(monthPrefix) };
    if (period === '7dias') return { id: '7dias', dateDefault: t, label: 'Últimos 7 días', match: o => o.createdAt && (Date.now() - new Date(o.createdAt).getTime() <= 7 * 86400000) };
    return { id: 'todo', dateDefault: t, label: 'Todas las fechas (Historial completo)', match: () => true };
  }
  function comandasDateRange() {
    if (comandasDatePeriod === 'todas') return salesReportRange('todo');
    if (comandasDatePeriod === 'fecha') return salesReportRange('fecha', comandasCustomDate || yesterday());
    return salesReportRange(comandasDatePeriod);
  }
  function filteredComandasList() {
    const q = orderQuery.trim().toLowerCase();
    const dateRange = comandasDateRange();
    const matchesStage = o => {
      const st = stageOf(o);
      if (orderFilter === 'todas') return st !== 'cancelled';
      if (orderFilter === 'historial') return true;
      if (orderFilter === 'encurso') return ['confirmed', 'preparing'].includes(st);
      if (orderFilter === 'ready') return ['ready', 'delivered'].includes(st);
      return st === orderFilter;
    };
    return orders.filter(o => o && matchesStage(o) && dateRange.match(o) && (!ordersToday || isToday(o.createdAt)) && (!q || `${o.id} ${o.name} ${o.phone} ${o.sector || ''} ${o.address || ''} ${weekdayLabel(o.createdAt)} ${dateShort(o.createdAt)}`.toLowerCase().includes(q)));
  }
  function salesReportOrders() {
    const range = salesReportRange(salesReportPeriod);
    return orders.filter(o => {
      if (!o || !range.match(o)) return false;
      if (!splitOrderByBrand(o).hasCochi) return false;
      if (salesReportStatus === 'confirmadas') return isConfirmed(o);
      if (salesReportStatus === 'validas') return !isCancelled(o);
      return true;
    });
  }
  const normBrandText = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  function isDulceProduct(prod) {
    if (!prod) return false;
    if (prod.brand === 'dulce') return true;
    if (prod.brand === 'cochi') return false;
    const cat = normBrandText(prod.category);
    return cat === 'postres' || cat.includes('cochi dulce');
  }
  function isDulceItem(item) {
    if (!item) return false;
    if (item.brand === 'dulce') return true;
    if (item.brand === 'cochi') return false;
    const slug = String(item.slug || '').trim().toLowerCase();
    const nameNorm = normBrandText(item.name);
    const catalog = Array.isArray(data?.products) ? data.products : [];
    const matched = catalog.find(p => (slug && slug !== 'manual' && p.slug === slug) || (nameNorm && normBrandText(p.name) === nameNorm));
    if (matched) return isDulceProduct(matched);
    return /\b(marquesa|brownie|cochi\s*dulce)\b/.test(nameNorm);
  }
  function itemLineAmount(it) {
    return round2(Number(it?.lineTotal ?? (Number(it?.unitPrice || 0) * Number(it?.quantity || 1))) || 0);
  }
  // Separa los productos propios de Cochi de los postres de Cochi Dulce (empresa aparte donde Cochi gana $0).
  function splitOrderByBrand(order) {
    const allItems = Array.isArray(order?.items) ? order.items : [];
    if (!allItems.length) {
      const net = Math.max(0, round2(Number(order?.total ?? order?.productsTotal) || 0));
      const deliv = order?.mode === 'pickup' ? 0 : Math.max(0, round2(Number(order?.deliveryFeeUSD) || 0));
      return {
        cochiItems: [], dulceItems: [], hasCochi: true, hasDulce: false,
        cochiUnits: 0, dulceUnits: 0,
        cochiGross: net, cochiDiscount: round2(Number(order?.discount) || 0), cochiNet: net,
        dulceTotal: 0, deliveryFee: deliv,
        cochiExportPaid: round2(net + deliv),
        customerTotalPaid: round2(Number(order?.finalTotalUSD ?? (net + deliv)) || 0)
      };
    }
    const cochiItems = [];
    const dulceItems = [];
    allItems.forEach(it => { if (isDulceItem(it)) dulceItems.push(it); else cochiItems.push(it); });
    const cochiGross = round2(cochiItems.reduce((s, it) => s + itemLineAmount(it), 0));
    const dulceTotal = round2(dulceItems.reduce((s, it) => s + itemLineAmount(it), 0));
    const cochiUnits = cochiItems.reduce((s, it) => s + (Number(it.quantity) || 0), 0);
    const dulceUnits = dulceItems.reduce((s, it) => s + (Number(it.quantity) || 0), 0);
    const rawDiscount = Math.max(0, round2(Number(order?.discount) || 0));
    const cochiDiscount = Math.min(cochiGross, rawDiscount);
    const cochiNet = dulceItems.length === 0 && order?.total !== undefined
      ? Math.max(0, round2(Number(order.total) || 0))
      : round2(Math.max(0, cochiGross - cochiDiscount));
    const deliveryFee = order?.mode === 'pickup' ? 0 : Math.max(0, round2(Number(order?.deliveryFeeUSD) || 0));
    const customerTotalPaid = hasTotal(order)
      ? round2(Number(order.finalTotalUSD) || 0)
      : round2(cochiNet + dulceTotal + deliveryFee);
    return {
      cochiItems,
      dulceItems,
      hasCochi: cochiItems.length > 0,
      hasDulce: dulceItems.length > 0,
      cochiUnits,
      dulceUnits,
      cochiGross,
      cochiDiscount,
      cochiNet,
      dulceTotal,
      deliveryFee,
      cochiExportPaid: round2(cochiNet + deliveryFee),
      customerTotalPaid
    };
  }
  const cochiOnlyOrders = list => (Array.isArray(list) ? list : []).filter(o => o && splitOrderByBrand(o).hasCochi);
  function recentDaysList(count = 7) {
    return Array.from({ length: count }, (_, offset) => {
      const ymd = new Date(Date.now() - offset * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Caracas' });
      const wk = weekdayLabel(ymd);
      const dm = dateShort(ymd).slice(0, 5);
      return {
        ymd,
        offset,
        weekday: wk,
        dm,
        pillLabel: offset === 0 ? `📅 Hoy (${wk})` : offset === 1 ? `📆 Ayer (${wk})` : `${wk} ${dm}`,
        fullLabel: formatYmdWithDay(ymd)
      };
    });
  }
  function renderDatePickerAndWhatsAppBox({ context, selectedDate }) {
    const target = selectedDate || yesterday();
    const inputId = context === 'comandas' ? 'comandasCustomDateInput' : context === 'sales' ? 'salesCustomDateInput' : 'customerCustomDateInput';
    const recentPills = recentDaysList(7).map(d => `<button type="button" class="fchip fchip--sub${target === d.ymd ? ' is-on' : ''}" data-act="pickContextDate" data-context="${esc(context)}" data-date="${esc(d.ymd)}">${esc(d.pillLabel)}</button>`).join('');
    return `<div class="date-order-box">
      <div class="date-order-box__days">
        <small>📌 Elegir día rápido (ej. si hoy es sábado y quieres ver o anotar del jueves):</small>
        <div class="filters">${recentPills}</div>
      </div>
      <div class="date-order-box__bar">
        <label class="field" style="max-width:230px">O elegir fecha en calendario<input type="date" id="${inputId}" value="${esc(target)}"></label>
        <div class="date-order-box__info">${dayBadgeHtml(target)}</div>
        <div class="date-order-box__actions">
          <button type="button" class="btn btn--wa" data-act="openNewOrderModal" data-preset-source="whatsapp" data-default-date="${esc(target)}">💬 + Hacer orden de WhatsApp del ${esc(weekdayLabel(target))} (${esc(dateShort(target).slice(0, 5))})</button>
          <button type="button" class="btn btn--small" data-act="openNewOrderModal" data-preset-source="mostrador" data-default-date="${esc(target)}">🏪 + Mostrador / Llamada de ese día</button>
        </div>
      </div>
    </div>`;
  }
  function caracasWeekInfo(value) {
    const ymd = /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? String(value) : caracasDayString(value || new Date().toISOString());
    const base = new Date(`${ymd || today()}T12:00:00-04:00`);
    const wk = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Caracas', weekday: 'short' }).format(base);
    const dayIdx = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(wk);
    // Semana de Lunes a Domingo
    const monOffset = dayIdx === 0 ? -6 : (1 - dayIdx);
    const monDate = new Date(base.getTime() + monOffset * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Caracas' });
    const sunDate = new Date(base.getTime() + (monOffset + 6) * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Caracas' });
    return {
      weekKey: monDate,
      monDate,
      sunDate,
      label: `Semana del Lun ${dateShort(monDate).slice(0, 5)} al Dom ${dateShort(sunDate)}`
    };
  }
  function formatOrderDishes(order, separator = ' · ', { onlyBrand = '' } = {}) {
    const items = (order.items || []).filter(it => {
      if (onlyBrand === 'cochi') return !isDulceItem(it);
      if (onlyBrand === 'dulce') return isDulceItem(it);
      return true;
    });
    return items.map(it => {
      const opts = (it.options || []).map(o => `${o.groupName}: ${o.choiceLabel}${Number(o.quantity) > 1 ? ` x${o.quantity}` : ''}`).join(', ');
      const note = it.note ? ` [Nota: ${it.note}]` : '';
      const lineAmt = moneyText(itemLineAmount(it));
      const dulceTag = !onlyBrand && isDulceItem(it) ? ' [Cochi Dulce]' : '';
      return `${it.quantity}x ${it.name}${dulceTag}${opts ? ` (${opts})` : ''}${note} (${lineAmt})`;
    }).join(separator);
  }
  function orderModalityLabel(order) {
    const base = order.mode === 'pickup' ? 'Para llevar / Retiro en local' : `Delivery externo${order.deliveryPartner && order.deliveryPartner !== 'Servicio de delivery externo' ? ` (${order.deliveryPartner})` : ''}`;
    const res = order.isReservation && order.reservationDay ? ` · Reserva: ${order.reservationDay}${order.reservationTime ? ` ${order.reservationTime}` : ''}` : '';
    return base + res;
  }
  function orderFulfillmentLabel(order) {
    const st = stageOf(order);
    if (st === 'ready' || st === 'delivered') return order.mode === 'pickup' ? '¡Listo para retirar!' : '¡Orden lista · En camino!';
    if (st === 'preparing') return 'En preparación';
    if (st === 'confirmed') return 'Confirmado';
    if (st === 'cancelled') return 'Cancelado';
    return 'Pendiente por confirmar';
  }
  function adminHappyHourStatus(hh) {
    if (!hh || hh.enabled === false) return { active: false, label: '⚪ Apagado manualmente', cls: 'chip--off' };
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Caracas', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
    const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
    const nowMin = Number(p.hour) * 60 + Number(p.minute);
    const toMin = s => { const [h, m] = String(s || '00:00').split(':').map(Number); return h * 60 + m; };
    const fromM = toMin(hh.from || '17:00'), toM = toMin(hh.to === '23:59' ? '24:00' : (hh.to || '23:30'));
    const days = Array.isArray(hh.days) ? hh.days : [];
    const isDay = !days.length || days.includes(day);
    const isPrevDay = !days.length || days.includes((day + 6) % 7);
    const active = fromM < toM ? (isDay && nowMin >= fromM && nowMin < toM) : ((isDay && nowMin >= fromM) || (isPrevDay && nowMin < toM));
    if (active) return { active: true, label: `🟢 ACTIVO AHORA (${hh.from} a ${hh.to})`, cls: 'chip--on' };
    return { active: false, label: `⏰ Programado: se activará solo a las ${hh.from || '17:00'}`, cls: 'chip--soon' };
  }
  // Une la base de clientes con todos los pedidos históricos para que no falte ningún teléfono ni persona que haya pedido.
  function allDatabaseCustomers() {
    const byPhone = new Map();
    const norm = p => String(p || '').replace(/\D/g, '').slice(-10);
    (Array.isArray(customers) ? customers : []).forEach(c => {
      const key = norm(c.phone) || String(c.id || Math.random());
      byPhone.set(key, {
        ...c,
        orders: Array.isArray(c.orders) ? [...c.orders] : []
      });
    });
    (Array.isArray(orders) ? orders : []).forEach(o => {
      if (!o) return;
      const existingByOrder = [...byPhone.values()].find(c => Array.isArray(c.orders) && c.orders.some(x => String(x.id) === String(o.id)));
      const key = norm(o.phone) || (existingByOrder ? [...byPhone.entries()].find(([, v]) => v === existingByOrder)?.[0] : `ord-${o.id}`);
      if (!key) return;
      let entry = byPhone.get(key);
      if (!entry) {
        entry = {
          id: `ord-${key}`, name: o.name || 'Cliente Mostrador', phone: o.phone || 'Sin teléfono', email: o.email || '',
          source: o.source || 'whatsapp',
          address: o.address || '', sector: o.sector || '', reference: o.reference || '',
          marketingConsent: Boolean(o.marketingConsent && norm(o.phone).length >= 7), marketingChannel: o.marketingChannel || 'whatsapp',
          marketingConsentAt: o.marketingConsent && norm(o.phone).length >= 7 ? o.createdAt : null, orders: []
        };
        byPhone.set(key, entry);
      } else {
        if (!entry.name && o.name) entry.name = o.name;
        if (!entry.email && o.email) entry.email = o.email;
        if (!entry.address && o.address) entry.address = o.address;
        if (!entry.sector && o.sector) entry.sector = o.sector;
        if (!entry.reference && o.reference) entry.reference = o.reference;
        if (o.source) entry.source = o.source;
      }
      const existingIdx = entry.orders.findIndex(x => String(x.id) === String(o.id));
      if (existingIdx >= 0) entry.orders[existingIdx] = o;
      else if (o.id) entry.orders.push(o);
    });
    byPhone.forEach(entry => {
      entry.orders.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    });
    return [...byPhone.values()];
  }
  function filteredExportCustomers() {
    const all = allDatabaseCustomers();
    const q = customerQuery.trim().toLowerCase();
    const t = today(), y = yesterday();
    const spent = c => (Array.isArray(c.orders) ? c.orders : []).filter(o => !isCancelled(o)).reduce((sum, o) => sum + splitOrderByBrand(o).cochiNet, 0);
    const lastAt = c => String((Array.isArray(c.orders) && c.orders[0]?.createdAt) || '');
    const sorters = { recientes: (a, b) => lastAt(b).localeCompare(lastAt(a)), pedidos: (a, b) => (b.orders?.length || 0) - (a.orders?.length || 0), gasto: (a, b) => spent(b) - spent(a), nombre: (a, b) => String(a.name).localeCompare(String(b.name), 'es') };
    return all.filter(c => {
      const ords = Array.isArray(c.orders) ? c.orders : [];
      if (customerExportFilter === 'today') return ords.some(o => caracasDayString(o.createdAt) === t) || (!ords.length && caracasDayString(c.updatedAt) === t);
      if (customerExportFilter === 'yesterday') return ords.some(o => caracasDayString(o.createdAt) === y) || (!ords.length && caracasDayString(c.updatedAt) === y);
      if (customerExportFilter === 'custom_date') {
        const target = customerCustomDate || y;
        return ords.some(o => caracasDayString(o.createdAt) === target) || (!ords.length && caracasDayString(c.updatedAt) === target);
      }
      if (customerExportFilter === 'whatsapp') return Boolean(c.marketingConsent && c.marketingChannel !== 'email');
      if (customerExportFilter === 'frequent') return ords.filter(o => !isCancelled(o)).length >= 2;
      if (customerExportFilter === 'search' && q) return `${c.name} ${c.phone} ${c.email || ''} ${c.sector || ''}`.toLowerCase().includes(q);
      return true;
    }).sort(sorters[customerSort] || sorters.recientes);
  }
  const THEME_PRESETS = [
    { id: 'original', name: 'Cochi original', note: 'Rojo intenso y crema', colors: ['#eb140c', '#e6e0bf', '#211e1a'], palette: { primary:'#eb140c',primaryDark:'#c90f09',cream:'#e6e0bf',background:'#f5f0dc',surface:'#fbf7e9',text:'#211e1a',mutedText:'#60594e',border:'#211e1a',dulcePink:'#f1d6df',dulcePinkLight:'#faeaf0',dulceChocolate:'#4b2928',green:'#1f6644',white:'#fffdf7',redInk:'#bd0d07',announcementBg:'#eb140c',announcementText:'#fffdf7',announcementDot:'#e6e0bf',headerStripeStart:'#eb140c',headerStripeEnd:'#eb140c',featureGradientStart:'#b80f09',featureGradientEnd:'#ed261c' } },
    { id: 'black-friday', name: 'Black Friday (% BF)', note: 'Negro carbón, rojo fuego y dorado', colors: ['#0a0a0a', '#eb140c', '#f3c65f'], palette: { primary:'#eb140c',primaryDark:'#b80d07',cream:'#f3c65f',background:'#0a0a0a',surface:'#141414',text:'#faf6ee',mutedText:'#b8b0a2',border:'#faf6ee',dulcePink:'#1d1516',dulcePinkLight:'#f7e8ec',dulceChocolate:'#f3c65f',green:'#25a866',white:'#1c1b1a',redInk:'#ff5247',announcementBg:'#eb140c',announcementText:'#ffffff',announcementDot:'#0a0a0a',headerStripeStart:'#eb140c',headerStripeEnd:'#f3c65f',featureGradientStart:'#0a0a0a',featureGradientEnd:'#eb140c' } },
    { id: 'navidad', name: '🎄 Navidad Cochi', note: 'Verde pino oficial (#173D2B), crema cálido y gorro navideño', colors: ['#173d2b', '#782b35', '#f2ebdd'], palette: { primary:'#b22a38',primaryDark:'#782b35',cream:'#f2ebdd',background:'#173d2b',surface:'#1e4c36',text:'#f2ebdd',mutedText:'#c7d6cc',border:'#f2ebdd',dulcePink:'#24191c',dulcePinkLight:'#faf0ec',dulceChocolate:'#e5c168',green:'#2fb36d',white:'#1b4531',redInk:'#f2c96b',announcementBg:'#782b35',announcementText:'#f2ebdd',announcementDot:'#e5c168',headerStripeStart:'#b22a38',headerStripeEnd:'#e5c168',featureGradientStart:'#123122',featureGradientEnd:'#782b35' } },
    { id: 'ano-nuevo', name: 'Año Nuevo', note: 'Azul noche y champagne', colors: ['#11192c', '#d7b76a', '#f8f3e8'], palette: { primary:'#d7b76a',primaryDark:'#b89445',cream:'#e7cf91',background:'#11192c',surface:'#1c2740',text:'#f8f3e8',mutedText:'#c6c1b7',border:'#f8f3e8',dulcePink:'#30334b',dulcePinkLight:'#f4e9d1',dulceChocolate:'#d7b76a',green:'#8cae9c',white:'#fffaf0',redInk:'#e7cf91',announcementBg:'#0b1223',announcementText:'#e7cf91',announcementDot:'#e7cf91',headerStripeStart:'#d7b76a',headerStripeEnd:'#f7e6b2',featureGradientStart:'#1c2740',featureGradientEnd:'#d7b76a' } },
    { id: 'san-valentin', name: 'San Valentín', note: 'Rosa suave y borgoña', colors: ['#ae3456', '#efd4db', '#4b2330'], palette: { primary:'#ae3456',primaryDark:'#842542',cream:'#dca4b0',background:'#f5e6e8',surface:'#fff6f6',text:'#4b2330',mutedText:'#785765',border:'#4b2330',dulcePink:'#efd4db',dulcePinkLight:'#fff0f3',dulceChocolate:'#6a3046',green:'#52735e',white:'#fffafb',redInk:'#842542',announcementBg:'#842542',announcementText:'#fff0f3',announcementDot:'#f1c3cf',headerStripeStart:'#ae3456',headerStripeEnd:'#e7b2bf',featureGradientStart:'#ae3456',featureGradientEnd:'#e7b2bf' } }
  ];
  const THEME_COLOR_GROUPS = [
    { title: 'Colores principales', fields: [
      ['primary','Color principal','Botones, enlaces y acentos'], ['primaryDark','Color principal oscuro','Estados activos y variaciones'], ['cream','Color crema / acento','Detalles claros y fondos de apoyo'], ['background','Fondo general','Fondo principal de toda la página'], ['surface','Tarjetas y superficies','Tarjetas, paneles y bloques'], ['text','Texto principal','Títulos y textos principales'], ['mutedText','Texto secundario','Descripciones y textos suaves'], ['border','Bordes y divisores','El color se aplica con transparencia']
    ]},
    { title: 'Cochi Dulce y colores complementarios', fields: [
      ['dulcePink','Rosa Cochi Dulce','Fondos de la marca dulce'], ['dulcePinkLight','Rosa claro','Superficies claras de Cochi Dulce'], ['dulceChocolate','Chocolate','Textos y acentos de Cochi Dulce'], ['green','Verde complementario','Detalles y estados complementarios'], ['white','Blanco','Elementos de alto contraste'], ['redInk','Texto de acento','Textos destacados y etiquetas']
    ]},
    { title: 'Detalles de temporada', fields: [
      ['announcementBg','Fondo de la franja superior','Banda informativa del encabezado'], ['announcementText','Texto de la franja superior','Texto de la banda informativa'], ['announcementDot','Punto decorativo','Puntos de la banda superior'], ['headerStripeStart','Franja del encabezado – color 1','Primer tono de la línea decorativa'], ['headerStripeEnd','Franja del encabezado – color 2','Segundo tono de la línea decorativa'], ['featureGradientStart','Degradado de tarjetas – inicio','Inicio del degradado decorativo'], ['featureGradientEnd','Degradado de tarjetas – final','Final del degradado decorativo']
    ]}
  ];
  let data = null, tab = 'inicio', dirty = false, openSlug = null, query = '', storage = 'file', fromDefaults = false, toastTimer = null, customers = [], customerQuery = '', orders = [], feeDrafts = {}, preview = null, modalReturnFocus = null, currentReceiptHtml = '', ordersLimit = 50, statsPeriod = '30', selectedCustomerIds = new Set(), campaignText = '¡Hola {nombre}! Tenemos novedades en Cochi. Queremos compartirte nuestros nuevos platillos y promociones. Escríbenos por aquí para conocerlos.', campaignLinksReady = false;

  async function api(path, options = {}) {
    const response = await fetch(`/api/admin/${path}`, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...options });
    const raw = await response.text();
    let body = {}; try { body = raw ? JSON.parse(raw) : {}; } catch {}
    if (!response.ok) throw Object.assign(new Error(body.error || `El servidor respondió ${response.status}${raw && !body.error ? `: ${raw.slice(0, 180)}` : '.'}`), { status: response.status });
    return body;
  }
  function toast(text, bad = false) {
    const node = $('#toast'); node.textContent = text; node.className = `toast is-on${bad ? ' is-bad' : ''}`;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => node.classList.remove('is-on'), 3600);
  }
  const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Caracas' });
  const money = n => (Number.isFinite(Number(n)) ? Number(n) : 0).toFixed(2);
  const dateTime = value => value ? new Date(value).toLocaleString('es-VE', { timeZone: 'America/Caracas', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }) : 'Fecha no disponible';
  const caracasHour = value => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Caracas', hour: '2-digit', hourCycle: 'h23' }).format(new Date(value)));
  const waUrl = (phone, message = '') => `https://wa.me/${String(phone || '').replace(/\D/g, '')}${message ? `?text=${encodeURIComponent(message)}` : ''}`;
  const moneyText = n => `$${money(n)}`;
  /* ---------- Comanda: cálculo, vista previa e impresión ---------- */
  const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const fmtBs = n => new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(n) || 0);
  const orderBase = order => Math.max(0, Number(order.total ?? order.productsTotal ?? 0) || 0);
  const orderRate = order => Number(order.rateUsdToVes || data?.settings?.usdToVes || 0);
  // Devuelve el monto como número (0 a 999) o null si está vacío o es inválido.
  function parseFee(raw) {
    if (raw === null || raw === undefined || String(raw).trim() === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 && n <= 999 ? round2(n) : null;
  }
  // Mismas cuentas que hace el servidor al confirmar: total con descuento + delivery (retiro = 0).
  function draftOrder(order, fee) {
    const deliveryFeeUSD = order.mode === 'pickup' ? 0 : round2(fee);
    return { ...order, deliveryFeeUSD, finalTotalUSD: round2(orderBase(order) + deliveryFeeUSD) };
  }
  // Lo escrito en el campo se conserva aunque la lista se vuelva a dibujar.
  const feeValue = order => feeDrafts[order.id] !== undefined ? feeDrafts[order.id] : String(order.deliveryFeeUSD ?? data.settings.deliveryFeeUSD ?? '');
  function feeSummaryHtml(order, fee) {
    const ok = fee !== null, total = ok ? round2(orderBase(order) + fee) : 0, rate = orderRate(order);
    return `<span>Delivery</span><strong>${ok ? moneyText(fee) : '—'}</strong><span class="fee-total">Total a cobrar</span><strong class="fee-total">${ok ? moneyText(total) : '—'}</strong>${rate > 0 ? `<span class="muted">En bolívares (tasa ${money(rate)})</span><strong class="muted">${ok ? `Bs. ${fmtBs(total * rate)}` : '—'}</strong>` : ''}`;
  }
  // Actualiza el total y los avisos de una comanda mientras se escribe, sin redibujar toda la lista.
  function syncFee(input) {
    const id = input.dataset.orderFee, order = orders.find(o => String(o.id) === id); if (!order) return;
    feeDrafts[id] = input.value;
    const fee = parseFee(input.value);
    const summary = document.querySelector(`[data-fee-summary="${id}"]`); if (summary) summary.innerHTML = feeSummaryHtml(order, fee);
    const hint = document.querySelector(`[data-fee-hint="${id}"]`); if (hint) hint.hidden = fee !== null;
    document.querySelectorAll(`[data-act="feePreset"][data-order-id="${id}"]`).forEach(btn => btn.classList.toggle('is-on', fee !== null && Number(btn.dataset.fee) === fee));
    if (fee === null) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
  }

  // Documento completo de la comanda (58 mm). Es el mismo que se ve en la vista previa y el que se imprime.
  function receiptHtml(order) {
    const mode = order.mode === 'pickup' ? 'RETIRO' : 'DELIVERY';
    const items = (order.items || []).map(item => {
      const options = (item.options || []).map(option => `${esc(option.groupName)}: ${esc(option.choiceLabel)}${Number(option.quantity) > 1 ? ` x${esc(option.quantity)}` : ''}`).join('<br>');
      const note = item.note ? `<div class="sub"><em>Nota: ${esc(item.note)}</em></div>` : '';
      return `<div class="line"><div class="item-name">${esc(item.quantity)} x ${esc(item.name)}</div><div class="amount">${moneyText(item.lineTotal ?? (Number(item.unitPrice || 0) * Number(item.quantity || 1)))}</div>${options ? `<div class="sub">${options}</div>` : ''}${note}</div>`;
    }).join('');
    const finalTotal = Number(order.finalTotalUSD ?? order.total ?? 0);
    const rate = orderRate(order);
    const rateDate = order.rateDate || data?.settings?.exchangeRateDate || '';
    const bolivares = rate > 0 ? `Bs. ${fmtBs(finalTotal * rate)}` : '';
    return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Comanda ${esc(order.id)}</title><style>
      @page{size:58mm auto;margin:2mm}*{box-sizing:border-box}html,body{width:54mm;margin:0;padding:0;background:#fff;color:#000;font-family:Arial,sans-serif;font-size:10px;line-height:1.35}body{padding:1mm}.center{text-align:center}.brand{font-size:21px;font-weight:900;letter-spacing:1px}.muted{font-size:9px}.rule{border:0;border-top:1px dashed #000;margin:7px 0}.meta{display:flex;justify-content:space-between;gap:4px}.line{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:6px;padding:4px 0;border-bottom:1px dotted #777}.item-name{font-weight:700;overflow-wrap:anywhere}.amount{font-weight:700;white-space:nowrap;text-align:right}.sub{grid-column:1/-1;font-size:9px;padding-top:2px;overflow-wrap:anywhere}.totals{display:grid;gap:3px}.total{font-size:14px;font-weight:900}.address{overflow-wrap:anywhere}.footer{margin-top:8px;text-align:center;font-size:9px}
      @media screen{html{width:58mm;padding:2mm}body{width:54mm}}
      </style></head><body><header class="center"><div class="brand">COCHI</div><div class="muted">DARK KITCHEN · COMANDA</div></header><hr class="rule"><div class="meta"><strong>${esc(order.id)}</strong><span>${esc(fullDayDateTime(order.createdAt))}</span></div><p><strong>CLIENTE:</strong> ${esc(order.name)}<br><strong>CONTACTO:</strong> ${esc(order.phone)}<br><strong>MODALIDAD:</strong> ${mode}${order.isReservation && order.reservationDay ? `<br><strong>RESERVA:</strong> ${esc(order.reservationDay)}${order.reservationTime ? ` · ${esc(order.reservationTime)}` : ''}` : ''}</p>${order.mode !== 'pickup' ? `<p class="address"><strong>DIRECCIÓN:</strong> ${esc(order.address || 'No indicada')}<br><strong>SECTOR:</strong> ${esc(order.sector || '—')}<br><strong>REFERENCIA:</strong> ${esc(order.reference || '—')}</p>` : ''}<hr class="rule"><div><strong>DETALLE DEL PEDIDO</strong></div>${items || '<p>Sin detalle de productos.</p>'}<hr class="rule"><div class="totals"><div class="meta"><span>Productos</span><strong>${moneyText(order.productsTotal ?? (Number(order.total || 0) + Number(order.discount || 0)))}</strong></div>${Number(order.discount) > 0 ? `<div class="meta"><span>Descuento ${esc(order.couponCode || '')}</span><strong>-${moneyText(order.discount)}</strong></div>` : ''}<div class="meta"><span>Productos con descuento</span><strong>${moneyText(order.total)}</strong></div><div class="meta"><span>Delivery</span><strong>${moneyText(order.deliveryFeeUSD || 0)}</strong></div><hr class="rule"><div class="meta total"><span>TOTAL</span><strong>${moneyText(finalTotal)}</strong></div>${bolivares ? `<div class="meta"><span>Estimado en bolívares</span><strong>${esc(bolivares)}</strong></div><div class="muted">Tasa: ${money(rate)} Bs./USD · ${esc(rateDate)}</div>` : ''}</div>${order.notes ? `<hr class="rule"><strong>NOTAS:</strong><p>${esc(order.notes)}</p>` : ''}<hr class="rule"><div class="footer">Gracias por pedir en Cochi.<br>La actitud tiene sabor.</div></body></html>`;
  }

  /* Ventana de vista previa: muestra la comanda en un marco y la imprime desde ahí mismo,
     así lo que se ve es exactamente lo que sale en papel y el navegador no bloquea ventanas emergentes. */
  function loadFrame(html) {
    const frame = $('#receiptFrame'); currentReceiptHtml = html;
    return new Promise(resolve => {
      frame.onload = () => {
        frame.onload = null; sizeFrame();
        // Si el foco queda dentro de la comanda (p. ej. después de imprimir), Esc debe seguir cerrando la ventana.
        frame.contentDocument?.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); closePreview(); } });
        resolve();
      };
      frame.srcdoc = html;
    });
  }
  function sizeFrame() {
    const frame = $('#receiptFrame'), wrap = $('#paperWrap'), doc = frame.contentDocument; if (!doc?.documentElement) return;
    frame.style.height = '0px';
    const height = Math.ceil(doc.documentElement.scrollHeight);
    frame.style.height = `${height}px`;
    wrap.style.height = `${Math.ceil(height * (parseFloat(getComputedStyle(wrap).getPropertyValue('--zoom')) || 1.5))}px`;
  }
  function paintFoot() {
    const order = orders.find(o => String(o.id) === preview.id), confirmed = order ? isConfirmed(order) : false, busy = preview.saving ? 'disabled' : '';
    $('#modalFoot').innerHTML = confirmed
      ? `<button type="button" class="btn" data-act="closePreview">Cerrar</button><button type="button" class="btn btn--red" data-act="printPreview">${preview.printed ? 'Imprimir otra vez' : 'Imprimir'}</button>`
      : `<button type="button" class="btn" data-act="closePreview" ${busy}>Volver y editar</button><button type="button" class="btn btn--red" data-act="confirmAndPrint" ${busy}>${preview.saving ? 'Guardando…' : 'Confirmar e imprimir'}</button>`;
  }
  function paintNote(order, shown) {
    const confirmed = isConfirmed(order), pickup = order.mode === 'pickup';
    $('#modalTitle').textContent = `Vista previa · ${order.id}`;
    $('#modalNote').innerHTML = confirmed
      ? `<span class="chip chip--${STAGE_CHIP[stageOf(order)]}">${esc(stageLabel(order))}</span><span>Total guardado: <strong>${moneyText(shown.finalTotalUSD)}</strong>${pickup ? '' : ` (delivery ${moneyText(shown.deliveryFeeUSD)})`}</span>`
      : `<span class="chip chip--soon">Aún no confirmada</span><span>${pickup ? 'Retiro: sin delivery.' : `Delivery <strong>${moneyText(shown.deliveryFeeUSD)}</strong>.`} Total <strong>${moneyText(shown.finalTotalUSD)}</strong>. Se guarda al confirmar.</span>`;
  }
  async function openPreview(order, fee) {
    preview = { id: String(order.id), fee, saving: false, printed: false };
    modalReturnFocus = document.activeElement;
    const shown = isConfirmed(order) ? order : draftOrder(order, fee);
    $('#receiptModal').hidden = false; document.body.classList.add('modal-open');
    paintNote(order, shown); paintFoot();
    await loadFrame(receiptHtml(shown));
    $('#modalFoot .btn--red')?.focus();
  }
  function closePreview() {
    if (!preview || preview.saving) return;
    const id = preview.id, back = modalReturnFocus; preview = null; modalReturnFocus = null;
    $('#receiptModal').hidden = true; document.body.classList.remove('modal-open');
    const frame = $('#receiptFrame'); frame.onload = null; frame.srcdoc = '';
    (back && document.contains(back) ? back : document.querySelector(`[data-act="previewOrder"][data-order-id="${id}"]`))?.focus();
  }
  function printFrame() {
    const frame = $('#receiptFrame');
    try { frame.contentWindow.focus(); frame.contentWindow.print(); return true; }
    catch {
      // Algunos navegadores del teléfono no imprimen desde un marco: se abre la comanda en una ventana aparte.
      const win = window.open('', '_blank', 'width=380,height=760');
      if (!win) { toast('No se pudo abrir la impresión. Permite las ventanas emergentes e inténtalo otra vez.', true); return false; }
      win.document.open(); win.document.write(currentReceiptHtml.replace('</body>', '<script>requestAnimationFrame(()=>window.print());<\/script></body>')); win.document.close();
      return true;
    }
  }
  function ensureReportModalElements() {
    let modal = $('#reportModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.className = 'modal';
      modal.id = 'reportModal';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-labelledby', 'reportModalTitle');
      modal.hidden = true;
      modal.innerHTML = `<div class="modal__box modal__box--report"><header class="modal__head"><h2 id="reportModalTitle">Vista previa del reporte PDF</h2><button type="button" class="btn btn--ghost" data-act="closeReportModal">Cerrar</button></header><div class="modal__body modal__body--report"><iframe id="reportFrame" title="Vista previa del reporte para PDF o impresión"></iframe></div><footer class="modal__foot" id="reportModalFoot"></footer></div>`;
      document.body.appendChild(modal);
    }
    return {
      modal,
      title: modal.querySelector('#reportModalTitle'),
      frame: modal.querySelector('#reportFrame'),
      foot: modal.querySelector('#reportModalFoot')
    };
  }
  function closeReportModal() {
    const modal = $('#reportModal');
    if (modal) modal.hidden = true;
    const frame = $('#reportFrame');
    if (frame) { frame.onload = null; frame.srcdoc = ''; }
    if (!preview && !editorState) document.body.classList.remove('modal-open');
  }
  function printReportFrame() {
    const frame = $('#reportFrame');
    try {
      if (frame?.contentWindow) {
        frame.contentWindow.focus();
        frame.contentWindow.print();
        return true;
      }
    } catch { /* fallback abajo */ }
    const win = window.open('', '_blank', 'width=1080,height=800');
    if (win) {
      win.document.open();
      win.document.write(currentReportHtml);
      win.document.close();
      return true;
    }
    toast('Usa el botón "Descargar documento" abajo para abrir e imprimir el reporte.', true);
    return false;
  }
  function downloadReportHtml() {
    if (!currentReportHtml) return;
    const blob = new Blob([currentReportHtml], { type: 'text/html;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = currentReportFilename || `cochi-reporte-${today()}.html`;
    document.body.appendChild(link);
    link.click();
    setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 15000);
    toast('Documento del reporte descargado.');
  }
  function openPrintableReport(html, title = 'Vista previa de reporte · Guardar como PDF', filename = `cochi-reporte-${today()}.html`) {
    currentReportHtml = html;
    currentReportFilename = filename;
    const { modal, title: titleEl, frame, foot } = ensureReportModalElements();
    if (titleEl) titleEl.textContent = title;
    if (foot) {
      foot.innerHTML = `<div class="row" style="justify-content:space-between;width:100%"><button type="button" class="btn btn--small" data-act="downloadReportHtml">⬇️ Descargar documento (.html)</button><div class="row"><button type="button" class="btn" data-act="closeReportModal">Cerrar</button><button type="button" class="btn btn--red" data-act="printReportFrame">🖨️ Guardar como PDF / Imprimir</button></div></div>`;
    }
    const cleanHtml = String(html || '').replace(/<script>window\.addEventListener\('load'[\s\S]*?<\/script>/gi, '');
    modal.hidden = false;
    document.body.classList.add('modal-open');
    if (frame) {
      frame.onload = () => {
        frame.onload = null;
        setTimeout(() => { try { frame.contentWindow?.focus(); frame.contentWindow?.print(); } catch {} }, 220);
      };
      frame.srcdoc = cleanHtml;
    }
    toast('Reporte listo. En la ventana de impresión elige "Guardar como PDF" (o pulsa el botón rojo abajo).');
  }
  const bs = usd => new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format((Number(usd) || 0) * (Number(data.settings.usdToVes) || 0));
  function markDirty(value = true) {
    dirty = value;
    $('#savebar').classList.toggle('is-dirty', dirty);
    $('#saveState').textContent = dirty ? 'Hay cambios sin guardar' : 'Todo guardado';
    $('#saveBtn').disabled = !dirty || storage === 'none';
  }
  function setPath(path, value) {
    const parts = path.split('.'); let target = data;
    for (let i = 0; i < parts.length - 1; i++) target = target[parts[i]];
    target[parts.at(-1)] = value;
  }
  const categories = () => [...new Set(data.products.map(p => p.category))];
  const CAT_ICONS = {
    'Todas': '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></svg>',
    'Costillas a la BBQ': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3c4 2 7 6 7 11a7 7 0 0 1-14 0c0-3 1.5-5.5 3.5-7.5 0 2.5 1.5 4 3.5 4 0-3-.5-5.5 0-7.5Z"/></svg>',
    'Shawarmas': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 19 5M7 12l5 5M9 7c3-3 8-3 10-1s2 7-1 10l-7 4c-2 1-5-2-4-4l2-9Z"/></svg>',
    'Bandejas': '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 12h18M12 5v14"/></svg>',
    'Arroz chino': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11h16a8 8 0 0 1-16 0ZM2 11h20M7 19h10M9 7c0-2 1.5-3 1.5-3M14 7c0-2 1.5-3 1.5-3"/></svg>',
    'Churrasco': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5c5-2 12 1 13 6s-3 9-8 9-8-4-7-9 0-5 2-6Z"/><circle cx="11" cy="11" r="2"/></svg>',
    'Tenders y alitas': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4a5 5 0 0 1 4 8l-6 6a3 3 0 0 1-4-4l6-6a5 5 0 0 1 0-4ZM5 17a2 2 0 1 0 2 2"/></svg>',
    'Pollo asado': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 15h16M6 15a6 6 0 0 1 12 0M12 6v3"/></svg>',
    'Adicionales': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 10h12l-1.5 10h-9L6 10ZM8 10V5m4 5V4m4 6V5"/></svg>',
    'Bebidas': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 8h10l-1 12H8L7 8ZM6 8h12M12 8V4l3-1"/></svg>',
    'Postres': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a4 4 0 0 1 4 4c2 0 3.5 1.5 3.5 3.5S18 14 16 14H8c-2 0-3.5-1.5-3.5-3.5S6 7 8 7a4 4 0 0 1 4-4ZM7 14l1.5 7h7L17 14"/></svg>'
  };
  const TAB_ICONS = {
    inicio: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.8"/><rect x="14" y="3" width="7" height="7" rx="1.8"/><rect x="3" y="14" width="7" height="7" rx="1.8"/><rect x="14" y="14" width="7" height="7" rx="1.8"/></svg>',
    comandas: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12a2 2 0 0 1 2 2v16l-3-2-3 2-3-2-3 2-3-2V5a2 2 0 0 1 2-2Zm3 5h6m-6 4h6m-6 4h4"/></svg>',
    dulce: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a4 4 0 0 1 4 4c2 0 3.5 1.5 3.5 3.5S18 14 16 14H8c-2 0-3.5-1.5-3.5-3.5S6 7 8 7a4 4 0 0 1 4-4ZM7 14l1.5 7h7L17 14"/></svg>',
    productos: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11h16a8 8 0 0 1-16 0ZM3 11h18M8 19h8M12 4v3"/></svg>',
    tasa: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>',
    horario: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>',
    ofertas: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 2.4 5.2L20 8l-4 4 1 5.6-5-2.7-5 2.7 1-5.6-4-4 5.6-.8L12 2Z"/></svg>',
    cupones: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3a2 2 0 0 0 0 4v3a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-3a2 2 0 0 0 0-4V7Zm5 2v6m6-6v6"/></svg>',
    flyers: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="2.5"/><circle cx="9" cy="9" r="1.8"/><path d="m20 15-4.5-4.5L7 19"/></svg>',
    clientes: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M3 19a6 6 0 0 1 12 0m2-11a3 3 0 0 1 0 6m4 5a5 5 0 0 0-4-4.9"/></svg>',
    estadisticas: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V10m6 10V4m6 16v-7m5 7H3"/></svg>',
    comentarios: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a8 8 0 0 1-8 8H4l2.2-4.2A8 8 0 1 1 21 12Z"/></svg>',
    qr: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.2"/><rect x="14" y="3" width="7" height="7" rx="1.2"/><rect x="3" y="14" width="7" height="7" rx="1.2"/><path d="M14 14h3v3h-3zm4 0h3v7h-7v-3"/></svg>',
    temas: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18 2 2 0 0 0 2-2v-.5a1.5 1.5 0 0 1 1.5-1.5H17a4 4 0 0 0 4-4c0-5-4-10-9-10Z"/><circle cx="8.5" cy="10.5" r="1"/><circle cx="12" cy="7.5" r="1"/><circle cx="15.5" cy="10.5" r="1"/></svg>'
  };
  let qrCustomUrl = 'https://cochi.vercel.app/qr';
  function renderPosCategoryCards() {
    const cats = categories();
    const allInStock = data.products.filter(p => p.is_visible !== false && !p.is_coming_soon && p.available !== false).length;
    const list = [
      { id: 'todas', name: 'Todo el menú', inStock: allInStock, total: data.products.length, icon: CAT_ICONS['Todas'] },
      ...cats.map(cat => {
        const items = data.products.filter(p => p.category === cat);
        const inStock = items.filter(p => p.available !== false && !p.is_coming_soon).length;
        return { id: cat, name: cat, inStock, total: items.length, icon: CAT_ICONS[cat] || CAT_ICONS['Todas'] };
      })
    ];
    return `<div class="pos-cats" role="group" aria-label="Categorías del menú">${list.map(c => `<button type="button" class="pos-cat-card${productCatFilter === c.id ? ' is-on' : ''}" data-act="productCatFilter" data-cat="${esc(c.id)}" aria-pressed="${productCatFilter === c.id}"><span class="pos-cat-card__ico">${c.icon}</span><span class="pos-cat-card__copy"><strong>${esc(c.name)}</strong><small>${c.inStock} en stock</small></span></button>`).join('')}</div>`;
  }
  const slugify = text => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'producto';
  const sw = (path, checked, label) => `<label class="sw"><input type="checkbox" data-b="${path}" ${checked ? 'checked' : ''}><span></span>${label}</label>`;
  const field = (label, path, value, extra = '', hint = '') => `<label class="field">${label}<input data-b="${path}" value="${esc(value)}" ${extra}>${hint ? `<small>${hint}</small>` : ''}</label>`;
  const thumb = (src, cls = '') => `<span class="thumb">${src ? `<img src="${esc(src)}" alt="">` : '<img class="iso" src="/assets/brand/cochi-isotipo-red.png" alt="">'}</span>`.replace('class="thumb"', `class="thumb ${cls}"`);

  const windowStatus = o => { const t = today(); if (o.start && t < o.start) return ['Programada', 'soon']; if (o.end && t > o.end) return ['Vencida', 'off']; return o.start || o.end ? ['Vigente', 'on'] : ['Siempre visible', 'on']; };
  const dates = (path, o) => { const [label, kind] = windowStatus(o); return `<div class="row2">${field('Desde (opcional)', `${path}.start`, o.start || '', 'type="date" data-after="rerender"')}${field('Hasta (opcional)', `${path}.end`, o.end || '', 'type="date" data-after="rerender"')}</div><p class="chip chip--${kind}">${label}</p>`; };

  /* ---------- Pestañas ---------- */
  const VIEWS = {
    qr() {
      const qr = data.settings.qrLinks ||= {
        badge: '🔥 DARK KITCHEN · SABOR CON ACTITUD',
        title: 'EL ANTOJO TIENE NOMBRE',
        tagline: 'Bienvenido a Cochi. Toca una opción para explorar nuestro menú interactivo, escribirnos por WhatsApp o seguirnos en Instagram.',
        menuLabel: 'Ver Menú Digital y Pedir',
        menuSub: 'Shawarmas, costillas BBQ, bandejas y Cochi Dulce',
        menuUrl: '/',
        whatsappLabel: 'Contacto Directo · WhatsApp',
        whatsappSub: 'Escríbenos para atención, pedidos o reservas',
        whatsappNumber: '',
        whatsappMessage: '¡Hola, Cochi! Escaneé su código QR y quiero hacer una consulta.',
        instagramLabel: 'Síguenos en Instagram',
        instagramSub: 'Fotos, promos del día y novedades de Cochi',
        instagramUrl: 'https://www.instagram.com/cochi',
        cardNote: 'Trabajamos de viernes a domingo · Reservas activas entre semana'
      };
      const targetUrl = String(qrCustomUrl || 'https://cochi.vercel.app/qr').trim() || 'https://cochi.vercel.app/qr';
      let svgHtml = '';
      try {
        svgHtml = window.CochiQR ? window.CochiQR.toSvg(targetUrl, { fg: '#181614', bg: '#ffffff', margin: 3 }) : '';
      } catch (e) {
        svgHtml = `<p class="muted">${esc(e.message)}</p>`;
      }
      const effWa = qr.whatsappNumber || data.settings.whatsappNumber || '584242246392';
      return `<section class="card card--qr-hub">
        <div class="section-head">
          <div>
            <h2>📱 Agregador de enlaces y Código QR (/qr)</h2>
            <p class="card__intro">Apartado móvil oculto estilo <strong>Linktree</strong> con el diseño oficial de Cochi. Solo entran quienes escaneen tu código QR o abran el enlace directo <code>/qr</code>.</p>
          </div>
          <a class="btn btn--red" href="/qr" target="_blank" rel="noopener">🔗 Abrir vista en vivo (/qr)</a>
        </div>
        <div class="qr-admin-grid">
          <div class="qr-admin-preview">
            <div class="qr-admin-box" id="adminQrSvgBox">${svgHtml}</div>
            <strong>COCHI · ESCANÉAME</strong>
            <small>${esc(targetUrl)}</small>
          </div>
          <div class="qr-admin-controls">
            <label class="field">Enlace que abre el código QR al escanearse
              <input type="url" id="qrCustomUrlInput" value="${esc(targetUrl)}" maxlength="95" placeholder="https://cochi.vercel.app/qr">
              <small>Por defecto apunta a <strong>https://cochi.vercel.app/qr</strong>. Puedes cambiarlo si usas otro dominio.</small>
            </label>
            <div class="export-btns">
              <button type="button" class="btn btn--red" data-act="downloadQrPng">📥 Descargar QR en PNG (Alta resolución)</button>
              <button type="button" class="btn btn--ready" data-act="printQrCard">🖨️ Tarjeta de presentación QR (PDF)</button>
              <button type="button" class="btn btn--small" data-act="copyQrLink">📋 Copiar enlace /qr</button>
              <button type="button" class="btn btn--small" data-act="setVercelQrUrl">Usar cochi.vercel.app/qr</button>
            </div>
            <p class="preview">Este código QR es permanente: puedes cambiar los números de WhatsApp, el Instagram o los títulos aquí abajo cuantas veces quieras sin tener que volver a imprimir el QR.</p>
          </div>
        </div>
      </section>
      <section class="card">
        <h2>1. Opción del Menú Digital / Página Web</h2>
        <p class="card__intro">Primer botón destacado en rojo fuego para llevar al cliente directo al menú interactivo de Cochi.</p>
        <div class="row2">
          ${field('Título del botón', 'settings.qrLinks.menuLabel', qr.menuLabel, 'maxlength="60" placeholder="Ver Menú Digital y Pedir"')}
          ${field('Subtítulo descriptivo', 'settings.qrLinks.menuSub', qr.menuSub, 'maxlength="100" placeholder="Shawarmas, costillas BBQ, bandejas y Cochi Dulce"')}
        </div>
        ${field('Dirección del menú (URL)', 'settings.qrLinks.menuUrl', qr.menuUrl || '/', 'maxlength="200" placeholder="/"', 'Deja "/" para abrir el menú interactivo en este mismo dominio (cochi.vercel.app) o escribe una URL https://...')}
      </section>
      <section class="card">
        <h2>2. Opción de Contacto Directo (WhatsApp)</h2>
        <p class="card__intro">Segundo botón para que el cliente abra una conversación de WhatsApp con un solo toque.</p>
        <div class="row2">
          ${field('Título del botón', 'settings.qrLinks.whatsappLabel', qr.whatsappLabel, 'maxlength="60" placeholder="Contacto Directo · WhatsApp"')}
          ${field('Subtítulo descriptivo', 'settings.qrLinks.whatsappSub', qr.whatsappSub, 'maxlength="100" placeholder="Escríbenos para atención, pedidos o reservas"')}
        </div>
        <div class="row2">
          ${field('Número de WhatsApp (opcional)', 'settings.qrLinks.whatsappNumber', qr.whatsappNumber || '', 'inputmode="numeric" maxlength="15" placeholder="' + esc(data.settings.whatsappNumber) + '"', `Si lo dejas vacío, usa el WhatsApp principal de Cochi (${esc(effWa)}).`)}
          ${field('Mensaje automático al abrir el chat', 'settings.qrLinks.whatsappMessage', qr.whatsappMessage || '', 'maxlength="220"')}
        </div>
      </section>
      <section class="card">
        <h2>3. Opción de Instagram Oficial</h2>
        <p class="card__intro">Tercer botón con enlace directo al perfil de Instagram de Cochi.</p>
        <div class="row2">
          ${field('Título del botón', 'settings.qrLinks.instagramLabel', qr.instagramLabel, 'maxlength="60" placeholder="Síguenos en Instagram"')}
          ${field('Subtítulo descriptivo', 'settings.qrLinks.instagramSub', qr.instagramSub, 'maxlength="100" placeholder="Fotos, promos del día y novedades de Cochi"')}
        </div>
        ${field('Usuario o enlace directo de Instagram', 'settings.qrLinks.instagramUrl', qr.instagramUrl || 'https://www.instagram.com/cochi', 'maxlength="200" placeholder="https://www.instagram.com/tu_usuario o @tu_usuario"', 'Puedes pegar el link completo https://www.instagram.com/... o escribir @usuario.')}
      </section>
      <section class="card">
        <h2>Encabezado y textos de la tarjeta (/qr)</h2>
        <div class="row2">
          ${field('Etiqueta superior', 'settings.qrLinks.badge', qr.badge, 'maxlength="50"')}
          ${field('Título principal', 'settings.qrLinks.title', qr.title, 'maxlength="80"')}
        </div>
        ${field('Mensaje de bienvenida', 'settings.qrLinks.tagline', qr.tagline, 'maxlength="180"')}
        ${field('Nota al pie de la tarjeta', 'settings.qrLinks.cardNote', qr.cardNote, 'maxlength="140"')}
      </section>`;
    },
    temas() {
      const theme = data.settings.theme;
      theme.customColors ||= {};
      theme.customColors[theme.preset] ||= {};
      const presetIsoPreview = id => id === 'navidad'
        ? '/assets/brand/cochi-isotipo-navidad.png'
        : id === 'black-friday'
          ? '/assets/brand/cochi-isotipo-black-friday.png'
          : '/assets/brand/cochi-isotipo-red.png';
      const cards = THEME_PRESETS.map(preset => {
        const saved = theme.customColors[preset.id] || {};
        const swatches = ['background','primary','text'].map(key => saved[key] || preset.palette[key]);
        const isoBg = preset.id === 'navidad' ? '#173d2b' : preset.id === 'black-friday' ? '#0a0a0a' : preset.id === 'ano-nuevo' ? '#11192c' : '#f5f0dc';
        return `<button type="button" class="theme-option${theme.preset === preset.id ? ' is-selected' : ''}" data-act="chooseTheme" data-theme-id="${preset.id}" aria-pressed="${theme.preset === preset.id}">
        <div class="theme-option__top">
          <span class="theme-option__iso" style="background:${isoBg}"><img src="${presetIsoPreview(preset.id)}" alt="" width="38" height="38"></span>
          <span class="theme-option__swatches">${swatches.map(color => `<i style="--swatch:${color}"></i>`).join('')}</span>
        </div>
        <strong>${preset.name}</strong><small>${preset.note}</small>
        <span class="theme-option__state">${theme.preset === preset.id ? '✓ Tema seleccionado' : 'Seleccionar tema'}</span>
      </button>`;
      }).join('');
      const activePreset = THEME_PRESETS.find(p => p.id === theme.preset) || THEME_PRESETS[0];
      const activeColors = theme.customColors[theme.preset] || {};
      const colorGroups = THEME_COLOR_GROUPS.map(group => `<section class="theme-color-group"><h3>${group.title}</h3><div class="theme-color-grid">${group.fields.map(([key,label,hint]) => {
        const hex = activeColors[key] || activePreset.palette[key];
        return `<label class="theme-color-field"><span class="theme-color-field__name">${label}</span><div class="theme-color-control"><input type="color" data-theme-color-picker="${key}" data-theme-preset="${theme.preset}" value="${hex}" aria-label="Selector de color: ${label}"><input type="text" data-theme-color-hex="${key}" data-theme-preset="${theme.preset}" data-b="settings.theme.customColors.${theme.preset}.${key}" data-last-valid="${hex}" value="${hex}" maxlength="7" minlength="7" pattern="#[0-9A-Fa-f]{6}" spellcheck="false" autocapitalize="characters" aria-label="Código HEX de ${label}" title="Formato hexadecimal: #RRGGBB"></div><small>${hint}</small></label>`;
      }).join('')}</div></section>`).join('');
      const defaultHeaderFallback = ['navidad', 'ano-nuevo'].includes(theme.preset) ? '/assets/brand/cochi-logo-cream.png' : '/assets/brand/cochi-logo-red.png';
      const defaultIsoFallback = theme.preset === 'black-friday'
        ? '/assets/brand/cochi-isotipo-black-friday.png'
        : theme.preset === 'navidad'
          ? '/assets/brand/cochi-isotipo-navidad.png'
          : '/assets/brand/cochi-isotipo-red.png';
      const assets = [
        { key: 'logoHeader', title: 'Logo principal', subtitle: 'Se muestra en la parte superior del menú y en /qr', fallback: defaultHeaderFallback, upload: 'Subir logo principal' },
        { key: 'logoFooter', title: 'Logo para fondo oscuro', subtitle: 'Se muestra en el pie de página', fallback: '/assets/brand/cochi-logo-cream.png', upload: 'Subir logo de pie de página' },
        { key: 'isotipo', title: 'Isotipo / cerdito', subtitle: 'Se usa en la intro animada con guiño, sellos, carrito y /qr', fallback: defaultIsoFallback, upload: 'Subir isotipo' }
      ].map(asset => {
        const src = theme[asset.key] || asset.fallback;
        const isBfIso = asset.key === 'isotipo' && src === '/assets/brand/cochi-isotipo-black-friday.png';
        const isNavIso = asset.key === 'isotipo' && src === '/assets/brand/cochi-isotipo-navidad.png';
        const isNavGreenIso = asset.key === 'isotipo' && src === '/assets/brand/cochi-isotipo-navidad-verde.png';
        const darkHeaderPreview = asset.key === 'logoHeader' && !theme.logoHeader && theme.preset === 'navidad';
        const previewBg = isBfIso ? ' style="background:#0a0a0a"' : (isNavIso || isNavGreenIso || darkHeaderPreview || (asset.key === 'logoFooter' && !theme.logoFooter)) ? ' style="background:#173d2b"' : '';
        const statusNote = isNavIso
          ? '🎄 Isotipo oficial de Navidad (transparente) activo'
          : isNavGreenIso
            ? '🌲 Isotipo oficial de Navidad (fondo verde pino) activo'
            : isBfIso
              ? '🔥 Logo oficial Black Friday (% BF) activo'
              : theme[asset.key]
                ? 'Logo personalizado cargado'
                : (theme.preset === 'navidad' && asset.key === 'logoHeader' ? 'Usa automáticamente el logo crema sobre verde pino navideño' : 'Se usará el logo original de Cochi');
        return `<article class="theme-asset"><div class="theme-asset__preview"${previewBg}><img src="${esc(src)}" alt="Vista previa: ${asset.title}"></div><div class="theme-asset__copy"><strong>${asset.title}</strong><small>${asset.subtitle}</small><small>${statusNote}</small><div class="theme-asset__actions"><button type="button" class="btn btn--small" data-act="uploadThemeAsset" data-asset="${asset.key}">${theme[asset.key] ? 'Cambiar imagen' : asset.upload}</button>${asset.key === 'isotipo' && !isNavIso ? '<button type="button" class="btn btn--small btn--xmas" data-act="useNavidadLogo">🎄 Usar isotipo Navidad</button>' : ''}${asset.key === 'isotipo' && !isNavGreenIso ? '<button type="button" class="btn btn--small" data-act="useNavidadGreenLogo">🌲 Versión fondo verde</button>' : ''}${asset.key === 'isotipo' && !isBfIso ? '<button type="button" class="btn btn--small btn--red" data-act="useBlackFridayLogo">🔥 Usar logo % BF</button>' : ''}${theme[asset.key] ? `<button type="button" class="btn btn--danger" data-act="removeThemeAsset" data-asset="${asset.key}">Usar original</button>` : ''}</div></div></article>`;
      }).join('');
      const isXmasActive = theme.preset === 'navidad';
      const xmasBanner = `<section class="card card--xmas-hero">
        <div class="xmas-hero__grid">
          <div class="xmas-hero__isos">
            <div class="xmas-iso-card" title="Isotipo Navidad transparente sobre verde pino">
              <img src="/assets/brand/cochi-isotipo-navidad.png" alt="Isotipo Cochi Navidad transparente" width="88" height="88">
              <small>Transparente</small>
            </div>
            <div class="xmas-iso-card xmas-iso-card--solid" title="Isotipo Navidad con fondo verde pino">
              <img src="/assets/brand/cochi-isotipo-navidad-verde.png" alt="Isotipo Cochi Navidad fondo verde" width="88" height="88">
              <small>Fondo verde</small>
            </div>
          </div>
          <div class="xmas-hero__copy">
            <span class="xmas-hero__badge">🎄 EDICIÓN ESPECIAL · TEMPORADA NAVIDEÑA</span>
            <h2>¡Llegó la Navidad a Cochi!</h2>
            <p>Activa el <strong>tema completo de Navidad</strong> con el isotipo oficial del cerdito con gorro navideño (con guiño animado en la intro), verde pino profundo (<code>#173D2B</code>), crema cálido (<code>#F2EBDD</code>), rojo vino navideño (<code>#782B35</code>) y detalles dorados tanto en el menú web como en <code>/qr</code> y en este panel.</p>
            <div class="xmas-hero__actions">
              <button type="button" class="btn ${isXmasActive ? 'btn--light' : 'btn--xmas-gold'}" data-act="activateChristmasPack">${isXmasActive ? '✓ Tema Navidad seleccionado · Restaurar paleta oficial' : '🎄 Activar Tema e Isotipo de Navidad ahora'}</button>
              ${dirty ? '<button type="button" class="btn btn--light" data-act="save">💾 Guardar y publicar en la web</button>' : ''}
            </div>
          </div>
        </div>
      </section>`;
      return `${xmasBanner}<section class="card"><h2>Temáticas de temporada</h2><p class="card__intro">Elige una temática para cambiar la paleta de colores y el isotipo de todo el menú digital, la página <code>/qr</code> y el panel administrativo. El cambio se publica cuando pulses <strong>Guardar cambios</strong>.</p><div class="theme-grid">${cards}</div><p class="preview">Tema activo: <strong>${esc(activePreset.name)}</strong>. Puedes volver al diseño original en cualquier momento.</p></section>
        <section class="card"><div class="theme-color-heading"><div><h2>Personalizar colores HEX</h2><p class="card__intro">Edita cada color de <strong>${esc(activePreset.name)}</strong>. Escribe el código hexadecimal o usa el selector visual. Cada temática guarda su propia paleta.</p></div><button type="button" class="btn btn--small" data-act="resetThemeColors">Restablecer paleta</button></div><div class="theme-color-groups">${colorGroups}</div><p class="muted">Usa el formato <strong>#RRGGBB</strong>, por ejemplo <strong>#173D2B</strong>. Los cambios se publican al pulsar Guardar cambios.</p></section>
        <section class="card"><h2>Logos de la temática</h2><p class="card__intro">Sube o selecciona tus versiones temáticas de Cochi. En Navidad se aplica automáticamente el isotipo navideño con gorro y el logo crema sobre verde pino.</p><div class="theme-assets">${assets}</div><p class="muted">Cada imagen se optimiza al subirla. Después de cargar o cambiar los logos, recuerda guardar los cambios.</p></section>`;
    },
    tasa() {
      const s = data.settings, sample = data.products.find(p => p.slug === 'shawarma-cesar') || data.products[0];
      return `<section class="card"><h2>Tasa BCV</h2><p class="card__intro">Cambia el valor y la fecha cada vez que cambie la tasa. Los precios en bolívares del sitio se calculan solos.</p>
        ${field('Bolívares por 1 USD', 'settings.usdToVes', s.usdToVes, 'type="number" data-t="n" step="0.01" min="0" inputmode="decimal" data-after="bs"')}
        <div class="row-inline">${field('Fecha de la tasa', 'settings.exchangeRateDate', s.exchangeRateDate, 'type="date"')}<button type="button" class="btn btn--small" data-act="today">Hoy</button></div>
        ${field('Nombre que se muestra', 'settings.exchangeRateName', s.exchangeRateName, 'maxlength="80"')}
        <p class="preview" id="ratePreview">${sample ? `${esc(sample.name)}: $${money(sample.price_usd)} = Bs. ${bs(sample.price_usd)}` : ''}</p></section>
        <section class="card"><h2>Pedidos por WhatsApp</h2>
        ${field('Número de WhatsApp', 'settings.whatsappNumber', s.whatsappNumber, 'inputmode="numeric" maxlength="15"', 'Solo números, con código de país. Ejemplo: 584242246392')}
        ${field('Costo de delivery en USD', 'settings.deliveryFeeUSD', s.deliveryFeeUSD ?? '', 'type="number" data-t="nullable" step="0.01" min="0" inputmode="decimal"', 'Déjalo vacío si el costo se coordina por WhatsApp.')}
        <label class="field">Datos para el depósito (opcional)<textarea data-b="settings.paymentInfo" maxlength="500" rows="4">${esc(s.paymentInfo)}</textarea><small>Se muestran en la pantalla de confirmación, con un botón para copiarlos. Por ejemplo: banco, cuenta, titular y cédula, o Pago Móvil.</small></label></section>`;
    },
    productos() {
      const counts = { todos: data.products.length, agotados: data.products.filter(p => p.available === false).length, ocultos: data.products.filter(p => p.is_visible === false).length, sinfoto: data.products.filter(p => !p.image).length, destacados: data.products.filter(p => p.featured).length };
      const chips = [['todos', 'Todos'], ['agotados', 'Agotados'], ['ocultos', 'Ocultos'], ['sinfoto', 'Sin foto'], ['destacados', 'Destacados']].map(([id, label]) => `<button type="button" class="fchip${productFilter === id ? ' is-on' : ''}" data-act="productFilter" data-filter="${id}" aria-pressed="${productFilter === id}">${label} <b>${counts[id]}</b></button>`).join('');
      const cats = categories();
      if (productCatFilter !== 'todas' && !cats.includes(productCatFilter)) productCatFilter = 'todas';
      return `<div class="toolbar"><input type="search" id="q" placeholder="Buscar en tu menú (ej. shawarma, costillas, marquesa)..." value="${esc(query)}" aria-label="Buscar producto">${counts.agotados ? `<button type="button" class="btn btn--small" data-act="allStockAvailable">Activar ${counts.agotados} agotado(s)</button>` : ''}<button type="button" class="btn btn--red" data-act="addProduct">+ Agregar plato</button></div>${renderPosCategoryCards()}<div class="filters" role="group" aria-label="Filtrar productos por estado">${chips}</div><div id="plist" style="display:grid;gap:14px">${productList()}</div>`;
    },
    flyers() {
      const opts = link => {
        const sel = link ? (link.startsWith('https://') ? '__url' : link) : '';
        const base = [['', 'Sin botón'], ['#menu', 'Ir al menú'], ['#favoritos', 'Ir a favoritos'], ['#cochi-dulce', 'Ir a Cochi Dulce']].map(([v, l]) => `<option value="${v}" ${sel === v ? 'selected' : ''}>${l}</option>`).join('');
        const prods = data.products.filter(p => !p.is_coming_soon).map(p => `<option value="product:${esc(p.slug)}" ${sel === 'product:' + p.slug ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
        return `${base}<optgroup label="Abrir un producto">${prods}</optgroup><option value="__url" ${sel === '__url' ? 'selected' : ''}>Otro enlace (https)</option>`;
      };
      const cards = data.flyers.map((f, i) => `<article class="item item--flyer">${thumb(f.image)}<div class="item__fields">
        ${field('Título', `flyers.${i}.title`, f.title, 'maxlength="70"')}
        <label class="field">Texto<textarea data-b="flyers.${i}.text" maxlength="220" rows="3">${esc(f.text)}</textarea></label>
        <div class="row2">${field('Etiqueta (opcional)', `flyers.${i}.badge`, f.badge, 'maxlength="16" placeholder="NUEVO, OFERTA..."')}${field('Texto del botón', `flyers.${i}.linkLabel`, f.linkLabel, 'maxlength="26" placeholder="Pedir ahora"')}</div>
        ${dates(`flyers.${i}`, f)}
        <label class="field">El botón lleva a<select data-act-change="flyerLink" data-i="${i}">${opts(f.link)}</select></label>
        ${f.link && f.link.startsWith('https://') ? field('Enlace', `flyers.${i}.link`, f.link, 'type="url" placeholder="https://"') : ''}</div>
        <div class="item__bar">${sw(`flyers.${i}.active`, f.active !== false, 'Visible')}
        <button type="button" class="btn btn--small" data-act="imgFlyer" data-i="${i}">${f.image ? 'Cambiar imagen' : 'Subir imagen'}</button>
        <button type="button" class="btn btn--small" data-act="flyerUp" data-i="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Subir">Subir</button>
        <button type="button" class="btn btn--small" data-act="flyerDown" data-i="${i}" ${i === data.flyers.length - 1 ? 'disabled' : ''} aria-label="Bajar">Bajar</button>
        <button type="button" class="btn btn--danger" data-act="delFlyer" data-i="${i}">Eliminar</button></div></article>`).join('');
      return `<section class="card"><h2>Flyers y novedades</h2><p class="card__intro">Aparecen en la sección “Lo nuevo”. Usa imágenes verticales (proporción 4:5, por ejemplo 1080 x 1350). Si no hay ninguno visible, la sección se oculta sola.</p>
        <button type="button" class="btn btn--red" data-act="addFlyer">Agregar flyer</button></section>${cards}`;
    },
    comentarios() {
      const cards = data.testimonials.map((t, i) => `<article class="item"><div class="item__fields">
        ${field('Nombre', `testimonials.${i}.name`, t.name, 'maxlength="40" placeholder="Ej. María, Caracas"')}
        <label class="field">Comentario<textarea data-b="testimonials.${i}.text" maxlength="300" rows="3">${esc(t.text)}</textarea></label></div>
        <div class="item__bar">${sw(`testimonials.${i}.active`, t.active !== false, 'Visible')}<button type="button" class="btn btn--danger" data-act="delQuote" data-i="${i}">Eliminar</button></div></article>`).join('');
      return `<section class="card"><h2>Comentarios de clientes</h2><p class="card__intro">Publica solo comentarios reales y con permiso de quien los escribió. Si no hay ninguno visible, la sección no se muestra.</p>
        <button type="button" class="btn btn--red" data-act="addQuote">Agregar comentario</button></section>${cards}`;
    },
    cupones() {
      const cp = data.cp;
      const items = cp.coupons.map((c, i) => `<article class="item"><div class="item__fields">
        <div class="row2">${field('Código', `cp.coupons.${i}.code`, c.code, 'maxlength="20" autocapitalize="characters"', 'Letras y números, sin espacios')}${field('Nota interna', `cp.coupons.${i}.label`, c.label || '', 'maxlength="60"', 'Solo para ti, ej. "Instagram octubre"')}</div>
        <div class="row2"><label class="field">Tipo de descuento<select data-b="cp.coupons.${i}.type" data-after="rerender"><option value="percent" ${c.type !== 'fixed' ? 'selected' : ''}>Porcentaje (%)</option><option value="fixed" ${c.type === 'fixed' ? 'selected' : ''}>Monto fijo (USD)</option></select></label>${field(c.type === 'fixed' ? 'Descuento (USD)' : 'Descuento (%)', `cp.coupons.${i}.value`, c.value, 'type="number" data-t="n" step="any" min="0" inputmode="decimal"')}</div>
        <div class="row2">${field('Usos máximos', `cp.coupons.${i}.max_uses`, c.max_uses || 0, 'type="number" data-t="n" min="0"', '0 = sin límite')}${field('Pedido mínimo (USD)', `cp.coupons.${i}.min_order_usd`, c.min_order_usd || 0, 'type="number" data-t="n" step="0.01" min="0"', '0 = sin mínimo')}</div>
        ${field('Solo para este teléfono (opcional)', `cp.coupons.${i}.phone`, c.phone || '', 'type="tel" inputmode="tel" maxlength="20"', 'Si lo llenas, solo ese cliente podrá usar el cupón.')}
        ${dates(`cp.coupons.${i}`, c)}<p class="preview">Usos hasta ahora: ${c.uses || 0}${c.max_uses ? ` de ${c.max_uses}` : ''}.</p></div>
        <div class="item__bar">${sw(`cp.coupons.${i}.active`, c.active !== false, 'Activo')}${sw(`cp.coupons.${i}.per_customer`, Boolean(c.per_customer), 'Un uso por cliente')}<button type="button" class="btn btn--small" data-act="genCode" data-i="${i}">Generar código</button><button type="button" class="btn btn--danger" data-act="delCoupon" data-i="${i}">Eliminar</button></div></article>`).join('');
      return `<section class="card"><h2>Cupones de descuento</h2><p class="card__intro">Función de prueba. El interruptor enciende o apaga los cupones en toda la tienda. Un uso se cuenta cuando el cliente pulsa "Enviar por WhatsApp". Recuerda pulsar "Guardar cambios".</p>${sw('cp.enabled', cp.enabled, 'Cupones activados en la tienda')}<br><button type="button" class="btn btn--red" data-act="addCoupon">Crear cupón</button></section>${items}`;
    },
    horario() {
      const s = data.settings, names = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
      const rows = [1, 2, 3, 4, 5, 6, 0].map(d => { const i = s.schedule.findIndex(x => x.day === d), r = s.schedule[i];
        return `<article class="item"><div class="item__fields"><h3>${names[d]}</h3><div class="row2">${field('Abre', `settings.schedule.${i}.from`, r.from, 'type="time"')}${field('Cierra', `settings.schedule.${i}.to`, r.to, 'type="time"')}</div></div><div class="item__bar">${sw(`settings.schedule.${i}.open`, r.open, 'Recibe pedidos este día')}</div></article>`; }).join('');
      return `<section class="card"><h2>Horario de pedidos</h2><p class="card__intro">Los clientes solo pueden enviar su pedido dentro de este horario (hora de Caracas). "00:00 a 23:59" significa todo el día. Si cierras después de medianoche, pon una hora menor que la de apertura (ej. abre 18:00, cierra 01:00). Los textos del sitio y de la factura se actualizan solos.</p>${sw('settings.ordersPaused', Boolean(s.ordersPaused), 'Pausar pedidos ahora (cierre temporal)')}</section>${rows}`;
    },
    ofertas() {
      const dd = data.settings.dailyDiscount ||= { enabled: true, badge: '🔥 DESCUENTO POR EL DÍA DE HOY · % BF', title: 'Descuento por el día de hoy', subtitle: 'Aprovecha hoy precios especiales por tiempo limitado en nuestros platos seleccionados. El descuento se aplica directo a tu pedido.', percent: 15, slugs: ['shawarma-cesar', 'bandeja-3-carnes', 'arroz-mega-box', 'costilla-medio-kilo-sola'] };
      const ddPct = Math.max(1, Math.min(90, Number(dd.percent) || 15));
      const ddSlugs = Array.isArray(dd.slugs) ? dd.slugs : [];
      const eligibleProducts = data.products.filter(p => !p.is_coming_soon && p.is_visible !== false);
      const dealChecks = eligibleProducts.map(p => {
        const on = ddSlugs.includes(p.slug) || Number(p.discount_pct) > 0;
        const pct = Number(p.discount_pct) > 0 ? Number(p.discount_pct) : ddPct;
        const nowPrice = Math.round(Number(p.price_usd || 0) * (100 - pct)) / 100;
        return `<label class="chk chk--deal${on ? ' is-on' : ''}"><input type="checkbox" data-act-change="dailyDealSlug" value="${esc(p.slug)}" ${ddSlugs.includes(p.slug) ? 'checked' : ''}><span><strong>${esc(p.name)}</strong><small>$${money(p.price_usd)} → <b>Hoy $${money(nowPrice)} (-${pct}%)</b></small></span></label>`;
      }).join('');
      const dailyDiscountCard = `<section class="card card--deal">
        <div class="section-head">
          <div>
            <h2>🔥 Descuento por el día de hoy</h2>
            <p class="card__intro">Muestra una vitrina destacada arriba del menú con cuenta regresiva del día y aplica el descuento automáticamente en los platos seleccionados.</p>
          </div>
          ${sw('settings.dailyDiscount.enabled', dd.enabled !== false, 'Activo hoy en el menú')}
        </div>
        <div class="row2">
          ${field('Porcentaje de descuento de hoy (%)', 'settings.dailyDiscount.percent', ddPct, 'type="number" data-t="n" min="1" max="90" step="1" data-after="rerender"', 'Se aplica a todos los platos marcados abajo.')}
          ${field('Etiqueta superior (badge)', 'settings.dailyDiscount.badge', dd.badge || '🔥 DESCUENTO POR EL DÍA DE HOY · % BF', 'maxlength="50"')}
        </div>
        <div class="row2">
          ${field('Título de la sección', 'settings.dailyDiscount.title', dd.title || 'Descuento por el día de hoy', 'maxlength="80"')}
          ${field('Mensaje descriptivo', 'settings.dailyDiscount.subtitle', dd.subtitle || '', 'maxlength="220"')}
        </div>
        <div class="field">
          <span>Platos incluidos en el Descuento por el día de hoy (${ddSlugs.length} seleccionados)</span>
          <div class="checks checks--deals">${dealChecks}</div>
        </div>
      </section>`;
      const hh = data.settings.happyHour ||= { enabled: true, badge: '🍹 HAPPY HOUR COCHI · DESCUENTO POR HORA', title: 'Happy Hour en Cochi', subtitle: 'Se activa automáticamente al llegar la hora programada. ¡Aprovecha el descuento especial durante este horario!', percent: 20, from: '17:00', to: '23:30', days: [4, 5, 6, 0], showTeaser: true, slugs: ['shawarma-mixto', 'tenders-alitas-combo', 'churrasco-pollo', 'papas-grandes'] };
      const hhPct = Math.max(1, Math.min(90, Number(hh.percent) || 20));
      const hhSlugs = Array.isArray(hh.slugs) ? hh.slugs : [];
      const hhDays = Array.isArray(hh.days) ? hh.days : [4, 5, 6, 0];
      const hhState = adminHappyHourStatus(hh);
      const hhChecks = eligibleProducts.map(p => {
        const on = hhSlugs.includes(p.slug);
        const hhPrice = Math.round(Number(p.price_usd || 0) * (100 - hhPct)) / 100;
        return `<label class="chk chk--deal${on ? ' is-on' : ''}"><input type="checkbox" data-act-change="happyHourSlug" value="${esc(p.slug)}" ${on ? 'checked' : ''}><span><strong>${esc(p.name)}</strong><small>$${money(p.price_usd)} → <b>Happy Hour $${money(hhPrice)} (-${hhPct}%)</b></small></span></label>`;
      }).join('');
      const happyHourCard = `<section class="card card--happy">
        <div class="section-head">
          <div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <h2>🍹 Happy Hour (Activación automática por horario)</h2>
              <span class="chip ${hhState.cls}">${esc(hhState.label)}</span>
            </div>
            <p class="card__intro">Configura la hora de inicio, la hora de cierre y los días. Cuando el interruptor esté encendido, <strong>el descuento se activará y desactivará automáticamente en el menú apenas el reloj llegue a la hora indicada</strong>.</p>
          </div>
          ${sw('settings.happyHour.enabled', hh.enabled !== false, 'Happy Hour habilitado')}
        </div>
        <div class="row2">
          ${field('A partir de qué hora se activa solo', 'settings.happyHour.from', hh.from || '17:00', 'type="time" data-after="rerender"', 'Hora de Caracas en que inicia automáticamente.')}
          ${field('Hasta qué hora dura el descuento', 'settings.happyHour.to', hh.to || '23:30', 'type="time" data-after="rerender"', 'Al llegar esta hora vuelve al precio normal.')}
        </div>
        <div class="row2">
          ${field('Descuento durante el Happy Hour (%)', 'settings.happyHour.percent', hhPct, 'type="number" data-t="n" min="1" max="90" step="1" data-after="rerender"', 'Porcentaje que se descuenta en esa franja horaria.')}
          ${field('Etiqueta superior (badge)', 'settings.happyHour.badge', hh.badge || '🍹 HAPPY HOUR COCHI · DESCUENTO POR HORA', 'maxlength="50"')}
        </div>
        <div class="row2">
          ${field('Título del apartado', 'settings.happyHour.title', hh.title || 'Happy Hour en Cochi', 'maxlength="80"')}
          ${field('Descripción para el cliente', 'settings.happyHour.subtitle', hh.subtitle || '', 'maxlength="220"')}
        </div>
        <div class="field">
          <span>Días en que se activa el Happy Hour (sin marcar = todos los días)</span>
          <div class="checks">${['Dom','Lun','Mar','Mié','Jue','Vie','Sáb'].map((d, day) => `<label class="chk"><input type="checkbox" data-act-change="happyHourDay" value="${day}" ${hhDays.includes(day) ? 'checked' : ''}>${d}</label>`).join('')}</div>
        </div>
        <div class="prow__bar">
          ${sw('settings.happyHour.showTeaser', hh.showTeaser !== false, 'Mostrar cuenta regresiva en el menú antes de que llegue la hora de inicio')}
        </div>
        <div class="field">
          <span>Platos incluidos en el Happy Hour (${hhSlugs.length} seleccionados)</span>
          <div class="checks checks--deals">${hhChecks}</div>
        </div>
      </section>`;
      const rules = data.upsells.map((u, i) => {
        const p = data.products.find(x => x.slug === u.add_slug), saving = p ? Math.max(0, p.price_usd - u.price_usd) : 0;
        return `<article class="item"><div class="item__fields">${field('Título', `upsells.${i}.title`, u.title, 'maxlength="60"')}
        <label class="field">Producto que se ofrece<select data-b="upsells.${i}.add_slug" data-after="rerender">${data.products.map(x => `<option value="${esc(x.slug)}" ${x.slug === u.add_slug ? 'selected' : ''}>${esc(x.name)} ($${money(x.price_usd)})</option>`).join('')}</select></label>
        <div class="row2">${field('Precio con la oferta (USD)', `upsells.${i}.price_usd`, u.price_usd, 'type="number" data-t="n" step="0.01" min="0" inputmode="decimal" data-after="rerender"')}${field('Unidades por producto', `upsells.${i}.max_per_item`, u.max_per_item, 'type="number" data-t="n" min="1" max="5"')}</div>
        <p class="preview">${p ? (saving > 0 ? `El cliente ahorra $${money(saving)} (normal $${money(p.price_usd)}).` : 'Esta oferta no baja el precio normal.') : 'Elige un producto.'}</p>
        ${dates(`upsells.${i}`, u)}
        <div class="row2">${field('Desde qué hora (opcional)', `upsells.${i}.start_time`, u.start_time || '', 'type="time"')}${field('Hasta qué hora (opcional)', `upsells.${i}.end_time`, u.end_time || '', 'type="time"')}</div>
        <div class="field">Días de la semana (sin marcar = todos)<div class="checks">${['Dom','Lun','Mar','Mié','Jue','Vie','Sáb'].map((d, day) => `<label class="chk"><input type="checkbox" data-act-change="ruleDay" data-i="${i}" value="${day}" ${Array.isArray(u.days) && u.days.includes(day) ? 'checked' : ''}>${d}</label>`).join('')}</div></div>
        <div class="field">Se ofrece cuando pide de la categoría<div class="checks">${categories().map(c => `<label class="chk"><input type="checkbox" data-act-change="ruleCat" data-i="${i}" value="${esc(c)}" ${u.when_categories.includes(c) ? 'checked' : ''}>${esc(c)}</label>`).join('')}</div></div></div>
        <div class="item__bar">${sw(`upsells.${i}.active`, u.active !== false, 'Activa')}<button type="button" class="btn btn--danger" data-act="delRule" data-i="${i}">Eliminar</button></div></article>`;
      }).join('');
      const ann = data.announcements.map((a, i) => `<div class="row-inline"><label class="field"><span class="sr-only">Aviso ${i + 1}</span><input data-b="announcements.${i}" value="${esc(a)}" maxlength="60"></label><button type="button" class="btn btn--danger" data-act="delAnn" data-i="${i}" aria-label="Quitar aviso">Quitar</button></div>`).join('');
      return `${dailyDiscountCard}${happyHourCard}<section class="card"><h2>Sugerencias al pedir</h2><p class="card__intro">Ofertas que aparecen al elegir un producto y en el pedido, por ejemplo: papas por $1 con cada shawarma. El ahorro se calcula solo.</p><button type="button" class="btn btn--red" data-act="addRule">Agregar sugerencia</button></section>${rules}
        <section class="card"><h2>Avisos de la barra roja</h2><p class="card__intro">Frases que giran en la franja superior del sitio. Máximo 8.</p>${ann}<button type="button" class="btn btn--small" data-act="addAnn" ${data.announcements.length >= 8 ? 'disabled' : ''}>Agregar aviso</button></section>`;
    },
    inicio() {
      const s = data.settings, state = storeState();
      const todayOrders = orders.filter(o => isToday(o.createdAt));
      const pending = orders.filter(isPending);
      const inProgress = orders.filter(o => ['confirmed', 'preparing'].includes(stageOf(o)));
      const soldToday = todayOrders.filter(o => isConfirmed(o) && splitOrderByBrand(o).hasCochi).reduce((sum, o) => sum + splitOrderByBrand(o).cochiExportPaid, 0);
      const weekAgo = Date.now() - 7 * 86400000, productMap = new Map();
      orders.filter(o => !isCancelled(o) && new Date(o.createdAt).getTime() >= weekAgo).forEach(o => (o.items || []).filter(it => !isDulceItem(it)).forEach(item => productMap.set(item.name, (productMap.get(item.name) || 0) + (Number(item.quantity) || 0))));
      const curWeekKey = caracasWeekInfo(today()).weekKey;
      const dulceWeekUnits = orders.filter(o => !isCancelled(o) && caracasWeekInfo(o.createdAt).weekKey === curWeekKey).reduce((sum, o) => sum + splitOrderByBrand(o).dulceUnits, 0);
      const top = [...productMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
      const maxTop = Math.max(1, ...top.map(([, v]) => v));
      const stock = data.products.map((p, i) => ({ p, i })).filter(({ p }) => p.is_visible !== false && !p.is_coming_soon);
      const outCount = stock.filter(({ p }) => p.available === false).length;
      const withPhotoCount = stock.filter(({ p }) => Boolean(p.image)).length;
      const sq = stockQuery.trim().toLowerCase();
      const filteredStock = sq ? stock.filter(({ p }) => `${p.name} ${p.category}`.toLowerCase().includes(sq)) : stock;
      const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Caracas', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
      const greeting = hour < 12 ? 'Buenos días' : hour < 19 ? 'Buenas tardes' : 'Buenas noches';
      const longDate = new Intl.DateTimeFormat('es-VE', { timeZone: 'America/Caracas', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
      const sample = data.products.find(p => p.slug === 'shawarma-cesar') || data.products[0];
      const rateOk = s.exchangeRateDate === today();
      const payOk = Boolean(String(s.paymentInfo || '').trim());
      const opsHtml = `<div class="ops-grid">
        <div class="ops-item ${rateOk ? 'ops-item--ok' : 'ops-item--warn'}"><div><strong>Tasa BCV: Bs. ${money(s.usdToVes)}</strong><small>${rateOk ? 'Actualizada con fecha de hoy' : `Fecha ${esc(s.exchangeRateDate)} · no es de hoy`}</small></div>${rateOk ? '<span class="chip chip--on">Al día</span>' : '<button type="button" class="btn btn--small" data-act="today">Poner fecha de hoy</button>'}</div>
        <div class="ops-item ${payOk ? 'ops-item--ok' : 'ops-item--warn'}"><div><strong>Datos para el depósito</strong><small>${payOk ? 'Listos para copiar y enviar por WhatsApp' : 'Aún no has escrito tu Pago Móvil o cuenta'}</small></div><button type="button" class="btn btn--small" data-act="goTab" data-goto="tasa">${payOk ? 'Editar' : 'Configurar'}</button></div>
        <div class="ops-item ops-item--dulce"><div><strong>🍫 Cochi Dulce esta semana</strong><small>${dulceWeekUnits ? `${dulceWeekUnits} postre(s) vendidos (aparte de Cochi)` : 'Sin postres registrados aún esta semana'}</small></div><button type="button" class="btn btn--small" data-act="goTab" data-goto="dulce">Ver Cochi Dulce</button></div>
      </div>`;
      const pendingList = pending.slice(0, 6).map(o => `<div class="mini-order-row"><button type="button" class="mini-order" data-act="selectAndGoOrder" data-order-id="${esc(o.id)}"><span class="mini-order__id">${esc(o.id)}</span><span class="mini-order__who">${esc(o.name)} · ${esc(sourceLabel(o.source))} · ${o.mode === 'pickup' ? 'Retiro' : 'Delivery'}${o.sector ? ` · ${esc(o.sector)}` : ''}${splitOrderByBrand(o).hasDulce ? ' · 🍫 Incluye Dulce' : ''}</span><strong>${moneyText(o.total)}</strong><small>${esc(fullDayDateTime(o.createdAt))}</small></button><button type="button" class="btn btn--ready btn--small" data-act="markOrderReady" data-order-id="${esc(o.id)}" title="Marcar orden como lista">✓ ¡Orden lista!</button></div>`).join('');
      const todayValidOrders = todayOrders.filter(o => !isCancelled(o));
      const yesterdayCount = orders.filter(o => !isCancelled(o) && caracasDayString(o.createdAt) === yesterday()).length;
      const todayRealizedHtml = todayValidOrders.length ? `<h3 class="subheading">✓ Comandas y pedidos realizados hoy (${esc(formatYmdWithDay(today()))} · ${todayValidOrders.length})</h3><div class="mini-orders">${todayValidOrders.slice(0, 8).map(o => `<div class="mini-order-row"><button type="button" class="mini-order" data-act="selectAndGoOrder" data-order-id="${esc(o.id)}"><span class="mini-order__id">${esc(o.id)}</span><span class="mini-order__who">${esc(o.name)} · ${esc(sourceLabel(o.source))} · ${esc(stageLabel(o))}${splitOrderByBrand(o).hasDulce ? ' · 🍫 Con Cochi Dulce' : ''}</span><strong>Neto Cochi: ${moneyText(splitOrderByBrand(o).cochiNet)}</strong><small>${esc(timeShort(o.createdAt))}</small></button><button type="button" class="btn btn--small" data-act="editOrderModal" data-order-id="${esc(o.id)}">✏️ Editar</button></div>`).join('')}</div>` : '';
      return `<section class="card status-card status-card--${state.kind}"><div class="status-card__main"><span class="status-card__dot" aria-hidden="true"></span><div><small>${greeting}, equipo Cochi · ${esc(longDate)}</small><h2>${esc(state.title)}</h2><p>${esc(state.detail)}</p></div></div><button type="button" class="btn ${s.ordersPaused ? 'btn--red' : 'btn--light'}" data-act="togglePause">${s.ordersPaused ? 'Reanudar pedidos' : 'Pausar pedidos ahora'}</button></section>
        ${opsHtml}
        <section class="card"><div class="section-head"><div><h2>Hoy en Cochi · ${esc(formatYmdWithDay(today()))}</h2><p class="card__intro">Resumen del día con la hora de Caracas (los montos de Cochi excluyen Cochi Dulce).</p></div><div class="head-actions"><button type="button" class="btn btn--wa" data-act="openNewOrderModal" data-preset-source="whatsapp" data-default-date="${today()}">💬 + Orden WhatsApp HOY</button><button type="button" class="btn btn--small" data-act="activateComandasDatePicker">📌 Anotar orden de otro día (ej. Jueves)</button><button type="button" class="btn btn--ready btn--small" data-act="quickExportTodayExcel">📊 Exportar Hoy (.xls)</button><button type="button" class="btn btn--small" data-act="quickExportTodayPdf">📄 Exportar Hoy (PDF)</button><button type="button" class="btn btn--small" data-act="goTodayOrders">Ver comandas (${orders.filter(o => !isCancelled(o)).length})</button></div></div>
        <div class="metric-grid metric-grid--4"><div class="metric${pending.length ? ' metric--alert' : ''}"><strong>${pending.length}</strong><span>Por confirmar</span></div><div class="metric"><strong>${inProgress.length}</strong><span>En preparación</span></div><div class="metric"><strong>${todayValidOrders.length}</strong><span>Pedidos de hoy (${yesterdayCount} ayer)</span></div><div class="metric"><strong>${moneyText(soldToday)}</strong><span>Confirmado Cochi hoy</span></div></div>
        ${pending.length ? `<h3 class="subheading">Esperan tu confirmación</h3><div class="mini-orders">${pendingList}</div>` : '<p class="empty-ok">Todo al día: no hay pedidos esperando confirmación.</p>'}
        ${todayRealizedHtml}
        <p class="muted live-note"><span class="live-dot" aria-hidden="true"></span> Se actualiza sola cada 30 segundos y suena un aviso con cada pedido nuevo. <button type="button" class="linkbtn" data-act="toggleSound">${soundOn ? 'Apagar sonido' : 'Encender sonido'}</button></p></section>
        <section class="card card--export-hub">
          <div class="section-head">
            <div>
              <h2>📂 Comandas por Fecha, Cochi Dulce y Exportación (Excel · PDF)</h2>
              <p class="card__intro">Elige cualquier fecha (por ejemplo, si hoy es sábado y quieres anotar órdenes de WhatsApp del jueves), consulta el apartado separado de <strong>🍫 Cochi Dulce</strong> o exporta los pedidos propios de Cochi en <strong>Excel (.xls) o PDF</strong>.</p>
            </div>
            <div class="export-btns">
              <button type="button" class="btn btn--red" data-act="goTab" data-goto="comandas">🧾 Ver y Exportar Comandas</button>
              <button type="button" class="btn btn--small" data-act="goTab" data-goto="dulce">🍫 Ver Cochi Dulce (Semanal)</button>
              <button type="button" class="btn btn--ready" data-act="goTab" data-goto="estadisticas">📊 Cierre de Ventas Cochi</button>
              <button type="button" class="btn btn--small" data-act="goTab" data-goto="clientes">📂 Base de Clientes</button>
            </div>
          </div>
        </section>
        <section class="card"><div class="section-head"><div><h2>Tasa del día</h2><p class="card__intro">Actualízala antes de abrir. Los precios en bolívares del menú se calculan solos.</p></div>${s.exchangeRateDate === today() ? '<span class="chip chip--on">Fecha de hoy</span>' : '<span class="chip chip--soon">No es de hoy</span>'}</div>
        <div class="row2">${field('Bolívares por 1 USD', 'settings.usdToVes', s.usdToVes, 'type="number" data-t="n" step="0.01" min="0" inputmode="decimal" data-after="bs"')}<div class="row-inline">${field('Fecha de la tasa', 'settings.exchangeRateDate', s.exchangeRateDate, 'type="date"')}<button type="button" class="btn btn--small" data-act="today">Hoy</button></div></div>
        <p class="preview" id="ratePreview">${sample ? `${esc(sample.name)}: $${money(sample.price_usd)} = Bs. ${bs(sample.price_usd)}` : ''}</p></section>
        <section class="card"><div class="section-head"><div><h2>¿Qué hay hoy? (${withPhotoCount}/${stock.length} con foto)</h2><p class="card__intro">Toca un producto para marcarlo como agotado o disponible. Se publica al pulsar <strong>Guardar cambios</strong>.</p></div><div class="head-actions">${outCount ? `<button type="button" class="btn btn--small" data-act="allStockAvailable">Activar todos (${outCount})</button>` : ''}<span class="chip ${outCount ? 'chip--off' : 'chip--on'}">${outCount ? `${outCount} agotado(s)` : 'Todo disponible'}</span></div></div>
        <div class="toolbar"><input type="search" id="stockSearch" placeholder="Filtrar plato rápido (ej. shawarma, pollo, papas...)" value="${esc(stockQuery)}" aria-label="Filtrar disponibilidad rápida"></div>
        <div class="stock-grid" id="stockGrid">${filteredStock.map(({ p, i }) => `<label class="stock${p.available === false ? ' is-out' : ''}"><input type="checkbox" data-b="products.${i}.available" data-after="rerender" ${p.available !== false ? 'checked' : ''}><span class="stock__name">${esc(p.name)}${isDulceProduct(p) ? ' <small>🍫</small>' : ''}</span><small class="stock__meta">${esc(p.category)} · $${money(p.price_usd)}</small><span class="stock__state">${p.available !== false ? 'Disponible' : 'Agotado'}</span></label>`).join('')}</div></section>
        ${top.length ? `<section class="card"><h2>Lo más pedido de Cochi esta semana</h2>${top.map(([name, qty]) => `<div class="bar-row"><div><span>${esc(name)}</span><strong>${qty} uds.</strong></div><span class="bar-track"><i style="width:${Math.round(qty / maxTop * 100)}%"></i></span></div>`).join('')}</section>` : ''}`;
    },
    comandas() {
      const t = today(), y = yesterday();
      const dateRange = comandasDateRange();
      const inDateOrders = orders.filter(o => o && dateRange.match(o) && (!ordersToday || isToday(o.createdAt)));
      const countInDate = stage => inDateOrders.filter(o => stageOf(o) === stage).length;
      const validInDateCount = inDateOrders.filter(o => !isCancelled(o)).length;
      const readyInDateCount = countInDate('ready') + countInDate('delivered');
      const FILTERS = [
        ['todas', 'Todas las válidas', validInDateCount],
        ['pending', 'Por confirmar', countInDate('pending')],
        ['encurso', 'En preparación', countInDate('confirmed') + countInDate('preparing')],
        ['ready', '¡Listas!', readyInDateCount],
        ['cancelled', 'Canceladas', countInDate('cancelled')]
      ];
      const DATE_CHIPS = [
        ['todas', `Todas las fechas (${orders.filter(o => !isCancelled(o)).length})`],
        ['hoy', `📅 Hoy · ${weekdayLabel(t)} ${dateShort(t)} (${orders.filter(o => !isCancelled(o) && caracasDayString(o.createdAt) === t).length})`],
        ['ayer', `📆 Ayer · ${weekdayLabel(y)} ${dateShort(y)} (${orders.filter(o => !isCancelled(o) && caracasDayString(o.createdAt) === y).length})`],
        ['fecha', `📌 Elegir Fecha / Día anterior${comandasDatePeriod === 'fecha' && comandasCustomDate ? `: ${formatYmdWithDay(comandasCustomDate)}` : ''}`],
        ['finde', '🔥 Este Fin de Semana'],
        ['mes', '🗓️ Este Mes']
      ];
      const list = filteredComandasList();
      if (!selectedOrderId || !list.some(o => String(o.id) === String(selectedOrderId))) selectedOrderId = list[0]?.id || orders[0]?.id || null;
      const activeOrder = orders.find(o => String(o.id) === String(selectedOrderId)) || list[0] || null;
      const viewValid = list.filter(o => !isCancelled(o));
      const viewNetCochi = viewValid.reduce((sum, o) => sum + splitOrderByBrand(o).cochiNet, 0);
      const viewDulceInfo = viewValid.reduce((sum, o) => sum + splitOrderByBrand(o).dulceTotal, 0);
      const viewExtDeliv = viewValid.filter(o => splitOrderByBrand(o).hasCochi).reduce((sum, o) => sum + splitOrderByBrand(o).deliveryFee, 0);
      const viewTotalCochiExport = viewValid.filter(o => splitOrderByBrand(o).hasCochi).reduce((sum, o) => sum + splitOrderByBrand(o).cochiExportPaid, 0);
      const dateBar = DATE_CHIPS.map(([id, label]) => `<button type="button" class="fchip${comandasDatePeriod === id ? ' is-on' : ''}" data-act="setComandasDatePeriod" data-period="${id}" aria-pressed="${comandasDatePeriod === id}">${esc(label)}</button>`).join('');
      const filterBar = FILTERS.map(([id, label, n]) => `<button type="button" class="fchip${orderFilter === id ? ' is-on' : ''}" data-act="orderFilter" data-filter="${id}" aria-pressed="${orderFilter === id}">${label}${n ? ` <b>${n}</b>` : ''}</button>`).join('');
      const defaultEntryDate = comandasDatePeriod === 'ayer' ? y : (comandasDatePeriod === 'fecha' && comandasCustomDate ? comandasCustomDate : t);
      const cards = list.slice(0, ordersLimit).map(orderCard).join('');
      return `<section class="card"><div class="section-head"><div><h2>Comandas y pedidos</h2><p class="card__intro">Aquí ves todos los pedidos entrantes (incluyendo si llevan algún postre de <strong>🍫 Cochi Dulce</strong> para saber qué pidió el cliente). <strong>Al exportar estas comandas a Excel, PDF o CSV solo se exportan las ventas de Cochi</strong> (Cochi Dulce se excluye automáticamente porque es empresa aparte y tiene su propia pestaña).</p></div><div class="head-actions"><button type="button" class="btn btn--wa" data-act="openNewOrderModal" data-preset-source="whatsapp" data-default-date="${esc(defaultEntryDate)}">💬 + Hacer orden WhatsApp (${esc(formatYmdWithDay(defaultEntryDate))})</button><button type="button" class="btn btn--small" data-act="activateComandasDatePicker">📌 Elegir otro día (ej. Jueves)</button><button type="button" class="btn btn--ready btn--small" data-act="exportComandasExcel">📊 Exportar Cochi (.xls)</button><button type="button" class="btn btn--small" data-act="exportComandasPdf">📄 Exportar Cochi (PDF)</button><button type="button" class="btn btn--small" data-act="exportOrders">🗄️ CSV</button><button type="button" class="btn btn--small" data-act="toggleCompactOrders" aria-pressed="${compactOrders}">${compactOrders ? 'Vista detallada' : 'Vista compacta'}</button><button type="button" class="btn btn--small" data-act="refreshOrders">Actualizar</button></div></div>
        <div class="quick-entry-bar">
          <span>⚡ Anotar pedido para <strong>${esc(formatYmdWithDay(defaultEntryDate))}</strong>:</span>
          <button type="button" class="btn btn--s btn--wa" data-act="openNewOrderModal" data-preset-source="whatsapp" data-default-date="${esc(defaultEntryDate)}">💬 Por WhatsApp</button>
          <button type="button" class="btn btn--s" data-act="openNewOrderModal" data-preset-source="mostrador" data-default-date="${esc(defaultEntryDate)}">🏪 En Mostrador</button>
          <button type="button" class="btn btn--s" data-act="openNewOrderModal" data-preset-source="llamada" data-default-date="${esc(defaultEntryDate)}">📞 Por Llamada</button>
          <button type="button" class="btn btn--s" data-act="activateComandasDatePicker">📌 Cambiar fecha (Jueves, Viernes...)</button>
        </div>
        <div class="filters" role="group" aria-label="Filtrar comandas por fecha o día">${dateBar}</div>
        ${comandasDatePeriod === 'fecha' ? renderDatePickerAndWhatsAppBox({ context: 'comandas', selectedDate: comandasCustomDate || y }) : ''}
        <div class="metric-grid metric-grid--4"><div class="metric${countInDate('pending') ? ' metric--alert' : ''}"><strong>${list.length}</strong><span>Comandas en vista (${countInDate('pending')} por conf. · ${readyInDateCount} listas)</span></div><div class="metric metric--ready"><strong>${moneyText(viewNetCochi)}</strong><span>💰 Ingreso Neto Cochi (Sin Dulce)</span></div><div class="metric"><strong>${moneyText(viewExtDeliv)}</strong><span>🛵 Delivery Externo Aparte</span></div><div class="metric"><strong>${moneyText(viewTotalCochiExport)}</strong><span>🧾 Total Cochi + Delivery${viewDulceInfo > 0 ? ` (+${moneyText(viewDulceInfo)} Dulce aparte)` : ''}</span></div></div>
        <div class="filters" role="group" aria-label="Filtrar comandas por estado">${filterBar}</div>
        <div class="toolbar"><input type="search" id="orderSearch" placeholder="Buscar cliente, teléfono, día (ej. jueves, viernes), sector o número..." value="${esc(orderQuery)}" aria-label="Buscar comandas"><label class="chk chk--pill"><input type="checkbox" id="ordersToday" ${ordersToday ? 'checked' : ''}> Solo hoy</label></div>
        <p class="muted live-note"><span class="live-dot" aria-hidden="true"></span> Mostrando: <strong>${esc(dateRange.label)}</strong> · ${cochiOnlyOrders(list).length} comanda(s) de Cochi lista(s) para exportar. <button type="button" class="linkbtn" data-act="toggleSound">${soundOn ? 'Sonido de aviso: activado' : 'Sonido de aviso: apagado'}</button></p></section>
        ${cards ? `<div class="pos-orders-layout"><div class="orders-list${compactOrders ? ' orders-list--compact' : ''}">${cards}</div>${activeOrder ? renderOrderInvoicePanel(activeOrder) : ''}</div>` : `<section class="card"><p class="muted">${orders.length ? `No hay comandas registradas en "${esc(dateRange.label)}". Si hicieron pedidos por WhatsApp ese día, anótalos aquí mismo:` : 'Todavía no hay pedidos registrados.'}</p><div class="row" style="margin-top:8px"><button type="button" class="btn btn--wa" data-act="openNewOrderModal" data-preset-source="whatsapp" data-default-date="${esc(defaultEntryDate)}">💬 + Hacer orden de WhatsApp (${esc(formatYmdWithDay(defaultEntryDate))})</button><button type="button" class="btn btn--small" data-act="openNewOrderModal" data-preset-source="mostrador" data-default-date="${esc(defaultEntryDate)}">🏪 + Mostrador / Llamada (${esc(formatYmdWithDay(defaultEntryDate))})</button></div></section>`}${list.length > ordersLimit ? `<button type="button" class="btn btn--small" data-act="loadMoreOrders">Mostrar ${Math.min(50, list.length - ordersLimit)} pedidos más</button>` : ''}`;
    },
    dulce() {
      const t = today();
      const curWeek = caracasWeekInfo(t);
      const prevWeekAnchor = new Date(Date.now() - 7 * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Caracas' });
      const prevWeek = caracasWeekInfo(prevWeekAnchor);
      const monthPrefix = t.slice(0, 7);
      const allDulceEntries = orders
        .filter(o => o && !isCancelled(o))
        .map(o => {
          const sp = splitOrderByBrand(o);
          if (!sp.hasDulce) return null;
          return {
            order: o,
            dulceItems: sp.dulceItems,
            dulceUnits: sp.dulceUnits,
            dulceTotal: sp.dulceTotal,
            week: caracasWeekInfo(o.createdAt)
          };
        })
        .filter(Boolean);

      const matchPeriod = entry => {
        if (dulcePeriod === 'esta_semana') return entry.week.weekKey === curWeek.weekKey;
        if (dulcePeriod === 'semana_pasada') return entry.week.weekKey === prevWeek.weekKey;
        if (dulcePeriod === 'mes') return caracasDayString(entry.order.createdAt).startsWith(monthPrefix);
        return true;
      };
      const periodLabel = dulcePeriod === 'esta_semana'
        ? `Esta semana (${curWeek.label.replace('Semana del ', '')})`
        : dulcePeriod === 'semana_pasada'
          ? `Semana pasada (${prevWeek.label.replace('Semana del ', '')})`
          : dulcePeriod === 'mes'
            ? `Este mes (${t.slice(0, 7)})`
            : 'Todas las semanas';

      const filtered = allDulceEntries.filter(matchPeriod);
      const totalUnits = filtered.reduce((sum, e) => sum + e.dulceUnits, 0);
      const totalUsd = round2(filtered.reduce((sum, e) => sum + e.dulceTotal, 0));
      const buyerKeys = new Set(filtered.map(e => String(e.order.phone || '').replace(/\D/g, '').slice(-10) || String(e.order.name || e.order.id).toLowerCase()));

      const byDessert = new Map();
      filtered.forEach(e => e.dulceItems.forEach(it => {
        const cur = byDessert.get(it.name) || { qty: 0, usd: 0 };
        cur.qty += Number(it.quantity) || 0;
        cur.usd = round2(cur.usd + itemLineAmount(it));
        byDessert.set(it.name, cur);
      }));
      const dessertRanking = [...byDessert.entries()].sort((a, b) => b[1].qty - a[1].qty);
      const maxDessertQty = Math.max(1, ...dessertRanking.map(([, v]) => v.qty));

      const byWeek = new Map();
      filtered.forEach(e => {
        const key = e.week.weekKey;
        if (!byWeek.has(key)) byWeek.set(key, { label: e.week.label, units: 0, usd: 0, list: [] });
        const grp = byWeek.get(key);
        grp.units += e.dulceUnits;
        grp.usd = round2(grp.usd + e.dulceTotal);
        grp.list.push(e);
      });
      const weekGroupsHtml = [...byWeek.entries()]
        .sort((a, b) => b[0].localeCompare(a[0]))
        .map(([, grp]) => {
          const rows = grp.list.map(e => {
            const o = e.order;
            const phoneFmt = o.phone && /\d/.test(o.phone) ? `+${waPhone(o.phone)}` : (o.phone || 'Sin teléfono');
            const itemsTxt = e.dulceItems.map(it => `${it.quantity}× ${it.name} (${moneyText(itemLineAmount(it))})`).join(' · ');
            return `<tr>
              <td>${dayBadgeHtml(o.createdAt)}<br><small class="muted">🕒 ${esc(timeShort(o.createdAt))}</small></td>
              <td><strong>${esc(o.name || 'Cliente')}</strong><br><small class="muted">${esc(phoneFmt)} · ${esc(sourceLabel(o.source))}</small></td>
              <td><strong>${esc(itemsTxt)}</strong></td>
              <td style="text-align:center"><strong>${e.dulceUnits}</strong></td>
              <td style="text-align:right"><strong>${moneyText(e.dulceTotal)}</strong></td>
            </tr>`;
          }).join('');
          return `<section class="card dulce-week-card">
            <div class="section-head">
              <div>
                <h3>🗓️ ${esc(grp.label)}</h3>
                <p class="muted" style="margin:2px 0 0">${grp.list.length} compra(s) · <strong>${grp.units} postre(s) vendidos</strong></p>
              </div>
              <span class="badge badge--dulce">🍫 ${grp.units} vendidos · ${moneyText(grp.usd)}</span>
            </div>
            <div class="db-table-wrap">
              <table class="db-table">
                <thead><tr><th>Día y fecha</th><th>Quién compró</th><th>Qué compró de Cochi Dulce</th><th style="text-align:center">Cant.</th><th style="text-align:right">Monto Dulce</th></tr></thead>
                <tbody>${rows}</tbody>
              </table>
            </div>
          </section>`;
        }).join('');

      const periodPills = [
        ['esta_semana', `📅 Esta semana (${allDulceEntries.filter(e => e.week.weekKey === curWeek.weekKey).reduce((s, e) => s + e.dulceUnits, 0)} uds.)`],
        ['semana_pasada', `📆 Semana pasada (${allDulceEntries.filter(e => e.week.weekKey === prevWeek.weekKey).reduce((s, e) => s + e.dulceUnits, 0)} uds.)`],
        ['mes', '🗓️ Este mes'],
        ['todo', `📚 Todas las semanas (${allDulceEntries.reduce((s, e) => s + e.dulceUnits, 0)} uds.)`]
      ].map(([id, lbl]) => `<button type="button" class="fchip${dulcePeriod === id ? ' is-on' : ''}" data-act="setDulcePeriod" data-period="${id}" aria-pressed="${dulcePeriod === id}">${esc(lbl)}</button>`).join('');

      return `<section class="card card--dulce-hub">
        <div class="section-head">
          <div>
            <h2>🍫 Cochi Dulce · Ventas por Semana</h2>
            <p class="card__intro">Apartado independiente para ver de un vistazo <strong>cuántos postres de Cochi Dulce se vendieron y quién compró cada semana</strong>. Como Cochi Dulce es una empresa aparte, <strong>estos montos no entran en las ganancias de Cochi ni aparecen al exportar las comandas de Cochi</strong>.</p>
          </div>
          <div class="head-actions">
            <button type="button" class="btn btn--dulce" data-act="openNewDulceOrderModal">🍫 + Anotar compra de Cochi Dulce</button>
            <button type="button" class="btn btn--small" data-act="copyDulceSummary">📋 Copiar resumen semanal</button>
            <button type="button" class="btn btn--small" data-act="exportDulcePdf">📄 Guardar PDF Dulce</button>
          </div>
        </div>
        <div class="filters" role="group" aria-label="Filtrar semanas de Cochi Dulce">${periodPills}</div>
        <div class="metric-grid">
          <div class="metric metric--dulce"><strong>${totalUnits} uds.</strong><span>🍫 Postres vendidos (${esc(periodLabel)})</span></div>
          <div class="metric"><strong>${buyerKeys.size}</strong><span>👥 Clientes que compraron (${filtered.length} pedidos)</span></div>
          <div class="metric"><strong>${moneyText(totalUsd)}</strong><span>💵 Total de Cochi Dulce (Empresa aparte · $0 Cochi)</span></div>
        </div>
        ${dessertRanking.length ? `<div class="dulce-breakdown"><h4>¿Cuántos se vendieron de cada postre?</h4>${dessertRanking.map(([name, info]) => `<div class="bar-row"><div><span>🍫 <strong>${esc(name)}</strong></span><strong>${info.qty} vendidos · ${moneyText(info.usd)}</strong></div><span class="bar-track bar-track--dulce"><i style="width:${Math.round(info.qty / maxDessertQty * 100)}%"></i></span></div>`).join('')}</div>` : ''}
      </section>
      ${weekGroupsHtml || `<section class="card"><p class="muted">No hay ventas de <strong>Cochi Dulce</strong> registradas en <strong>${esc(periodLabel)}</strong>. Cuando un cliente pida un postre desde el menú web (o lo anotes manualmente), aparecerá aquí automáticamente con su nombre y semana.</p></section>`}`;
    },
    estadisticas() {
      const repRange = salesReportRange(salesReportPeriod);
      const repList = salesReportOrders();
      const repProductsSum = repList.reduce((sum, o) => sum + splitOrderByBrand(o).cochiNet, 0);
      const repProductsBs = repList.reduce((sum, o) => sum + (splitOrderByBrand(o).cochiNet * orderRate(o)), 0);
      const repDeliverySum = repList.reduce((sum, o) => sum + splitOrderByBrand(o).deliveryFee, 0);
      const repDeliveryBs = repList.reduce((sum, o) => sum + (splitOrderByBrand(o).deliveryFee * orderRate(o)), 0);
      const repGrandUsd = repList.reduce((sum, o) => sum + splitOrderByBrand(o).cochiExportPaid, 0);
      const repGrandBs = repList.reduce((sum, o) => sum + (splitOrderByBrand(o).cochiExportPaid * orderRate(o)), 0);
      const repUnits = repList.reduce((sum, o) => sum + splitOrderByBrand(o).cochiUnits, 0);
      const repPickup = repList.filter(o => o.mode === 'pickup').length;
      const repDelivery = repList.length - repPickup;
      const PERIOD_BTNS = [
        ['hoy', '📅 Ventas de Hoy'],
        ['ayer', '📆 Ventas de Ayer'],
        ['fecha', '📌 Elegir Fecha / Día anterior'],
        ['finde', '🔥 Este Fin de Semana'],
        ['mes', '🗓️ Este Mes'],
        ['7dias', 'Últimos 7 días'],
        ['todo', 'Todo el historial']
      ].map(([id, lbl]) => `<button type="button" class="fchip${salesReportPeriod === id ? ' is-on' : ''}" data-act="setSalesReportPeriod" data-period="${id}" aria-pressed="${salesReportPeriod === id}">${lbl}</button>`).join('');
      const repRowsHtml = repList.slice(0, 35).map((o) => {
        const sp = splitOrderByBrand(o);
        const cochiNet = sp.cochiNet;
        const delivFee = sp.deliveryFee;
        const paidUsd = sp.cochiExportPaid;
        const rate = orderRate(o);
        const paidBs = rate > 0 ? `Bs. ${fmtBs(paidUsd * rate)}` : '—';
        return `<tr>
          <td><strong>${esc(o.id)}</strong><br>${dayBadgeHtml(o.createdAt)}<br><small class="muted">🕒 ${esc(timeShort(o.createdAt))}</small> · <span class="pmeta">${esc(sourceLabel(o.source))}</span></td>
          <td><strong>${esc(o.name)}</strong><br><small><code>+${esc(waPhone(o.phone))}</code>${o.sector ? ` · ${esc(o.sector)}` : ''}</small></td>
          <td><strong>${esc(orderModalityLabel(o))}</strong><br><small class="muted">${esc(orderFulfillmentLabel(o))}</small></td>
          <td><div class="rep-dishes">${esc(formatOrderDishes(o, ' | ', { onlyBrand: 'cochi' })) || 'Sin detalle'}</div>${o.notes ? `<small class="muted">Nota: ${esc(o.notes)}</small>` : ''}</td>
          <td style="text-align:right;white-space:nowrap">
            <strong>Neto Cochi: ${moneyText(cochiNet)}</strong><br>
            <small class="muted">${o.mode === 'pickup' ? 'Retiro ($0 delivery)' : (hasTotal(o) || o.deliveryFeeUSD !== null ? `🛵 Delivery externo: ${moneyText(delivFee)}` : '🛵 Delivery por confirmar')}</small><br>
            <small><strong>Total Cochi + Delivery: ${moneyText(paidUsd)}</strong> (${esc(paidBs)})</small>
          </td>
          <td style="text-align:right;white-space:nowrap">
            <button type="button" class="btn btn--small" data-act="editOrderModal" data-order-id="${esc(o.id)}">✏️ Editar</button>
          </td>
        </tr>`;
      }).join('');
      const salesReportHub = `<section class="card card--sales-report">
        <div class="section-head">
          <div>
            <h2>📊 Reporte y Cierre de Ventas de Cochi (Hoy · Ayer · Elegir Fecha · Mes)</h2>
            <p class="card__intro">Reporte exclusivo de <strong>Cochi</strong> (los postres de <strong>🍫 Cochi Dulce</strong> quedan excluidos automáticamente y se ven en su propia pestaña). Puedes elegir cualquier día (por ejemplo el jueves pasado), hacer una orden de WhatsApp de ese día y exportarlo en <strong>PDF</strong> o <strong>Excel</strong>.</p>
          </div>
          <div class="head-actions">
            <button type="button" class="btn btn--wa" data-act="openNewOrderModal" data-preset-source="whatsapp" data-default-date="${esc(repRange.dateDefault)}">💬 + Hacer orden WhatsApp (${esc(formatYmdWithDay(repRange.dateDefault))})</button>
            <button type="button" class="btn btn--small" data-act="activateSalesDatePicker">📌 Elegir otro día (ej. Jueves)</button>
          </div>
        </div>
        <div class="filters" role="group" aria-label="Elegir período del reporte de ventas">${PERIOD_BTNS}</div>
        ${salesReportPeriod === 'fecha' ? renderDatePickerAndWhatsAppBox({ context: 'sales', selectedDate: salesCustomDate || yesterday() }) : ''}
        <div class="export-controls">
          <div class="row2" style="align-items:end">
            <div style="display:grid;gap:10px">
              <label class="field">Período activo: <strong>${esc(repRange.label)}</strong> (Solo ventas de Cochi)
                <select id="salesReportStatusSelect">
                  <option value="validas" ${salesReportStatus === 'validas' ? 'selected' : ''}>Todas las ventas válidas de Cochi (Confirmadas, Listas y Pendientes)</option>
                  <option value="confirmadas" ${salesReportStatus === 'confirmadas' ? 'selected' : ''}>Solo ventas con total confirmado / cobrado</option>
                  <option value="todas" ${salesReportStatus === 'todas' ? 'selected' : ''}>Incluir también pedidos cancelados</option>
                </select>
              </label>
            </div>
            <div class="export-btns">
              <button type="button" class="btn btn--red" data-act="exportSalesExcel">📊 Exportar a Excel (.xls)</button>
              <button type="button" class="btn btn--ready" data-act="exportSalesPdf">📄 Exportar a PDF</button>
              <button type="button" class="btn btn--small" data-act="exportSalesCsv">🗄️ Descargar CSV</button>
            </div>
          </div>
        </div>
        <div class="metric-grid metric-grid--4">
          <div class="metric"><strong>${repList.length}</strong><span>Pedidos Cochi (${repDelivery} Delivery / ${repPickup} Para llevar · Retiro)</span></div>
          <div class="metric metric--ready"><strong>${moneyText(repProductsSum)}</strong><span>💰 Ingreso Neto Cochi (${repProductsBs > 0 ? `Bs. ${fmtBs(repProductsBs)}` : `${repUnits} platos`})</span></div>
          <div class="metric"><strong>${moneyText(repDeliverySum)}</strong><span>🛵 Servicio Delivery Externo (${repDelivery} envíos${repDeliveryBs > 0 ? ` · Bs. ${fmtBs(repDeliveryBs)}` : ''})</span></div>
          <div class="metric"><strong>${moneyText(repGrandUsd)}</strong><span>🧾 Total Cochi + Delivery (${repGrandBs > 0 ? `Bs. ${fmtBs(repGrandBs)}` : 'Sin Cochi Dulce'})</span></div>
        </div>
        ${repList.length ? `<div class="db-table-wrap"><table class="db-table"><thead><tr><th>Comanda / Fecha / Canal</th><th>Cliente / Teléfono</th><th>Modalidad (Para llevar / Delivery externo)</th><th>Todo lo que pidió (Solo Cochi)</th><th style="text-align:right">Neto Cochi / Delivery / Total</th><th style="text-align:right">Acción</th></tr></thead><tbody>${repRowsHtml}</tbody></table>${repList.length > 35 ? `<p class="muted" style="margin:8px 0 0">Mostrando las primeras 35 de ${repList.length} ventas. Al exportar a PDF o Excel se incluyen las ${repList.length} ventas completas.</p>` : ''}</div>` : `<p class="muted">No hay ventas de Cochi registradas en <strong>${esc(repRange.label)}</strong>.</p><div class="row" style="margin-top:8px"><button type="button" class="btn btn--wa" data-act="openNewOrderModal" data-preset-source="whatsapp" data-default-date="${esc(repRange.dateDefault)}">💬 + Hacer orden de WhatsApp (${esc(formatYmdWithDay(repRange.dateDefault))})</button><button type="button" class="btn btn--small" data-act="openNewOrderModal" data-preset-source="mostrador" data-default-date="${esc(repRange.dateDefault)}">🏪 + Mostrador / Llamada de ese día</button></div>`}
      </section>`;
      const cutoff = statsPeriod === 'all' ? 0 : Date.now() - Number(statsPeriod) * 86400000;
      const filtered = cochiOnlyOrders(orders).filter(o => !cutoff || new Date(o.createdAt).getTime() >= cutoff);
      const confirmed = filtered.filter(isConfirmed);
      const cancelledCount = filtered.filter(isCancelled).length;
      const pending = filtered.length - confirmed.length - cancelledCount;
      const salesByDay = new Map();
      confirmed.forEach(o => { const key = new Date(o.createdAt).toLocaleDateString('en-CA', { timeZone: 'America/Caracas' }); salesByDay.set(key, (salesByDay.get(key) || 0) + splitOrderByBrand(o).cochiExportPaid); });
      const lastDays = Array.from({ length: 14 }, (_, k) => { const d = new Date(Date.now() - (13 - k) * 86400000); const key = d.toLocaleDateString('en-CA', { timeZone: 'America/Caracas' }); return [new Intl.DateTimeFormat('es-VE', { timeZone: 'America/Caracas', weekday: 'short', day: 'numeric' }).format(d), salesByDay.get(key) || 0]; });
      const revenue = confirmed.reduce((sum, o) => sum + splitOrderByBrand(o).cochiExportPaid, 0);
      const avg = confirmed.length ? revenue / confirmed.length : 0;
      const productMap = new Map(), hourMap = new Map(), dayMap = new Map(), windowMap = new Map();
      for (const order of filtered.filter(o => !isCancelled(o))) {
        for (const item of (order.items || []).filter(it => !isDulceItem(it))) {
          const entry = productMap.get(item.name) || { qty: 0, total: 0 };
          entry.qty += Number(item.quantity) || 0; entry.total += itemLineAmount(item);
          productMap.set(item.name, entry);
        }
        if (!order.createdAt) continue;
        const hour = caracasHour(order.createdAt);
        hourMap.set(hour, (hourMap.get(hour) || 0) + 1);
        const dayName = new Intl.DateTimeFormat('es-VE', { timeZone: 'America/Caracas', weekday: 'long' }).format(new Date(order.createdAt));
        dayMap.set(dayName, (dayMap.get(dayName) || 0) + 1);
        const period = hour < 6 ? 'Madrugada · 00–05' : hour < 12 ? 'Mañana · 06–11' : hour < 18 ? 'Tarde · 12–17' : 'Noche · 18–23';
        windowMap.set(period, (windowMap.get(period) || 0) + 1);
      }
      const topProducts = [...productMap.entries()].sort((a,b) => b[1].qty-a[1].qty).slice(0,8);
      const dayOrder = ['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];
      const days = dayOrder.map(d => [d, dayMap.get(d) || 0]);
      const hours = Array.from({length:24}, (_,h) => [String(h).padStart(2,'0')+':00', hourMap.get(h)||0]);
      const bestDay = [...dayMap.entries()].sort((a,b)=>b[1]-a[1])[0];
      const bestPeriod = [...windowMap.entries()].sort((a,b)=>b[1]-a[1])[0];
      const bestProduct = topProducts[0];
      const barList = (entries, formatter = x => x) => {
        const max = Math.max(1, ...entries.map(([,v])=>Number(v)||0));
        return entries.map(([label,value]) => `<div class="bar-row"><div><span>${esc(label)}</span><strong>${formatter(value)}</strong></div><span class="bar-track"><i style="width:${Math.max(0,Math.min(100,(Number(value)||0)/max*100))}%"></i></span></div>`).join('');
      };
      const maxDaySale = Math.max(1, ...lastDays.map(([, v]) => Number(v) || 0));
      const vchartHtml = `<div class="vchart" role="img" aria-label="Gráfica de barras de ventas confirmadas en los últimos 14 días">${lastDays.map(([label, val]) => {
        const pct = Math.round((Number(val) || 0) / maxDaySale * 100);
        return `<div class="vchart__col" title="${esc(label)}: ${moneyText(val)}"><span class="vchart__val">${val > 0 ? `$${Math.round(val)}` : ''}</span><span class="vchart__track"><i style="height:${Math.max(val > 0 ? 10 : 2, pct)}%"></i></span><small class="vchart__lbl">${esc(label)}</small></div>`;
      }).join('')}</div>`;
      const activeOrders = filtered.filter(o => !isCancelled(o));
      const deliveryCount = activeOrders.filter(o => o.mode !== 'pickup').length;
      const pickupCount = activeOrders.length - deliveryCount;
      const convRate = filtered.length ? Math.round(confirmed.length / filtered.length * 100) : 0;
      return `${salesReportHub}<section class="card"><div class="section-head"><div><h2>Estadísticas de Cochi</h2><p class="card__intro">Comportamiento de los pedidos registrados. Horas y días calculados con la hora de Caracas.</p></div><label class="field period-field">Período<select id="statsPeriod"><option value="7" ${statsPeriod==='7'?'selected':''}>Últimos 7 días</option><option value="30" ${statsPeriod==='30'?'selected':''}>Últimos 30 días</option><option value="90" ${statsPeriod==='90'?'selected':''}>Últimos 90 días</option><option value="all" ${statsPeriod==='all'?'selected':''}>Todo el historial</option></select></label></div><div class="metric-grid"><div class="metric"><strong>${filtered.length}</strong><span>Pedidos recibidos</span></div><div class="metric"><strong>${confirmed.length} <small class="muted">(${convRate}%)</small></strong><span>Comandas confirmadas</span></div><div class="metric"><strong>${moneyText(revenue)}</strong><span>Monto confirmado</span></div><div class="metric"><strong>${moneyText(avg)}</strong><span>Promedio por comanda</span></div></div><p class="muted">${pending} pedido(s) aún pendiente(s) de confirmar${cancelledCount ? ` · ${cancelledCount} cancelado(s), que no se suman` : ''} · Modalidad: <strong>${deliveryCount} Delivery</strong> / <strong>${pickupCount} Retiro</strong>. El monto mostrado corresponde a precios confirmados por el equipo; no significa necesariamente que el depósito ya fue recibido.</p></section><section class="card"><h2>Ventas confirmadas por día</h2><p class="card__intro">Últimos 14 días (montos confirmados con delivery).</p>${vchartHtml}${barList(lastDays, v => moneyText(v))}</section><section class="card"><h2>Productos más pedidos</h2><p class="card__intro">Ranking por unidades solicitadas; incluye pedidos pendientes y confirmados.</p>${topProducts.length ? barList(topProducts.map(([name,v])=>[name,v.qty]), v=>`${v} uds.`) : '<p class="muted">Aún no hay datos suficientes.</p>'}${bestProduct ? `<p class="preview">El producto con más unidades en este período es <strong>${esc(bestProduct[0])}</strong> (${bestProduct[1].qty} unidades).</p>` : ''}</section><section class="card"><h2>¿Cuándo piden?</h2><p class="card__intro">Distribución por día de la semana y hora de recepción del pedido.</p><h3 class="subheading">Días</h3>${barList(days, v=>`${v} pedidos`)}<h3 class="subheading">Horas</h3>${barList(hours, v=>`${v} pedidos`)}${bestDay ? `<p class="preview">Día con más actividad: <strong>${esc(bestDay[0])}</strong> (${bestDay[1]} pedidos).</p>` : ''}</section><section class="card"><h2>Franjas de actividad</h2>${windowMap.size ? barList([...windowMap.entries()], v=>`${v} pedidos`) : '<p class="muted">Todavía no hay pedidos registrados.</p>'}${bestPeriod ? `<p class="preview">Mayor movimiento: <strong>${esc(bestPeriod[0])}</strong>.</p>` : ''}</section>`;
    },
    clientes() {
      const q = customerQuery.trim().toLowerCase();
      const allDb = allDatabaseCustomers();
      const t = today(), y = yesterday();
      const spent = c => (Array.isArray(c.orders) ? c.orders : []).filter(o => !isCancelled(o)).reduce((sum, o) => sum + splitOrderByBrand(o).cochiNet, 0);
      const delivSpent = c => (Array.isArray(c.orders) ? c.orders : []).filter(o => !isCancelled(o) && o.mode !== 'pickup').reduce((sum, o) => sum + (Number(o.deliveryFeeUSD) || 0), 0);
      const lastAt = c => String((Array.isArray(c.orders) && c.orders[0]?.createdAt) || '');
      const sorters = { recientes: (a, b) => lastAt(b).localeCompare(lastAt(a)), pedidos: (a, b) => (b.orders?.length || 0) - (a.orders?.length || 0), gasto: (a, b) => spent(b) - spent(a), nombre: (a, b) => String(a.name).localeCompare(String(b.name), 'es') };
      const rows = allDb.filter(c => !q || `${c.name} ${c.phone} ${c.email || ''} ${c.sector || ''}`.toLowerCase().includes(q)).sort(sorters[customerSort] || sorters.recientes);
      const exportList = filteredExportCustomers();
      const eligible = rows.filter(c => c.marketingConsent && c.marketingChannel !== 'email');
      const chosen = eligible.filter(c => selectedCustomerIds.has(String(c.id)));
      const totalOrdersCount = exportList.reduce((sum, c) => sum + (Array.isArray(c.orders) ? c.orders.length : 0), 0);
      const totalCochiNetSum = exportList.reduce((sum, c) => sum + spent(c), 0);
      const totalDelivSum = exportList.reduce((sum, c) => sum + delivSpent(c), 0);
      const countToday = allDb.filter(c => (c.orders || []).some(o => caracasDayString(o.createdAt) === t)).length;
      const countYesterday = allDb.filter(c => (c.orders || []).some(o => caracasDayString(o.createdAt) === y)).length;
      const tablePreviewRows = exportList.slice(0, 15).map((c, idx) => {
        const list = Array.isArray(c.orders) ? c.orders : [];
        const intlPhone = waPhone(c.phone);
        const lastOrd = list[0];
        return `<tr>
          <td>${idx + 1}</td>
          <td><strong>${esc(c.name)}</strong><br><span class="pmeta">${esc(sourceLabel(c.source || lastOrd?.source))}</span></td>
          <td><code>+${esc(intlPhone)}</code><br><small class="muted">${esc(c.phone)}</small></td>
          <td>${esc(c.sector || '—')}</td>
          <td>${list.length}</td>
          <td><strong>Neto Cochi: ${moneyText(spent(c))}</strong>${delivSpent(c) > 0 ? `<br><small class="muted">🛵 Deliv. ext.: ${moneyText(delivSpent(c))}</small>` : ''}</td>
          <td>${lastOrd ? `${dayBadgeHtml(lastOrd.createdAt)}<br><small class="muted">🕒 ${esc(timeShort(lastOrd.createdAt))} · ${esc(lastOrd.mode === 'pickup' ? 'Para llevar / Retiro' : 'Delivery externo')}</small>` : '—'}</td>
          <td style="text-align:right;white-space:nowrap">
            <button type="button" class="btn btn--small" data-act="editCustomerModal" data-customer-id="${esc(c.id)}" data-customer-phone="${esc(c.phone)}">✏️ Editar</button>
            ${lastOrd ? `<button type="button" class="btn btn--small" data-act="editOrderModal" data-order-id="${esc(lastOrd.id)}" title="Editar su último pedido o agregarle delivery">🛵 Pedido</button>` : `<button type="button" class="btn btn--small" data-act="newOrderForCustomer" data-customer-phone="${esc(c.phone)}">➕ Pedido</button>`}
          </td>
        </tr>`;
      }).join('');
      const activeCustDate = customerExportFilter === 'yesterday' ? y : (customerExportFilter === 'custom_date' && customerCustomDate ? customerCustomDate : t);
      const exportHubCard = `<section class="card card--export-hub">
        <div class="section-head">
          <div>
            <h2>📂 Base de datos de clientes y teléfonos (Agregar, Editar y Exportar)</h2>
            <p class="card__intro">Registra clientes y pedidos que entraron por <strong>WhatsApp, llamada telefónica o en persona en mostrador</strong> (con fecha de <strong>hoy, de ayer o cualquier día como el jueves pasado</strong>), edítalos si faltó colocarles el <strong>delivery externo</strong> y expórtalos en <strong>Excel (.xls)</strong> o <strong>PDF</strong>.</p>
          </div>
          <div class="head-actions">
            <button type="button" class="btn btn--wa" data-act="openNewOrderModal" data-preset-source="whatsapp" data-default-date="${esc(activeCustDate)}">💬 + Hacer orden WhatsApp (${esc(formatYmdWithDay(activeCustDate))})</button>
            <button type="button" class="btn btn--small" data-act="activateCustomerDatePicker">📌 Elegir otro día (ej. Jueves)</button>
            <button type="button" class="btn btn--small" data-act="openNewCustomerModal">👤 Solo agregar contacto</button>
          </div>
        </div>
        <div class="filters" role="group" aria-label="Filtro rápido por día de pedido">
          <button type="button" class="fchip${customerExportFilter === 'all' ? ' is-on' : ''}" data-act="setCustomerExportFilter" data-filter="all">Todos (${allDb.length})</button>
          <button type="button" class="fchip${customerExportFilter === 'yesterday' ? ' is-on' : ''}" data-act="setCustomerExportFilter" data-filter="yesterday">📆 Pidieron Ayer (${countYesterday})</button>
          <button type="button" class="fchip${customerExportFilter === 'today' ? ' is-on' : ''}" data-act="setCustomerExportFilter" data-filter="today">📅 Pidieron Hoy (${countToday})</button>
          <button type="button" class="fchip${customerExportFilter === 'custom_date' ? ' is-on' : ''}" data-act="setCustomerExportFilter" data-filter="custom_date">📌 Elegir Fecha / Día anterior</button>
          <button type="button" class="fchip${customerExportFilter === 'whatsapp' ? ' is-on' : ''}" data-act="setCustomerExportFilter" data-filter="whatsapp">Autorizaron WhatsApp</button>
        </div>
        ${customerExportFilter === 'custom_date' ? renderDatePickerAndWhatsAppBox({ context: 'customers', selectedDate: customerCustomDate || y }) : ''}
        <div class="metric-grid metric-grid--4">
          <div class="metric"><strong>${exportList.length}</strong><span>Clientes en este filtro</span></div>
          <div class="metric"><strong>${totalOrdersCount}</strong><span>Pedidos acumulados</span></div>
          <div class="metric metric--ready"><strong>${moneyText(totalCochiNetSum)}</strong><span>💰 Venta Neta Cochi (Sin Dulce)</span></div>
          <div class="metric"><strong>${moneyText(totalDelivSum)}</strong><span>🛵 Delivery Externo (Aparte)</span></div>
        </div>
        <div class="export-controls">
          <div class="row2" style="align-items:end">
            <div style="display:grid;gap:10px">
              <label class="field">¿Qué registros deseas ver y exportar?
                <select id="customerExportFilter">
                  <option value="all" ${customerExportFilter === 'all' ? 'selected' : ''}>Todos los clientes y teléfonos que han pedido (${allDb.length})</option>
                  <option value="yesterday" ${customerExportFilter === 'yesterday' ? 'selected' : ''}>📆 Clientes que pidieron AYER (${y}) (${countYesterday})</option>
                  <option value="today" ${customerExportFilter === 'today' ? 'selected' : ''}>📅 Clientes que pidieron HOY (${t}) (${countToday})</option>
                  <option value="custom_date" ${customerExportFilter === 'custom_date' ? 'selected' : ''}>📌 Clientes que pidieron en fecha específica (${formatYmdWithDay(customerCustomDate || y)})</option>
                  <option value="whatsapp" ${customerExportFilter === 'whatsapp' ? 'selected' : ''}>Solo clientes que autorizaron promociones por WhatsApp (${allDb.filter(c => c.marketingConsent && c.marketingChannel !== 'email').length})</option>
                  <option value="frequent" ${customerExportFilter === 'frequent' ? 'selected' : ''}>Solo clientes frecuentes con 2 o más pedidos (${allDb.filter(c => (c.orders || []).length >= 2).length})</option>
                  <option value="search" ${customerExportFilter === 'search' ? 'selected' : ''}>Solo los filtrados en el buscador (${rows.length})</option>
                </select>
              </label>
            </div>
            <div class="export-btns">
              <button type="button" class="btn btn--red" data-act="exportCustomersExcel">📊 Exportar en Excel (.xls)</button>
              <button type="button" class="btn btn--ready" data-act="exportCustomersPdf">📄 Exportar en PDF</button>
              <button type="button" class="btn btn--small" data-act="exportCustomers">🗄️ Descargar CSV (Base de Datos)</button>
              <button type="button" class="btn btn--small" data-act="copyCustomerPhones">📋 Copiar teléfonos y nombres</button>
            </div>
          </div>
        </div>
        ${exportList.length ? `<div class="db-table-wrap"><table class="db-table"><thead><tr><th>#</th><th>Cliente / Canal</th><th>Teléfono (+58)</th><th>Sector</th><th>Pedidos</th><th>Neto Cochi / Delivery Ext.</th><th>Último pedido</th><th style="text-align:right">Editar</th></tr></thead><tbody>${tablePreviewRows}</tbody></table>${exportList.length > 15 ? `<p class="muted" style="margin:8px 0 0">Mostrando vista previa de los primeros 15 de ${exportList.length} registros. El archivo Excel / PDF incluye los ${exportList.length} completos.</p>` : ''}</div>` : `<p class="muted">No hay clientes registrados en esta fecha (<strong>${esc(formatYmdWithDay(activeCustDate))}</strong>).</p><div class="row" style="margin-top:8px"><button type="button" class="btn btn--wa" data-act="openNewOrderModal" data-preset-source="whatsapp" data-default-date="${esc(activeCustDate)}">💬 + Hacer orden de WhatsApp (${esc(formatYmdWithDay(activeCustDate))})</button><button type="button" class="btn btn--small" data-act="openNewOrderModal" data-preset-source="mostrador" data-default-date="${esc(activeCustDate)}">🏪 + Mostrador / Llamada (${esc(formatYmdWithDay(activeCustDate))})</button></div>`}
      </section>`;
      const cards = rows.map(c => {
        const customerOrders = Array.isArray(c.orders) ? c.orders : [];
        const last = customerOrders[0], wa = waPhone(c.phone);
        const canCampaign = Boolean(c.marketingConsent && c.marketingChannel !== 'email');
        const frequent = customerOrders.filter(o => !isCancelled(o)).length >= 3;
        return `<article class="item"><div class="item__fields"><div class="customer-head"><h3>${esc(c.name)} <span class="pmeta">${esc(sourceLabel(c.source || last?.source))}</span>${frequent ? ' <span class="chip chip--prep">Cliente frecuente</span>' : ''}</h3>${canCampaign ? `<label class="customer-check"><input type="checkbox" data-customer-select="${esc(c.id)}" ${selectedCustomerIds.has(String(c.id)) ? 'checked' : ''}> Seleccionar</label>` : ''}</div><p class="preview">Teléfono: <strong>+${esc(wa)}</strong> (${esc(c.phone)})${c.email ? ` · Correo: ${esc(c.email)}` : ''}</p>
          <p class="preview">${c.address ? `Dirección: ${esc(c.address)} · ${esc(c.sector || '')}` : 'Sin dirección registrada'}${c.reference ? ` · Ref.: ${esc(c.reference)}` : ''}</p>
          <p class="preview">${customerOrders.length} pedido(s) · <strong>Neto Cochi: ${moneyText(spent(c))}</strong>${delivSpent(c) > 0 ? ` · 🛵 Delivery externo: ${moneyText(delivSpent(c))}` : ''} · ${last ? `Último: ${fullDayDateTime(last.createdAt)}` : 'Sin pedidos'}</p>
          <p class="preview">${canCampaign ? `Autorizó promociones por WhatsApp${c.marketingConsentAt ? ` · ${fullDayDateTime(c.marketingConsentAt)}` : ''}` : c.marketingConsent ? 'Autorizó promociones por correo' : 'No autorizó promociones por WhatsApp'}</p>
          ${customerOrders.slice(0, 5).map(o => { const spOrd = splitOrderByBrand(o); return `<div class="preview" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><div><strong>${esc(o.id || 'Pedido')}</strong> · ${dayBadgeHtml(o.createdAt)} 🕒 ${esc(timeShort(o.createdAt))} · <b>${esc(orderModalityLabel(o))}</b> · Neto Cochi: ${moneyText(spOrd.cochiNet)}${spOrd.hasDulce ? ` (🍫 +${moneyText(spOrd.dulceTotal)} Dulce aparte)` : ''}${o.mode !== 'pickup' ? ` + 🛵 Delivery ext.: ${hasTotal(o) || o.deliveryFeeUSD !== null ? moneyText(o.deliveryFeeUSD) : 'Por conf.'}` : ''}<br>${(o.items || []).map(it => `${esc(it.quantity)}× ${esc(it.name)}${isDulceItem(it) ? ' [🍫 Dulce]' : ''}`).join(' · ')}</div><button type="button" class="btn btn--small" data-act="editOrderModal" data-order-id="${esc(o.id)}">✏️ Editar pedido / delivery</button></div>`; }).join('')}
        </div><div class="item__bar"><button type="button" class="btn btn--small" data-act="editCustomerModal" data-customer-id="${esc(c.id)}" data-customer-phone="${esc(c.phone)}">✏️ Editar datos del cliente</button><button type="button" class="btn btn--small" data-act="newOrderForCustomer" data-customer-phone="${esc(c.phone)}">➕ Agregarle un pedido (Hoy / Ayer)</button><a class="btn btn--small" href="${waUrl(wa)}" target="_blank" rel="noopener">Abrir WhatsApp</a>${c.marketingConsent && !String(c.id).startsWith('ord-') ? `<button type="button" class="btn btn--danger" data-act="revokeConsent" data-customer-id="${esc(c.id)}">Retirar autorización</button>` : ''}</div></article>`;
      }).join('');
      const ready = campaignLinksReady ? chosen : [];
      const campaignCards = ready.map(c => {
        const message = campaignText.replace(/\{nombre\}/g, c.name || '');
        return `<div class="campaign-link"><strong>${esc(c.name)}</strong><span>${esc(c.phone)}</span><a class="btn btn--small" href="${waUrl(waPhone(c.phone), message)}" target="_blank" rel="noopener">Abrir mensaje</a></div>`;
      }).join('');
      return `${exportHubCard}<section class="card"><h2>Directorio de clientes de Cochi</h2><p class="card__intro">Los datos se guardan en la base de datos conectada al servidor y solo son visibles en este panel privado.</p><input type="search" id="customerSearch" placeholder="Buscar por nombre, teléfono, sector o correo" value="${esc(customerQuery)}" aria-label="Buscar clientes"><p class="preview">${rows.length} cliente(s) encontrados · ${eligible.length} autorizados en esta búsqueda.</p><div class="item__bar"><button type="button" class="btn btn--small" data-act="selectAllCustomers">Seleccionar autorizados</button><button type="button" class="btn btn--small" data-act="clearCustomerSelection">Limpiar selección</button><button type="button" class="btn btn--small" data-act="refreshCustomers">Actualizar</button><button type="button" class="btn btn--small" data-act="exportCustomersExcel">Descargar Excel</button><button type="button" class="btn btn--small" data-act="exportCustomersPdf">Exportar PDF</button><label class="field field--inline">Ordenar por<select id="customerSort"><option value="recientes" ${customerSort === 'recientes' ? 'selected' : ''}>Pedido más reciente</option><option value="pedidos" ${customerSort === 'pedidos' ? 'selected' : ''}>Más pedidos</option><option value="gasto" ${customerSort === 'gasto' ? 'selected' : ''}>Mayor gasto</option><option value="nombre" ${customerSort === 'nombre' ? 'selected' : ''}>Nombre (A-Z)</option></select></label></div></section><section class="card"><h2>Preparar campaña por WhatsApp</h2><p class="card__intro">Selecciona solo clientes que autorizaron promociones. Se generará un enlace individual para abrir cada chat con el texto listo; tú decides cuándo enviarlo.</p><label class="field">Mensaje de promoción<textarea id="campaignText" rows="4" maxlength="900">${esc(campaignText)}</textarea><small>Puedes usar {nombre} para personalizar el saludo.</small></label><p class="muted">${selectedCustomerIds.size} seleccionado(s) · ${chosen.length} elegible(s) con autorización vigente.</p><button type="button" class="btn btn--red" data-act="prepareCampaign" ${chosen.length ? '' : 'disabled'}>Preparar ${chosen.length} mensaje(s)</button>${campaignLinksReady ? `<div class="campaign-results"><p class="preview">Mensajes listos para enviar individualmente: ${chosen.length}.</p>${campaignCards || '<p class="muted">No hay destinatarios seleccionados con autorización.</p>'}</div>` : ''}<p class="muted">WhatsApp no se envía automáticamente desde esta página. No se abrirán chats en cadena ni se enviarán mensajes sin revisión.</p></section>${cards || '<section class="card"><p class="muted">Todavía no hay clientes registrados.</p></section>'}`;
    }
  };

  /* ---------- Comandas: tarjeta con seguimiento, WhatsApp y comanda impresa ---------- */
  function timeAgo(value) {
    if (!value) return '';
    const minutes = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 60000));
    if (minutes < 1) return 'hace un momento';
    if (minutes < 60) return `hace ${minutes} min`;
    if (minutes < 24 * 60) return `hace ${Math.floor(minutes / 60)} h ${minutes % 60 ? `${minutes % 60} min` : ''}`.trim();
    return dateTime(value);
  }
  function orderProgress(order, stage) {
    const steps = [['confirmed', 'Confirmada'], ['preparing', 'Preparación'], ['ready', order.mode === 'pickup' ? '¡Lista!' : 'En camino']];
    const normStage = stage === 'delivered' ? 'ready' : stage;
    const at = steps.findIndex(([id]) => id === normStage);
    return `<ol class="progress" aria-label="Avance del pedido">${steps.map(([id, label], i) => `<li class="${i < at ? 'is-done' : i === at ? 'is-now' : ''}"${i === at ? ' aria-current="step"' : ''}>${label}</li>`).join('')}</ol>`;
  }
  function productThumbForItem(itemName) {
    const match = (data?.products || []).find(p => p.name.toLowerCase() === String(itemName || '').toLowerCase());
    return thumb(match?.image || '', 'inv-line__thumb');
  }
  function renderOrderInvoicePanel(order) {
    const rawStage = stageOf(order), stage = rawStage === 'delivered' ? 'ready' : rawStage, isPickup = order.mode === 'pickup', id = esc(order.id), confirmed = isConfirmed(order);
    const sp = splitOrderByBrand(order);
    const raw = feeValue(order), draftFee = isPickup ? 0 : (hasTotal(order) ? Number(order.deliveryFeeUSD || 0) : (parseFee(raw) ?? 0));
    const total = hasTotal(order) ? Number(order.finalTotalUSD) : round2(orderBase(order) + draftFee);
    const rate = orderRate(order), bsTotal = rate > 0 ? `Bs. ${fmtBs(total * rate)}` : '';
    const phone = waPhone(order.phone), wa = WA_FOR_STAGE[stage];
    const waLabel = stage === 'ready' && isPickup ? '📲 Avisar: ¡Tu orden está lista para retirar!' : wa?.[1];
    const items = (order.items || []).map(item => {
      const dulceBadge = isDulceItem(item) ? ' <span class="pmeta pmeta--dulce">🍫 Cochi Dulce</span>' : '';
      const opts = [...(item.options || []).map(o => `${esc(o.groupName)}: ${esc(o.choiceLabel)}${Number(o.quantity) > 1 ? ` ×${esc(o.quantity)}` : ''}`), item.note ? `Nota: ${esc(item.note)}` : ''].filter(Boolean).join(' · ');
      const lineTotal = itemLineAmount(item);
      return `<div class="inv-line">${productThumbForItem(item.name)}<div class="inv-line__copy"><strong>${esc(item.name)}${dulceBadge}</strong><span>${esc(item.quantity)}x</span>${opts ? `<small>${opts}</small>` : ''}</div><b class="inv-line__price">${moneyText(lineTotal)}</b></div>`;
    }).join('');
    const stages = [
      ['preparing', 'En preparación', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3c4 2 7 6 7 11a7 7 0 0 1-14 0c0-3 1.5-5.5 3.5-7.5 0 2.5 1.5 4 3.5 4 0-3-.5-5.5 0-7.5Z"/></svg>'],
      ['ready', '¡Orden Lista!', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>']
    ];
    return `<aside class="pos-invoice card" aria-label="Resumen de comanda seleccionada">
      <div class="pos-invoice__head"><div><small class="muted">COMANDA SELECCIONADA · ${esc(sourceLabel(order.source))}</small><h3>${id} · ${esc(order.name)}</h3><div style="margin-top:4px;display:flex;align-items:center;gap:6px;flex-wrap:wrap">${dayBadgeHtml(order.createdAt)}<small class="muted">🕒 ${esc(timeShort(order.createdAt))}</small>${sp.hasDulce ? '<span class="pmeta pmeta--dulce">🍫 Incluye Cochi Dulce</span>' : ''}</div>${order.isReservation && order.reservationDay ? `<span class="chip chip--prep">📅 Reserva: ${esc(order.reservationDay)}${order.reservationTime ? ` · ${esc(order.reservationTime)}` : ''}</span>` : ''}</div><span class="chip chip--${STAGE_CHIP[stage]}">${esc(stageLabel(order))}</span></div>
      <div class="pos-invoice__items">${items || '<p class="muted">Sin productos registrados.</p>'}</div>
      <div class="pos-invoice__summary">
        <h4>Resumen de cobro</h4>
        <div class="pos-invoice__row"><span>💰 Ingreso Neto Cochi (Comida)</span><strong>${moneyText(sp.cochiNet)}</strong></div>
        ${sp.hasDulce ? `<div class="pos-invoice__row"><span>🍫 Cochi Dulce (Empresa aparte · $0 Cochi)</span><strong>${moneyText(sp.dulceTotal)}</strong></div>` : ''}
        ${Number(order.discount) > 0 ? `<div class="pos-invoice__row"><span>Descuento (${esc(order.couponCode || 'Cupón')})</span><strong>-${moneyText(order.discount)}</strong></div>` : ''}
        <div class="pos-invoice__row"><span>${isPickup ? 'Retiro en tienda (Sin delivery)' : '🛵 Servicio Delivery Externo'}</span><strong>${isPickup ? '$0.00' : moneyText(draftFee)}</strong></div>
        <hr class="pos-invoice__divider">
        <div class="pos-invoice__row pos-invoice__row--total"><span>Total cobrado al cliente</span><strong>${moneyText(total)}</strong></div>
        ${bsTotal ? `<div class="pos-invoice__row pos-invoice__row--bs"><span>En Bolívares (BCV)</span><strong>${bsTotal}</strong></div>` : ''}
      </div>
      <div class="pos-stage-cards" role="group" aria-label="Cambiar estado rápido">
        ${stages.map(([st, lbl, ico]) => `<button type="button" class="pos-stage-btn${stage === st ? ' is-on' : ''}${st === 'ready' ? ' pos-stage-btn--ready' : ''}" data-act="${st === 'ready' ? 'markOrderReady' : 'quickSetOrderStage'}" data-order-id="${id}" data-status="${st}">${ico}<span>${lbl}</span></button>`).join('')}
      </div>
      <div class="pos-invoice__actions">
        ${stage !== 'ready' ? `<button type="button" class="btn btn--ready btn--wide" data-act="markOrderReady" data-order-id="${id}">✓ ¡Marcar Orden Lista!</button>` : ''}
        <button type="button" class="btn btn--small btn--wide" data-act="editOrderModal" data-order-id="${id}">✏️ Editar pedido / agregar delivery</button>
        ${wa && phone.length >= 10 ? `<a class="btn btn--wa btn--wide" href="${waUrl(phone, orderMessage(order, wa[0]))}" target="_blank" rel="noopener">${waLabel}</a>` : ''}
        <button type="button" class="btn btn--small btn--wide" data-act="previewOrder" data-order-id="${id}">${confirmed ? '🖨️ Vista previa e imprimir (58mm)' : 'Vista previa de la comanda'}</button>
      </div>
    </aside>`;
  }
  function orderCard(order) {
    const rawStage = stageOf(order), stage = rawStage === 'delivered' ? 'ready' : rawStage, isPickup = order.mode === 'pickup', id = esc(order.id), confirmed = isConfirmed(order);
    const sp = splitOrderByBrand(order);
    const isSelected = String(selectedOrderId) === String(order.id);
    const items = (order.items || []).map(item => {
      const dulceBadge = isDulceItem(item) ? ' <span class="pmeta pmeta--dulce">🍫 Cochi Dulce (Aparte)</span>' : '';
      return `<div class="order-line"><strong>${esc(item.quantity)} × ${esc(item.name)}${dulceBadge}</strong><span>${moneyText(itemLineAmount(item))}</span>${(item.options || []).length ? `<small>${item.options.map(o => `${esc(o.groupName)}: ${esc(o.choiceLabel)}${Number(o.quantity) > 1 ? ` ×${esc(o.quantity)}` : ''}`).join(' · ')}</small>` : ''}${item.note ? `<small>Nota: ${esc(item.note)}</small>` : ''}</div>`;
    }).join('');
    const previewBtn = `<button type="button" class="btn btn--small" data-act="previewOrder" data-order-id="${id}">Vista previa de la comanda</button>`;
    const quickConfirmBtn = `<button type="button" class="btn btn--small" data-act="quickConfirmOrder" data-order-id="${id}">Confirmar pedido</button>`;
    const readyNowBtn = `<button type="button" class="btn btn--ready" data-act="markOrderReady" data-order-id="${id}">✓ ¡Orden lista!</button>`;
    let feeBox = '';
    if (stage === 'pending' && isPickup) {
      feeBox = `<div class="fee-box"><div class="fee-box__head"><h4>Retiro en Cochi</h4><small>Sin costo de delivery</small></div><p class="muted">Total a cobrar: <strong>${moneyText(orderBase(order))}</strong></p><div class="fee-box__btns">${readyNowBtn}${quickConfirmBtn}${previewBtn}</div></div>`;
    } else if (stage === 'pending') {
      const raw = feeValue(order), fee = parseFee(raw);
      const presets = [0, 1, 1.5, 2, 2.5, 3, 4, 5].map(v => `<button type="button" class="fee-chip${fee === v ? ' is-on' : ''}" data-act="feePreset" data-order-id="${id}" data-fee="${v}">${v === 0 ? 'Gratis $0' : `$${v}`}</button>`).join('');
      feeBox = `<div class="fee-box"><div class="fee-box__head"><h4>Delivery</h4><small>Toca un monto rápido o escribe el costo acordado</small></div>
        <div class="fee-presets" role="group" aria-label="Montos rápidos de delivery">${presets}</div>
        <div class="fee-row"><button type="button" class="btn fee-step" data-act="feeStep" data-order-id="${id}" data-step="-0.5" aria-label="Restar 0,50 al delivery">−</button>
        <label class="fee-input"><span class="sr-only">Costo de delivery en USD</span><b aria-hidden="true">$</b><input type="number" data-order-fee="${id}" min="0" max="999" step="0.01" inputmode="decimal" value="${esc(raw)}" placeholder="0.00" ${fee === null ? 'aria-invalid="true"' : ''}></label>
        <button type="button" class="btn fee-step" data-act="feeStep" data-order-id="${id}" data-step="0.5" aria-label="Sumar 0,50 al delivery">+</button></div>
        <div class="fee-summary" data-fee-summary="${id}">${feeSummaryHtml(order, fee)}</div>
        <p class="fee-hint" data-fee-hint="${id}" ${fee === null ? '' : 'hidden'}>Escribe el costo del delivery (usa 0 si no se cobra).</p><div class="fee-box__btns">${readyNowBtn}${quickConfirmBtn}${previewBtn}</div></div>`;
    }
    const phone = waPhone(order.phone), wa = WA_FOR_STAGE[stage];
    const waLabel = stage === 'ready' && isPickup ? '📲 Avisar: ¡Lista para retirar!' : wa?.[1];
    const waBtn = wa && phone.length >= 10 ? `<a class="btn btn--small btn--wa" href="${waUrl(phone, orderMessage(order, wa[0]))}" target="_blank" rel="noopener">${waLabel}</a>` : '';
    const next = NEXT_STAGE[stage];
    const nextBtn = next ? `<button type="button" class="btn ${next === 'ready' ? 'btn--ready' : 'btn--red'} btn--small" data-act="setStatus" data-order-id="${id}" data-status="${next}">${nextLabel(order, next)}</button>` : '';
    const directReadyBtn = stage === 'confirmed' ? `<button type="button" class="btn btn--ready btn--small" data-act="markOrderReady" data-order-id="${id}">✓ ¡Orden lista!</button>` : '';
    const printBtn = confirmed ? `<button type="button" class="btn btn--small" data-act="previewOrder" data-order-id="${id}">Vista previa e imprimir</button>` : '';
    const copyBtn = `<button type="button" class="btn btn--small" data-act="copyOrderSummary" data-order-id="${id}">Copiar cobro</button>`;
    const editBtn = `<button type="button" class="btn btn--small" data-act="editOrderModal" data-order-id="${id}">✏️ Editar / Delivery</button>`;
    const selectBtn = `<button type="button" class="btn btn--small btn--ghost" data-act="selectOrder" data-order-id="${id}">${isSelected ? 'En resumen →' : 'Ver resumen'}</button>`;
    const cancelBtn = ['pending', 'confirmed', 'preparing', 'ready'].includes(stage) ? `<button type="button" class="btn btn--danger" data-act="cancelOrder" data-order-id="${id}">Cancelar</button>` : '';
    const reopenBtn = stage === 'cancelled' ? `<button type="button" class="btn btn--small" data-act="reopenOrder" data-order-id="${id}">Reactivar</button>` : '';
    const mapLink = !isPickup && order.address ? ` · <a class="linkbtn" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${order.address} ${order.sector || ''}`)}" target="_blank" rel="noopener">Ver en mapa</a>` : '';
    const telLink = order.phone ? `<a class="linkbtn" href="tel:${esc(String(order.phone).replace(/[^\d+]/g, ''))}">${esc(order.phone)}</a>` : '';
    const waitMinutes = order.createdAt ? Math.round((Date.now() - new Date(order.createdAt).getTime()) / 60000) : 0;
    const urgentChip = stage === 'pending' && waitMinutes >= 10 ? `<span class="chip chip--urgent">⏱ ${esc(timeAgo(order.createdAt))}</span>` : '';
    const rsvChip = order.isReservation && order.reservationDay ? `<span class="chip chip--prep">📅 Reserva: ${esc(order.reservationDay)}${order.reservationTime ? ` · ${esc(order.reservationTime)}` : ''}</span>` : '';
    const dulceChip = sp.hasDulce ? `<span class="pmeta pmeta--dulce">🍫 ${sp.hasCochi ? 'Incluye Cochi Dulce' : 'Solo Cochi Dulce (No se exporta en Cochi)'}</span>` : '';
    const srcChip = `<span class="pmeta">${esc(sourceLabel(order.source))}</span>`;
    return `<article class="item order-card order-card--${stage}${isSelected ? ' is-selected' : ''}"><div class="order-head"><div><h3>${esc(order.id || 'Comanda')} ${srcChip} ${dulceChip}</h3><p class="muted">${dayBadgeHtml(order.createdAt)} · 🕒 <strong>${esc(timeShort(order.createdAt))}</strong> (${esc(timeAgo(order.createdAt))}) · ${isPickup ? 'Para llevar / Retiro' : '🛵 Delivery externo'}</p></div><div class="order-head__chips">${rsvChip}${urgentChip}<span class="chip chip--${STAGE_CHIP[stage]}">${esc(stageLabel(order))}</span></div></div>
      ${confirmed ? orderProgress(order, stage) : ''}
      <div class="order-customer"><strong>${esc(order.name)}</strong> · ${telLink}${order.address ? `<br>${esc(order.address)} · ${esc(order.sector || '')}${mapLink}` : ''}${order.reference ? `<br>Referencia: ${esc(order.reference)}` : ''}</div>
      <div class="order-items">${items || '<p class="muted">No hay detalle de productos.</p>'}</div>
      <div class="order-totals"><span>💰 Ingreso Neto Cochi (Productos Cochi)</span><strong>${moneyText(sp.cochiNet)}</strong>${sp.hasDulce ? `<span>🍫 Cochi Dulce (Empresa aparte · $0 Cochi)</span><strong>${moneyText(sp.dulceTotal)}</strong>` : ''}${Number(order.discount) > 0 ? `<span>Cupón ${esc(order.couponCode || '')}</span><strong>-${moneyText(order.discount)}</strong>` : ''}${hasTotal(order) || !isPickup ? `<span>🛵 Servicio Delivery Externo (Aparte)</span><strong>${isPickup ? '$0.00' : (hasTotal(order) ? moneyText(order.deliveryFeeUSD || 0) : 'Por confirmar')}</strong>` : ''}${hasTotal(order) ? `<span>🧾 Total cobrado al cliente</span><strong>${moneyText(order.finalTotalUSD)}</strong>` : ''}</div>
      ${order.notes ? `<p class="preview"><strong>Notas:</strong> ${esc(order.notes)}</p>` : ''}${stage === 'cancelled' && order.cancelReason ? `<p class="preview"><strong>Motivo de cancelación:</strong> ${esc(order.cancelReason)}</p>` : ''}
      ${feeBox}<div class="item__bar">${directReadyBtn}${nextBtn}${editBtn}${waBtn}${printBtn}${copyBtn}${selectBtn}${reopenBtn}${cancelBtn}</div></article>`;
  }
  async function changeStatus(id, status, reason = '') {
    const result = await api(`orders/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ status, reason }) });
    orders = orders.map(o => String(o.id) === String(id) ? result.order : o);
    updateTitle(); render(); toast(`Comanda ${id}: ${stageLabel(result.order)}.`);
  }
  // Estado de la tienda según el horario guardado (hora de Caracas), igual que lo calcula el menú.
  function storeState() {
    const s = data.settings;
    if (s.ordersPaused) return { kind: 'paused', title: 'Pedidos en pausa', detail: 'Los clientes ven el menú, pero no pueden enviar pedidos hasta que los reanudes.' };
    const names = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Caracas', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
    const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), time = `${p.hour}:${p.minute}`;
    const list = s.schedule || [], end = d => (d.to === '23:59' ? '24:00' : d.to);
    const t = list.find(d => d.day === day), prev = list.find(d => d.day === (day + 6) % 7);
    const open = (t && t.open && (t.from < end(t) ? time >= t.from && time < end(t) : time >= t.from)) || (prev && prev.open && end(prev) <= prev.from && time < end(prev));
    if (open) return { kind: 'open', title: 'Abierto: recibiendo pedidos', detail: `El botón para pedir está activo${t && t.to !== '23:59' && t.open ? ` hasta las ${t.to}` : ''}.` };
    for (let offset = 0; offset < 8; offset++) {
      const d = list.find(x => x.day === (day + offset) % 7);
      if (!d || !d.open || (offset === 0 && d.from <= time)) continue;
      const when = offset === 0 ? 'hoy' : offset === 1 ? 'mañana' : `el ${names[d.day]}`;
      return { kind: 'closed', title: 'Cerrado ahora', detail: `Próxima apertura: ${when}${d.from === '00:00' ? '' : ` a las ${d.from}`}. Los clientes pueden ver el menú.` };
    }
    return { kind: 'closed', title: 'Cerrado ahora', detail: 'No hay días abiertos en el horario. Revísalo en la pestaña Horario.' };
  }
  function switchTab(id) {
    tab = TABS.some(([key]) => key === id) ? id : 'inicio';
    orders = mergeOrdersWithLocal(orders);
    customers = mergeCustomersWithLocal(customers);
    render(); window.scrollTo({ top: 0 });
    if (tab === 'clientes') {
      Promise.all([
        api('customers').then(r => { customers = mergeCustomersWithLocal(r.customers || []); }).catch(() => { customers = mergeCustomersWithLocal(customers); }),
        api('orders').then(r => { orders = mergeOrdersWithLocal(r.orders || []); }).catch(() => { orders = mergeOrdersWithLocal(orders); })
      ]).then(() => render());
    }
    if (['inicio', 'comandas', 'dulce', 'estadisticas'].includes(tab)) {
      api('orders').then(r => { orders = mergeOrdersWithLocal(r.orders || []); if (!knownOrderIds) knownOrderIds = new Set(orders.map(o => String(o.id))); updateTitle(); if (!userIsBusy()) render(); }).catch(() => { orders = mergeOrdersWithLocal(orders); if (!userIsBusy()) render(); });
      startPolling();
    }
  }
  /* ---------- Productos: orden, copia y grupos de opciones ---------- */
  const rid = (prefix = 'op') => `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
  function renumberProducts() { data.products.forEach((p, index) => { p.sort_order = (index + 1) * 10; }); }
  function optionsEditor(p, i) {
    const groups = (p.options || []).map((g, gi) => {
      const base = `products.${i}.options.${gi}`;
      const choices = (g.choices || []).map((c, ci) => `<div class="choice-row">${field('Opción', `${base}.choices.${ci}.label`, c.label, 'maxlength="80" placeholder="Ej. Alitas BBQ"')}${field('Extra $', `${base}.choices.${ci}.price_usd`, c.price_usd ?? 0, 'type="number" data-t="n" step="0.01" min="0" inputmode="decimal"')}<button type="button" class="btn btn--danger btn--icon" data-act="delChoice" data-i="${i}" data-g="${gi}" data-c="${ci}" aria-label="Quitar opción ${esc(c.label)}">×</button></div>`).join('');
      return `<div class="opt-group"><div class="row2">${field('Nombre del grupo', `${base}.name`, g.name, 'maxlength="60" placeholder="Ej. Elige tu salsa"')}<label class="field">Tipo<select data-act-change="groupType" data-i="${i}" data-g="${gi}"><option value="single" ${g.type !== 'multiple' ? 'selected' : ''}>El cliente elige una</option><option value="multiple" ${g.type === 'multiple' ? 'selected' : ''}>Puede elegir varias</option></select></label></div>
        <div class="row-inline">${`<label class="sw"><input type="checkbox" data-act-change="groupReq" data-i="${i}" data-g="${gi}" ${g.required ? 'checked' : ''}><span></span>Obligatorio</label>`}${g.type === 'multiple' ? field('Máximo a elegir', `${base}.max`, g.max ?? 3, 'type="number" data-t="n" min="1" max="99"') : ''}</div>
        ${choices || '<p class="muted">Agrega al menos una opción.</p>'}<div class="item__bar"><button type="button" class="btn btn--small" data-act="addChoice" data-i="${i}" data-g="${gi}">Agregar opción</button><button type="button" class="btn btn--danger" data-act="delGroup" data-i="${i}" data-g="${gi}">Eliminar grupo</button></div></div>`;
    }).join('');
    return `<div class="opt-editor"><strong>Opciones para el cliente</strong><p class="muted">Ej.: “Elige tenders o alitas”, salsas, término o extras con precio. Un producto con opciones se abre en su ficha antes de añadirse.</p>${groups}<button type="button" class="btn btn--small" data-act="addGroup" data-i="${i}">Agregar grupo de opciones</button></div>`;
  }
  function productList() {
    const q = query.trim().toLowerCase();
    const keep = { todos: () => true, agotados: p => p.available === false, ocultos: p => p.is_visible === false, sinfoto: p => !p.image, destacados: p => p.featured }[productFilter] || (() => true);
    const keepCat = p => productCatFilter === 'todas' || p.category === productCatFilter;
    const rows = data.products.map((p, i) => ({ p, i })).filter(({ p }) => keep(p) && keepCat(p) && (!q || `${p.name} ${p.category} ${p.tag || ''}`.toLowerCase().includes(q)));
    if (!rows.length) return '<p class="muted">No hay productos con ese filtro o nombre.</p>';
    const groups = new Map(); rows.forEach(r => groups.set(r.p.category, [...(groups.get(r.p.category) || []), r]));
    return [...groups].map(([cat, list]) => `<section class="pos-cat-section"><h3 class="cat">${esc(cat)} <small>${list.length} platos</small></h3><div class="pos-product-grid">${list.map(({ p, i }) => productRow(p, i)).join('')}</div></section>`).join('');
  }
  function productRow(p, i) {
    const open = openSlug === p.slug;
    const dd = data?.settings?.dailyDiscount;
    const dealPct = Number(p.discount_pct) > 0 ? Number(p.discount_pct) : (dd?.enabled !== false && Array.isArray(dd?.slugs) && dd.slugs.includes(p.slug) ? Number(dd?.percent || 15) : 0);
    const metaBadges = [
      isDulceProduct(p) ? '<span class="pmeta pmeta--dulce">🍫 Cochi Dulce</span>' : '',
      dealPct > 0 ? `<span class="pmeta pmeta--star">🔥 Hoy -${dealPct}%</span>` : '',
      p.featured ? '<span class="pmeta pmeta--star">★ Destacado</span>' : '',
      `<span class="pmeta">👥 ${esc(p.serves || '1 persona')}</span>`,
      (p.options || []).length ? `<span class="pmeta">${p.options.length} opc.</span>` : '',
      (p.availability_days || []).length ? '<span class="pmeta">Días esp.</span>' : '',
      !p.image ? '<span class="pmeta pmeta--warn">Sin foto</span>' : ''
    ].filter(Boolean).join('');
    return `<article class="prow pos-pcard ${p.is_visible === false ? 'is-off' : ''}${p.available === false ? ' is-out' : ''}${open ? ' is-open' : ''}" data-slug="${esc(p.slug)}">
      <div class="pos-pcard__top">${thumb(p.image, 'pos-pcard__thumb')}
        <div class="pos-pcard__copy">
          <strong>${esc(p.name)}</strong>
          <p class="pos-pcard__desc">${esc(p.description || p.category)}</p>
          ${metaBadges ? `<div class="prow__badges">${metaBadges}</div>` : ''}
        </div>
      </div>
      <div class="pos-pcard__bottom">
        <div class="pos-pcard__price">
          <strong>$${money(p.price_usd)}</strong>
          <small data-bs="${i}">Bs. ${bs(p.price_usd)}</small>
        </div>
        <div class="pos-pcard__stepper" role="group" aria-label="Ajustar precio de ${esc(p.name)}">
          <button type="button" class="pos-step-btn" data-act="stepProductPrice" data-i="${i}" data-step="-0.5" aria-label="Restar $0.50">−</button>
          <input type="number" data-b="products.${i}.price_usd" data-t="n" data-after="bs" value="${esc(p.price_usd)}" step="0.5" min="0" inputmode="decimal" aria-label="Precio de ${esc(p.name)} en USD">
          <button type="button" class="pos-step-btn pos-step-btn--plus" data-act="stepProductPrice" data-i="${i}" data-step="0.5" aria-label="Sumar $0.50">+</button>
        </div>
      </div>
      <div class="prow__bar">${sw(`products.${i}.is_visible`, p.is_visible !== false, 'Visible')}${sw(`products.${i}.available`, p.available !== false, 'En stock')}<button type="button" class="btn btn--small" data-act="editProduct" data-slug="${esc(p.slug)}">${open ? 'Cerrar' : 'Editar'}</button><span class="order-btns"><button type="button" class="btn btn--small btn--icon" data-act="moveProduct" data-i="${i}" data-dir="-1" aria-label="Subir ${esc(p.name)} en el menú">↑</button><button type="button" class="btn btn--small btn--icon" data-act="moveProduct" data-i="${i}" data-dir="1" aria-label="Bajar ${esc(p.name)} en el menú">↓</button></span></div>
      ${open ? `<div class="editor">
        <div class="live-card-preview" aria-label="Vista previa en el menú">${thumb(p.image, 'live-card-preview__img')}<div class="live-card-preview__body"><small>${esc(p.category)}${p.tag ? ` · <b>${esc(p.tag)}</b>` : ''} · 👥 ${esc(p.serves || '1 persona')}</small><strong>${esc(p.name)}</strong><p>${esc(p.description || 'Sin descripción')}</p><span class="live-card-preview__price">$${money(p.price_usd)} · <em data-bs="${i}">Bs. ${bs(p.price_usd)}</em></span></div></div>
        <div class="row2">${field('Nombre', `products.${i}.name`, p.name, 'maxlength="80"')}<label class="field">Categoría<input data-b="products.${i}.category" value="${esc(p.category)}" list="catList" maxlength="40"><datalist id="catList">${categories().map(c => `<option value="${esc(c)}">`).join('')}</datalist></label></div>
        <div class="row2">${field('¿Cuántas personas comen?', `products.${i}.serves`, p.serves || '1 persona', 'maxlength="32" list="servesList" placeholder="1 persona, 2 personas..."', 'Se muestra en el menú y calcula comensales en el carrito.')}${field('Descuento especial hoy (%)', `products.${i}.discount_pct`, p.discount_pct || 0, 'type="number" data-t="n" min="0" max="90" step="1"', '0 = usa el descuento general de hoy si está marcado.')}</div>
        ${field('Etiqueta (opcional)', `products.${i}.tag`, p.tag || '', 'maxlength="16" list="tagList" placeholder="Nuevo, Más pedido, Picante..."', 'Aparece sobre la foto del producto en el menú.')}<datalist id="servesList"><option value="1 persona"><option value="1–2 personas"><option value="2 personas"><option value="2–3 personas"><option value="3–4 personas"><option value="4–5 personas"></datalist><datalist id="tagList"><option value="Nuevo"><option value="Más pedido"><option value="Picante"><option value="Oferta"><option value="Solo domingos"></datalist>
        <label class="field">Descripción<textarea data-b="products.${i}.description" maxlength="420" rows="3">${esc(p.description)}</textarea></label>
        <div class="imgbox">${thumb(p.image)}<div class="imgbox__btns"><button type="button" class="btn btn--small" data-act="imgProduct" data-i="${i}">${p.image ? 'Cambiar foto' : 'Subir foto'}</button>${p.image ? `<button type="button" class="btn btn--danger" data-act="rmImg" data-i="${i}">Quitar foto</button>` : ''}</div></div>
        <div class="prow__bar">${sw(`products.${i}.featured`, p.featured, 'Destacado en favoritos')}${sw(`products.${i}.is_coming_soon`, p.is_coming_soon, 'Próximamente')}<label class="sw"><input type="checkbox" data-act-change="prodBrand" data-i="${i}" ${isDulceProduct(p) ? 'checked' : ''}><span></span>🍫 Es de Cochi Dulce (empresa aparte)</label></div>
        <div class="field">Días en que se vende (sin marcar = todos los días)<div class="checks">${['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'].map((d, day) => `<label class="chk"><input type="checkbox" data-act-change="prodDay" data-i="${i}" value="${day}" ${(p.availability_days || []).includes(day) ? 'checked' : ''}>${d}</label>`).join('')}</div></div>
        ${optionsEditor(p, i)}
        <div class="item__bar"><button type="button" class="btn btn--small" data-act="dupProduct" data-i="${i}">Duplicar producto</button><button type="button" class="btn btn--danger" data-act="delProduct" data-i="${i}">Eliminar producto</button></div></div>` : ''}</article>`;
  }

  function render() {
    const activeAdminPreset = data?.settings?.theme?.preset || 'original';
    document.documentElement.dataset.adminTheme = activeAdminPreset;
    const topLogo = $('#app > .top > img');
    if (topLogo) {
      topLogo.src = activeAdminPreset === 'navidad' ? '/assets/brand/cochi-logo-cream.png' : '/assets/brand/cochi-logo-red.png';
    }
    const loginIso = $('#loginForm > img');
    if (loginIso) {
      loginIso.src = activeAdminPreset === 'navidad' ? '/assets/brand/cochi-isotipo-navidad-verde.png' : '/assets/brand/cochi-isotipo-red.png';
    }
    const pendingCount = orders.filter(isPending).length;
    const readyCount = orders.filter(o => stageOf(o) === 'ready' && isToday(o.createdAt)).length;
    const outCount = data?.products ? data.products.filter(p => p.is_visible !== false && !p.is_coming_soon && p.available === false).length : 0;
    const topMeta = $('#topMeta');
    if (topMeta && data?.settings) {
      const st = storeState();
      const rateToday = data.settings.exchangeRateDate === today();
      const profileIso = activeAdminPreset === 'navidad'
        ? '/assets/brand/cochi-isotipo-navidad-verde.png'
        : activeAdminPreset === 'black-friday'
          ? '/assets/brand/cochi-isotipo-black-friday.png'
          : '/assets/brand/cochi-isotipo-red.png';
      const profileSub = activeAdminPreset === 'navidad' ? '🎄 Modo Navidad' : activeAdminPreset === 'black-friday' ? '🔥 Black Friday' : 'Turno activo';
      topMeta.innerHTML = `<button type="button" class="top-pill top-pill--${st.kind}" data-act="goTab" data-goto="inicio"><i aria-hidden="true"></i><span>${st.kind === 'open' ? 'Abierto' : st.kind === 'paused' ? 'En pausa' : 'Cerrado'}</span></button><button type="button" class="top-pill${rateToday ? '' : ' top-pill--warn'}" data-act="goTab" data-goto="tasa"><span>$1 = Bs. ${money(data.settings.usdToVes)}</span></button><button type="button" class="top-pill top-pill--wa" data-act="openNewOrderModal" data-preset-source="whatsapp" title="Registrar orden de WhatsApp de hoy o de otro día (ej. jueves)"><span>💬 + Orden WhatsApp / Fecha</span></button>${readyCount ? `<button type="button" class="top-pill top-pill--open" data-act="goReadyOrders"><span>✓ ${readyCount} lista(s) hoy</span></button>` : ''}<button type="button" class="top-profile" data-act="goTab" data-goto="temas" title="Cambiar temática de Cochi"><img src="${profileIso}" alt="" width="28" height="30"><div><strong>Equipo Cochi</strong><small>${profileSub}</small></div></button>`;
    }
    $('#tabs').innerHTML = TABS.map(([id, label]) => {
      const badge = id === 'comandas' && pendingCount ? `<b class="tab__badge">${pendingCount}</b>` : id === 'productos' && outCount ? `<b class="tab__badge tab__badge--warn">${outCount}</b>` : '';
      return `<button type="button" class="tab" aria-current="${id === tab ? 'page' : 'false'}" data-tab="${id}"><span class="tab__ico">${TAB_ICONS[id] || ''}</span><span class="tab__lbl">${label}</span>${badge}</button>`;
    }).join('');
    const activeTabEl = $('#tabs .tab[aria-current="page"]');
    activeTabEl?.scrollIntoView({ inline: 'center', block: 'nearest' });
    $('#panel').innerHTML = VIEWS[tab]();
    const banner = $('#banner');
    banner.hidden = false; banner.className = 'banner';
    if (storage === 'none') { banner.className = 'banner banner--bad'; banner.textContent = 'La base de datos aún no está conectada, por eso no se pueden guardar cambios. Sigue el paso 3 del README.'; }
    else if (fromDefaults && !dirty) banner.textContent = 'Aún no has guardado cambios desde el panel: estás viendo los valores actuales del sitio.';
    else if (storage === 'file') banner.textContent = 'Modo local de pruebas: los cambios se guardan en la carpeta storage de este proyecto.';
    else banner.hidden = true;
  }

  /* ---------- Imágenes ---------- */
  function pickFile() { return new Promise(resolve => { const input = document.createElement('input'); input.type = 'file'; input.accept = 'image/*'; input.onchange = () => resolve(input.files[0] || null); input.click(); }); }
  async function optimize(file, max) {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const k = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas'); canvas.width = Math.round(bitmap.width * k); canvas.height = Math.round(bitmap.height * k);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [.86, .76, .66, .56, .46]) {
      let blob = await new Promise(r => canvas.toBlob(r, 'image/webp', quality));
      if (!blob || blob.type !== 'image/webp') blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', quality));
      if (blob && blob.size <= 420 * 1024) return blob;
    }
    throw new Error('La imagen sigue muy pesada. Prueba con una más pequeña.');
  }
  const toDataUrl = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
  async function uploadImage(max) {
    const file = await pickFile(); if (!file) return null;
    toast('Subiendo imagen...');
    const { url } = await api('upload', { method: 'POST', body: JSON.stringify({ dataUrl: await toDataUrl(await optimize(file, max)) }) });
    toast('Imagen lista. Recuerda tocar "Guardar cambios".');
    return url;
  }

  /* ---------- Modal de Registro Manual y Edición (Pedidos y Clientes) ---------- */
  function defaultEditorDate() {
    if (tab === 'comandas') {
      if (comandasDatePeriod === 'ayer') return yesterday();
      if (comandasDatePeriod === 'fecha' && comandasCustomDate) return comandasCustomDate;
    }
    if (tab === 'estadisticas') {
      if (salesReportPeriod === 'ayer') return yesterday();
      if (salesReportPeriod === 'fecha' && salesCustomDate) return salesCustomDate;
    }
    if (tab === 'clientes') {
      if (customerExportFilter === 'yesterday') return yesterday();
      if (customerExportFilter === 'custom_date' && customerCustomDate) return customerCustomDate;
    }
    return today();
  }

  function ensureEditorModalElements() {
    let modal = $('#editorModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.className = 'modal';
      modal.id = 'editorModal';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-labelledby', 'editorModalTitle');
      modal.hidden = true;
      modal.innerHTML = `<div class="modal__box modal__box--wide"><header class="modal__head"><h2 id="editorModalTitle">Registrar / Editar</h2><button type="button" class="btn btn--ghost" data-act="closeEditorModal">Cerrar</button></header><div class="modal__body modal__body--editor" id="editorModalBody"></div><footer class="modal__foot" id="editorModalFoot"></footer></div>`;
      document.body.appendChild(modal);
    }
    const box = modal.querySelector('.modal__box') || modal;
    let body = modal.querySelector('#editorModalBody');
    if (!body) {
      body = document.createElement('div');
      body.className = 'modal__body modal__body--editor';
      body.id = 'editorModalBody';
      box.appendChild(body);
    } else {
      body.classList.add('modal__body--editor');
    }
    let foot = modal.querySelector('#editorModalFoot');
    if (!foot) {
      foot = document.createElement('footer');
      foot.className = 'modal__foot';
      foot.id = 'editorModalFoot';
      box.appendChild(foot);
    }
    const title = modal.querySelector('#editorModalTitle');
    return { modal, title, body, foot };
  }

  function closeEditorModal() {
    editorState = null;
    const modal = $('#editorModal');
    if (modal) modal.hidden = true;
    const repOpen = $('#reportModal') && !$('#reportModal').hidden;
    if (!preview && !repOpen) document.body.classList.remove('modal-open');
  }

  function openOrderEditor({ order = null, presetDate = '', presetSource = '', presetBrand = '', presetCustomer = null } = {}) {
    const isEdit = Boolean(order && order.id);
    const createdDate = isEdit && order.createdAt ? caracasDayString(order.createdAt) : (presetDate || defaultEditorDate());
    let createdTime = '19:30';
    if (isEdit && order.createdAt) {
      const d = new Date(new Date(order.createdAt).getTime() - 4 * 3600000);
      if (!Number.isNaN(d.getTime())) {
        createdTime = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
      }
    } else {
      const nowParts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Caracas', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
      if (nowParts.hour && nowParts.minute) createdTime = `${nowParts.hour}:${nowParts.minute}`;
    }
    const wantDulce = presetBrand === 'dulce' || (!isEdit && !presetBrand && tab === 'dulce');
    const firstDish = wantDulce
      ? ((data?.products || []).find(p => isDulceProduct(p) && p.is_visible !== false && !p.is_coming_soon) || (data?.products || []).find(p => isDulceProduct(p)) || data?.products?.[0])
      : ((data?.products || []).find(p => !isDulceProduct(p) && p.is_visible !== false && !p.is_coming_soon) || (data?.products || []).find(p => p.is_visible !== false && !p.is_coming_soon) || data?.products?.[0]);
    const items = isEdit && Array.isArray(order.items) && order.items.length
      ? order.items.map(it => ({
          slug: it.slug || 'manual',
          brand: it.brand || (isDulceItem(it) ? 'dulce' : 'cochi'),
          name: it.name || '',
          quantity: Math.max(1, Number(it.quantity) || 1),
          unitPrice: round2(Number(it.unitPrice ?? (Number(it.lineTotal || 0) / Math.max(1, Number(it.quantity) || 1))) || 0),
          optionsText: it.optionsText || it.note || ''
        }))
      : [{
          slug: firstDish?.slug || 'manual',
          brand: wantDulce || isDulceProduct(firstDish) ? 'dulce' : 'cochi',
          name: firstDish?.name || (wantDulce ? 'Marquesa de chocolate' : 'Combo / Pedido Cochi'),
          quantity: 1,
          unitPrice: round2(Number(firstDish?.price_usd) || (wantDulce ? 5 : 10)),
          optionsText: ''
        }];

    const chosenSource = isEdit ? (order.source || 'web') : (presetSource || presetCustomer?.source || 'whatsapp');
    const normStage = isEdit ? (stageOf(order) === 'delivered' ? 'ready' : stageOf(order)) : 'ready';
    editorState = {
      kind: 'order',
      isEdit,
      id: isEdit ? order.id : '',
      source: chosenSource,
      customDate: createdDate,
      customTime: createdTime,
      status: normStage,
      name: isEdit ? (order.name || '') : (presetCustomer?.name || ''),
      phone: isEdit ? (order.phone || '') : (presetCustomer?.phone || ''),
      email: isEdit ? (order.email || '') : (presetCustomer?.email || ''),
      mode: isEdit ? (order.mode === 'pickup' ? 'pickup' : 'delivery') : (chosenSource === 'mostrador' ? 'pickup' : (presetCustomer?.address || presetCustomer?.sector ? 'delivery' : 'pickup')),
      deliveryFeeUSD: isEdit ? (order.mode === 'pickup' ? 0 : round2(Number(order.deliveryFeeUSD) || 0)) : 0,
      deliveryPartner: isEdit ? (order.deliveryPartner || 'Servicio de delivery externo') : 'Servicio de delivery externo',
      sector: isEdit ? (order.sector || '') : (presetCustomer?.sector || ''),
      address: isEdit ? (order.address || '') : (presetCustomer?.address || ''),
      reference: isEdit ? (order.reference || '') : (presetCustomer?.reference || ''),
      discount: isEdit ? round2(Number(order.discount) || 0) : 0,
      couponCode: isEdit ? (order.couponCode || '') : '',
      notes: isEdit ? (order.notes || '') : '',
      marketingConsent: true,
      items
    };
    renderOrderEditorModal();
  }

  function syncOrderEditorDomToState() {
    if (!editorState || editorState.kind !== 'order') return;
    const modal = $('#editorModal');
    if (!modal || modal.hidden) return;
    const val = id => modal.querySelector(`#${id}`)?.value;
    if (val('edOrdSource') !== undefined) editorState.source = val('edOrdSource');
    if (val('edOrdDate') !== undefined) editorState.customDate = val('edOrdDate');
    if (val('edOrdTime') !== undefined) editorState.customTime = val('edOrdTime');
    if (val('edOrdStatus') !== undefined) editorState.status = val('edOrdStatus');
    if (val('edOrdName') !== undefined) editorState.name = val('edOrdName');
    if (val('edOrdPhone') !== undefined) editorState.phone = val('edOrdPhone');
    if (val('edOrdEmail') !== undefined) editorState.email = val('edOrdEmail');
    if (val('edOrdMode') !== undefined) editorState.mode = val('edOrdMode');
    if (val('edOrdFee') !== undefined) editorState.deliveryFeeUSD = Math.max(0, round2(Number(val('edOrdFee')) || 0));
    if (val('edOrdPartner') !== undefined) editorState.deliveryPartner = val('edOrdPartner');
    if (val('edOrdSector') !== undefined) editorState.sector = val('edOrdSector');
    if (val('edOrdAddress') !== undefined) editorState.address = val('edOrdAddress');
    if (val('edOrdRef') !== undefined) editorState.reference = val('edOrdRef');
    if (val('edOrdDiscount') !== undefined) editorState.discount = Math.max(0, round2(Number(val('edOrdDiscount')) || 0));
    if (val('edOrdNotes') !== undefined) editorState.notes = val('edOrdNotes');
    const consentEl = modal.querySelector('#edOrdConsent');
    if (consentEl) editorState.marketingConsent = consentEl.checked;
    modal.querySelectorAll('[data-ed-item-row]').forEach(row => {
      const idx = Number(row.dataset.edItemRow);
      const it = editorState.items[idx];
      if (!it) return;
      const q = row.querySelector('[data-ed-item="qty"]');
      const n = row.querySelector('[data-ed-item="name"]');
      const p = row.querySelector('[data-ed-item="price"]');
      const o = row.querySelector('[data-ed-item="opts"]');
      const d = row.querySelector('[data-ed-item="dulce"]');
      if (q) it.quantity = Math.max(1, Number(q.value) || 1);
      if (n) it.name = n.value;
      if (p) it.unitPrice = Math.max(0, round2(Number(p.value) || 0));
      if (o) it.optionsText = o.value;
      if (d) it.brand = d.checked ? 'dulce' : 'cochi';
    });
  }

  function computeEditorOrderTotals() {
    if (!editorState || editorState.kind !== 'order') return { productsSubtotal: 0, cochiGross: 0, dulceTotal: 0, discount: 0, cochiNet: 0, deliveryFee: 0, finalTotal: 0, rate: 0 };
    let cochiGross = 0, dulceTotal = 0;
    editorState.items.forEach(it => {
      const amt = Math.max(1, Number(it.quantity) || 1) * Math.max(0, Number(it.unitPrice) || 0);
      const isD = it.brand === 'dulce' || (!it.brand && isDulceItem(it));
      if (isD) dulceTotal += amt;
      else cochiGross += amt;
    });
    cochiGross = round2(cochiGross);
    dulceTotal = round2(dulceTotal);
    const productsSubtotal = round2(cochiGross + dulceTotal);
    const discount = Math.min(cochiGross, Math.max(0, round2(Number(editorState.discount) || 0)));
    const cochiNet = round2(Math.max(0, cochiGross - discount));
    const deliveryFee = editorState.mode === 'pickup' ? 0 : Math.max(0, round2(Number(editorState.deliveryFeeUSD) || 0));
    const finalTotal = round2(cochiNet + dulceTotal + deliveryFee);
    const rate = Number(data?.settings?.usdToVes) || 0;
    return { productsSubtotal, cochiGross, dulceTotal, discount, cochiNet, deliveryFee, finalTotal, rate };
  }

  function refreshOrderEditorTotals() {
    syncOrderEditorDomToState();
    const datePreview = $('#edOrdDatePreview');
    if (datePreview && editorState?.customDate) {
      datePreview.innerHTML = `📅 Día registrado: ${dayBadgeHtml(editorState.customDate)}`;
    }
    const box = $('#editorTotalsBox');
    if (!box || !editorState) return;
    const t = computeEditorOrderTotals();
    box.innerHTML = `
      <div class="editor-totals-grid${t.dulceTotal > 0 ? ' editor-totals-grid--4' : ''}">
        <div class="editor-total-card editor-total-card--net">
          <span>💰 Ingreso Neto Cochi (Comida propia)</span>
          <strong>${moneyText(t.cochiNet)}</strong>
          <small>${t.discount > 0 ? `Subtotal Cochi $${money(t.cochiGross)} − Desc. $${money(t.discount)}` : 'Sí se exporta en Comandas Cochi'}</small>
        </div>
        ${t.dulceTotal > 0 ? `<div class="editor-total-card editor-total-card--dulce">
          <span>🍫 Cochi Dulce (Empresa Aparte)</span>
          <strong>${moneyText(t.dulceTotal)}</strong>
          <small>$0 ganancia Cochi · Va al apartado Cochi Dulce</small>
        </div>` : ''}
        <div class="editor-total-card editor-total-card--delivery">
          <span>🛵 Servicio de Delivery Externo (Aparte)</span>
          <strong>${editorState.mode === 'pickup' ? '$0.00 (Sin delivery)' : moneyText(t.deliveryFee)}</strong>
          <small>${editorState.mode === 'pickup' ? 'Para llevar / Retiró en local' : esc(editorState.deliveryPartner || 'Servicio de delivery externo')}</small>
        </div>
        <div class="editor-total-card editor-total-card--grand">
          <span>🧾 Total Cobrado al Cliente</span>
          <strong>${moneyText(t.finalTotal)}</strong>
          <small>${t.rate > 0 ? `Bs. ${fmtBs(t.finalTotal * t.rate)} (Tasa Bs. ${money(t.rate)})` : 'Sin tasa BCV'}</small>
        </div>
      </div>`;
  }

  function renderOrderEditorModal() {
    if (!editorState || editorState.kind !== 'order') return;
    const { modal, title, body, foot } = ensureEditorModalElements();
    if (!modal || !title || !body || !foot) return;
    document.body.classList.add('modal-open');

    title.textContent = editorState.isEdit
      ? `✏️ Editar pedido / comanda ${editorState.id}`
      : '➕ Registrar orden (WhatsApp, Mostrador o Llamada · Cualquier fecha)';

    const menuOptions = (data?.products || []).map(p => `<option value="${esc(p.slug)}">${esc(p.name)}${isDulceProduct(p) ? ' [🍫 Cochi Dulce]' : ''} — $${money(p.price_usd)} (${esc(p.category)})</option>`).join('');

    const recentDayButtons = recentDaysList(7).map(d => `<button type="button" class="btn btn--s${editorState.customDate === d.ymd ? ' btn--red' : ''}" data-act="editorSetDate" data-date="${esc(d.ymd)}">${esc(d.offset === 0 ? '📅 Hoy' : d.offset === 1 ? '📆 Ayer' : `${d.weekday} ${d.dm}`)}</button>`).join('');

    const itemsRows = editorState.items.map((it, idx) => {
      const isD = it.brand === 'dulce' || (!it.brand && isDulceItem(it));
      return `
      <div class="editor-item-row${isD ? ' editor-item-row--dulce' : ''}" data-ed-item-row="${idx}">
        <label class="editor-item-col editor-item-col--qty"><span>Cant.</span><input class="in" type="number" min="1" max="99" step="1" data-ed-item="qty" value="${Number(it.quantity) || 1}"></label>
        <label class="editor-item-col editor-item-col--name"><span>Plato / Producto pedido</span><input class="in" type="text" data-ed-item="name" value="${esc(it.name)}" placeholder="Ej: Arroz Megabox"></label>
        <label class="editor-item-col editor-item-col--price"><span>Precio unit. USD</span><input class="in" type="number" min="0" max="999" step="0.01" data-ed-item="price" value="${Number(it.unitPrice || 0).toFixed(2)}"></label>
        <label class="editor-item-col editor-item-col--opts"><span>Opciones / Nota</span><input class="in" type="text" data-ed-item="opts" value="${esc(it.optionsText || '')}" placeholder="Opcional: salsa, bebida..."></label>
        <label class="chk editor-item-dulce" title="Marca si este ítem es de Cochi Dulce (no se exportará en comandas de Cochi)"><input type="checkbox" data-ed-item="dulce" ${isD ? 'checked' : ''}><span>🍫 Dulce</span></label>
        <button type="button" class="btn btn--s btn--bad editor-item-del" data-act="editorRemoveItem" data-idx="${idx}" title="Quitar plato" ${editorState.items.length <= 1 ? 'disabled' : ''}>✕</button>
      </div>`;
    }).join('');

    body.innerHTML = `
      <div class="editor-modal-form">
        <div class="note">
          <strong>💡 Anota órdenes de cualquier día (ej. WhatsApp del jueves pasado):</strong>
          ${editorState.isEdit
            ? 'Puedes corregir cualquier dato de esta comanda: agregarle el <strong>delivery externo</strong> si faltó colocarlo, cambiar la fecha al día real en que se hizo o marcar si un producto pertenece a <strong>🍫 Cochi Dulce</strong>.'
            : 'Elige abajo el día exacto en que pidieron (por ejemplo <strong>Jueves</strong> aunque hoy sea sábado) y el canal (<strong>WhatsApp directo</strong>, llamada o mostrador). Los postres marcados como <strong>🍫 Dulce</strong> se ven en la comanda y en el apartado <strong>Cochi Dulce</strong>, pero se excluyen al exportar comandas de Cochi.'}
        </div>

        <div class="editor-source-pills" role="group" aria-label="Elegir canal rápido">
          ${[['whatsapp', '💬 WhatsApp directo'], ['mostrador', '🏪 En persona / Mostrador'], ['llamada', '📞 Llamada telefónica'], ['web', '🌐 Menú Web']].map(([id, lbl]) => `<button type="button" class="btn btn--s${editorState.source === id ? ' btn--red' : ''}" data-act="editorSetSource" data-source="${id}">${lbl}</button>`).join('')}
        </div>

        <div class="g3">
          <div class="f">
            <label for="edOrdSource">Canal por donde pidió</label>
            <select id="edOrdSource" class="in">
              <option value="whatsapp"${editorState.source === 'whatsapp' ? ' selected' : ''}>💬 WhatsApp directo</option>
              <option value="mostrador"${editorState.source === 'mostrador' ? ' selected' : ''}>🏪 En persona / Mostrador</option>
              <option value="llamada"${editorState.source === 'llamada' ? ' selected' : ''}>📞 Llamada telefónica</option>
              <option value="web"${editorState.source === 'web' ? ' selected' : ''}>🌐 Menú Web</option>
            </select>
          </div>
          <div class="f">
            <label for="edOrdDate">Fecha del pedido (Hoy, Ayer, Jueves u otra)</label>
            <input id="edOrdDate" class="in" type="date" value="${esc(editorState.customDate)}">
            <div class="row" style="margin-top:6px;gap:4px">${recentDayButtons}</div>
            <div class="hint" id="edOrdDatePreview">📅 Día registrado: ${dayBadgeHtml(editorState.customDate)}</div>
          </div>
          <div class="f">
            <label for="edOrdTime">Hora y Estado</label>
            <div class="row">
              <input id="edOrdTime" class="in" type="time" value="${esc(editorState.customTime)}" style="max-width:125px">
              <select id="edOrdStatus" class="in">
                <option value="ready"${editorState.status === 'ready' || editorState.status === 'delivered' ? ' selected' : ''}>✓ ¡Orden lista! (Realizada)</option>
                <option value="preparing"${editorState.status === 'preparing' ? ' selected' : ''}>🔥 En preparación</option>
                <option value="confirmed"${editorState.status === 'confirmed' ? ' selected' : ''}>✓ Confirmada</option>
                <option value="pending"${editorState.status === 'pending' ? ' selected' : ''}>⏳ Pendiente</option>
              </select>
            </div>
          </div>
        </div>

        <div class="editor-section">
          <h4>👤 Datos del Cliente</h4>
          <div class="g3">
            <div class="f"><label for="edOrdName">Nombre y Apellido</label><input id="edOrdName" class="in" value="${esc(editorState.name)}" placeholder="Ej: María Pérez (o Mostrador)"></div>
            <div class="f"><label for="edOrdPhone">Teléfono WhatsApp (opcional en mostrador)</label><input id="edOrdPhone" class="in" value="${esc(editorState.phone)}" placeholder="Ej: 0412-1234567"></div>
            <div class="f"><label for="edOrdEmail">Correo (opcional)</label><input id="edOrdEmail" class="in" type="email" value="${esc(editorState.email)}" placeholder="cliente@correo.com"></div>
          </div>
          <label class="chk" style="margin-top:4px"><input id="edOrdConsent" type="checkbox" ${editorState.marketingConsent ? 'checked' : ''}>Incluir en la lista autorizada de WhatsApp al exportar clientes</label>
        </div>

        <div class="editor-section editor-section--delivery">
          <div class="row" style="justify-content:space-between;align-items:center">
            <h4>🛵 Modalidad y Servicio de Delivery Externo (Aparte de Cochi)</h4>
            <span class="badge ${editorState.mode === 'delivery' ? 'badge--warn' : 'badge--ok'}">${editorState.mode === 'delivery' ? '🛵 Con Delivery Externo (Aparte)' : '🛍️ Para llevar / Retiro en local'}</span>
          </div>
          <div class="g3" style="margin-top:8px">
            <div class="f">
              <label for="edOrdMode">¿Tuvo delivery o fue para llevar / retiro?</label>
              <select id="edOrdMode" class="in">
                <option value="pickup"${editorState.mode === 'pickup' ? ' selected' : ''}>🛍️ Para llevar / Retiró en local ($0 delivery)</option>
                <option value="delivery"${editorState.mode === 'delivery' ? ' selected' : ''}>🛵 Con Servicio de Delivery Externo (Servicio aparte)</option>
              </select>
            </div>
            <div class="f">
              <label for="edOrdFee">Costo del Delivery Externo (USD)</label>
              <div class="row">
                <input id="edOrdFee" class="in" type="number" min="0" max="999" step="0.5" value="${Number(editorState.deliveryFeeUSD || 0).toFixed(2)}" ${editorState.mode === 'pickup' ? 'disabled' : ''}>
                ${[1, 2, 3, 4, 5].map(v => `<button type="button" class="btn btn--s" data-act="editorFeePreset" data-fee="${v}">+$${v}</button>`).join('')}
              </div>
              <span class="hint">Si le faltó el delivery a una orden, toca <strong>+$2</strong>, <strong>+$3</strong>, etc. y cambiará automáticamente a Delivery Externo.</span>
            </div>
            <div class="f">
              <label for="edOrdPartner">Servicio / Motorizado externo</label>
              <input id="edOrdPartner" class="in" value="${esc(editorState.deliveryPartner)}" placeholder="Servicio de delivery externo" ${editorState.mode === 'pickup' ? 'disabled' : ''}>
            </div>
          </div>
          <div class="g3" style="margin-top:8px">
            <div class="f"><label for="edOrdSector">Sector / Zona</label><input id="edOrdSector" class="in" value="${esc(editorState.sector)}" placeholder="Ej: Las Mercedes / Centro"></div>
            <div class="f"><label for="edOrdAddress">Dirección de entrega</label><input id="edOrdAddress" class="in" value="${esc(editorState.address)}" placeholder="Calle, edificio o casa"></div>
            <div class="f"><label for="edOrdRef">Punto de referencia</label><input id="edOrdRef" class="in" value="${esc(editorState.reference)}" placeholder="Frente a..."></div>
          </div>
        </div>

        <div class="editor-section">
          <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:8px">
            <h4>🍔 Todo lo que pidió (Platos Cochi y/o Postres Cochi Dulce)</h4>
            <div class="row">
              <select id="editorDishSelect" class="in" style="min-width:220px;max-width:320px">${menuOptions}</select>
              <button type="button" class="btn btn--s btn--red" data-act="editorAddDish">+ Agregar del menú</button>
              <button type="button" class="btn btn--s" data-act="editorAddCustomItem">+ Fila manual</button>
            </div>
          </div>
          <div class="editor-items-list">${itemsRows}</div>
          <div class="g2" style="margin-top:10px">
            <div class="f"><label for="edOrdDiscount">Descuento aplicado en Cochi (USD, opcional)</label><input id="edOrdDiscount" class="in" type="number" min="0" max="999" step="0.01" value="${Number(editorState.discount || 0).toFixed(2)}"></div>
            <div class="f"><label for="edOrdNotes">Notas del pedido (opcional)</label><input id="edOrdNotes" class="in" value="${esc(editorState.notes)}" placeholder="Ej: Pagó por Pago Móvil / Pidió por WhatsApp el jueves"></div>
          </div>
        </div>

        <div id="editorTotalsBox"></div>
      </div>`;

    foot.innerHTML = `
      <div class="row" style="justify-content:space-between;width:100%">
        <div>
          ${editorState.isEdit ? `<button type="button" class="btn btn--bad" data-act="deleteOrderFromEditor">🗑️ Eliminar pedido</button>` : ''}
        </div>
        <div class="row">
          <button type="button" class="btn" data-act="closeEditorModal">Cancelar</button>
          ${!editorState.isEdit ? `<button type="button" class="btn btn--wa" data-act="saveOrderAndAddAnother">💬 Guardar y anotar otra de ese día</button>` : ''}
          <button type="button" class="btn btn--red" data-act="saveOrderEditor">${editorState.isEdit ? '💾 Guardar cambios del pedido' : '✓ Guardar orden'}</button>
        </div>
      </div>`;

    modal.hidden = false;
    refreshOrderEditorTotals();
  }

  function openCustomerEditor(customer = null) {
    const isEdit = Boolean(customer && customer.id && !String(customer.id).startsWith('ord-'));
    const hasData = Boolean(customer);
    const lastOrder = hasData && Array.isArray(customer.orders) && customer.orders.length ? customer.orders[0] : null;
    const defaultDate = hasData
      ? (lastOrder?.createdAt ? caracasDayString(lastOrder.createdAt) : (customer.updatedAt ? caracasDayString(customer.updatedAt) : today()))
      : defaultEditorDate();

    editorState = {
      kind: 'customer',
      isEdit,
      id: isEdit ? customer.id : '',
      name: hasData ? (customer.name || '') : '',
      phone: hasData ? (customer.phone || '') : '',
      email: hasData ? (customer.email || '') : '',
      source: hasData ? (customer.source || lastOrder?.source || 'whatsapp') : 'whatsapp',
      customDate: defaultDate,
      sector: hasData ? (customer.sector || '') : '',
      address: hasData ? (customer.address || '') : '',
      reference: hasData ? (customer.reference || '') : '',
      marketingConsent: hasData ? Boolean(customer.marketingConsent) : true
    };
    renderCustomerEditorModal();
  }

  function renderCustomerEditorModal() {
    if (!editorState || editorState.kind !== 'customer') return;
    const { modal, title, body, foot } = ensureEditorModalElements();
    if (!modal || !title || !body || !foot) return;
    document.body.classList.add('modal-open');

    title.textContent = editorState.isEdit
      ? `✏️ Editar ficha del cliente: ${editorState.name}`
      : '👤 Agregar ficha de cliente (WhatsApp, Llamada o Mostrador)';

    body.innerHTML = `
      <div class="editor-modal-form">
        <div class="note">
          <strong>💡 Consejo:</strong> Aquí puedes corregir el nombre, teléfono, dirección, canal o fecha del cliente.
          ${!editorState.isEdit ? 'Si además quieres anotar <strong>qué platos pidió, cuánto pagó y si tuvo delivery</strong>, toca el botón <strong>"Registrar con su pedido y monto"</strong> abajo.' : ''}
        </div>
        <div class="g2">
          <div class="f"><label for="edCustName">Nombre y Apellido *</label><input id="edCustName" class="in" value="${esc(editorState.name)}" placeholder="Ej: Carlos Rodríguez"></div>
          <div class="f"><label for="edCustPhone">Teléfono WhatsApp *</label><input id="edCustPhone" class="in" value="${esc(editorState.phone)}" placeholder="Ej: 0414-9876543"></div>
          <div class="f">
            <label for="edCustSource">Canal de contacto</label>
            <select id="edCustSource" class="in">
              <option value="whatsapp"${editorState.source === 'whatsapp' ? ' selected' : ''}>💬 WhatsApp directo</option>
              <option value="llamada"${editorState.source === 'llamada' ? ' selected' : ''}>📞 Llamada telefónica</option>
              <option value="mostrador"${editorState.source === 'mostrador' ? ' selected' : ''}>🏪 En persona / Mostrador</option>
              <option value="web"${editorState.source === 'web' ? ' selected' : ''}>🌐 Menú Web</option>
            </select>
          </div>
          <div class="f">
            <label for="edCustDate">Fecha en que pidió / se registró</label>
            <input id="edCustDate" class="in" type="date" value="${esc(editorState.customDate)}">
            <div class="row" style="margin-top:6px;gap:4px">
              ${recentDaysList(7).map(d => `<button type="button" class="btn btn--s${editorState.customDate === d.ymd ? ' btn--red' : ''}" data-act="editorSetDate" data-date="${esc(d.ymd)}">${esc(d.offset === 0 ? '📅 Hoy' : d.offset === 1 ? '📆 Ayer' : `${d.weekday} ${d.dm}`)}</button>`).join('')}
            </div>
          </div>
          <div class="f"><label for="edCustEmail">Correo electrónico (opcional)</label><input id="edCustEmail" class="in" type="email" value="${esc(editorState.email)}" placeholder="cliente@correo.com"></div>
          <div class="f"><label for="edCustSector">Sector / Zona</label><input id="edCustSector" class="in" value="${esc(editorState.sector)}" placeholder="Ej: Centro / Este"></div>
          <div class="f"><label for="edCustAddress">Dirección</label><input id="edCustAddress" class="in" value="${esc(editorState.address)}" placeholder="Calle, casa o edificio"></div>
          <div class="f"><label for="edCustRef">Punto de referencia</label><input id="edCustRef" class="in" value="${esc(editorState.reference)}" placeholder="Referencia de ubicación"></div>
        </div>
        <label class="chk" style="margin-top:8px"><input id="edCustConsent" type="checkbox" ${editorState.marketingConsent ? 'checked' : ''}>Autorizado para recibir promociones por WhatsApp</label>
      </div>`;

    foot.innerHTML = `
      <div class="row" style="justify-content:space-between;width:100%">
        <div>
          <button type="button" class="btn btn--s" data-act="switchCustomerToOrderEditor">🍔 Registrar con su pedido y monto</button>
        </div>
        <div class="row">
          <button type="button" class="btn" data-act="closeEditorModal">Cancelar</button>
          <button type="button" class="btn btn--red" data-act="saveCustomerEditor">💾 Guardar cliente</button>
        </div>
      </div>`;

    modal.hidden = false;
  }

  /* ---------- Generadores compartidos de exportación (Solo ventas de Cochi; Cochi Dulce queda excluido por ser empresa aparte) ---------- */
  async function ensureDataLoadedForExport() {
    if (storage === 'none') {
      orders = mergeOrdersWithLocal(orders);
      customers = mergeCustomersWithLocal(customers);
      return;
    }
    if (!orders.length || !customers.length) {
      const [ordRes, custRes] = await Promise.all([
        !orders.length ? api('orders').catch(() => ({ orders })) : Promise.resolve({ orders }),
        !customers.length ? api('customers').catch(() => ({ customers })) : Promise.resolve({ customers })
      ]);
      orders = mergeOrdersWithLocal(ordRes.orders || orders);
      customers = mergeCustomersWithLocal(custRes.customers || customers);
    }
  }

  function buildOrdersCsvRows(rawList) {
    const list = cochiOnlyOrders(rawList);
    const rows = [['Nº Comanda', 'Día de la Semana', 'Fecha (DD/MM/AAAA)', 'Hora', 'Canal (Mostrador / Llamada / WhatsApp / Web)', 'Cliente', 'Teléfono', 'Modalidad (Para llevar / Retiro o Delivery Externo)', 'Estado', 'Sector', 'Dirección', 'Todo lo que pidió de Cochi (Sin Cochi Dulce)', 'Cant. Unidades Cochi', 'Subtotal Bruto Cochi USD', 'Descuento Cochi USD', 'Ingreso Neto Cochi (Productos USD)', 'Servicio Delivery Externo (Aparte USD)', 'Total Cochi + Delivery USD', 'Total Cochi + Delivery Bs.', 'Tasa BCV', 'Notas']];
    list.forEach(o => {
      const sp = splitOrderByBrand(o);
      const units = sp.cochiUnits;
      const cochiNetUsd = sp.cochiNet;
      const extDelivUsd = sp.deliveryFee;
      const paidUsd = sp.cochiExportPaid;
      const rate = orderRate(o);
      rows.push([
        o.id, weekdayLabel(o.createdAt), dateShort(o.createdAt), timeShort(o.createdAt), sourceLabel(o.source),
        o.name, o.phone && /\d/.test(o.phone) ? `+${waPhone(o.phone)}` : (o.phone || 'Sin teléfono'),
        orderModalityLabel(o), orderFulfillmentLabel(o),
        o.sector || '', o.address || '', formatOrderDishes(o, ' | ', { onlyBrand: 'cochi' }), units,
        csvNumber(sp.cochiGross), csvNumber(sp.cochiDiscount), csvNumber(cochiNetUsd),
        o.mode === 'pickup' ? '0,00' : (hasTotal(o) || o.deliveryFeeUSD !== null ? csvNumber(extDelivUsd) : 'Por confirmar'),
        csvNumber(paidUsd), rate > 0 ? csvNumber(paidUsd * rate) : '', rate > 0 ? csvNumber(rate) : '', o.notes || ''
      ]);
    });
    return rows;
  }

  function buildOrdersExcelHtml(rawList, rangeLabel) {
    const list = cochiOnlyOrders(rawList);
    const totalUnits = list.reduce((sum, o) => sum + splitOrderByBrand(o).cochiUnits, 0);
    const totalProducts = list.reduce((sum, o) => sum + splitOrderByBrand(o).cochiNet, 0);
    const totalDelivery = list.reduce((sum, o) => sum + splitOrderByBrand(o).deliveryFee, 0);
    const totalGrandUsd = list.reduce((sum, o) => sum + splitOrderByBrand(o).cochiExportPaid, 0);
    const totalGrandBs = list.reduce((sum, o) => sum + splitOrderByBrand(o).cochiExportPaid * orderRate(o), 0);
    const pickupCount = list.filter(o => o.mode === 'pickup').length;
    const deliveryCount = list.length - pickupCount;
    const trs = list.map((o, idx) => {
      const sp = splitOrderByBrand(o);
      const units = sp.cochiUnits;
      const cochiNetUsd = sp.cochiNet;
      const extDelivUsd = sp.deliveryFee;
      const paidUsd = sp.cochiExportPaid;
      const rate = orderRate(o);
      const phoneFmt = o.phone && /\d/.test(o.phone) ? `+${waPhone(o.phone)}` : (o.phone || 'Sin teléfono');
      return `<tr>
        <td>${idx + 1}</td>
        <td><strong>${esc(o.id)}</strong></td>
        <td><strong>${esc(weekdayLabel(o.createdAt))}</strong></td>
        <td style="mso-number-format:'\\@'">${esc(dateShort(o.createdAt))}</td>
        <td>${esc(timeShort(o.createdAt))}</td>
        <td>${esc(sourceLabel(o.source))}</td>
        <td>${esc(o.name)}</td>
        <td style="mso-number-format:'\\@'">${esc(phoneFmt)}</td>
        <td><strong>${esc(orderModalityLabel(o))}</strong></td>
        <td>${esc(orderFulfillmentLabel(o))}</td>
        <td>${esc(o.sector || '')}</td>
        <td>${esc(o.address || '')}</td>
        <td>${esc(formatOrderDishes(o, ' | ', { onlyBrand: 'cochi' }))}</td>
        <td style="text-align:center">${units}</td>
        <td style="text-align:right"><strong>${money(cochiNetUsd)}</strong></td>
        <td style="text-align:right">${money(sp.cochiDiscount)}</td>
        <td style="text-align:right">${o.mode === 'pickup' ? '0.00' : money(extDelivUsd)}</td>
        <td style="text-align:right"><strong>${money(paidUsd)}</strong></td>
        <td style="text-align:right">${rate > 0 ? fmtBs(paidUsd * rate) : ''}</td>
        <td>${esc(o.notes || '')}</td>
      </tr>`;
    }).join('');
    return `\uFEFF<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><style>table{border-collapse:collapse;font-family:Arial,sans-serif;font-size:12px}th{background:#eb140c;color:#ffffff;font-weight:bold;padding:8px;border:1px solid #cccccc}td{padding:6px 8px;border:1px solid #dddddd}.tot td{background:#181614;color:#ffffff;font-weight:bold}</style></head><body>
      <h2>COCHI DARK KITCHEN · REPORTE DE COMANDAS Y VENTAS DE COCHI (SIN COCHI DULCE)</h2>
      <p><strong>Período:</strong> ${esc(rangeLabel)} · <strong>Total Comandas Cochi:</strong> ${list.length} (${deliveryCount} con Delivery Externo / ${pickupCount} Para llevar o Retiro) · <strong>Unidades Cochi vendidas:</strong> ${totalUnits} · <strong>💰 Ingreso Neto Cochi (Comida):</strong> $${money(totalProducts)} · <strong>🛵 Servicio Delivery Externo (Aparte):</strong> $${money(totalDelivery)} · <strong>🧾 Total Cochi + Delivery:</strong> $${money(totalGrandUsd)} (${totalGrandBs > 0 ? `Bs. ${fmtBs(totalGrandBs)}` : ''})</p>
      <table><thead><tr><th>#</th><th>Nº Comanda</th><th>Día</th><th>Fecha</th><th>Hora</th><th>Canal</th><th>Cliente</th><th>Teléfono (+58)</th><th>Modalidad (Para llevar / Retiro o Delivery Externo)</th><th>Estado</th><th>Sector</th><th>Dirección</th><th>Todo lo que pidió de Cochi (Platos y opciones)</th><th>Unidades Cochi</th><th>Ingreso Neto Cochi (Productos USD)</th><th>Descuento Cochi (USD)</th><th>Servicio Delivery Externo (Aparte USD)</th><th>Total Cochi + Delivery (USD)</th><th>Equivalente (Bs.)</th><th>Notas</th></tr></thead>
      <tbody>${trs}<tr class="tot"><td colspan="13">TOTALES DE COCHI EN EL PERÍODO (${esc(rangeLabel)})</td><td style="text-align:center">${totalUnits}</td><td style="text-align:right">$${money(totalProducts)}</td><td></td><td style="text-align:right">$${money(totalDelivery)}</td><td style="text-align:right">$${money(totalGrandUsd)}</td><td style="text-align:right">${totalGrandBs > 0 ? `Bs. ${fmtBs(totalGrandBs)}` : ''}</td><td></td></tr></tbody></table>
    </body></html>`;
  }

  function buildOrdersPdfHtml(rawList, rangeLabel) {
    const list = cochiOnlyOrders(rawList);
    const totalUnits = list.reduce((sum, o) => sum + splitOrderByBrand(o).cochiUnits, 0);
    const totalProducts = list.reduce((sum, o) => sum + splitOrderByBrand(o).cochiNet, 0);
    const totalDelivery = list.reduce((sum, o) => sum + splitOrderByBrand(o).deliveryFee, 0);
    const totalGrandUsd = list.reduce((sum, o) => sum + splitOrderByBrand(o).cochiExportPaid, 0);
    const totalGrandBs = list.reduce((sum, o) => sum + splitOrderByBrand(o).cochiExportPaid * orderRate(o), 0);
    const pickupCount = list.filter(o => o.mode === 'pickup').length;
    const deliveryCount = list.length - pickupCount;
    const dishSummaryMap = new Map();
    list.forEach(o => splitOrderByBrand(o).cochiItems.forEach(it => {
      const cur = dishSummaryMap.get(it.name) || { qty: 0, usd: 0 };
      cur.qty += Number(it.quantity) || 0;
      cur.usd = round2(cur.usd + itemLineAmount(it));
      dishSummaryMap.set(it.name, cur);
    }));
    const dishRows = [...dishSummaryMap.entries()].sort((a, b) => b[1].qty - a[1].qty).map(([name, v]) => `<tr><td>${esc(name)}</td><td style="text-align:center"><strong>${v.qty}</strong></td><td style="text-align:right">${moneyText(v.usd)}</td></tr>`).join('');
    const rowsHtml = list.map((o, idx) => {
      const sp = splitOrderByBrand(o);
      const cochiNetUsd = sp.cochiNet;
      const extDelivUsd = sp.deliveryFee;
      const paidUsd = sp.cochiExportPaid;
      const rate = orderRate(o);
      const phoneFmt = o.phone && /\d/.test(o.phone) ? `+${waPhone(o.phone)}` : (o.phone || 'Sin teléfono');
      return `<tr>
        <td>${idx + 1}</td>
        <td><strong>${esc(o.id)}</strong><br><strong>${esc(weekdayLabel(o.createdAt))} ${esc(dateShort(o.createdAt))}</strong><br><small>${esc(timeShort(o.createdAt))} · ${esc(sourceLabel(o.source))}</small></td>
        <td><strong>${esc(o.name)}</strong><br><small>${esc(phoneFmt)}</small>${o.sector ? `<br><small>${esc(o.sector)}${o.address ? ` · ${esc(o.address)}` : ''}</small>` : ''}</td>
        <td><strong>${esc(orderModalityLabel(o))}</strong><br><small>${esc(orderFulfillmentLabel(o))}</small></td>
        <td>${esc(formatOrderDishes(o, ' · ', { onlyBrand: 'cochi' }))}${o.notes ? `<br><small><em>Nota: ${esc(o.notes)}</em></small>` : ''}</td>
        <td style="text-align:right;white-space:nowrap"><strong>${moneyText(cochiNetUsd)}</strong><br><small>Ingreso Cochi</small></td>
        <td style="text-align:right;white-space:nowrap"><strong>${o.mode === 'pickup' ? '$0.00' : moneyText(extDelivUsd)}</strong><br><small>${o.mode === 'pickup' ? 'Sin delivery' : 'Delivery externo'}</small></td>
        <td style="text-align:right;white-space:nowrap"><strong>${moneyText(paidUsd)}</strong>${rate > 0 ? `<br><small>Bs. ${fmtBs(paidUsd * rate)}</small>` : ''}</td>
      </tr>`;
    }).join('');
    return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Reporte de Comandas y Ventas · Cochi (${esc(rangeLabel)})</title><style>
      @page{size:A4 landscape;margin:10mm}*{box-sizing:border-box}body{margin:0;padding:10px;font-family:Arial,Helvetica,sans-serif;color:#181614;font-size:10.5px;line-height:1.38;background:#fff}
      .toolbar{display:flex;justify-content:space-between;align-items:center;padding:10px 16px;background:#181614;color:#fff;border-radius:10px;margin-bottom:14px}
      .toolbar button{background:#eb140c;color:#fff;border:0;padding:8px 18px;border-radius:99px;font-weight:800;cursor:pointer;font-size:12px}
      .head{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #eb140c;padding-bottom:9px;margin-bottom:12px}
      .brand{font-size:22px;font-weight:900;color:#eb140c;letter-spacing:-.04em}
      .sub{font-size:11px;color:#444;font-weight:700}
      .stats{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin-bottom:14px}
      .stat{padding:8px 10px;border:1px solid #ddd;border-radius:8px;background:#faf8f2}
      .stat strong{display:block;font-size:15px;color:#181614}
      .stat span{font-size:9.5px;color:#666;text-transform:uppercase;font-weight:700}
      table{width:100%;border-collapse:collapse;margin-bottom:16px}
      th{background:#181614;color:#fff;text-align:left;padding:6px 8px;font-size:9.5px;text-transform:uppercase;letter-spacing:.04em}
      td{padding:6px 8px;border-bottom:1px solid #e2ddd2;vertical-align:top}
      tr:nth-child(even) td{background:#fcfbf8}
      .tot td{background:#181614!important;color:#fff;font-weight:700}
      small{color:#555;font-size:9.5px}
      h3{margin:12px 0 6px;font-size:13px;text-transform:uppercase;color:#eb140c}
      @media print{.toolbar{display:none}body{padding:0}}
    </style></head><body>
      <div class="toolbar"><span>📄 Reporte listo para guardar en PDF (${esc(rangeLabel)} · ${list.length} comandas propias de Cochi)</span><button type="button" onclick="window.print()">🖨️ Guardar como PDF / Imprimir</button></div>
      <header class="head">
        <div><div class="brand">COCHI · DARK KITCHEN</div><div class="sub">REPORTE DE COMANDAS Y VENTAS DE COCHI (SIN COCHI DULCE) · ${esc(rangeLabel.toUpperCase())}</div></div>
        <div style="text-align:right"><div class="sub">Generado: ${esc(fullDayDateTime(new Date().toISOString()))}</div><div class="sub">${deliveryCount} con Delivery Externo · ${pickupCount} Para llevar / Retiro</div></div>
      </header>
      <section class="stats">
        <div class="stat"><strong>${list.length}</strong><span>Comandas Cochi (${deliveryCount} Deliv / ${pickupCount} Retiro)</span></div>
        <div class="stat"><strong>${totalUnits} uds.</strong><span>Platos Cochi Vendidos</span></div>
        <div class="stat"><strong>${moneyText(totalProducts)}</strong><span>💰 Ingreso Neto Cochi (Comida)</span></div>
        <div class="stat"><strong>${moneyText(totalDelivery)}</strong><span>🛵 Delivery Externo (Aparte)</span></div>
        <div class="stat"><strong>${moneyText(totalGrandUsd)}</strong><span>🧾 Total Cochi + Delivery (${totalGrandBs > 0 ? `Bs. ${fmtBs(totalGrandBs)}` : 'USD'})</span></div>
      </section>
      <table>
        <thead><tr><th>#</th><th>Comanda / Día / Fecha / Canal</th><th>Cliente / Contacto</th><th>Modalidad</th><th>Todo lo que pidió de Cochi (Detalle completo)</th><th style="text-align:right">Ingreso Neto Cochi</th><th style="text-align:right">Delivery Externo (Aparte)</th><th style="text-align:right">Total Cochi + Deliv.</th></tr></thead>
        <tbody>${rowsHtml}<tr class="tot"><td colspan="5">GRAN TOTAL DE COCHI EN EL PERÍODO (${list.length} comandas · ${totalUnits} unidades)</td><td style="text-align:right">${moneyText(totalProducts)}</td><td style="text-align:right">${moneyText(totalDelivery)}</td><td style="text-align:right">${moneyText(totalGrandUsd)}${totalGrandBs > 0 ? `<br>Bs. ${fmtBs(totalGrandBs)}` : ''}</td></tr></tbody>
      </table>
      ${dishRows ? `<h3>Resumen de platos de Cochi vendidos en este período</h3><table style="max-width:480px"><thead><tr><th>Plato de Cochi</th><th style="text-align:center">Unidades</th><th style="text-align:right">Monto USD</th></tr></thead><tbody>${dishRows}</tbody></table>` : ''}
    </body></html>`;
  }

  function buildDulcePeriodSnapshot() {
    const t = today();
    const curWeek = caracasWeekInfo(t);
    const prevWeek = caracasWeekInfo(new Date(Date.now() - 7 * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Caracas' }));
    const monthPrefix = t.slice(0, 7);
    const allEntries = orders
      .filter(o => o && !isCancelled(o))
      .map(o => {
        const sp = splitOrderByBrand(o);
        return sp.hasDulce ? { order: o, dulceItems: sp.dulceItems, dulceUnits: sp.dulceUnits, dulceTotal: sp.dulceTotal, week: caracasWeekInfo(o.createdAt) } : null;
      })
      .filter(Boolean);
    const filtered = allEntries.filter(entry => {
      if (dulcePeriod === 'esta_semana') return entry.week.weekKey === curWeek.weekKey;
      if (dulcePeriod === 'semana_pasada') return entry.week.weekKey === prevWeek.weekKey;
      if (dulcePeriod === 'mes') return caracasDayString(entry.order.createdAt).startsWith(monthPrefix);
      return true;
    });
    const periodLabel = dulcePeriod === 'esta_semana'
      ? curWeek.label
      : dulcePeriod === 'semana_pasada'
        ? prevWeek.label
        : dulcePeriod === 'mes'
          ? `Mes ${monthPrefix}`
          : 'Todas las semanas';
    const byDessert = new Map();
    filtered.forEach(e => e.dulceItems.forEach(it => {
      const cur = byDessert.get(it.name) || { qty: 0, usd: 0 };
      cur.qty += Number(it.quantity) || 0;
      cur.usd = round2(cur.usd + itemLineAmount(it));
      byDessert.set(it.name, cur);
    }));
    const dessertRanking = [...byDessert.entries()].sort((a, b) => b[1].qty - a[1].qty);
    const totalUnits = filtered.reduce((s, e) => s + e.dulceUnits, 0);
    const totalUsd = round2(filtered.reduce((s, e) => s + e.dulceTotal, 0));
    return { filtered, periodLabel, dessertRanking, totalUnits, totalUsd };
  }

  /* ---------- Acciones ---------- */
  const ACTIONS = {
    logout: async () => { await api('logout', { method: 'POST', body: '{}' }).catch(() => {}); location.reload(); },
    today: () => { data.settings.exchangeRateDate = today(); markDirty(); render(); },
    chooseTheme(el) {
      const builtinIsos = [
        '',
        '/assets/brand/cochi-isotipo-black-friday.png',
        '/assets/brand/cochi-isotipo-navidad.png',
        '/assets/brand/cochi-isotipo-navidad-verde.png'
      ];
      const nextPreset = THEME_PRESETS.some(p => p.id === el.dataset.themeId) ? el.dataset.themeId : 'original';
      data.settings.theme.preset = nextPreset;
      if (builtinIsos.includes(data.settings.theme.isotipo || '')) {
        if (nextPreset === 'navidad') data.settings.theme.isotipo = '/assets/brand/cochi-isotipo-navidad.png';
        else if (nextPreset === 'black-friday') data.settings.theme.isotipo = '/assets/brand/cochi-isotipo-black-friday.png';
        else data.settings.theme.isotipo = '';
      }
      data.settings.theme.customColors ||= {};
      data.settings.theme.customColors[nextPreset] ||= {};
      markDirty(); render();
      toast(nextPreset === 'navidad'
        ? '🎄 Tema e isotipo oficial de Navidad seleccionados. Pulsa "Guardar cambios" para publicarlo.'
        : 'Tema seleccionado. Puedes personalizar sus HEX y guardar los cambios.');
    },
    activateChristmasPack() {
      data.settings.theme.preset = 'navidad';
      data.settings.theme.isotipo = '/assets/brand/cochi-isotipo-navidad.png';
      data.settings.theme.customColors ||= {};
      data.settings.theme.customColors.navidad = {};
      if (data.settings.dailyDiscount && String(data.settings.dailyDiscount.badge || '').includes('% BF')) {
        data.settings.dailyDiscount.badge = '🎄 DESCUENTO NAVIDEÑO DE HOY · COCHI';
      }
      markDirty(); render();
      toast('🎄 ¡Navidad activada con isotipo y colores oficiales! Pulsa "Guardar cambios" abajo para publicarlo.');
    },
    useNavidadLogo() {
      data.settings.theme.isotipo = '/assets/brand/cochi-isotipo-navidad.png';
      markDirty(); render(); toast('🎄 Isotipo oficial de Navidad (transparente) aplicado. Recuerda pulsar Guardar cambios.');
    },
    useNavidadGreenLogo() {
      data.settings.theme.isotipo = '/assets/brand/cochi-isotipo-navidad-verde.png';
      markDirty(); render(); toast('🌲 Isotipo oficial de Navidad (fondo verde pino) aplicado. Recuerda pulsar Guardar cambios.');
    },
    useBlackFridayLogo() {
      data.settings.theme.isotipo = '/assets/brand/cochi-isotipo-black-friday.png';
      markDirty(); render(); toast('Logo oficial de Black Friday (% BF) aplicado. Recuerda pulsar Guardar cambios.');
    },
    resetThemeColors() { const preset = data.settings.theme.preset; if (data.settings.theme.customColors) delete data.settings.theme.customColors[preset]; data.settings.theme.customColors ||= {}; data.settings.theme.customColors[preset] = {}; markDirty(); render(); toast('Se restauró la paleta original de esta temática. Guarda los cambios.'); },
    async uploadThemeAsset(el) { const url = await uploadImage(1200); if (url) { data.settings.theme[el.dataset.asset] = url; markDirty(); render(); } },
    removeThemeAsset(el) { data.settings.theme[el.dataset.asset] = ''; markDirty(); render(); toast('Se usará el recurso original de Cochi.'); },
    save: save,
    goTab(el) { switchTab(el.dataset.goto); },
    async togglePause() {
      const pausing = !data.settings.ordersPaused;
      if (pausing && !confirm('¿Pausar los pedidos ahora? Los clientes podrán ver el menú, pero no enviar pedidos hasta que los reanudes.')) return;
      if (dirty && !confirm('También se guardarán los otros cambios que tienes pendientes. ¿Continuar?')) return;
      data.settings.ordersPaused = pausing; markDirty(); await save();
    },
    orderFilter(el) { orderFilter = el.dataset.filter; ordersLimit = 50; render(); },
    setComandasDatePeriod(el) {
      comandasDatePeriod = el.dataset.period || 'todas';
      if (comandasDatePeriod === 'fecha' && !comandasCustomDate) comandasCustomDate = yesterday();
      if (comandasDatePeriod !== 'todas') ordersToday = false;
      ordersLimit = 50;
      render();
    },
    pickContextDate(el) {
      const target = el.dataset.date || yesterday();
      const ctx = el.dataset.context || 'comandas';
      if (ctx === 'comandas') {
        comandasCustomDate = target;
        comandasDatePeriod = 'fecha';
        ordersToday = false;
      } else if (ctx === 'sales') {
        salesCustomDate = target;
        salesReportPeriod = 'fecha';
      } else if (ctx === 'customers') {
        customerCustomDate = target;
        customerExportFilter = 'custom_date';
      }
      render();
    },
    activateComandasDatePicker() {
      tab = 'comandas';
      comandasDatePeriod = 'fecha';
      if (!comandasCustomDate) comandasCustomDate = yesterday();
      ordersToday = false;
      render();
      $('#comandasCustomDateInput')?.focus();
    },
    activateSalesDatePicker() {
      tab = 'estadisticas';
      salesReportPeriod = 'fecha';
      if (!salesCustomDate) salesCustomDate = yesterday();
      render();
      $('#salesCustomDateInput')?.focus();
    },
    activateCustomerDatePicker() {
      tab = 'clientes';
      customerExportFilter = 'custom_date';
      if (!customerCustomDate) customerCustomDate = yesterday();
      render();
      $('#customerCustomDateInput')?.focus();
    },
    setDulcePeriod(el) {
      dulcePeriod = el.dataset.period || 'esta_semana';
      render();
    },
    openNewDulceOrderModal() {
      openOrderEditor({ presetBrand: 'dulce', presetSource: 'whatsapp' });
    },
    async copyDulceSummary() {
      await ensureDataLoadedForExport();
      const snap = buildDulcePeriodSnapshot();
      if (!snap.filtered.length) {
        toast(`No hay ventas de Cochi Dulce en ${snap.periodLabel}.`, true);
        return;
      }
      const perDessert = snap.dessertRanking.map(([name, v]) => `• ${name}: ${v.qty} vendidos (${moneyText(v.usd)})`).join('\n');
      const buyers = snap.filtered.map(e => {
        const o = e.order;
        const itemsTxt = e.dulceItems.map(it => `${it.quantity}x ${it.name}`).join(', ');
        return `• ${weekdayLabel(o.createdAt)} ${dateShort(o.createdAt).slice(0, 5)} — ${o.name || 'Cliente'}: ${itemsTxt} (${moneyText(e.dulceTotal)})`;
      }).join('\n');
      const text = [
        `*🍫 COCHI DULCE · ${snap.periodLabel.toUpperCase()}*`,
        `Total vendidos: *${snap.totalUnits} postres* (${moneyText(snap.totalUsd)})`,
        '',
        '*Por postre:*',
        perDessert,
        '',
        '*Quién compró:*',
        buyers
      ].join('\n');
      try {
        await navigator.clipboard.writeText(text);
        toast(`✓ Resumen de Cochi Dulce copiado (${snap.totalUnits} vendidos).`);
      } catch {
        toast('No se pudo copiar automáticamente.', true);
      }
    },
    async exportDulcePdf() {
      await ensureDataLoadedForExport();
      const snap = buildDulcePeriodSnapshot();
      if (!snap.filtered.length) {
        toast(`No hay ventas de Cochi Dulce en ${snap.periodLabel} para guardar en PDF.`, true);
        return;
      }
      const dessertRows = snap.dessertRanking.map(([name, v]) => `<tr><td><strong>${esc(name)}</strong></td><td style="text-align:center"><strong>${v.qty}</strong></td><td style="text-align:right">${moneyText(v.usd)}</td></tr>`).join('');
      const buyerRows = snap.filtered.map((e, idx) => {
        const o = e.order;
        const phoneFmt = o.phone && /\d/.test(o.phone) ? `+${waPhone(o.phone)}` : (o.phone || 'Sin teléfono');
        const itemsTxt = e.dulceItems.map(it => `${it.quantity}× ${it.name} (${moneyText(itemLineAmount(it))})`).join(' · ');
        return `<tr><td>${idx + 1}</td><td><strong>${esc(weekdayLabel(o.createdAt))} ${esc(dateShort(o.createdAt))}</strong><br><small>${esc(timeShort(o.createdAt))}</small></td><td><strong>${esc(o.name || 'Cliente')}</strong><br><small>${esc(phoneFmt)}</small></td><td>${esc(itemsTxt)}</td><td style="text-align:center"><strong>${e.dulceUnits}</strong></td><td style="text-align:right"><strong>${moneyText(e.dulceTotal)}</strong></td></tr>`;
      }).join('');
      const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Cochi Dulce · ${esc(snap.periodLabel)}</title><style>
        @page{size:A4 portrait;margin:12mm}*{box-sizing:border-box}body{margin:0;padding:10px;font-family:Arial,Helvetica,sans-serif;color:#4b2928;font-size:11px;line-height:1.4;background:#fff}
        .toolbar{display:flex;justify-content:space-between;align-items:center;padding:10px 14px;background:#4b2928;color:#fff;border-radius:8px;margin-bottom:14px}
        .toolbar button{background:#f1d6df;color:#4b2928;border:0;padding:8px 16px;border-radius:99px;font-weight:800;cursor:pointer;font-size:12px}
        .head{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #4b2928;padding-bottom:9px;margin-bottom:14px}
        .brand{font-size:22px;font-weight:900;color:#4b2928}
        .sub{font-size:11px;color:#6e4b4a;font-weight:700}
        table{width:100%;border-collapse:collapse;margin-bottom:16px}
        th{background:#4b2928;color:#fff;text-align:left;padding:7px 8px;font-size:10px;text-transform:uppercase}
        td{padding:6px 8px;border-bottom:1px solid #ead8de;vertical-align:top}
        tr:nth-child(even) td{background:#fdf7f9}
        h3{margin:10px 0 6px;font-size:13px;color:#4b2928;text-transform:uppercase}
        @media print{.toolbar{display:none}body{padding:0}}
      </style></head><body>
        <div class="toolbar"><span>🍫 Resumen de Cochi Dulce (${esc(snap.periodLabel)} · ${snap.totalUnits} vendidos)</span><button type="button" onclick="window.print()">🖨️ Guardar como PDF / Imprimir</button></div>
        <header class="head"><div><div class="brand">🍫 COCHI DULCE · VENTAS SEMANALES</div><div class="sub">${esc(snap.periodLabel.toUpperCase())} · EMPRESA APARTE DE COCHI</div></div><div style="text-align:right"><div class="sub">Total vendidos: ${snap.totalUnits} postres</div><div class="sub">Monto Cochi Dulce: ${moneyText(snap.totalUsd)}</div></div></header>
        <h3>Cuántos se vendieron</h3>
        <table style="max-width:460px"><thead><tr><th>Postre</th><th style="text-align:center">Vendidos</th><th style="text-align:right">Monto</th></tr></thead><tbody>${dessertRows}</tbody></table>
        <h3>Quién compró</h3>
        <table><thead><tr><th>#</th><th>Día y Fecha</th><th>Cliente</th><th>Compra en Cochi Dulce</th><th style="text-align:center">Cant.</th><th style="text-align:right">Total</th></tr></thead><tbody>${buyerRows}</tbody></table>
      </body></html>`;
      openPrintableReport(html, `🍫 Cochi Dulce · ${snap.periodLabel}`, `cochi-dulce-${today()}.html`);
    },
    goTodayOrders() { orderFilter = 'todas'; comandasDatePeriod = 'todas'; ordersToday = false; switchTab('comandas'); },
    goReadyOrders() { orderFilter = 'ready'; comandasDatePeriod = 'todas'; switchTab('comandas'); },
    closeReportModal() { closeReportModal(); },
    printReportFrame() { printReportFrame(); },
    downloadReportHtml() { downloadReportHtml(); },
    async quickExportTodayExcel() {
      await ensureDataLoadedForExport();
      const list = cochiOnlyOrders(orders.filter(o => o && !isCancelled(o) && caracasDayString(o.createdAt) === today()));
      if (!list.length) { toast(`No hay comandas propias de Cochi registradas hoy (${formatYmdWithDay(today())}) para exportar.`, true); return; }
      const label = `Hoy · ${formatYmdWithDay(today())}`;
      downloadExcelHtml(`cochi-comandas-hoy-${today()}.xls`, buildOrdersExcelHtml(list, label));
      toast(`✓ Excel de Cochi descargado (${list.length} comandas de ${label} · sin Cochi Dulce).`);
    },
    async quickExportTodayPdf() {
      await ensureDataLoadedForExport();
      const list = cochiOnlyOrders(orders.filter(o => o && !isCancelled(o) && caracasDayString(o.createdAt) === today()));
      if (!list.length) { toast(`No hay comandas propias de Cochi registradas hoy (${formatYmdWithDay(today())}) para exportar.`, true); return; }
      const label = `Hoy · ${formatYmdWithDay(today())}`;
      openPrintableReport(buildOrdersPdfHtml(list, label), `📄 Comandas de Cochi · ${label}`, `cochi-comandas-hoy-${today()}.html`);
    },
    async exportComandasExcel() {
      await ensureDataLoadedForExport();
      const range = comandasDateRange();
      const list = cochiOnlyOrders(filteredComandasList());
      if (!list.length) { toast('No hay comandas propias de Cochi en este filtro para exportar (las ventas de Cochi Dulce están en su apartado aparte).', true); return; }
      const slug = comandasDatePeriod === 'ayer' ? `ayer-${yesterday()}` : comandasDatePeriod === 'hoy' ? `hoy-${today()}` : comandasDatePeriod === 'fecha' ? (comandasCustomDate || yesterday()) : `todas-${today()}`;
      downloadExcelHtml(`cochi-comandas-${slug}.xls`, buildOrdersExcelHtml(list, range.label));
      toast(`✓ Excel de Cochi descargado (${list.length} comandas · ${range.label} · sin Cochi Dulce).`);
    },
    async exportComandasPdf() {
      await ensureDataLoadedForExport();
      const range = comandasDateRange();
      const list = cochiOnlyOrders(filteredComandasList());
      if (!list.length) { toast('No hay comandas propias de Cochi en este filtro para exportar (las ventas de Cochi Dulce están en su apartado aparte).', true); return; }
      const slug = comandasDatePeriod === 'ayer' ? `ayer-${yesterday()}` : comandasDatePeriod === 'hoy' ? `hoy-${today()}` : comandasDatePeriod === 'fecha' ? (comandasCustomDate || yesterday()) : `todas-${today()}`;
      openPrintableReport(buildOrdersPdfHtml(list, range.label), `📄 Reporte PDF de Comandas Cochi · ${range.label}`, `cochi-comandas-${slug}.html`);
    },
    selectOrder(el) { selectedOrderId = el.dataset.orderId; render(); },
    selectAndGoOrder(el) { selectedOrderId = el.dataset.orderId; switchTab('comandas'); },
    async quickConfirmOrder(el) {
      const order = orders.find(o => String(o.id) === el.dataset.orderId); if (!order) return;
      let fee = 0;
      if (order.mode !== 'pickup') {
        const input = document.querySelector(`[data-order-fee="${order.id}"]`);
        fee = parseFee(input ? input.value : feeValue(order));
        if (fee === null) fee = 0;
      }
      const result = await api(`orders/${encodeURIComponent(order.id)}`, { method: 'PUT', body: JSON.stringify({ deliveryFeeUSD: fee }) });
      orders = orders.map(o => String(o.id) === String(order.id) ? result.order : o);
      delete feeDrafts[order.id]; selectedOrderId = order.id;
      updateTitle(); render(); toast(`Comanda ${order.id} confirmada (${moneyText(result.order.finalTotalUSD)}).`);
    },
    async markOrderReady(el) {
      const order = orders.find(o => String(o.id) === el.dataset.orderId); if (!order) return;
      let body = { status: 'ready' };
      if (!isConfirmed(order)) {
        const input = document.querySelector(`[data-order-fee="${order.id}"]`);
        const fee = order.mode === 'pickup' ? 0 : (parseFee(input ? input.value : feeValue(order)) ?? 0);
        body = { deliveryFeeUSD: fee, status: 'ready' };
      }
      const result = await api(`orders/${encodeURIComponent(order.id)}`, { method: 'PUT', body: JSON.stringify(body) });
      orders = orders.map(o => String(o.id) === String(order.id) ? result.order : o);
      delete feeDrafts[order.id]; selectedOrderId = order.id;
      updateTitle(); render(); toast(`✓ ¡Comanda ${order.id} marcada como LISTA! Ya no aparece en pendientes.`);
    },
    async quickSetOrderStage(el) {
      const order = orders.find(o => String(o.id) === el.dataset.orderId); if (!order) return;
      const targetStatus = el.dataset.status;
      let body = { status: targetStatus };
      if (!isConfirmed(order)) {
        const input = document.querySelector(`[data-order-fee="${order.id}"]`);
        const fee = order.mode === 'pickup' ? 0 : (parseFee(input ? input.value : feeValue(order)) ?? 0);
        body = { deliveryFeeUSD: fee, status: targetStatus };
      }
      const result = await api(`orders/${encodeURIComponent(order.id)}`, { method: 'PUT', body: JSON.stringify(body) });
      orders = orders.map(o => String(o.id) === String(order.id) ? result.order : o);
      delete feeDrafts[order.id]; selectedOrderId = order.id;
      updateTitle(); render(); toast(`Comanda ${order.id}: ${stageLabel(result.order)}.`);
    },
    stepProductPrice(el) {
      const i = Number(el.dataset.i), step = Number(el.dataset.step);
      const p = data.products[i]; if (!p) return;
      p.price_usd = Math.max(0, round2((Number(p.price_usd) || 0) + step));
      markDirty(); $('#plist').innerHTML = productList();
    },
    productFilter(el) { productFilter = el.dataset.filter; render(); },
    productCatFilter(el) { productCatFilter = el.dataset.cat; render(); },
    goNoPhoto() { productFilter = 'sinfoto'; productCatFilter = 'todas'; switchTab('productos'); },
    allStockAvailable() { data.products.forEach(p => { if (!p.is_coming_soon) p.available = true; }); markDirty(); render(); toast('Todos los platos marcados como disponibles. Pulsa Guardar cambios.'); },
    toggleCompactOrders() { compactOrders = !compactOrders; render(); },
    feePreset(el) {
      const input = document.querySelector(`[data-order-fee="${el.dataset.orderId}"]`); if (!input) return;
      input.value = Number(el.dataset.fee).toFixed(2);
      syncFee(input);
    },
    async copyOrderSummary(el) {
      const order = orders.find(o => String(o.id) === el.dataset.orderId); if (!order) return;
      const input = document.querySelector(`[data-order-fee="${order.id}"]`);
      const draftFee = !isConfirmed(order) && order.mode !== 'pickup' ? parseFee(input ? input.value : feeValue(order)) : Number(order.deliveryFeeUSD || 0);
      const total = hasTotal(order) ? Number(order.finalTotalUSD) : round2(orderBase(order) + (draftFee || 0));
      const rate = orderRate(order), bsText = rate > 0 ? `Bs. ${fmtBs(total * rate)} (tasa ${money(rate)})` : '';
      const pay = String(data?.settings?.paymentInfo || '').trim();
      const itemsText = (order.items || []).map(it => `• ${it.quantity}x ${it.name}: ${moneyText(it.lineTotal ?? Number(it.unitPrice || 0) * Number(it.quantity || 1))}`).join('\n');
      const summary = [`*COCHI · COMANDA ${order.id}*`, `Cliente: ${order.name} (${order.phone})`, itemsText, order.mode === 'pickup' ? 'Modalidad: Retiro' : `Delivery: ${draftFee === null ? 'Por confirmar' : moneyText(draftFee)}`, `*Total a pagar: ${moneyText(total)}*${bsText ? `\n*En bolívares: ${bsText}*` : ''}`, pay ? `\n*Datos de pago:*\n${pay}` : ''].filter(Boolean).join('\n');
      try { await navigator.clipboard.writeText(summary); toast(`Resumen de ${order.id} copiado al portapapeles.`); }
      catch { toast('No se pudo copiar automáticamente.', true); }
    },
    toggleSound() { soundOn = !soundOn; try { localStorage.setItem(SOUND_KEY, soundOn ? '1' : '0'); } catch { /* sin almacenamiento */ } if (soundOn) beep(); render(); toast(soundOn ? 'Sonido de aviso activado.' : 'Sonido de aviso apagado.'); },
    async setStatus(el) { await changeStatus(el.dataset.orderId, el.dataset.status); },
    async cancelOrder(el) {
      const reason = prompt(`¿Cancelar la comanda ${el.dataset.orderId}? Escribe el motivo (opcional, solo lo ve el equipo):`, '');
      if (reason === null) return;
      await changeStatus(el.dataset.orderId, 'cancelled', reason);
    },
    async reopenOrder(el) { const order = orders.find(o => String(o.id) === el.dataset.orderId); if (order) await changeStatus(order.id, hasTotal(order) ? 'confirmed' : 'pending'); },
    async exportOrders() {
      await ensureDataLoadedForExport();
      const list = cochiOnlyOrders(tab === 'comandas' ? filteredComandasList() : orders);
      if (!list.length) { toast('No hay comandas propias de Cochi en este filtro para exportar (las ventas de Cochi Dulce están en su apartado aparte).', true); return; }
      const slug = comandasDatePeriod === 'ayer' ? `ayer-${yesterday()}` : comandasDatePeriod === 'hoy' ? `hoy-${today()}` : comandasDatePeriod === 'fecha' ? (comandasCustomDate || yesterday()) : today();
      downloadCsv(`cochi-comandas-${slug}.csv`, buildOrdersCsvRows(list));
      toast(`Se descargaron ${list.length} comandas de Cochi en CSV (sin Cochi Dulce).`);
    },
    async exportCustomers() {
      await ensureDataLoadedForExport();
      const listToExport = filteredExportCustomers();
      if (!listToExport.length) { toast('No hay clientes con este filtro para exportar.', true); return; }
      const validOrders = c => cochiOnlyOrders((Array.isArray(c.orders) ? c.orders : []).filter(o => !isCancelled(o)));
      const netCochi = c => validOrders(c).reduce((sum, o) => sum + splitOrderByBrand(o).cochiNet, 0);
      const extDelivery = c => validOrders(c).reduce((sum, o) => sum + splitOrderByBrand(o).deliveryFee, 0);
      const spent = c => validOrders(c).reduce((sum, o) => sum + splitOrderByBrand(o).cochiExportPaid, 0);
      const rows = [['Nombre y Apellido', 'Teléfono Original', 'Teléfono Internacional (+58)', 'Canal de Origen', 'Correo', 'Sector', 'Dirección', 'Referencia', 'Pedidos Cochi', 'Ingreso Neto Cochi (Productos USD)', 'Delivery Externo (Aparte USD)', 'Total Cochi + Delivery USD', 'Primer pedido (Día y Fecha)', 'Último pedido (Día y Fecha)', 'Platos pedidos en Cochi', 'Autorizó WhatsApp']];
      listToExport.forEach(c => {
        const list = cochiOnlyOrders(Array.isArray(c.orders) ? c.orders : []);
        const itemsSummary = [...new Set(list.flatMap(o => (o.items || []).filter(it => !isDulceItem(it)).map(it => `${it.quantity}x ${it.name}`)))].slice(0, 12).join(' | ');
        rows.push([c.name, c.phone, `+${waPhone(c.phone)}`, sourceLabel(c.source || list[0]?.source), c.email || '', c.sector || '', c.address || '', c.reference || '', list.length, csvNumber(netCochi(c)), csvNumber(extDelivery(c)), csvNumber(spent(c)), list.length ? fullDayDateTime(list[list.length - 1].createdAt) : '', list[0] ? fullDayDateTime(list[0].createdAt) : (c.updatedAt ? fullDayDateTime(c.updatedAt) : ''), itemsSummary, c.marketingConsent && c.marketingChannel !== 'email' ? 'Sí' : 'No']);
      });
      const filterSlug = customerExportFilter === 'yesterday' ? `ayer-${yesterday()}` : (customerExportFilter === 'today' ? `hoy-${today()}` : (customerExportFilter === 'custom_date' && customerCustomDate ? customerCustomDate : today()));
      downloadCsv(`cochi-clientes-${filterSlug}.csv`, rows); toast(`Se descargaron ${listToExport.length} clientes en CSV.`);
    },
    async exportCustomersExcel() {
      await ensureDataLoadedForExport();
      const listToExport = filteredExportCustomers();
      if (!listToExport.length) { toast('No hay clientes con este filtro para exportar.', true); return; }
      const validOrders = c => cochiOnlyOrders((Array.isArray(c.orders) ? c.orders : []).filter(o => !isCancelled(o)));
      const netCochi = c => validOrders(c).reduce((sum, o) => sum + splitOrderByBrand(o).cochiNet, 0);
      const extDelivery = c => validOrders(c).reduce((sum, o) => sum + splitOrderByBrand(o).deliveryFee, 0);
      const spent = c => validOrders(c).reduce((sum, o) => sum + splitOrderByBrand(o).cochiExportPaid, 0);
      const trs = listToExport.map((c, idx) => {
        const list = cochiOnlyOrders(Array.isArray(c.orders) ? c.orders : []);
        const itemsSummary = [...new Set(list.flatMap(o => (o.items || []).filter(it => !isDulceItem(it)).map(it => `${it.quantity}x ${it.name}`)))].slice(0, 15).join(', ');
        return `<tr>
          <td>${idx + 1}</td>
          <td>${esc(c.name)}</td>
          <td style="mso-number-format:'\\@'">+${esc(waPhone(c.phone))}</td>
          <td style="mso-number-format:'\\@'">${esc(c.phone)}</td>
          <td>${esc(sourceLabel(c.source || list[0]?.source))}</td>
          <td>${esc(c.email || '')}</td>
          <td>${esc(c.sector || '')}</td>
          <td>${esc(c.address || '')}</td>
          <td>${esc(c.reference || '')}</td>
          <td>${list.length}</td>
          <td>${money(netCochi(c))}</td>
          <td>${money(extDelivery(c))}</td>
          <td><strong>${money(spent(c))}</strong></td>
          <td>${list.length ? esc(fullDayDateTime(list[list.length - 1].createdAt)) : ''}</td>
          <td>${list[0] ? esc(fullDayDateTime(list[0].createdAt)) : (c.updatedAt ? esc(fullDayDateTime(c.updatedAt)) : '')}</td>
          <td>${esc(itemsSummary)}</td>
          <td>${c.marketingConsent && c.marketingChannel !== 'email' ? 'Sí' : 'No'}</td>
        </tr>`;
      }).join('');
      const html = `\uFEFF<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><style>table{border-collapse:collapse;font-family:Arial,sans-serif;font-size:12px}th{background:#eb140c;color:#ffffff;font-weight:bold;padding:8px;border:1px solid #cccccc}td{padding:6px 8px;border:1px solid #dddddd}</style></head><body><table><thead><tr><th>#</th><th>Nombre y Apellido</th><th>Teléfono Internacional (+58)</th><th>Teléfono Original</th><th>Canal (WhatsApp / Llamada / Mostrador / Web)</th><th>Correo Electrónico</th><th>Sector / Zona</th><th>Dirección</th><th>Referencia</th><th>Pedidos en Cochi</th><th>Ingreso Neto Cochi (Productos USD)</th><th>Servicio Delivery Externo (Aparte USD)</th><th>Total Cochi + Delivery (USD)</th><th>Primer Pedido (Día y Fecha)</th><th>Último Pedido (Día y Fecha)</th><th>Historial de Platos Cochi</th><th>Autorizó WhatsApp</th></tr></thead><tbody>${trs}</tbody></table></body></html>`;
      const filterSlug = customerExportFilter === 'yesterday' ? `ayer-${yesterday()}` : (customerExportFilter === 'today' ? `hoy-${today()}` : (customerExportFilter === 'custom_date' && customerCustomDate ? customerCustomDate : today()));
      downloadExcelHtml(`cochi-base-clientes-${filterSlug}.xls`, html);
      toast(`Archivo Excel descargado con ${listToExport.length} clientes y teléfonos.`);
    },
    async exportCustomersPdf() {
      await ensureDataLoadedForExport();
      const listToExport = filteredExportCustomers();
      if (!listToExport.length) { toast('No hay clientes con este filtro para exportar en PDF.', true); return; }
      const validOrders = c => cochiOnlyOrders((Array.isArray(c.orders) ? c.orders : []).filter(o => !isCancelled(o)));
      const netCochi = c => validOrders(c).reduce((sum, o) => sum + splitOrderByBrand(o).cochiNet, 0);
      const extDelivery = c => validOrders(c).reduce((sum, o) => sum + splitOrderByBrand(o).deliveryFee, 0);
      const spent = c => validOrders(c).reduce((sum, o) => sum + splitOrderByBrand(o).cochiExportPaid, 0);
      const totalOrders = listToExport.reduce((sum, c) => sum + validOrders(c).length, 0);
      const totalNetCochi = listToExport.reduce((sum, c) => sum + netCochi(c), 0);
      const totalExtDelivery = listToExport.reduce((sum, c) => sum + extDelivery(c), 0);
      const totalRevenue = listToExport.reduce((sum, c) => sum + spent(c), 0);
      const filterTitle = customerExportFilter === 'yesterday' ? `Pidieron Ayer · ${formatYmdWithDay(yesterday())}` : (customerExportFilter === 'today' ? `Pidieron Hoy · ${formatYmdWithDay(today())}` : (customerExportFilter === 'custom_date' && customerCustomDate ? `Fecha: ${formatYmdWithDay(customerCustomDate)}` : 'Todos los clientes'));
      const rowsHtml = listToExport.map((c, idx) => {
        const list = cochiOnlyOrders(Array.isArray(c.orders) ? c.orders : []);
        const itemsSummary = [...new Set(list.flatMap(o => (o.items || []).filter(it => !isDulceItem(it)).map(it => `${it.quantity}× ${it.name}`)))].slice(0, 6).join(', ');
        return `<tr>
          <td>${idx + 1}</td>
          <td><strong>${esc(c.name)}</strong><br><small>${esc(sourceLabel(c.source || list[0]?.source))}</small>${c.email ? `<br><small>${esc(c.email)}</small>` : ''}</td>
          <td><strong>+${esc(waPhone(c.phone))}</strong><br><small>${esc(c.phone)}</small></td>
          <td>${esc(c.sector || '—')}${c.address ? `<br><small>${esc(c.address)}</small>` : ''}</td>
          <td style="text-align:center"><strong>${list.length}</strong></td>
          <td style="text-align:right"><strong>${moneyText(netCochi(c))}</strong><br><small>Deliv ext: ${moneyText(extDelivery(c))}</small><br><small>Total: ${moneyText(spent(c))}</small></td>
          <td>${list[0] ? esc(fullDayDateTime(list[0].createdAt)) : (c.updatedAt ? esc(fullDayDateTime(c.updatedAt)) : '—')}${itemsSummary ? `<br><small>${esc(itemsSummary)}</small>` : ''}</td>
          <td style="text-align:center">${c.marketingConsent && c.marketingChannel !== 'email' ? 'Sí' : 'No'}</td>
        </tr>`;
      }).join('');
      const pdfHtml = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Base de Datos de Clientes y Teléfonos · Cochi (${today()})</title><style>
        @page{size:A4 portrait;margin:12mm}*{box-sizing:border-box}body{margin:0;padding:10px;font-family:Arial,Helvetica,sans-serif;color:#181614;font-size:11px;line-height:1.4;background:#fff}
        .head{display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #eb140c;padding-bottom:10px;margin-bottom:14px}
        .brand{font-size:24px;font-weight:900;color:#eb140c;letter-spacing:-.04em}
        .sub{font-size:11px;color:#555;font-weight:700}
        .stats{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:14px}
        .stat{padding:8px 10px;border:1px solid #ddd;border-radius:8px;background:#faf8f2}
        .stat strong{display:block;font-size:16px;color:#181614}
        .stat span{font-size:10px;color:#666;text-transform:uppercase;font-weight:700}
        table{width:100%;border-collapse:collapse}
        th{background:#181614;color:#fff;text-align:left;padding:7px 8px;font-size:10px;text-transform:uppercase;letter-spacing:.04em}
        td{padding:6px 8px;border-bottom:1px solid #e2ddd2;vertical-align:top}
        tr:nth-child(even) td{background:#fcfbf8}
        small{color:#666;font-size:9.5px}
        .toolbar{display:flex;justify-content:space-between;align-items:center;padding:10px 14px;background:#181614;color:#fff;border-radius:8px;margin-bottom:14px}
        .toolbar button{background:#eb140c;color:#fff;border:0;padding:8px 16px;border-radius:99px;font-weight:800;cursor:pointer;font-size:12px}
        @media print{.toolbar{display:none}body{padding:0}}
      </style></head><body>
        <div class="toolbar"><span>📄 Vista lista para guardar como PDF (${listToExport.length} clientes · ${esc(filterTitle)})</span><button type="button" onclick="window.print()">🖨️ Guardar como PDF / Imprimir</button></div>
        <header class="head"><div><div class="brand">COCHI · DARK KITCHEN</div><div class="sub">REPORTE DE BASE DE DATOS DE CLIENTES Y TELÉFONOS (VENTAS COCHI) · ${esc(filterTitle.toUpperCase())}</div></div><div style="text-align:right"><div class="sub">Exportado: ${esc(formatYmdWithDay(today()))}</div><div class="sub">Registros incluidos: ${listToExport.length}</div></div></header>
        <section class="stats">
          <div class="stat"><strong>${listToExport.length}</strong><span>Clientes (${totalOrders} pedidos Cochi)</span></div>
          <div class="stat"><strong>${moneyText(totalNetCochi)}</strong><span>💰 Ingreso Neto Cochi</span></div>
          <div class="stat"><strong>${moneyText(totalExtDelivery)}</strong><span>🛵 Delivery Externo (Aparte)</span></div>
          <div class="stat"><strong>${moneyText(totalRevenue)}</strong><span>🧾 Total Cochi + Delivery</span></div>
        </section>
        <table><thead><tr><th>#</th><th>Cliente / Canal</th><th>Teléfono (+58)</th><th>Sector / Dirección</th><th>Pedidos</th><th>Ingreso Cochi / Delivery Ext.</th><th>Último Pedido (Día y Fecha)</th><th>WhatsApp</th></tr></thead><tbody>${rowsHtml}</tbody></table>
      </body></html>`;
      const filterSlug = customerExportFilter === 'yesterday' ? `ayer-${yesterday()}` : (customerExportFilter === 'today' ? `hoy-${today()}` : (customerExportFilter === 'custom_date' && customerCustomDate ? customerCustomDate : today()));
      openPrintableReport(pdfHtml, `📄 Base de Clientes · ${filterTitle}`, `cochi-clientes-${filterSlug}.html`);
    },
    async copyCustomerPhones() {
      const listToExport = filteredExportCustomers();
      if (!listToExport.length) { toast('No hay teléfonos con este filtro para copiar.', true); return; }
      const text = listToExport.map(c => `${c.name}\t+${waPhone(c.phone)}\t${c.phone}\t${c.sector || ''}\t${(c.orders || []).length} pedido(s)`).join('\n');
      try {
        await navigator.clipboard.writeText(text);
        toast(`Se copiaron ${listToExport.length} teléfonos y nombres al portapapeles.`);
      } catch {
        toast('No se pudo copiar automáticamente.', true);
      }
    },
    moveProduct(el) {
      const i = Number(el.dataset.i), dir = Number(el.dataset.dir), cat = data.products[i].category;
      let j = i + dir; while (j >= 0 && j < data.products.length && data.products[j].category !== cat) j += dir;
      if (j < 0 || j >= data.products.length) { toast(dir < 0 ? 'Ya es el primero de su categoría.' : 'Ya es el último de su categoría.'); return; }
      [data.products[i], data.products[j]] = [data.products[j], data.products[i]];
      renumberProducts(); markDirty(); $('#plist').innerHTML = productList();
      document.querySelector(`[data-act="moveProduct"][data-i="${j}"][data-dir="${dir}"]`)?.focus();
    },
    dupProduct(el) {
      const i = Number(el.dataset.i), source = data.products[i], copy = JSON.parse(JSON.stringify(source));
      let slug = slugify(`${source.name} copia`), n = 2; while (data.products.some(p => p.slug === slug)) slug = slugify(`${source.name} copia ${n++}`);
      Object.assign(copy, { id: slug, slug, name: `${source.name} (copia)`.slice(0, 80), is_visible: false, featured: false });
      data.products.splice(i + 1, 0, copy); renumberProducts(); openSlug = slug; markDirty(); $('#plist').innerHTML = productList();
      toast('Copia creada y oculta. Revísala y márcala como Visible cuando esté lista.');
    },
    addGroup(el) { const p = data.products[el.dataset.i]; p.options = Array.isArray(p.options) ? p.options : []; p.options.push({ id: rid('grupo'), name: '', type: 'single', required: true, min: 1, max: 1, choices: [{ id: rid(), label: '', price_usd: 0 }] }); markDirty(); $('#plist').innerHTML = productList(); },
    delGroup(el) { if (!confirm('¿Eliminar este grupo de opciones?')) return; data.products[el.dataset.i].options.splice(Number(el.dataset.g), 1); markDirty(); $('#plist').innerHTML = productList(); },
    addChoice(el) { data.products[el.dataset.i].options[el.dataset.g].choices.push({ id: rid(), label: '', price_usd: 0 }); markDirty(); $('#plist').innerHTML = productList(); },
    delChoice(el) { data.products[el.dataset.i].options[el.dataset.g].choices.splice(Number(el.dataset.c), 1); markDirty(); $('#plist').innerHTML = productList(); },
    addProduct() {
      const name = prompt('Nombre del nuevo producto:'); if (!name || !name.trim()) return;
      let slug = slugify(name), n = 2; while (data.products.some(p => p.slug === slug)) slug = `${slugify(name)}-${n++}`;
      data.products.push({ id: slug, slug, name: name.trim().slice(0, 80), category: 'Adicionales', description: '', price_usd: 1, serves: '1 persona', image: '', available: true, availability_days: [], is_visible: true, is_coming_soon: false, featured: false, tag: '', brand: 'cochi', sort_order: Math.max(0, ...data.products.map(p => Number(p.sort_order) || 0)) + 1, options: [] });
      openSlug = slug; query = ''; markDirty(); render(); toast('Producto agregado. Completa su categoría, precio y foto.');
    },
    editProduct: el => { openSlug = openSlug === el.dataset.slug ? null : el.dataset.slug; $('#plist').innerHTML = productList(); },
    async imgProduct(el) { const url = await uploadImage(1000); if (url) { data.products[el.dataset.i].image = url; markDirty(); $('#plist').innerHTML = productList(); } },
    rmImg(el) { data.products[el.dataset.i].image = ''; markDirty(); $('#plist').innerHTML = productList(); },
    delProduct(el) { const p = data.products[el.dataset.i]; if (confirm(`¿Eliminar "${p.name}" del menú? Esta acción no se puede deshacer.`)) { data.products.splice(el.dataset.i, 1); openSlug = null; markDirty(); $('#plist').innerHTML = productList(); } },
    addFlyer() { data.flyers.unshift({ id: Math.random().toString(16).slice(2, 12), title: '', text: '', image: '', badge: 'NUEVO', link: '#menu', linkLabel: 'Ver el menú', active: true, start: '', end: '' }); markDirty(); render(); toast('Sube la imagen del flyer y escribe su título.'); },
    async imgFlyer(el) { const url = await uploadImage(1000); if (url) { data.flyers[el.dataset.i].image = url; markDirty(); render(); } },
    delFlyer(el) { if (confirm('¿Eliminar este flyer?')) { data.flyers.splice(el.dataset.i, 1); markDirty(); render(); } },
    flyerUp(el) { const i = +el.dataset.i; [data.flyers[i - 1], data.flyers[i]] = [data.flyers[i], data.flyers[i - 1]]; markDirty(); render(); },
    flyerDown(el) { const i = +el.dataset.i; [data.flyers[i + 1], data.flyers[i]] = [data.flyers[i], data.flyers[i + 1]]; markDirty(); render(); },
    addQuote() { data.testimonials.unshift({ id: Math.random().toString(16).slice(2, 12), name: '', text: '', active: true }); markDirty(); render(); },
    delQuote(el) { if (confirm('¿Eliminar este comentario?')) { data.testimonials.splice(el.dataset.i, 1); markDirty(); render(); } },
    addCoupon() { data.cp.coupons.unshift({ code: '', label: '', type: 'percent', value: 10, max_uses: 0, per_customer: false, phone: '', min_order_usd: 0, active: true, start: '', end: '' }); markDirty(); render(); },
    delCoupon(el) { if (confirm('¿Eliminar este cupón?')) { data.cp.coupons.splice(el.dataset.i, 1); markDirty(); render(); } },
    genCode(el) { data.cp.coupons[el.dataset.i].code = `COCHI-${Math.random().toString(36).slice(2, 6).toUpperCase()}`; markDirty(); render(); },
    addRule() { data.upsells.push({ id: `sugerencia-${Math.random().toString(16).slice(2, 7)}`, title: 'Agrégale algo más', text: '', when_categories: [], add_slug: data.products[0]?.slug || '', price_usd: 1, max_per_item: 1, active: true, start: '', end: '', start_time: '', end_time: '', days: [] }); markDirty(); render(); },
    delRule(el) { if (confirm('¿Eliminar esta sugerencia?')) { data.upsells.splice(el.dataset.i, 1); markDirty(); render(); } },
    addAnn() { data.announcements.push(''); markDirty(); render(); },
    delAnn(el) { data.announcements.splice(el.dataset.i, 1); markDirty(); render(); },
    async refreshOrders() { orders = mergeOrdersWithLocal((await api('orders').catch(() => ({ orders }))).orders || []); knownOrderIds = new Set(orders.map(o => String(o.id))); ordersLimit = 50; updateTitle(); render(); toast('Pedidos actualizados.'); },
    loadMoreOrders() { ordersLimit += 50; render(); },
    feeStep(el) {
      const input = document.querySelector(`[data-order-fee="${el.dataset.orderId}"]`); if (!input) return;
      input.value = Math.min(999, Math.max(0, round2((parseFee(input.value) ?? 0) + Number(el.dataset.step)))).toFixed(2);
      syncFee(input); input.focus();
    },
    previewOrder(el) {
      const order = orders.find(o => String(o.id) === el.dataset.orderId); if (!order) throw new Error('No se encontró esa comanda.');
      let fee = Number(order.deliveryFeeUSD) || 0;
      if (!isConfirmed(order) && order.mode !== 'pickup') {
        const input = document.querySelector(`[data-order-fee="${order.id}"]`);
        fee = parseFee(input ? input.value : feeValue(order));
        if (fee === null) { input?.focus(); throw new Error('Escribe un costo de delivery válido (entre 0 y 999; usa 0 si no se cobra).'); }
      }
      return openPreview(order, fee);
    },
    closePreview() { closePreview(); },
    async confirmAndPrint() {
      if (!preview || preview.saving) return;
      const order = orders.find(o => String(o.id) === preview.id); if (!order) throw new Error('No se encontró esa comanda.');
      preview.saving = true; paintFoot();
      try {
        const result = await api(`orders/${encodeURIComponent(order.id)}`, { method: 'PUT', body: JSON.stringify({ deliveryFeeUSD: preview.fee }) });
        orders = orders.map(o => String(o.id) === String(order.id) ? result.order : o); delete feeDrafts[order.id];
        preview.saving = false; preview.printed = true;
        render(); paintNote(result.order, result.order); paintFoot();
        const html = receiptHtml(result.order);
        if (html !== currentReceiptHtml) await loadFrame(html); // solo si el servidor cambió algo
        printFrame();
        $('#modalFoot .btn--red')?.focus(); // imprimir deja el foco dentro de la comanda: se devuelve al botón
      } catch (error) { if (preview) { preview.saving = false; paintFoot(); } throw error; }
    },
    printPreview() { if (!preview) return; if (printFrame()) { preview.printed = true; paintFoot(); $('#modalFoot .btn--red')?.focus(); } },
    async refreshCustomers() { customers = mergeCustomersWithLocal((await api('customers').catch(() => ({ customers }))).customers || []); render(); toast('Clientes actualizados.'); },
    selectAllCustomers() { customers.filter(c => c.marketingConsent && c.marketingChannel !== 'email' && (!customerQuery.trim() || `${c.name} ${c.phone} ${c.email || ''}`.toLowerCase().includes(customerQuery.trim().toLowerCase()))).forEach(c => selectedCustomerIds.add(String(c.id))); campaignLinksReady = false; render(); },
    clearCustomerSelection() { selectedCustomerIds.clear(); campaignLinksReady = false; render(); },
    async prepareCampaign() { if (!campaignText.trim()) throw new Error('Escribe el mensaje de la campaña.'); customers = (await api('customers')).customers || []; const authorized = new Set(customers.filter(c => c.marketingConsent && c.marketingChannel !== 'email').map(c => String(c.id))); selectedCustomerIds = new Set([...selectedCustomerIds].filter(id => authorized.has(id))); if (!selectedCustomerIds.size) throw new Error('No hay clientes seleccionados con autorización vigente para WhatsApp.'); campaignLinksReady = true; render(); },
    async revokeConsent(el) { const id = el.dataset.customerId; await api(`customers/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ marketingConsent: false }) }); customers = customers.map(c => String(c.id) === id ? { ...c, marketingConsent: false, marketingConsentAt: null } : c); selectedCustomerIds.delete(id); campaignLinksReady = false; render(); toast('Autorización retirada. El cliente ya no aparece como destinatario.'); },
    setVercelQrUrl() { qrCustomUrl = 'https://cochi.vercel.app/qr'; render(); toast('URL del QR actualizada a https://cochi.vercel.app/qr'); },
    async copyQrLink() {
      const targetUrl = String(qrCustomUrl || 'https://cochi.vercel.app/qr').trim() || 'https://cochi.vercel.app/qr';
      try { await navigator.clipboard.writeText(targetUrl); toast(`Enlace copiado: ${targetUrl}`); }
      catch { toast(targetUrl); }
    },
    downloadQrPng() {
      const targetUrl = String(qrCustomUrl || 'https://cochi.vercel.app/qr').trim() || 'https://cochi.vercel.app/qr';
      if (!window.CochiQR) { toast('Generador QR no disponible.', true); return; }
      const { size, grid } = window.CochiQR.encodeMatrix(targetUrl);
      const margin = 4, total = size + margin * 2, pxSize = 1024, cell = pxSize / total;
      const canvas = document.createElement('canvas'); canvas.width = pxSize; canvas.height = pxSize;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, pxSize, pxSize);
      ctx.fillStyle = '#181614';
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (grid[r][c]) ctx.fillRect(Math.floor((c + margin) * cell), Math.floor((r + margin) * cell), Math.ceil(cell), Math.ceil(cell));
        }
      }
      canvas.toBlob(blob => {
        if (!blob) return;
        const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = `cochi-qr-${today()}.png`;
        document.body.appendChild(link); link.click();
        setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 500);
        toast('Código QR descargado en PNG de alta resolución (1024×1024 px).');
      }, 'image/png');
    },
    printQrCard() {
      const targetUrl = String(qrCustomUrl || 'https://cochi.vercel.app/qr').trim() || 'https://cochi.vercel.app/qr';
      if (!window.CochiQR) { toast('Generador QR no disponible.', true); return; }
      const svg = window.CochiQR.toSvg(targetUrl, { fg: '#181614', bg: '#ffffff', margin: 3 });
      const qr = data.settings.qrLinks || {};
      const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Tarjeta QR · Cochi Dark Kitchen</title><style>
        @page{size:A4 portrait;margin:14mm}*{box-sizing:border-box}body{margin:0;font-family:'Montserrat',Arial,sans-serif;background:#f4f4f6;color:#181614;display:grid;place-items:center;min-height:100vh;padding:20px}
        .toolbar{position:fixed;top:14px;left:50%;transform:translateX(-50%);display:flex;gap:14px;align-items:center;background:#181614;color:#fff;padding:10px 18px;border-radius:99px;box-shadow:0 12px 30px rgba(0,0,0,.25)}
        .toolbar button{background:#eb140c;color:#fff;border:0;padding:8px 16px;border-radius:99px;font-weight:800;cursor:pointer}
        .card{width:340px;padding:32px 26px;border-radius:30px;background:#0a0a0a;color:#faf6ee;text-align:center;border:3px solid #eb140c;box-shadow:0 24px 60px rgba(0,0,0,.35)}
        .badge{display:inline-block;padding:6px 13px;border-radius:99px;background:#eb140c;color:#fff;font-size:10px;font-weight:900;letter-spacing:.14em;margin-bottom:14px}
        h1{margin:0 0 8px;font-size:28px;font-weight:900;letter-spacing:-.05em;line-height:1}
        h1 em{font-style:normal;color:#eb140c}
        p{margin:0 0 18px;font-size:12.5px;color:#c9c1b1;line-height:1.5}
        .qr{width:220px;height:220px;margin:0 auto 16px;padding:12px;border-radius:22px;background:#fff}
        .qr svg{width:100%;height:100%;display:block}
        .steps{display:flex;justify-content:center;gap:8px;flex-wrap:wrap;margin-bottom:14px}
        .pill{padding:5px 10px;border-radius:99px;background:#1a1918;border:1px solid rgba(255,255,255,.15);font-size:10.5px;font-weight:800;color:#f3c65f}
        .url{font-size:12px;font-weight:900;color:#eb140c;letter-spacing:.03em}
        @media print{body{background:#fff}.toolbar{display:none}.card{box-shadow:none;-webkit-print-color-adjust:exact;print-color-adjust:exact}}
      </style></head><body>
        <div class="toolbar"><span>🪪 Tarjeta QR de Cochi lista para imprimir o guardar en PDF</span><button type="button" onclick="window.print()">🖨️ Imprimir / Guardar PDF</button></div>
        <article class="card">
          <span class="badge">${esc(qr.badge || 'COCHI · DARK KITCHEN')}</span>
          <h1>EL ANTOJO TIENE <em>NOMBRE.</em></h1>
          <p>Escanea el código QR con tu celular para ver nuestro Menú Digital, escribirnos por WhatsApp o seguirnos en Instagram.</p>
          <div class="qr">${svg}</div>
          <div class="steps"><span class="pill">🍔 Menú Digital</span><span class="pill">💬 WhatsApp</span><span class="pill">📸 Instagram</span></div>
          <div class="url">${esc(targetUrl.replace(/^https?:\/\//, ''))}</div>
        </article>
      </body></html>`;
      openPrintableReport(html, '🪪 Tarjeta QR de Cochi · Guardar PDF / Imprimir', `cochi-tarjeta-qr-${today()}.html`);
    },
    setSalesReportPeriod(el) {
      salesReportPeriod = el.dataset.period || 'hoy';
      render();
    },
    setCustomerExportFilter(el) {
      customerExportFilter = el.dataset.filter || 'all';
      render();
    },
    openNewOrderModal(el) {
      openOrderEditor({
        presetDate: el?.dataset?.defaultDate || el?.dataset?.presetDate || '',
        presetSource: el?.dataset?.presetSource || ''
      });
    },
    editorSetSource(el) {
      if (!editorState || editorState.kind !== 'order') return;
      syncOrderEditorDomToState();
      editorState.source = el.dataset.source || 'mostrador';
      if (editorState.source === 'mostrador' && !editorState.isEdit && Number(editorState.deliveryFeeUSD || 0) === 0 && !editorState.address) {
        editorState.mode = 'pickup';
      }
      renderOrderEditorModal();
    },
    editOrderModal(el) {
      const order = orders.find(o => String(o.id) === String(el.dataset.orderId));
      if (!order) { toast('No se encontró esa comanda para editar.', true); return; }
      openOrderEditor({ order });
    },
    newOrderForCustomer(el) {
      const all = allDatabaseCustomers();
      const targetId = String(el.dataset.customerId || '');
      const targetPhone = String(el.dataset.customerPhone || '').replace(/\D/g, '').slice(-10);
      const cust = all.find(c => (targetId && String(c.id) === targetId) || (targetPhone && String(c.phone || '').replace(/\D/g, '').slice(-10) === targetPhone));
      openOrderEditor({ presetCustomer: cust || null });
    },
    openNewCustomerModal() {
      openCustomerEditor(null);
    },
    editCustomerModal(el) {
      const all = allDatabaseCustomers();
      const targetId = String(el.dataset.customerId || '');
      const targetPhone = String(el.dataset.customerPhone || '').replace(/\D/g, '').slice(-10);
      const cust = all.find(c => (targetId && String(c.id) === targetId) || (targetPhone && String(c.phone || '').replace(/\D/g, '').slice(-10) === targetPhone));
      if (!cust) { toast('No se encontró ese cliente.', true); return; }
      openCustomerEditor(cust);
    },
    switchCustomerToOrderEditor() {
      if (!editorState || editorState.kind !== 'customer') return;
      const modal = $('#editorModal');
      const presetCustomer = {
        name: modal?.querySelector('#edCustName')?.value || editorState.name || '',
        phone: modal?.querySelector('#edCustPhone')?.value || editorState.phone || '',
        email: modal?.querySelector('#edCustEmail')?.value || editorState.email || '',
        sector: modal?.querySelector('#edCustSector')?.value || editorState.sector || '',
        address: modal?.querySelector('#edCustAddress')?.value || editorState.address || '',
        reference: modal?.querySelector('#edCustRef')?.value || editorState.reference || ''
      };
      const presetDate = modal?.querySelector('#edCustDate')?.value || editorState.customDate || today();
      const source = modal?.querySelector('#edCustSource')?.value || editorState.source || 'whatsapp';
      openOrderEditor({ presetDate, presetCustomer });
      if (editorState) {
        editorState.source = source;
        renderOrderEditorModal();
      }
    },
    closeEditorModal() {
      closeEditorModal();
    },
    editorSetDate(el) {
      if (!editorState) return;
      const targetDate = el.dataset.date || today();
      if (editorState.kind === 'order') {
        syncOrderEditorDomToState();
        editorState.customDate = targetDate;
        renderOrderEditorModal();
      } else if (editorState.kind === 'customer') {
        const modal = $('#editorModal');
        if (modal) {
          editorState.name = modal.querySelector('#edCustName')?.value || editorState.name;
          editorState.phone = modal.querySelector('#edCustPhone')?.value || editorState.phone;
          editorState.email = modal.querySelector('#edCustEmail')?.value || editorState.email;
          editorState.source = modal.querySelector('#edCustSource')?.value || editorState.source;
          editorState.sector = modal.querySelector('#edCustSector')?.value || editorState.sector;
          editorState.address = modal.querySelector('#edCustAddress')?.value || editorState.address;
          editorState.reference = modal.querySelector('#edCustRef')?.value || editorState.reference;
          editorState.marketingConsent = Boolean(modal.querySelector('#edCustConsent')?.checked);
        }
        editorState.customDate = targetDate;
        renderCustomerEditorModal();
      }
    },
    editorAddDish() {
      if (!editorState || editorState.kind !== 'order') return;
      syncOrderEditorDomToState();
      const sel = $('#editorDishSelect');
      const prod = (data?.products || []).find(p => p.slug === sel?.value) || data?.products?.[0];
      if (!prod) return;
      editorState.items.push({
        slug: prod.slug,
        brand: isDulceProduct(prod) ? 'dulce' : 'cochi',
        name: prod.name,
        quantity: 1,
        unitPrice: round2(Number(prod.price_usd) || 0),
        optionsText: ''
      });
      renderOrderEditorModal();
    },
    editorAddCustomItem() {
      if (!editorState || editorState.kind !== 'order') return;
      syncOrderEditorDomToState();
      editorState.items.push({
        slug: 'manual',
        brand: tab === 'dulce' ? 'dulce' : 'cochi',
        name: '',
        quantity: 1,
        unitPrice: 5,
        optionsText: ''
      });
      renderOrderEditorModal();
    },
    editorRemoveItem(el) {
      if (!editorState || editorState.kind !== 'order') return;
      syncOrderEditorDomToState();
      const idx = Number(el.dataset.idx);
      if (editorState.items.length <= 1) return;
      editorState.items.splice(idx, 1);
      renderOrderEditorModal();
    },
    editorFeePreset(el) {
      if (!editorState || editorState.kind !== 'order') return;
      syncOrderEditorDomToState();
      editorState.mode = 'delivery';
      editorState.deliveryFeeUSD = Math.max(0, round2(Number(el.dataset.fee) || 0));
      renderOrderEditorModal();
    },
    async saveOrderAndAddAnother() {
      await ACTIONS.saveOrderEditor(null, true);
    },
    async saveOrderEditor(el = null, keepOpenSameDay = false) {
      if (!editorState || editorState.kind !== 'order') return;
      syncOrderEditorDomToState();
      const validItems = editorState.items
        .map(it => {
          const qty = Math.max(1, Math.round(Number(it.quantity) || 1));
          const uPrice = Math.max(0, round2(Number(it.unitPrice) || 0));
          const noteText = String(it.optionsText || '').trim();
          const itemBrand = (it.brand === 'dulce' || (!it.brand && isDulceItem(it))) ? 'dulce' : 'cochi';
          return {
            slug: it.slug || 'manual',
            brand: itemBrand,
            name: String(it.name || '').trim(),
            quantity: qty,
            unitPrice: uPrice,
            lineTotal: round2(qty * uPrice),
            note: noteText,
            optionsText: noteText,
            options: []
          };
        })
        .filter(it => it.name);
      if (!validItems.length) {
        throw new Error('Agrega al menos un plato o producto al pedido.');
      }
      const defaultName = editorState.source === 'mostrador' ? 'Cliente Mostrador' : editorState.source === 'llamada' ? 'Cliente Llamada' : 'Cliente WhatsApp';
      const cleanName = String(editorState.name || '').trim() || defaultName;
      const cleanPhone = String(editorState.phone || '').trim() || 'Sin teléfono';
      const currentRate = Number(data?.settings?.usdToVes) || null;
      const currentRateDate = data?.settings?.exchangeRateDate || '';
      const payload = {
        fullEdit: true,
        source: editorState.source,
        customDate: editorState.customDate || today(),
        customTime: editorState.customTime || '19:30',
        status: editorState.status || 'ready',
        name: cleanName,
        phone: cleanPhone,
        email: String(editorState.email || '').trim(),
        mode: editorState.mode,
        deliveryFeeUSD: editorState.mode === 'pickup' ? 0 : Math.max(0, round2(Number(editorState.deliveryFeeUSD) || 0)),
        deliveryPartner: editorState.mode === 'pickup' ? '' : (editorState.deliveryPartner || 'Servicio de delivery externo'),
        sector: String(editorState.sector || '').trim(),
        address: String(editorState.address || '').trim(),
        reference: String(editorState.reference || '').trim(),
        discount: Math.max(0, round2(Number(editorState.discount) || 0)),
        couponCode: editorState.couponCode || '',
        notes: String(editorState.notes || '').trim(),
        marketingConsent: Boolean(editorState.marketingConsent),
        rateUsdToVes: currentRate,
        rateDate: currentRateDate,
        items: validItems
      };

      const buildFallbackOrder = () => {
        const dStr = /^\d{4}-\d{2}-\d{2}$/.test(payload.customDate) ? payload.customDate : today();
        const tStr = /^([01]\d|2[0-3]):[0-5]\d$/.test(payload.customTime) ? payload.customTime : '19:30';
        const iso = new Date(`${dStr}T${tStr}:00-04:00`).toISOString();
        const mmdd = dStr.slice(5).replace('-', '');
        const id = editorState.isEdit && editorState.id ? editorState.id : `CH-${mmdd}-${Math.floor(1000 + Math.random() * 9000)}`;
        const productsTotal = round2(validItems.reduce((s, x) => s + x.lineTotal, 0));
        const total = round2(Math.max(0, productsTotal - payload.discount));
        const deliveryFeeUSD = payload.mode === 'pickup' ? 0 : payload.deliveryFeeUSD;
        return {
          id,
          createdAt: iso,
          updatedAt: new Date().toISOString(),
          confirmedAt: new Date().toISOString(),
          status: payload.status,
          source: payload.source,
          name: payload.name,
          phone: payload.phone,
          email: payload.email,
          address: payload.address,
          sector: payload.sector,
          reference: payload.reference,
          mode: payload.mode,
          deliveryPartner: payload.deliveryPartner,
          notes: payload.notes,
          marketingConsent: payload.marketingConsent,
          marketingChannel: 'whatsapp',
          items: validItems,
          productsTotal,
          discount: payload.discount,
          couponCode: payload.couponCode,
          total,
          deliveryFeeUSD,
          finalTotalUSD: round2(total + deliveryFeeUSD),
          rateUsdToVes: currentRate,
          rateDate: currentRateDate
        };
      };

      let savedOrder = null;
      try {
        const result = editorState.isEdit
          ? await api(`orders/${encodeURIComponent(editorState.id)}`, { method: 'PUT', body: JSON.stringify(payload) })
          : await api('orders', { method: 'POST', body: JSON.stringify(payload) });
        savedOrder = result.order;
      } catch (err) {
        if (err.status === 401) throw err;
        savedOrder = buildFallbackOrder();
      }

      saveOrderLocally(savedOrder);
      if (editorState.isEdit) {
        orders = orders.map(o => String(o.id) === String(savedOrder.id) ? savedOrder : o);
      } else {
        orders = [savedOrder, ...orders.filter(o => String(o.id) !== String(savedOrder.id))];
      }
      orders = mergeOrdersWithLocal(orders);
      if (!knownOrderIds) knownOrderIds = new Set(orders.map(o => String(o.id)));
      else knownOrderIds.add(String(savedOrder.id));
      selectedOrderId = savedOrder.id;

      const serverCustomers = (await api('customers').catch(() => ({ customers }))).customers || customers;
      customers = mergeCustomersWithLocal(serverCustomers);
      const wasEdit = editorState.isEdit;
      const keepDate = payload.customDate;
      const keepSource = payload.source;
      const onlyDulceSaved = validItems.every(it => it.brand === 'dulce');
      const savedDay = caracasDayString(savedOrder.createdAt);
      ordersToday = false;
      if (orderFilter !== 'todas' && stageOf(savedOrder) !== orderFilter) {
        orderFilter = 'todas';
      }
      if (savedDay === yesterday()) {
        if (comandasDatePeriod !== 'todas') comandasDatePeriod = 'ayer';
        salesReportPeriod = 'ayer';
        if (customerExportFilter !== 'all') customerExportFilter = 'yesterday';
      } else if (savedDay === today()) {
        if (comandasDatePeriod === 'ayer' || comandasDatePeriod === 'fecha') comandasDatePeriod = 'hoy';
        if (salesReportPeriod === 'ayer' || salesReportPeriod === 'fecha') salesReportPeriod = 'hoy';
        if (customerExportFilter === 'yesterday' || customerExportFilter === 'custom_date') customerExportFilter = 'today';
      } else if (savedDay) {
        comandasCustomDate = savedDay;
        comandasDatePeriod = 'fecha';
        salesCustomDate = savedDay;
        salesReportPeriod = 'fecha';
        customerCustomDate = savedDay;
        customerExportFilter = 'custom_date';
      }
      if (keepOpenSameDay && !wasEdit) {
        updateTitle();
        render();
        openOrderEditor({ presetDate: keepDate, presetSource: keepSource, presetBrand: onlyDulceSaved ? 'dulce' : '' });
        toast(`✓ Orden ${savedOrder.id} guardada en ${formatYmdWithDay(savedDay)}. Anota la siguiente de ese mismo día.`);
        return;
      }
      closeEditorModal();
      updateTitle();
      render();
      toast(wasEdit
        ? `✓ Comanda ${savedOrder.id} (${formatYmdWithDay(savedDay)}) actualizada.`
        : `✓ Orden ${savedOrder.id} registrada en ${formatYmdWithDay(savedDay)}. Ya está lista para ver o exportar.`);
    },
    async deleteOrderFromEditor() {
      if (!editorState || editorState.kind !== 'order' || !editorState.isEdit) return;
      if (!confirm(`¿Seguro que deseas eliminar la comanda ${editorState.id}? Esta acción no se puede deshacer.`)) return;
      const id = editorState.id;
      await api(`orders/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ deleteOrder: true }) }).catch(err => { if (err.status === 401) throw err; });
      removeOrderLocally(id);
      orders = orders.filter(o => String(o.id) !== String(id));
      customers = mergeCustomersWithLocal((await api('customers').catch(() => ({ customers }))).customers || customers);
      closeEditorModal();
      updateTitle();
      render();
      toast(`Comanda ${id} eliminada.`);
    },
    async saveCustomerEditor() {
      if (!editorState || editorState.kind !== 'customer') return;
      const modal = $('#editorModal');
      if (!modal) return;
      const payload = {
        fullEdit: true,
        name: (modal.querySelector('#edCustName')?.value || '').trim(),
        phone: (modal.querySelector('#edCustPhone')?.value || '').trim() || 'Sin teléfono',
        email: (modal.querySelector('#edCustEmail')?.value || '').trim(),
        source: modal.querySelector('#edCustSource')?.value || 'whatsapp',
        customDate: modal.querySelector('#edCustDate')?.value || today(),
        sector: (modal.querySelector('#edCustSector')?.value || '').trim(),
        address: (modal.querySelector('#edCustAddress')?.value || '').trim(),
        reference: (modal.querySelector('#edCustRef')?.value || '').trim(),
        marketingConsent: Boolean(modal.querySelector('#edCustConsent')?.checked)
      };
      if (!payload.name) { modal.querySelector('#edCustName')?.focus(); throw new Error('Escribe el nombre y apellido del cliente.'); }
      let savedCust = null;
      try {
        const res = editorState.isEdit
          ? await api(`customers/${encodeURIComponent(editorState.id)}`, { method: 'PUT', body: JSON.stringify(payload) })
          : await api('customers', { method: 'POST', body: JSON.stringify(payload) });
        savedCust = res.customer;
      } catch (err) {
        if (err.status === 401) throw err;
        savedCust = {
          id: editorState.isEdit && editorState.id ? editorState.id : `cust-${Math.random().toString(36).slice(2, 10)}`,
          ...payload,
          updatedAt: new Date(`${payload.customDate}T12:00:00-04:00`).toISOString(),
          orders: []
        };
      }
      saveCustomerLocally(savedCust);
      const [custRes, ordRes] = await Promise.all([api('customers').catch(() => ({ customers })), api('orders').catch(() => ({ orders }))]);
      customers = mergeCustomersWithLocal(custRes.customers || customers);
      orders = mergeOrdersWithLocal(ordRes.orders || orders);
      const wasEdit = editorState.isEdit;
      closeEditorModal();
      render();
      toast(wasEdit ? '✓ Datos del cliente actualizados.' : '✓ Cliente agregado a la base de datos.');
    },
    async exportSalesCsv() {
      await ensureDataLoadedForExport();
      const range = salesReportRange(salesReportPeriod);
      const list = salesReportOrders();
      if (!list.length) { toast('No hay ventas en este período para exportar.', true); return; }
      const periodSlug = salesReportPeriod === 'ayer' ? `ayer-${yesterday()}` : (salesReportPeriod === 'fecha' ? salesCustomDate : `${salesReportPeriod}-${today()}`);
      downloadCsv(`cochi-ventas-${periodSlug}.csv`, buildOrdersCsvRows(list));
      toast(`Reporte CSV descargado (${list.length} ventas · ${range.label}).`);
    },
    async exportSalesExcel() {
      await ensureDataLoadedForExport();
      const range = salesReportRange(salesReportPeriod);
      const list = salesReportOrders();
      if (!list.length) { toast('No hay ventas en este período para exportar a Excel.', true); return; }
      const periodSlug = salesReportPeriod === 'ayer' ? `ayer-${yesterday()}` : (salesReportPeriod === 'fecha' ? salesCustomDate : `${salesReportPeriod}-${today()}`);
      downloadExcelHtml(`cochi-reporte-ventas-${periodSlug}.xls`, buildOrdersExcelHtml(list, range.label));
      toast(`Reporte Excel descargado (${list.length} ventas · ${range.label}).`);
    },
    async exportSalesPdf() {
      await ensureDataLoadedForExport();
      const range = salesReportRange(salesReportPeriod);
      const list = salesReportOrders();
      if (!list.length) { toast('No hay ventas en este período para exportar a PDF.', true); return; }
      const periodSlug = salesReportPeriod === 'ayer' ? `ayer-${yesterday()}` : (salesReportPeriod === 'fecha' ? salesCustomDate : `${salesReportPeriod}-${today()}`);
      openPrintableReport(buildOrdersPdfHtml(list, range.label), `📄 Reporte de Ventas · ${range.label}`, `cochi-reporte-ventas-${periodSlug}.html`);
    }
  };
  const AFTER = {
    bs() { document.querySelectorAll('[data-bs]').forEach(n => { n.textContent = `Bs. ${bs(data.products[n.dataset.bs].price_usd)}`; }); const p = $('#ratePreview'); const s = data.products.find(x => x.slug === 'shawarma-cesar') || data.products[0]; if (p && s) p.textContent = `${s.name}: $${money(s.price_usd)} = Bs. ${bs(s.price_usd)}`; },
    rerender() { render(); }
  };
  const CHANGES = {
    flyerLink(el) { const f = data.flyers[el.dataset.i]; f.link = el.value === '__url' ? 'https://' : el.value; if (!el.value) f.linkLabel = ''; markDirty(); render(); },
    ruleCat(el) { const rule = data.upsells[el.dataset.i]; const set = new Set(rule.when_categories); el.checked ? set.add(el.value) : set.delete(el.value); rule.when_categories = [...set]; markDirty(); },
    ruleDay(el) { const rule = data.upsells[el.dataset.i]; const set = new Set(rule.days || []); el.checked ? set.add(Number(el.value)) : set.delete(Number(el.value)); rule.days = [...set].sort(); markDirty(); },
    prodDay(el) { const p = data.products[el.dataset.i]; const set = new Set(p.availability_days || []); el.checked ? set.add(Number(el.value)) : set.delete(Number(el.value)); p.availability_days = [...set].sort(); markDirty(); },
    prodBrand(el) { const p = data.products[el.dataset.i]; if (!p) return; p.brand = el.checked ? 'dulce' : 'cochi'; markDirty(); $('#plist').innerHTML = productList(); },
    groupType(el) { const g = data.products[el.dataset.i].options[el.dataset.g]; g.type = el.value === 'multiple' ? 'multiple' : 'single'; g.max = g.type === 'single' ? 1 : Math.max(2, Number(g.max) || 3); g.min = g.required ? 1 : 0; markDirty(); $('#plist').innerHTML = productList(); },
    groupReq(el) { const g = data.products[el.dataset.i].options[el.dataset.g]; g.required = el.checked; g.min = el.checked ? 1 : 0; markDirty(); },
    dailyDealSlug(el) {
      const dd = data.settings.dailyDiscount ||= { enabled: true, badge: '🔥 DESCUENTO POR EL DÍA DE HOY · % BF', title: 'Descuento por el día de hoy', subtitle: '', percent: 15, slugs: [] };
      const set = new Set(Array.isArray(dd.slugs) ? dd.slugs : []);
      if (el.checked) set.add(el.value); else set.delete(el.value);
      dd.slugs = [...set];
      markDirty(); render();
    },
    happyHourSlug(el) {
      const hh = data.settings.happyHour ||= { enabled: true, badge: '🍹 HAPPY HOUR COCHI · DESCUENTO POR HORA', title: 'Happy Hour en Cochi', subtitle: '', percent: 20, from: '17:00', to: '23:30', days: [4, 5, 6, 0], showTeaser: true, slugs: [] };
      const set = new Set(Array.isArray(hh.slugs) ? hh.slugs : []);
      if (el.checked) set.add(el.value); else set.delete(el.value);
      hh.slugs = [...set];
      markDirty(); render();
    },
    happyHourDay(el) {
      const hh = data.settings.happyHour ||= { enabled: true, badge: '🍹 HAPPY HOUR COCHI · DESCUENTO POR HORA', title: 'Happy Hour en Cochi', subtitle: '', percent: 20, from: '17:00', to: '23:30', days: [4, 5, 6, 0], showTeaser: true, slugs: [] };
      const set = new Set(Array.isArray(hh.days) ? hh.days : []);
      if (el.checked) set.add(Number(el.value)); else set.delete(Number(el.value));
      hh.days = [...set].sort();
      markDirty(); render();
    }
  };

  document.addEventListener('click', async event => {
    const tabButton = event.target.closest('[data-tab]');
    if (tabButton) { switchTab(tabButton.dataset.tab); return; }
    const el = event.target.closest('[data-act]'); if (!el) return;
    try { await ACTIONS[el.dataset.act]?.(el); } catch (error) { if (error.status === 401) showLogin('Tu sesión venció. Entra de nuevo.'); else toast(error.message, true); }
  });
  document.addEventListener('input', event => {
    if (editorState && editorState.kind === 'order' && event.target.closest('#editorModal')) {
      refreshOrderEditorTotals();
      return;
    }
    if (event.target.matches('[data-order-fee]')) { syncFee(event.target); return; }
    if (event.target.id === 'q') { query = event.target.value; $('#plist').innerHTML = productList(); return; }
    if (event.target.id === 'stockSearch') { stockQuery = event.target.value; const pos = event.target.selectionStart; render(); const input = $('#stockSearch'); input?.focus(); input?.setSelectionRange(pos, pos); return; }
    if (event.target.id === 'orderSearch') { orderQuery = event.target.value; const pos = event.target.selectionStart; render(); const input = $('#orderSearch'); input.focus(); input.setSelectionRange(pos, pos); return; }
    if (event.target.id === 'customerSearch') { customerQuery = event.target.value; const pos = event.target.selectionStart; render(); const input = $('#customerSearch'); input.focus(); input.setSelectionRange(pos, pos); return; }
    if (event.target.id === 'qrCustomUrlInput') {
      qrCustomUrl = event.target.value;
      const box = $('#adminQrSvgBox');
      if (box && window.CochiQR) {
        try { box.innerHTML = window.CochiQR.toSvg(qrCustomUrl.trim() || 'https://cochi.vercel.app/qr', { fg: '#181614', bg: '#ffffff', margin: 3 }); }
        catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
      }
      return;
    }
    if (event.target.id === 'campaignText') { campaignText = event.target.value; campaignLinksReady = false; return; }
    const picker = event.target.closest('[data-theme-color-picker]');
    if (picker) {
      const key = picker.dataset.themeColorPicker, preset = picker.dataset.themePreset, value = picker.value.toUpperCase();
      const hexInput = document.querySelector(`[data-theme-color-hex="${key}"][data-theme-preset="${preset}"]`);
      if (hexInput) { hexInput.value = value; hexInput.dataset.lastValid = value; }
      setPath(`settings.theme.customColors.${preset}.${key}`, value); markDirty(); return;
    }
    const hexInput = event.target.closest('[data-theme-color-hex]');
    if (hexInput) {
      const value = hexInput.value.trim();
      if (/^#[0-9a-fA-F]{6}$/.test(value)) {
        const normalized = value.toUpperCase();
        hexInput.dataset.lastValid = normalized;
        hexInput.value = normalized;
        const pickerInput = document.querySelector(`[data-theme-color-picker="${hexInput.dataset.themeColorHex}"][data-theme-preset="${hexInput.dataset.themePreset}"]`);
        if (pickerInput) pickerInput.value = normalized;
        setPath(`settings.theme.customColors.${hexInput.dataset.themePreset}.${hexInput.dataset.themeColorHex}`, normalized); markDirty();
      }
      return;
    }
    const el = event.target.closest('[data-b]'); if (!el) return;
    const kind = el.dataset.t; let value;
    if (el.type === 'checkbox') value = el.checked;
    else if (kind === 'n') value = el.value === '' ? 0 : Number(el.value);
    else if (kind === 'nullable') value = el.value === '' ? null : Number(el.value);
    else value = el.value;
    setPath(el.dataset.b, value); markDirty();
    if (el.dataset.after && (el.tagName !== 'INPUT' || el.type === 'checkbox' || el.dataset.after === 'bs')) AFTER[el.dataset.after]();
  });
  document.addEventListener('change', event => {
    if (editorState && editorState.kind === 'order' && event.target.closest('#editorModal')) {
      if (event.target.id === 'edOrdMode' || event.target.id === 'edOrdSource' || event.target.id === 'edOrdDate') {
        syncOrderEditorDomToState();
        renderOrderEditorModal();
      } else {
        if (event.target.matches('[data-ed-item="dulce"]')) {
          event.target.closest('[data-ed-item-row]')?.classList.toggle('editor-item-row--dulce', event.target.checked);
        }
        refreshOrderEditorTotals();
      }
      return;
    }
    if (event.target.matches('[data-customer-select]')) {
      const id = String(event.target.dataset.customerSelect);
      if (event.target.checked) selectedCustomerIds.add(id); else selectedCustomerIds.delete(id);
      campaignLinksReady = false; render(); return;
    }
    if (event.target.id === 'statsPeriod') { statsPeriod = event.target.value; render(); return; }
    if (event.target.id === 'salesReportStatusSelect') { salesReportStatus = event.target.value; render(); return; }
    if (event.target.id === 'comandasCustomDateInput') { comandasCustomDate = event.target.value || yesterday(); comandasDatePeriod = 'fecha'; ordersToday = false; render(); return; }
    if (event.target.id === 'salesCustomDateInput') { salesCustomDate = event.target.value || yesterday(); salesReportPeriod = 'fecha'; render(); return; }
    if (event.target.id === 'customerCustomDateInput') { customerCustomDate = event.target.value || yesterday(); customerExportFilter = 'custom_date'; render(); return; }
    if (event.target.id === 'ordersToday') { ordersToday = event.target.checked; if (ordersToday) comandasDatePeriod = 'todas'; render(); return; }
    if (event.target.id === 'customerSort') { customerSort = event.target.value; render(); return; }
    if (event.target.id === 'customerExportFilter') { customerExportFilter = event.target.value; render(); return; }
    const el = event.target.closest('[data-act-change]'); if (el) CHANGES[el.dataset.actChange](el);
    const hexInput = event.target.closest('[data-theme-color-hex]');
    if (hexInput && !/^#[0-9a-fA-F]{6}$/.test(hexInput.value.trim())) {
      hexInput.value = hexInput.dataset.lastValid || '#000000';
      toast('Código HEX inválido. Usa el formato #RRGGBB.', true);
      return;
    }
    const after = event.target.closest('[data-after="rerender"]'); if (after) render();
  });
  window.addEventListener('beforeunload', event => { if (dirty) { event.preventDefault(); event.returnValue = ''; } });
  // Atajo: Ctrl + S (o Cmd + S en Mac) guarda los cambios.
  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && data && !$('#app').hidden) { event.preventDefault(); if (dirty && storage !== 'none') save(); }
  });
  // Al volver a la pestaña del navegador, se revisa si llegaron pedidos.
  document.addEventListener('visibilitychange', () => { if (!document.hidden && data) pollOrders(); });
  // Vista previa, reporte PDF y modal de edición: Esc los cierra, tocar el fondo oscuro también.
  document.addEventListener('click', event => {
    if (preview && event.target.id === 'receiptModal') closePreview();
    if (editorState && event.target.id === 'editorModal') closeEditorModal();
    if (event.target.id === 'reportModal') closeReportModal();
  });
  document.addEventListener('keydown', event => {
    if ($('#reportModal') && !$('#reportModal').hidden && event.key === 'Escape') { event.preventDefault(); closeReportModal(); return; }
    if (editorState && event.key === 'Escape') { event.preventDefault(); closeEditorModal(); return; }
    if (!preview) return;
    if (event.key === 'Escape') { event.preventDefault(); closePreview(); return; }
    if (event.key !== 'Tab') return;
    const nodes = [...$('#receiptModal').querySelectorAll('button:not([disabled]),a[href],input,select,textarea')].filter(n => n.offsetParent !== null);
    if (!nodes.length) return;
    const first = nodes[0], last = nodes[nodes.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });

  async function save() {
    const button = $('#saveBtn');
    // Revisa que los grupos de opciones estén completos antes de publicar.
    for (const p of data.products) {
      for (const g of (p.options || [])) {
        if (!String(g.name || '').trim() || !(g.choices || []).length || g.choices.some(c => !String(c.label || '').trim())) {
          toast(`Completa el nombre del grupo y de cada opción en "${p.name}" (o elimina las que estén vacías).`, true);
          tab = 'productos'; openSlug = p.slug; render(); return;
        }
      }
    }
    button.disabled = true; button.textContent = 'Guardando...';
    try {
      data.upsells.forEach(u => { u.price_usd = Number(u.price_usd) || 0; });
      const { cp, ...content } = data;
      await api('content', { method: 'PUT', body: JSON.stringify({ content }) });
      try {
        await api('coupons', { method: 'PUT', body: JSON.stringify({ coupons: cp }) });
        data.cp = (await api('coupons')).coupons;
      } catch (couponError) {
        throw new Error(`El contenido principal se guardó, pero los cupones no: ${couponError.message}`);
      }
      fromDefaults = false; markDirty(false); render(); toast('Guardado. El sitio ya muestra los cambios.');
    } catch (error) { if (error.status === 401) showLogin('Tu sesión venció. Entra de nuevo.'); else toast(error.message, true); markDirty(true); }
    finally { button.textContent = 'Guardar cambios'; button.disabled = !dirty || storage === 'none'; }
  }

  /* ---------- Inicio y sesión ---------- */
  function showLogin(message = '') {
    closePreview();
    closeEditorModal();
    closeReportModal();
    $('#app').hidden = true; $('#login').hidden = false;
    const node = $('#loginMsg'); node.hidden = !message; node.textContent = message;
  }
  async function loadData() {
    const { content, storage: mode } = await api('content');
    storage = mode; fromDefaults = !content;
    if (content) data = content;
    else {
      const [settings, products, extras] = await Promise.all(['settings', 'products', 'extras'].map(n => fetch(`/data/${n}.json`, { cache: 'no-store' }).then(r => r.json())));
      data = { settings, products, ...extras };
    }
    ['products', 'flyers', 'testimonials', 'upsells', 'announcements'].forEach(k => { if (!Array.isArray(data[k])) data[k] = []; });
    const base = [0, 1, 2, 3, 4, 5, 6].map(day => ({ day, open: [5, 6, 0].includes(day), from: '00:00', to: '23:59' }));
    data.settings.schedule = base.map(b => ({ ...b, ...((data.settings.schedule || []).find(x => x.day === b.day) || {}) }));
    data.settings.ordersPaused = Boolean(data.settings.ordersPaused);
    const validThemes = THEME_PRESETS.map(item => item.id);
    const savedTheme = data.settings.theme || {};
    data.settings.theme = { preset: validThemes.includes(savedTheme.preset) ? savedTheme.preset : 'original', logoHeader: savedTheme.logoHeader || '', logoFooter: savedTheme.logoFooter || '', isotipo: savedTheme.isotipo || '', customColors: savedTheme.customColors && typeof savedTheme.customColors === 'object' && !Array.isArray(savedTheme.customColors) ? savedTheme.customColors : {} };
    data.settings.theme.customColors[data.settings.theme.preset] ||= {};
    const [cpRes, ordRes, custRes] = await Promise.all([
      api('coupons').then(r => r.coupons).catch(() => ({ enabled: false, coupons: [] })),
      storage !== 'none' ? api('orders').catch(() => ({ orders: [] })) : Promise.resolve({ orders: [] }),
      storage !== 'none' ? api('customers').catch(() => ({ customers: [] })) : Promise.resolve({ customers: [] })
    ]);
    data.cp = cpRes;
    orders = mergeOrdersWithLocal(ordRes.orders || []);
    customers = mergeCustomersWithLocal(custRes.customers || []);
    knownOrderIds = new Set(orders.map(o => String(o.id)));
    updateTitle();
    // La lista del panel sigue el mismo orden que ve el cliente en el menú.
    data.products = data.products.map((p, index) => ({ p, index })).sort((a, b) => (Number(a.p.sort_order ?? 999) - Number(b.p.sort_order ?? 999)) || a.index - b.index).map(x => x.p);
    $('#login').hidden = true; $('#app').hidden = false; markDirty(false);
    switchTab(tab);
  }
  $('#loginForm').addEventListener('submit', async event => {
    event.preventDefault(); const button = $('#loginBtn'); button.disabled = true; button.textContent = 'Entrando...';
    try { await api('login', { method: 'POST', body: JSON.stringify({ email: $('#loginEmail').value, password: $('#loginPass').value }) }); $('#loginPass').value = ''; await loadData(); }
    catch (error) { showLogin(error.message); }
    finally { button.disabled = false; button.textContent = 'Entrar'; }
  });
  (async () => {
    try {
      const session = await api('session');
      if (!session.configured) return showLogin('El panel aún no está configurado: faltan ADMIN_EMAIL, ADMIN_PASSWORD y SESSION_SECRET (mira el README).');
      if (session.authenticated) await loadData(); else showLogin();
    } catch (error) { showLogin(error?.status ? error.message : 'No se pudo conectar con el servidor.'); }
  })();
})();

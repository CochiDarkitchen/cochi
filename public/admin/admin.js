(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // Ordenadas por uso diario: lo que el equipo toca cada día va primero.
  const TABS = [['inicio', 'Inicio'], ['comandas', 'Comandas'], ['productos', 'Productos'], ['tasa', 'Tasa y datos'], ['horario', 'Horario'], ['ofertas', 'Ofertas y avisos'], ['qr', 'QR y enlaces'], ['cupones', 'Cupones'], ['flyers', 'Flyers'], ['clientes', 'Clientes'], ['estadisticas', 'Estadísticas'], ['comentarios', 'Comentarios'], ['temas', 'Temas']];
  /* ---------- Estados de la comanda ---------- */
  const ACTIVE_STATUSES = ['confirmed', 'preparing', 'ready', 'delivered'];
  const hasTotal = o => o.finalTotalUSD !== null && o.finalTotalUSD !== undefined;
  const isConfirmed = o => ACTIVE_STATUSES.includes(o.status) && hasTotal(o);
  const isCancelled = o => o.status === 'cancelled';
  const isPending = o => !isConfirmed(o) && !isCancelled(o);
  const stageOf = o => (isCancelled(o) ? 'cancelled' : isPending(o) ? 'pending' : o.status);
  const STAGE_LABEL = { pending: 'Pendiente', confirmed: 'Confirmada', preparing: 'En preparación', ready: '¡Orden lista!', delivered: 'Entregada', cancelled: 'Cancelada' };
  const stageLabel = o => (stageOf(o) === 'ready' ? (o.mode === 'pickup' ? '¡Lista para retirar!' : '¡Orden lista · En camino!') : STAGE_LABEL[stageOf(o)]);
  const STAGE_CHIP = { pending: 'soon', confirmed: 'on', preparing: 'prep', ready: 'on', delivered: 'done', cancelled: 'off' };
  const NEXT_STAGE = { confirmed: 'preparing', preparing: 'ready', ready: 'delivered' };
  const nextLabel = (o, stage) => (stage === 'preparing' ? 'Pasar a: en preparación' : stage === 'ready' ? '✅ ¡Marcar orden lista!' : 'Marcar como entregada');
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
  let knownOrderIds = null, pollTimer = null, orderFilter = 'activas', orderQuery = '', ordersToday = false, productFilter = 'todos', productCatFilter = 'todas', stockQuery = '', compactOrders = false, selectedOrderId = null, customerSort = 'recientes';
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
  const userIsBusy = () => Boolean(preview) || (document.activeElement && $('#panel')?.contains(document.activeElement) && document.activeElement.matches('input,textarea,select'));
  async function pollOrders() {
    if (!['inicio', 'comandas'].includes(tab) || storage === 'none') return;
    try {
      const fresh = (await api('orders')).orders || [];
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
    const blob = new Blob(['﻿' + rows.map(row => row.map(cell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = filename; document.body.appendChild(link); link.click();
    setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 500);
  }
  const csvNumber = n => (Number(n) || 0).toFixed(2).replace('.', ',');
  let customerExportFilter = 'all', salesReportPeriod = 'hoy', salesReportStatus = 'validas';
  function caracasDayString(value) {
    if (!value) return '';
    try { return new Date(value).toLocaleDateString('en-CA', { timeZone: 'America/Caracas' }); } catch { return ''; }
  }
  function salesReportRange(period = salesReportPeriod) {
    const t = today();
    const now = new Date();
    const wk = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Caracas', weekday: 'short' }).format(now);
    const dayIdx = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(wk);
    // Viernes a Domingo del fin de semana activo (o el último fin de semana si hoy es lunes a jueves)
    const friOffset = dayIdx === 5 ? 0 : dayIdx === 6 ? -1 : dayIdx === 0 ? -2 : -(dayIdx + 2);
    const shiftDate = offset => new Date(now.getTime() + offset * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Caracas' });
    const friDate = shiftDate(friOffset);
    const sunDate = shiftDate(dayIdx >= 1 && dayIdx <= 4 ? (7 - dayIdx) : (friOffset + 2));
    const monthPrefix = t.slice(0, 7);
    const monthName = new Intl.DateTimeFormat('es-VE', { timeZone: 'America/Caracas', month: 'long', year: 'numeric' }).format(now);
    if (period === 'hoy') return { id: 'hoy', label: `Ventas del día de hoy (${t})`, match: o => caracasDayString(o.createdAt) === t };
    if (period === 'finde') return { id: 'finde', label: `Ventas de este fin de semana (${friDate} al ${sunDate})`, match: o => { const d = caracasDayString(o.createdAt); return d >= friDate && d <= sunDate; } };
    if (period === 'mes') return { id: 'mes', label: `Ventas de este mes (${monthName})`, match: o => caracasDayString(o.createdAt).startsWith(monthPrefix) };
    if (period === '7dias') return { id: '7dias', label: 'Ventas de los últimos 7 días', match: o => o.createdAt && (Date.now() - new Date(o.createdAt).getTime() <= 7 * 86400000) };
    return { id: 'todo', label: 'Todo el historial de ventas', match: () => true };
  }
  function salesReportOrders() {
    const range = salesReportRange(salesReportPeriod);
    return orders.filter(o => {
      if (!o || !range.match(o)) return false;
      if (salesReportStatus === 'confirmadas') return isConfirmed(o);
      if (salesReportStatus === 'validas') return !isCancelled(o);
      return true;
    });
  }
  function formatOrderDishes(order, separator = ' · ') {
    return (order.items || []).map(it => {
      const opts = (it.options || []).map(o => `${o.groupName}: ${o.choiceLabel}${Number(o.quantity) > 1 ? ` x${o.quantity}` : ''}`).join(', ');
      const note = it.note ? ` [Nota: ${it.note}]` : '';
      const lineAmt = moneyText(it.lineTotal ?? (Number(it.unitPrice || 0) * Number(it.quantity || 1)));
      return `${it.quantity}x ${it.name}${opts ? ` (${opts})` : ''}${note} (${lineAmt})`;
    }).join(separator);
  }
  function orderModalityLabel(order) {
    const base = order.mode === 'pickup' ? 'Para llevar / Retiro en local' : 'Delivery a domicilio';
    const res = order.isReservation && order.reservationDay ? ` · Reserva: ${order.reservationDay}${order.reservationTime ? ` ${order.reservationTime}` : ''}` : '';
    return base + res;
  }
  function orderFulfillmentLabel(order) {
    const st = stageOf(order);
    if (st === 'delivered') return order.mode === 'pickup' ? '✓ Retirado por el cliente' : '✓ Entregado en destino';
    if (st === 'ready') return order.mode === 'pickup' ? '¡Listo para retirar!' : '¡Orden lista · En camino!';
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
      if (!o || !o.phone) return;
      const key = norm(o.phone);
      if (!key) return;
      let entry = byPhone.get(key);
      if (!entry) {
        entry = {
          id: `ord-${key}`, name: o.name || 'Cliente', phone: o.phone, email: o.email || '',
          address: o.address || '', sector: o.sector || '', reference: o.reference || '',
          marketingConsent: Boolean(o.marketingConsent), marketingChannel: o.marketingChannel || 'whatsapp',
          marketingConsentAt: o.marketingConsent ? o.createdAt : null, orders: []
        };
        byPhone.set(key, entry);
      } else {
        if (!entry.name && o.name) entry.name = o.name;
        if (!entry.email && o.email) entry.email = o.email;
        if (!entry.address && o.address) entry.address = o.address;
        if (!entry.sector && o.sector) entry.sector = o.sector;
        if (!entry.reference && o.reference) entry.reference = o.reference;
      }
      if (o.id && !entry.orders.some(x => String(x.id) === String(o.id))) {
        entry.orders.push(o);
      }
    });
    byPhone.forEach(entry => {
      entry.orders.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    });
    return [...byPhone.values()];
  }
  function filteredExportCustomers() {
    const all = allDatabaseCustomers();
    const q = customerQuery.trim().toLowerCase();
    const spent = c => (Array.isArray(c.orders) ? c.orders : []).filter(o => !isCancelled(o)).reduce((sum, o) => sum + (Number(o.finalTotalUSD ?? o.total) || 0), 0);
    const lastAt = c => String((Array.isArray(c.orders) && c.orders[0]?.createdAt) || '');
    const sorters = { recientes: (a, b) => lastAt(b).localeCompare(lastAt(a)), pedidos: (a, b) => (b.orders?.length || 0) - (a.orders?.length || 0), gasto: (a, b) => spent(b) - spent(a), nombre: (a, b) => String(a.name).localeCompare(String(b.name), 'es') };
    return all.filter(c => {
      if (customerExportFilter === 'whatsapp') return Boolean(c.marketingConsent && c.marketingChannel !== 'email');
      if (customerExportFilter === 'frequent') return (c.orders || []).filter(o => !isCancelled(o)).length >= 2;
      if (customerExportFilter === 'search' && q) return `${c.name} ${c.phone} ${c.email || ''} ${c.sector || ''}`.toLowerCase().includes(q);
      return true;
    }).sort(sorters[customerSort] || sorters.recientes);
  }
  const THEME_PRESETS = [
    { id: 'original', name: 'Cochi original', note: 'Rojo intenso y crema', colors: ['#eb140c', '#e6e0bf', '#211e1a'], palette: { primary:'#eb140c',primaryDark:'#c90f09',cream:'#e6e0bf',background:'#f5f0dc',surface:'#fbf7e9',text:'#211e1a',mutedText:'#60594e',border:'#211e1a',dulcePink:'#f1d6df',dulcePinkLight:'#faeaf0',dulceChocolate:'#4b2928',green:'#1f6644',white:'#fffdf7',redInk:'#bd0d07',announcementBg:'#eb140c',announcementText:'#fffdf7',announcementDot:'#e6e0bf',headerStripeStart:'#eb140c',headerStripeEnd:'#eb140c',featureGradientStart:'#b80f09',featureGradientEnd:'#ed261c' } },
    { id: 'black-friday', name: 'Black Friday (% BF)', note: 'Negro carbón, rojo fuego y dorado', colors: ['#0a0a0a', '#eb140c', '#f3c65f'], palette: { primary:'#eb140c',primaryDark:'#b80d07',cream:'#f3c65f',background:'#0a0a0a',surface:'#141414',text:'#faf6ee',mutedText:'#b8b0a2',border:'#faf6ee',dulcePink:'#1d1516',dulcePinkLight:'#f7e8ec',dulceChocolate:'#f3c65f',green:'#25a866',white:'#1c1b1a',redInk:'#ff5247',announcementBg:'#eb140c',announcementText:'#ffffff',announcementDot:'#0a0a0a',headerStripeStart:'#eb140c',headerStripeEnd:'#f3c65f',featureGradientStart:'#0a0a0a',featureGradientEnd:'#eb140c' } },
    { id: 'navidad', name: 'Navidad', note: 'Rojo festivo, verde y dorado', colors: ['#b52331', '#24563b', '#dbb75c'], palette: { primary:'#b52331',primaryDark:'#8f1925',cream:'#dbb75c',background:'#f2ecda',surface:'#fff9eb',text:'#203b2d',mutedText:'#5e6a5e',border:'#203b2d',dulcePink:'#f0d9d8',dulcePinkLight:'#fff0e9',dulceChocolate:'#6c3b36',green:'#24563b',white:'#fffaf0',redInk:'#98202b',announcementBg:'#1c5139',announcementText:'#fff4dc',announcementDot:'#dbb75c',headerStripeStart:'#1d6845',headerStripeEnd:'#b52331',featureGradientStart:'#1d6845',featureGradientEnd:'#b52331' } },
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
      </style></head><body><header class="center"><div class="brand">COCHI</div><div class="muted">DARK KITCHEN · COMANDA</div></header><hr class="rule"><div class="meta"><strong>${esc(order.id)}</strong><span>${esc(dateTime(order.createdAt))}</span></div><p><strong>CLIENTE:</strong> ${esc(order.name)}<br><strong>CONTACTO:</strong> ${esc(order.phone)}<br><strong>MODALIDAD:</strong> ${mode}${order.isReservation && order.reservationDay ? `<br><strong>RESERVA:</strong> ${esc(order.reservationDay)}${order.reservationTime ? ` · ${esc(order.reservationTime)}` : ''}` : ''}</p>${order.mode !== 'pickup' ? `<p class="address"><strong>DIRECCIÓN:</strong> ${esc(order.address || 'No indicada')}<br><strong>SECTOR:</strong> ${esc(order.sector || '—')}<br><strong>REFERENCIA:</strong> ${esc(order.reference || '—')}</p>` : ''}<hr class="rule"><div><strong>DETALLE DEL PEDIDO</strong></div>${items || '<p>Sin detalle de productos.</p>'}<hr class="rule"><div class="totals"><div class="meta"><span>Productos</span><strong>${moneyText(order.productsTotal ?? (Number(order.total || 0) + Number(order.discount || 0)))}</strong></div>${Number(order.discount) > 0 ? `<div class="meta"><span>Descuento ${esc(order.couponCode || '')}</span><strong>-${moneyText(order.discount)}</strong></div>` : ''}<div class="meta"><span>Productos con descuento</span><strong>${moneyText(order.total)}</strong></div><div class="meta"><span>Delivery</span><strong>${moneyText(order.deliveryFeeUSD || 0)}</strong></div><hr class="rule"><div class="meta total"><span>TOTAL</span><strong>${moneyText(finalTotal)}</strong></div>${bolivares ? `<div class="meta"><span>Estimado en bolívares</span><strong>${esc(bolivares)}</strong></div><div class="muted">Tasa: ${money(rate)} Bs./USD · ${esc(rateDate)}</div>` : ''}</div>${order.notes ? `<hr class="rule"><strong>NOTAS:</strong><p>${esc(order.notes)}</p>` : ''}<hr class="rule"><div class="footer">Gracias por pedir en Cochi.<br>La actitud tiene sabor.</div></body></html>`;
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
      const cards = THEME_PRESETS.map(preset => {
        const saved = theme.customColors[preset.id] || {};
        const swatches = ['background','primary','text'].map(key => saved[key] || preset.palette[key]);
        return `<button type="button" class="theme-option${theme.preset === preset.id ? ' is-selected' : ''}" data-act="chooseTheme" data-theme-id="${preset.id}" aria-pressed="${theme.preset === preset.id}">
        <span class="theme-option__swatches">${swatches.map(color => `<i style="--swatch:${color}"></i>`).join('')}</span>
        <strong>${preset.name}</strong><small>${preset.note}</small>
        <span class="theme-option__state">${theme.preset === preset.id ? 'Tema seleccionado' : 'Seleccionar tema'}</span>
      </button>`;
      }).join('');
      const activePreset = THEME_PRESETS.find(p => p.id === theme.preset) || THEME_PRESETS[0];
      const activeColors = theme.customColors[theme.preset] || {};
      const colorGroups = THEME_COLOR_GROUPS.map(group => `<section class="theme-color-group"><h3>${group.title}</h3><div class="theme-color-grid">${group.fields.map(([key,label,hint]) => {
        const hex = activeColors[key] || activePreset.palette[key];
        return `<label class="theme-color-field"><span class="theme-color-field__name">${label}</span><div class="theme-color-control"><input type="color" data-theme-color-picker="${key}" data-theme-preset="${theme.preset}" value="${hex}" aria-label="Selector de color: ${label}"><input type="text" data-theme-color-hex="${key}" data-theme-preset="${theme.preset}" data-b="settings.theme.customColors.${theme.preset}.${key}" data-last-valid="${hex}" value="${hex}" maxlength="7" minlength="7" pattern="#[0-9A-Fa-f]{6}" spellcheck="false" autocapitalize="characters" aria-label="Código HEX de ${label}" title="Formato hexadecimal: #RRGGBB"></div><small>${hint}</small></label>`;
      }).join('')}</div></section>`).join('');
      const assets = [
        { key: 'logoHeader', title: 'Logo principal', subtitle: 'Se muestra en la parte superior del menú', fallback: '/assets/brand/cochi-logo-red.png', upload: 'Subir logo principal' },
        { key: 'logoFooter', title: 'Logo para fondo oscuro', subtitle: 'Se muestra en el pie de página', fallback: '/assets/brand/cochi-logo-cream.png', upload: 'Subir logo de pie de página' },
        { key: 'isotipo', title: 'Isotipo / cerdito', subtitle: 'Se usa en la intro y los detalles de marca', fallback: theme.preset === 'black-friday' ? '/assets/brand/cochi-isotipo-black-friday.png' : '/assets/brand/cochi-isotipo-red.png', upload: 'Subir isotipo' }
      ].map(asset => {
        const src = theme[asset.key] || asset.fallback;
        const isBfIso = asset.key === 'isotipo' && src === '/assets/brand/cochi-isotipo-black-friday.png';
        return `<article class="theme-asset"><div class="theme-asset__preview"${isBfIso ? ' style="background:#0a0a0a"' : ''}><img src="${esc(src)}" alt="Vista previa: ${asset.title}"></div><div class="theme-asset__copy"><strong>${asset.title}</strong><small>${asset.subtitle}</small><small>${isBfIso ? '🔥 Logo oficial Black Friday (% BF) activo' : theme[asset.key] ? 'Logo personalizado cargado' : 'Se usará el logo original de Cochi'}</small><div class="theme-asset__actions"><button type="button" class="btn btn--small" data-act="uploadThemeAsset" data-asset="${asset.key}">${theme[asset.key] ? 'Cambiar imagen' : asset.upload}</button>${asset.key === 'isotipo' && !isBfIso ? '<button type="button" class="btn btn--small btn--red" data-act="useBlackFridayLogo">🔥 Usar logo Black Friday (% BF)</button>' : ''}${theme[asset.key] ? `<button type="button" class="btn btn--danger" data-act="removeThemeAsset" data-asset="${asset.key}">Usar original</button>` : ''}</div></div></article>`;
      }).join('');
      return `<section class="card"><h2>Temáticas de temporada</h2><p class="card__intro">Elige una temática para cambiar la paleta de colores de todo el menú digital: fondos, textos, botones, secciones y detalles. El cambio se publica cuando pulses <strong>Guardar cambios</strong>.</p><div class="theme-grid">${cards}</div><p class="preview">Tema activo: <strong>${esc(activePreset.name)}</strong>. Puedes volver al diseño original en cualquier momento.</p></section>
        <section class="card"><div class="theme-color-heading"><div><h2>Personalizar colores HEX</h2><p class="card__intro">Edita cada color de <strong>${esc(activePreset.name)}</strong>. Escribe el código hexadecimal o usa el selector visual. Cada temática guarda su propia paleta.</p></div><button type="button" class="btn btn--small" data-act="resetThemeColors">Restablecer paleta</button></div><div class="theme-color-groups">${colorGroups}</div><p class="muted">Usa el formato <strong>#RRGGBB</strong>, por ejemplo <strong>#EB140C</strong>. Los cambios se publican al pulsar Guardar cambios.</p></section>
        <section class="card"><h2>Logos de la temática</h2><p class="card__intro">Sube tus versiones temáticas de Cochi. Puedes dejar cualquiera sin cargar para conservar el logo original. Recomendado: PNG o WebP con fondo transparente.</p><div class="theme-assets">${assets}</div><p class="muted">Cada imagen se optimiza al subirla. Después de cargar o cambiar los logos, recuerda guardar los cambios.</p></section>`;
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
      const inProgress = orders.filter(o => ['confirmed', 'preparing', 'ready'].includes(stageOf(o)));
      const soldToday = todayOrders.filter(isConfirmed).reduce((sum, o) => sum + (Number(o.finalTotalUSD) || 0), 0);
      const weekAgo = Date.now() - 7 * 86400000, productMap = new Map();
      orders.filter(o => !isCancelled(o) && new Date(o.createdAt).getTime() >= weekAgo).forEach(o => (o.items || []).forEach(item => productMap.set(item.name, (productMap.get(item.name) || 0) + (Number(item.quantity) || 0))));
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
        <div class="ops-item ${withPhotoCount === stock.length ? 'ops-item--ok' : ''}"><div><strong>Fotos del menú (${withPhotoCount} de ${stock.length})</strong><small>${withPhotoCount < stock.length ? `Faltan ${stock.length - withPhotoCount} platos por fotografiar` : 'Todos los platos visibles tienen foto'}</small></div><button type="button" class="btn btn--small" data-act="goNoPhoto">Ver sin foto</button></div>
      </div>`;
      const pendingList = pending.slice(0, 6).map(o => `<div class="mini-order-row"><button type="button" class="mini-order" data-act="selectAndGoOrder" data-order-id="${esc(o.id)}"><span class="mini-order__id">${esc(o.id)}</span><span class="mini-order__who">${esc(o.name)} · ${o.mode === 'pickup' ? 'Retiro' : 'Delivery'}${o.sector ? ` · ${esc(o.sector)}` : ''}</span><strong>${moneyText(o.total)}</strong><small>${esc(timeAgo(o.createdAt))}</small></button><button type="button" class="btn btn--ready btn--small" data-act="markOrderReady" data-order-id="${esc(o.id)}" title="Marcar orden como lista para que deje de estar pendiente">✓ ¡Orden lista!</button></div>`).join('');
      return `<section class="card status-card status-card--${state.kind}"><div class="status-card__main"><span class="status-card__dot" aria-hidden="true"></span><div><small>${greeting}, equipo Cochi · ${esc(longDate)}</small><h2>${esc(state.title)}</h2><p>${esc(state.detail)}</p></div></div><button type="button" class="btn ${s.ordersPaused ? 'btn--red' : 'btn--light'}" data-act="togglePause">${s.ordersPaused ? 'Reanudar pedidos' : 'Pausar pedidos ahora'}</button></section>
        ${opsHtml}
        <section class="card"><div class="section-head"><div><h2>Hoy en Cochi</h2><p class="card__intro">Resumen del día con la hora de Caracas.</p></div><div class="head-actions"><button type="button" class="btn btn--small" data-act="goTab" data-goto="estadisticas">📊 Reporte de ventas (PDF / Excel)</button><button type="button" class="btn btn--small" data-act="goTab" data-goto="comandas">Ir a comandas</button></div></div>
        <div class="metric-grid metric-grid--4"><div class="metric${pending.length ? ' metric--alert' : ''}"><strong>${pending.length}</strong><span>Por confirmar</span></div><div class="metric"><strong>${inProgress.length}</strong><span>En curso</span></div><div class="metric"><strong>${todayOrders.length}</strong><span>Pedidos de hoy</span></div><div class="metric"><strong>${moneyText(soldToday)}</strong><span>Confirmado hoy</span></div></div>
        ${pending.length ? `<h3 class="subheading">Esperan tu confirmación</h3><div class="mini-orders">${pendingList}</div>` : '<p class="empty-ok">Todo al día: no hay pedidos esperando confirmación.</p>'}
        <p class="muted live-note"><span class="live-dot" aria-hidden="true"></span> Se actualiza sola cada 30 segundos y suena un aviso con cada pedido nuevo. <button type="button" class="linkbtn" data-act="toggleSound">${soundOn ? 'Apagar sonido' : 'Encender sonido'}</button></p></section>
        <section class="card"><div class="section-head"><div><h2>Tasa del día</h2><p class="card__intro">Actualízala antes de abrir. Los precios en bolívares del menú se calculan solos.</p></div>${s.exchangeRateDate === today() ? '<span class="chip chip--on">Fecha de hoy</span>' : '<span class="chip chip--soon">No es de hoy</span>'}</div>
        <div class="row2">${field('Bolívares por 1 USD', 'settings.usdToVes', s.usdToVes, 'type="number" data-t="n" step="0.01" min="0" inputmode="decimal" data-after="bs"')}<div class="row-inline">${field('Fecha de la tasa', 'settings.exchangeRateDate', s.exchangeRateDate, 'type="date"')}<button type="button" class="btn btn--small" data-act="today">Hoy</button></div></div>
        <p class="preview" id="ratePreview">${sample ? `${esc(sample.name)}: $${money(sample.price_usd)} = Bs. ${bs(sample.price_usd)}` : ''}</p></section>
        <section class="card"><div class="section-head"><div><h2>¿Qué hay hoy?</h2><p class="card__intro">Toca un producto para marcarlo como agotado o disponible. Se publica al pulsar <strong>Guardar cambios</strong>.</p></div><div class="head-actions">${outCount ? `<button type="button" class="btn btn--small" data-act="allStockAvailable">Activar todos (${outCount})</button>` : ''}<span class="chip ${outCount ? 'chip--off' : 'chip--on'}">${outCount ? `${outCount} agotado(s)` : 'Todo disponible'}</span></div></div>
        <div class="toolbar"><input type="search" id="stockSearch" placeholder="Filtrar plato rápido (ej. shawarma, pollo, papas...)" value="${esc(stockQuery)}" aria-label="Filtrar disponibilidad rápida"></div>
        <div class="stock-grid" id="stockGrid">${filteredStock.map(({ p, i }) => `<label class="stock${p.available === false ? ' is-out' : ''}"><input type="checkbox" data-b="products.${i}.available" data-after="rerender" ${p.available !== false ? 'checked' : ''}><span class="stock__name">${esc(p.name)}</span><small class="stock__meta">${esc(p.category)} · $${money(p.price_usd)}</small><span class="stock__state">${p.available !== false ? 'Disponible' : 'Agotado'}</span></label>`).join('')}</div></section>
        ${top.length ? `<section class="card"><h2>Lo más pedido esta semana</h2>${top.map(([name, qty]) => `<div class="bar-row"><div><span>${esc(name)}</span><strong>${qty} uds.</strong></div><span class="bar-track"><i style="width:${Math.round(qty / maxTop * 100)}%"></i></span></div>`).join('')}</section>` : ''}`;
    },
    comandas() {
      const count = stage => orders.filter(o => stageOf(o) === stage).length;
      const q = orderQuery.trim().toLowerCase();
      const FILTERS = [['activas', 'Activas'], ['pending', 'Por confirmar'], ['encurso', 'En preparación'], ['ready', '¡Listas!'], ['delivered', 'Entregadas'], ['cancelled', 'Canceladas'], ['todas', 'Todas']];
      const matches = o => { const st = stageOf(o); return orderFilter === 'todas' || (orderFilter === 'activas' ? !['delivered', 'cancelled'].includes(st) : orderFilter === 'encurso' ? ['confirmed', 'preparing'].includes(st) : st === orderFilter); };
      const list = orders.filter(o => matches(o) && (!ordersToday || isToday(o.createdAt)) && (!q || `${o.id} ${o.name} ${o.phone} ${o.sector || ''} ${o.address || ''}`.toLowerCase().includes(q)));
      if (!selectedOrderId || !list.some(o => String(o.id) === String(selectedOrderId))) selectedOrderId = list[0]?.id || orders[0]?.id || null;
      const activeOrder = orders.find(o => String(o.id) === String(selectedOrderId)) || list[0] || null;
      const todayOrders = orders.filter(o => isToday(o.createdAt));
      const soldToday = todayOrders.filter(isConfirmed).reduce((sum, o) => sum + (Number(o.finalTotalUSD) || 0), 0);
      const filterBar = FILTERS.map(([id, label]) => { const n = id === 'pending' ? count('pending') : id === 'encurso' ? count('confirmed') + count('preparing') : id === 'ready' ? count('ready') : 0; return `<button type="button" class="fchip${orderFilter === id ? ' is-on' : ''}" data-act="orderFilter" data-filter="${id}" aria-pressed="${orderFilter === id}">${label}${n ? ` <b>${n}</b>` : ''}</button>`; }).join('');
      const cards = list.slice(0, ordersLimit).map(orderCard).join('');
      return `<section class="card"><div class="section-head"><div><h2>Comandas y pedidos</h2><p class="card__intro">Cada pedido llega como <strong>por confirmar</strong>. Puedes pulsar <strong>✓ ¡Orden lista!</strong> directamente en cualquier comanda para que deje de estar pendiente y pase a lista de inmediato, o confirmar su delivery e imprimir el ticket de 58 mm.</p></div><div class="head-actions"><button type="button" class="btn btn--small" data-act="toggleCompactOrders" aria-pressed="${compactOrders}">${compactOrders ? 'Vista detallada' : 'Vista compacta'}</button><button type="button" class="btn btn--small" data-act="refreshOrders">Actualizar</button><button type="button" class="btn btn--small" data-act="goTab" data-goto="estadisticas">📊 Reportes (Hoy / Finde / Mes)</button><button type="button" class="btn btn--small" data-act="exportOrders">Descargar para Excel</button></div></div>
        <div class="metric-grid metric-grid--4"><div class="metric${count('pending') ? ' metric--alert' : ''}"><strong>${count('pending')}</strong><span>Por confirmar</span></div><div class="metric"><strong>${count('confirmed') + count('preparing')}</strong><span>En preparación</span></div><div class="metric metric--ready"><strong>${count('ready')}</strong><span>¡Órdenes listas!</span></div><div class="metric"><strong>${moneyText(soldToday)}</strong><span>Confirmado hoy</span></div></div>
        <div class="filters" role="group" aria-label="Filtrar comandas">${filterBar}</div>
        <div class="toolbar"><input type="search" id="orderSearch" placeholder="Buscar cliente, teléfono, sector o número..." value="${esc(orderQuery)}" aria-label="Buscar comandas"><label class="chk chk--pill"><input type="checkbox" id="ordersToday" ${ordersToday ? 'checked' : ''}> Solo hoy</label></div>
        <p class="muted live-note"><span class="live-dot" aria-hidden="true"></span> Se actualiza sola cada 30 segundos. <button type="button" class="linkbtn" data-act="toggleSound">${soundOn ? 'Sonido de aviso: activado' : 'Sonido de aviso: apagado'}</button></p></section>
        ${cards ? `<div class="pos-orders-layout"><div class="orders-list${compactOrders ? ' orders-list--compact' : ''}">${cards}</div>${activeOrder ? renderOrderInvoicePanel(activeOrder) : ''}</div>` : `<section class="card"><p class="muted">${orders.length ? 'No hay comandas con este filtro.' : 'Todavía no hay pedidos. Cuando un cliente envíe su solicitud a WhatsApp, aparecerá aquí.'}</p></section>`}${list.length > ordersLimit ? `<button type="button" class="btn btn--small" data-act="loadMoreOrders">Mostrar ${Math.min(50, list.length - ordersLimit)} pedidos más</button>` : ''}`;
    },
    estadisticas() {
      const repRange = salesReportRange(salesReportPeriod);
      const repList = salesReportOrders();
      const repProductsSum = repList.reduce((sum, o) => sum + (Number(o.total ?? o.productsTotal) || 0), 0);
      const repDeliverySum = repList.reduce((sum, o) => sum + (Number(o.deliveryFeeUSD) || 0), 0);
      const repGrandUsd = repList.reduce((sum, o) => sum + (Number(o.finalTotalUSD ?? o.total) || 0), 0);
      const repGrandBs = repList.reduce((sum, o) => {
        const amt = Number(o.finalTotalUSD ?? o.total) || 0;
        return sum + amt * orderRate(o);
      }, 0);
      const repUnits = repList.reduce((sum, o) => sum + (o.items || []).reduce((s, it) => s + (Number(it.quantity) || 0), 0), 0);
      const repPickup = repList.filter(o => o.mode === 'pickup').length;
      const repDelivery = repList.length - repPickup;
      const PERIOD_BTNS = [
        ['hoy', '📅 Ventas de Hoy'],
        ['finde', '🔥 Este Fin de Semana'],
        ['mes', '🗓️ Este Mes'],
        ['7dias', 'Últimos 7 días'],
        ['todo', 'Todo el historial']
      ].map(([id, lbl]) => `<button type="button" class="fchip${salesReportPeriod === id ? ' is-on' : ''}" data-act="setSalesReportPeriod" data-period="${id}" aria-pressed="${salesReportPeriod === id}">${lbl}</button>`).join('');
      const repRowsHtml = repList.slice(0, 25).map((o, idx) => {
        const paidUsd = Number(o.finalTotalUSD ?? o.total) || 0;
        const rate = orderRate(o);
        const paidBs = rate > 0 ? `Bs. ${fmtBs(paidUsd * rate)}` : '—';
        return `<tr>
          <td><strong>${esc(o.id)}</strong><br><small class="muted">${esc(dateTime(o.createdAt))}</small></td>
          <td><strong>${esc(o.name)}</strong><br><small><code>+${esc(waPhone(o.phone))}</code>${o.sector ? ` · ${esc(o.sector)}` : ''}</small></td>
          <td><strong>${esc(o.mode === 'pickup' ? 'Para llevar / Retiro' : 'Delivery a domicilio')}</strong><br><small class="muted">${esc(orderFulfillmentLabel(o))}${o.isReservation && o.reservationDay ? ` · Reserva: ${o.reservationDay}` : ''}</small></td>
          <td><div class="rep-dishes">${esc(formatOrderDishes(o, ' | ')) || 'Sin detalle'}</div>${o.notes ? `<small class="muted">Nota: ${esc(o.notes)}</small>` : ''}</td>
          <td style="text-align:right;white-space:nowrap"><strong>${moneyText(paidUsd)}</strong><br><small class="muted">${o.mode === 'pickup' ? 'Sin delivery' : (hasTotal(o) ? `Deliv: ${moneyText(o.deliveryFeeUSD)}` : 'Deliv. por conf.')}</small><br><small>${esc(paidBs)}</small></td>
        </tr>`;
      }).join('');
      const salesReportHub = `<section class="card card--sales-report">
        <div class="section-head">
          <div>
            <h2>📊 Reporte y Cierre de Ventas (Excel y PDF)</h2>
            <p class="card__intro">Saca el reporte detallado de las ventas del <strong>día de hoy</strong>, de <strong>este fin de semana</strong> o de <strong>este mes</strong> con todo lo que pidieron, cliente, teléfono, si fue para llevar/retiró o delivery y el monto pagado.</p>
          </div>
          <span class="chip chip--on">${repList.length} venta(s) en el período</span>
        </div>
        <div class="filters" role="group" aria-label="Elegir período del reporte de ventas">${PERIOD_BTNS}</div>
        <div class="export-controls">
          <div class="row2" style="align-items:end">
            <label class="field">Período seleccionado: <strong>${esc(repRange.label)}</strong>
              <select id="salesReportStatusSelect">
                <option value="validas" ${salesReportStatus === 'validas' ? 'selected' : ''}>Todas las ventas válidas (Confirmadas, Listas, Entregadas y Pendientes)</option>
                <option value="confirmadas" ${salesReportStatus === 'confirmadas' ? 'selected' : ''}>Solo ventas con total confirmado / cobrado</option>
                <option value="todas" ${salesReportStatus === 'todas' ? 'selected' : ''}>Incluir también pedidos cancelados</option>
              </select>
            </label>
            <div class="export-btns">
              <button type="button" class="btn btn--red" data-act="exportSalesExcel">📊 Exportar Ventas a Excel (.xls)</button>
              <button type="button" class="btn btn--ready" data-act="exportSalesPdf">📄 Exportar Ventas a PDF</button>
              <button type="button" class="btn btn--small" data-act="exportSalesCsv">🗄️ Descargar CSV</button>
            </div>
          </div>
        </div>
        <div class="metric-grid metric-grid--4">
          <div class="metric"><strong>${repList.length}</strong><span>Pedidos (${repDelivery} Deliv. / ${repPickup} Retiro)</span></div>
          <div class="metric"><strong>${repUnits} uds.</strong><span>Platos vendidos</span></div>
          <div class="metric"><strong>${moneyText(repProductsSum)}</strong><span>Ventas en productos</span></div>
          <div class="metric metric--ready"><strong>${moneyText(repGrandUsd)}</strong><span>Total pagado (${repGrandBs > 0 ? `Bs. ${fmtBs(repGrandBs)}` : 'USD'})</span></div>
        </div>
        ${repList.length ? `<div class="db-table-wrap"><table class="db-table"><thead><tr><th>Comanda / Fecha</th><th>Cliente / Teléfono</th><th>Modalidad (Para llevar / Delivery)</th><th>Todo lo que pidió</th><th style="text-align:right">Lo que pagó</th></tr></thead><tbody>${repRowsHtml}</tbody></table>${repList.length > 25 ? `<p class="muted" style="margin:8px 0 0">Mostrando las primeras 25 de ${repList.length} ventas. Al exportar a PDF o Excel se incluyen las ${repList.length} ventas completas con sus totales.</p>` : ''}</div>` : `<p class="muted">No hay ventas registradas en <strong>${esc(repRange.label)}</strong> con este filtro.</p>`}
      </section>`;
      const cutoff = statsPeriod === 'all' ? 0 : Date.now() - Number(statsPeriod) * 86400000;
      const filtered = orders.filter(o => !cutoff || new Date(o.createdAt).getTime() >= cutoff);
      const confirmed = filtered.filter(isConfirmed);
      const cancelledCount = filtered.filter(isCancelled).length;
      const pending = filtered.length - confirmed.length - cancelledCount;
      const salesByDay = new Map();
      confirmed.forEach(o => { const key = new Date(o.createdAt).toLocaleDateString('en-CA', { timeZone: 'America/Caracas' }); salesByDay.set(key, (salesByDay.get(key) || 0) + (Number(o.finalTotalUSD) || 0)); });
      const lastDays = Array.from({ length: 14 }, (_, k) => { const d = new Date(Date.now() - (13 - k) * 86400000); const key = d.toLocaleDateString('en-CA', { timeZone: 'America/Caracas' }); return [new Intl.DateTimeFormat('es-VE', { timeZone: 'America/Caracas', weekday: 'short', day: 'numeric' }).format(d), salesByDay.get(key) || 0]; });
      const revenue = confirmed.reduce((sum, o) => sum + (Number(o.finalTotalUSD) || 0), 0);
      const avg = confirmed.length ? revenue / confirmed.length : 0;
      const productMap = new Map(), hourMap = new Map(), dayMap = new Map(), windowMap = new Map();
      for (const order of filtered.filter(o => !isCancelled(o))) {
        for (const item of (order.items || [])) {
          const entry = productMap.get(item.name) || { qty: 0, total: 0 };
          entry.qty += Number(item.quantity) || 0; entry.total += Number(item.lineTotal ?? Number(item.unitPrice || 0) * Number(item.quantity || 1)) || 0;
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
      const spent = c => (Array.isArray(c.orders) ? c.orders : []).filter(o => !isCancelled(o)).reduce((sum, o) => sum + (Number(o.finalTotalUSD ?? o.total) || 0), 0);
      const lastAt = c => String((Array.isArray(c.orders) && c.orders[0]?.createdAt) || '');
      const sorters = { recientes: (a, b) => lastAt(b).localeCompare(lastAt(a)), pedidos: (a, b) => (b.orders?.length || 0) - (a.orders?.length || 0), gasto: (a, b) => spent(b) - spent(a), nombre: (a, b) => String(a.name).localeCompare(String(b.name), 'es') };
      const rows = allDb.filter(c => !q || `${c.name} ${c.phone} ${c.email || ''} ${c.sector || ''}`.toLowerCase().includes(q)).sort(sorters[customerSort] || sorters.recientes);
      const exportList = filteredExportCustomers();
      const eligible = rows.filter(c => c.marketingConsent && c.marketingChannel !== 'email');
      const chosen = eligible.filter(c => selectedCustomerIds.has(String(c.id)));
      const totalOrdersCount = exportList.reduce((sum, c) => sum + (Array.isArray(c.orders) ? c.orders.length : 0), 0);
      const totalSpentSum = exportList.reduce((sum, c) => sum + spent(c), 0);
      const tablePreviewRows = exportList.slice(0, 12).map((c, idx) => {
        const list = Array.isArray(c.orders) ? c.orders : [];
        const intlPhone = waPhone(c.phone);
        return `<tr><td>${idx + 1}</td><td><strong>${esc(c.name)}</strong></td><td><code>+${esc(intlPhone)}</code><br><small class="muted">${esc(c.phone)}</small></td><td>${esc(c.sector || '—')}</td><td>${list.length}</td><td>${moneyText(spent(c))}</td><td>${list[0] ? esc(dateTime(list[0].createdAt)) : '—'}</td></tr>`;
      }).join('');
      const exportHubCard = `<section class="card card--export-hub">
        <div class="section-head">
          <div>
            <h2>📂 Exportar base de datos de clientes y teléfonos</h2>
            <p class="card__intro">Descarga el directorio de todas las personas y números de teléfono que han pedido en Cochi en formato <strong>Excel (.xls)</strong>, <strong>PDF</strong> o <strong>CSV</strong> para pasarlo a otra base de datos o sistema externo.</p>
          </div>
          <span class="chip chip--on">${exportList.length} contacto(s) listos</span>
        </div>
        <div class="metric-grid metric-grid--4">
          <div class="metric"><strong>${allDb.length}</strong><span>Personas en base de datos</span></div>
          <div class="metric"><strong>${exportList.length}</strong><span>Teléfonos a exportar</span></div>
          <div class="metric"><strong>${totalOrdersCount}</strong><span>Pedidos acumulados</span></div>
          <div class="metric"><strong>${moneyText(totalSpentSum)}</strong><span>Total histórico</span></div>
        </div>
        <div class="export-controls">
          <label class="field">¿Qué registros deseas exportar?
            <select id="customerExportFilter">
              <option value="all" ${customerExportFilter === 'all' ? 'selected' : ''}>Todos los clientes y teléfonos que han pedido (${allDb.length})</option>
              <option value="whatsapp" ${customerExportFilter === 'whatsapp' ? 'selected' : ''}>Solo clientes que autorizaron promociones por WhatsApp (${allDb.filter(c => c.marketingConsent && c.marketingChannel !== 'email').length})</option>
              <option value="frequent" ${customerExportFilter === 'frequent' ? 'selected' : ''}>Solo clientes frecuentes con 2 o más pedidos (${allDb.filter(c => (c.orders || []).length >= 2).length})</option>
              <option value="search" ${customerExportFilter === 'search' ? 'selected' : ''}>Solo los filtrados en el buscador (${rows.length})</option>
            </select>
          </label>
          <div class="export-btns">
            <button type="button" class="btn btn--red" data-act="exportCustomersExcel">📊 Exportar en Excel (.xls)</button>
            <button type="button" class="btn btn--ready" data-act="exportCustomersPdf">📄 Exportar en PDF</button>
            <button type="button" class="btn btn--small" data-act="exportCustomers">🗄️ Descargar CSV (Base de Datos)</button>
            <button type="button" class="btn btn--small" data-act="copyCustomerPhones">📋 Copiar teléfonos y nombres</button>
          </div>
        </div>
        ${exportList.length ? `<div class="db-table-wrap"><table class="db-table"><thead><tr><th>#</th><th>Nombre y Apellido</th><th>Teléfono (+58)</th><th>Sector</th><th>Pedidos</th><th>Total USD</th><th>Último pedido</th></tr></thead><tbody>${tablePreviewRows}</tbody></table>${exportList.length > 12 ? `<p class="muted" style="margin:8px 0 0">Mostrando vista previa de los primeros 12 de ${exportList.length} registros. El archivo Excel / PDF incluye los ${exportList.length} completos.</p>` : ''}</div>` : '<p class="muted">Aún no hay registros con ese filtro para exportar.</p>'}
      </section>`;
      const cards = rows.map(c => {
        const customerOrders = Array.isArray(c.orders) ? c.orders : [];
        const last = customerOrders[0], wa = waPhone(c.phone);
        const canCampaign = Boolean(c.marketingConsent && c.marketingChannel !== 'email');
        const frequent = customerOrders.filter(o => !isCancelled(o)).length >= 3;
        return `<article class="item"><div class="item__fields"><div class="customer-head"><h3>${esc(c.name)}${frequent ? ' <span class="chip chip--prep">Cliente frecuente</span>' : ''}</h3>${canCampaign ? `<label class="customer-check"><input type="checkbox" data-customer-select="${esc(c.id)}" ${selectedCustomerIds.has(String(c.id)) ? 'checked' : ''}> Seleccionar</label>` : ''}</div><p class="preview">Teléfono: <strong>+${esc(wa)}</strong> (${esc(c.phone)})${c.email ? ` · Correo: ${esc(c.email)}` : ''}</p>
          <p class="preview">${c.address ? `Dirección: ${esc(c.address)} · ${esc(c.sector || '')}` : 'Sin dirección registrada'}${c.reference ? ` · Ref.: ${esc(c.reference)}` : ''}</p>
          <p class="preview">${customerOrders.length} pedido(s) · Total: ${moneyText(spent(c))} · ${last ? `Último: ${dateTime(last.createdAt)}` : 'Sin pedidos'}</p>
          <p class="preview">${canCampaign ? `Autorizó promociones por WhatsApp${c.marketingConsentAt ? ` · ${dateTime(c.marketingConsentAt)}` : ''}` : c.marketingConsent ? 'Autorizó promociones por correo' : 'No autorizó promociones por WhatsApp'}</p>
          ${customerOrders.slice(0, 5).map(o => `<div class="preview"><strong>${esc(o.id || 'Pedido')}</strong> · ${dateTime(o.createdAt)} · ${moneyText(o.finalTotalUSD ?? o.total)}<br>${(o.items || []).map(it => `${esc(it.quantity)}× ${esc(it.name)}`).join(' · ')}</div>`).join('')}
        </div><div class="item__bar"><a class="btn btn--small" href="${waUrl(wa)}" target="_blank" rel="noopener">Abrir WhatsApp</a>${c.marketingConsent && !String(c.id).startsWith('ord-') ? `<button type="button" class="btn btn--danger" data-act="revokeConsent" data-customer-id="${esc(c.id)}">Retirar autorización</button>` : ''}</div></article>`;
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
    const steps = [['confirmed', 'Confirmada'], ['preparing', 'Preparación'], ['ready', order.mode === 'pickup' ? 'Lista' : 'En camino'], ['delivered', 'Entregada']];
    const at = steps.findIndex(([id]) => id === stage);
    return `<ol class="progress" aria-label="Avance del pedido">${steps.map(([id, label], i) => `<li class="${i < at ? 'is-done' : i === at ? 'is-now' : ''}"${i === at ? ' aria-current="step"' : ''}>${label}</li>`).join('')}</ol>`;
  }
  function productThumbForItem(itemName) {
    const match = (data?.products || []).find(p => p.name.toLowerCase() === String(itemName || '').toLowerCase());
    return thumb(match?.image || '', 'inv-line__thumb');
  }
  function renderOrderInvoicePanel(order) {
    const stage = stageOf(order), isPickup = order.mode === 'pickup', id = esc(order.id), confirmed = isConfirmed(order);
    const raw = feeValue(order), draftFee = isPickup ? 0 : (hasTotal(order) ? Number(order.deliveryFeeUSD || 0) : (parseFee(raw) ?? 0));
    const total = hasTotal(order) ? Number(order.finalTotalUSD) : round2(orderBase(order) + draftFee);
    const rate = orderRate(order), bsTotal = rate > 0 ? `Bs. ${fmtBs(total * rate)}` : '';
    const phone = waPhone(order.phone), wa = WA_FOR_STAGE[stage];
    const waLabel = stage === 'ready' && isPickup ? '📲 Avisar: ¡Tu orden está lista para retirar!' : wa?.[1];
    const items = (order.items || []).map(item => {
      const opts = [...(item.options || []).map(o => `${esc(o.groupName)}: ${esc(o.choiceLabel)}${Number(o.quantity) > 1 ? ` ×${esc(o.quantity)}` : ''}`), item.note ? `Nota: ${esc(item.note)}` : ''].filter(Boolean).join(' · ');
      const lineTotal = item.lineTotal ?? Number(item.unitPrice || 0) * Number(item.quantity || 1);
      return `<div class="inv-line">${productThumbForItem(item.name)}<div class="inv-line__copy"><strong>${esc(item.name)}</strong><span>${esc(item.quantity)}x</span>${opts ? `<small>${opts}</small>` : ''}</div><b class="inv-line__price">${moneyText(lineTotal)}</b></div>`;
    }).join('');
    const stages = [
      ['preparing', 'En preparación', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3c4 2 7 6 7 11a7 7 0 0 1-14 0c0-3 1.5-5.5 3.5-7.5 0 2.5 1.5 4 3.5 4 0-3-.5-5.5 0-7.5Z"/></svg>'],
      ['ready', '¡Orden Lista!', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>'],
      ['delivered', 'Entregada', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7 9 18l-5-5"/></svg>']
    ];
    return `<aside class="pos-invoice card" aria-label="Resumen de comanda seleccionada">
      <div class="pos-invoice__head"><div><small class="muted">COMANDA ACTIVA</small><h3>${id} · ${esc(order.name)}</h3>${order.isReservation && order.reservationDay ? `<span class="chip chip--prep">📅 Reserva: ${esc(order.reservationDay)}${order.reservationTime ? ` · ${esc(order.reservationTime)}` : ''}</span>` : ''}</div><span class="chip chip--${STAGE_CHIP[stage]}">${esc(stageLabel(order))}</span></div>
      <div class="pos-invoice__items">${items || '<p class="muted">Sin productos registrados.</p>'}</div>
      <div class="pos-invoice__summary">
        <h4>Resumen de cobro</h4>
        <div class="pos-invoice__row"><span>Sub Total</span><strong>${moneyText(order.productsTotal ?? orderBase(order))}</strong></div>
        ${Number(order.discount) > 0 ? `<div class="pos-invoice__row"><span>Descuento (${esc(order.couponCode || 'Cupón')})</span><strong>-${moneyText(order.discount)}</strong></div>` : ''}
        <div class="pos-invoice__row"><span>${isPickup ? 'Retiro en tienda' : 'Delivery'}</span><strong>${isPickup ? '$0.00' : moneyText(draftFee)}</strong></div>
        <hr class="pos-invoice__divider">
        <div class="pos-invoice__row pos-invoice__row--total"><span>Total a cobrar</span><strong>${moneyText(total)}</strong></div>
        ${bsTotal ? `<div class="pos-invoice__row pos-invoice__row--bs"><span>En Bolívares (BCV)</span><strong>${bsTotal}</strong></div>` : ''}
      </div>
      <div class="pos-stage-cards" role="group" aria-label="Cambiar estado rápido">
        ${stages.map(([st, lbl, ico]) => `<button type="button" class="pos-stage-btn${stage === st ? ' is-on' : ''}${st === 'ready' ? ' pos-stage-btn--ready' : ''}" data-act="${st === 'ready' ? 'markOrderReady' : 'quickSetOrderStage'}" data-order-id="${id}" data-status="${st}">${ico}<span>${lbl}</span></button>`).join('')}
      </div>
      <div class="pos-invoice__actions">
        ${stage !== 'ready' && stage !== 'delivered' ? `<button type="button" class="btn btn--ready btn--wide" data-act="markOrderReady" data-order-id="${id}">✓ ¡Marcar Orden Lista!</button>` : ''}
        ${wa && phone.length >= 10 ? `<a class="btn btn--wa btn--wide" href="${waUrl(phone, orderMessage(order, wa[0]))}" target="_blank" rel="noopener">${waLabel}</a>` : ''}
        <button type="button" class="btn btn--small btn--wide" data-act="previewOrder" data-order-id="${id}">${confirmed ? '🖨️ Vista previa e imprimir (58mm)' : 'Vista previa de la comanda'}</button>
      </div>
    </aside>`;
  }
  function orderCard(order) {
    const stage = stageOf(order), isPickup = order.mode === 'pickup', id = esc(order.id), confirmed = isConfirmed(order);
    const isSelected = String(selectedOrderId) === String(order.id);
    const items = (order.items || []).map(item => `<div class="order-line"><strong>${esc(item.quantity)} × ${esc(item.name)}</strong><span>${moneyText(item.lineTotal ?? Number(item.unitPrice || 0) * Number(item.quantity || 1))}</span>${(item.options || []).length ? `<small>${item.options.map(o => `${esc(o.groupName)}: ${esc(o.choiceLabel)}${Number(o.quantity) > 1 ? ` ×${esc(o.quantity)}` : ''}`).join(' · ')}</small>` : ''}${item.note ? `<small>Nota: ${esc(item.note)}</small>` : ''}</div>`).join('');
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
    const selectBtn = `<button type="button" class="btn btn--small btn--ghost" data-act="selectOrder" data-order-id="${id}">${isSelected ? 'En resumen →' : 'Ver resumen'}</button>`;
    const cancelBtn = ['pending', 'confirmed', 'preparing', 'ready'].includes(stage) ? `<button type="button" class="btn btn--danger" data-act="cancelOrder" data-order-id="${id}">Cancelar</button>` : '';
    const reopenBtn = stage === 'cancelled' ? `<button type="button" class="btn btn--small" data-act="reopenOrder" data-order-id="${id}">Reactivar</button>` : '';
    const mapLink = !isPickup && order.address ? ` · <a class="linkbtn" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${order.address} ${order.sector || ''}`)}" target="_blank" rel="noopener">Ver en mapa</a>` : '';
    const telLink = order.phone ? `<a class="linkbtn" href="tel:${esc(String(order.phone).replace(/[^\d+]/g, ''))}">${esc(order.phone)}</a>` : '';
    const waitMinutes = order.createdAt ? Math.round((Date.now() - new Date(order.createdAt).getTime()) / 60000) : 0;
    const urgentChip = stage === 'pending' && waitMinutes >= 10 ? `<span class="chip chip--urgent">⏱ ${esc(timeAgo(order.createdAt))}</span>` : '';
    const rsvChip = order.isReservation && order.reservationDay ? `<span class="chip chip--prep">📅 Reserva: ${esc(order.reservationDay)}${order.reservationTime ? ` · ${esc(order.reservationTime)}` : ''}</span>` : '';
    return `<article class="item order-card order-card--${stage}${isSelected ? ' is-selected' : ''}"><div class="order-head"><div><h3>${esc(order.id || 'Comanda')}</h3><p class="muted">${dateTime(order.createdAt)} · ${esc(timeAgo(order.createdAt))} · ${isPickup ? 'Retiro' : 'Delivery'}</p></div><div class="order-head__chips">${rsvChip}${urgentChip}<span class="chip chip--${STAGE_CHIP[stage]}">${esc(stageLabel(order))}</span></div></div>
      ${confirmed ? orderProgress(order, stage) : ''}
      <div class="order-customer"><strong>${esc(order.name)}</strong> · ${telLink}${order.address ? `<br>${esc(order.address)} · ${esc(order.sector || '')}${mapLink}` : ''}${order.reference ? `<br>Referencia: ${esc(order.reference)}` : ''}</div>
      <div class="order-items">${items || '<p class="muted">No hay detalle de productos.</p>'}</div>
      <div class="order-totals"><span>Productos</span><strong>${moneyText(order.productsTotal ?? (Number(order.total || 0) + Number(order.discount || 0)))}</strong>${Number(order.discount) > 0 ? `<span>Cupón ${esc(order.couponCode || '')}</span><strong>-${moneyText(order.discount)}</strong>` : ''}<span>Subtotal</span><strong>${moneyText(order.total ?? order.productsTotal)}</strong>${hasTotal(order) ? `<span>Delivery</span><strong>${moneyText(order.deliveryFeeUSD || 0)}</strong><span>Total confirmado</span><strong>${moneyText(order.finalTotalUSD)}</strong>` : ''}</div>
      ${order.notes ? `<p class="preview"><strong>Notas:</strong> ${esc(order.notes)}</p>` : ''}${stage === 'cancelled' && order.cancelReason ? `<p class="preview"><strong>Motivo de cancelación:</strong> ${esc(order.cancelReason)}</p>` : ''}
      ${feeBox}<div class="item__bar">${directReadyBtn}${nextBtn}${waBtn}${printBtn}${copyBtn}${selectBtn}${reopenBtn}${cancelBtn}</div></article>`;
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
    render(); window.scrollTo({ top: 0 });
    if (tab === 'clientes') {
      Promise.all([
        api('customers').then(r => { customers = r.customers || []; }),
        storage !== 'none' ? api('orders').then(r => { orders = r.orders || []; }) : Promise.resolve()
      ]).then(() => render()).catch(e => toast(e.message, true));
    }
    if (['inicio', 'comandas', 'estadisticas'].includes(tab) && storage !== 'none') {
      api('orders').then(r => { orders = r.orders || []; if (!knownOrderIds) knownOrderIds = new Set(orders.map(o => String(o.id))); updateTitle(); if (!userIsBusy()) render(); }).catch(e => toast(e.message, true));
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
        <div class="prow__bar">${sw(`products.${i}.featured`, p.featured, 'Destacado en favoritos')}${sw(`products.${i}.is_coming_soon`, p.is_coming_soon, 'Próximamente')}</div>
        <div class="field">Días en que se vende (sin marcar = todos los días)<div class="checks">${['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'].map((d, day) => `<label class="chk"><input type="checkbox" data-act-change="prodDay" data-i="${i}" value="${day}" ${(p.availability_days || []).includes(day) ? 'checked' : ''}>${d}</label>`).join('')}</div></div>
        ${optionsEditor(p, i)}
        <div class="item__bar"><button type="button" class="btn btn--small" data-act="dupProduct" data-i="${i}">Duplicar producto</button><button type="button" class="btn btn--danger" data-act="delProduct" data-i="${i}">Eliminar producto</button></div></div>` : ''}</article>`;
  }

  function render() {
    const pendingCount = orders.filter(isPending).length;
    const readyCount = orders.filter(o => stageOf(o) === 'ready').length;
    const outCount = data?.products ? data.products.filter(p => p.is_visible !== false && !p.is_coming_soon && p.available === false).length : 0;
    const topMeta = $('#topMeta');
    if (topMeta && data?.settings) {
      const st = storeState();
      const rateToday = data.settings.exchangeRateDate === today();
      topMeta.innerHTML = `<button type="button" class="top-pill top-pill--${st.kind}" data-act="goTab" data-goto="inicio"><i aria-hidden="true"></i><span>${st.kind === 'open' ? 'Abierto' : st.kind === 'paused' ? 'En pausa' : 'Cerrado'}</span></button><button type="button" class="top-pill${rateToday ? '' : ' top-pill--warn'}" data-act="goTab" data-goto="tasa"><span>$1 = Bs. ${money(data.settings.usdToVes)}</span></button>${readyCount ? `<button type="button" class="top-pill top-pill--open" data-act="goReadyOrders"><span>✓ ${readyCount} lista(s)</span></button>` : ''}<div class="top-profile"><img src="/assets/brand/cochi-isotipo-red.png" alt="" width="28" height="30"><div><strong>Equipo Cochi</strong><small>Turno activo</small></div></div>`;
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

  /* ---------- Acciones ---------- */
  const ACTIONS = {
    logout: async () => { await api('logout', { method: 'POST', body: '{}' }).catch(() => {}); location.reload(); },
    today: () => { data.settings.exchangeRateDate = today(); markDirty(); render(); },
    chooseTheme(el) {
      data.settings.theme.preset = THEME_PRESETS.some(p => p.id === el.dataset.themeId) ? el.dataset.themeId : 'original';
      if (data.settings.theme.preset === 'black-friday' && !data.settings.theme.isotipo) {
        data.settings.theme.isotipo = '/assets/brand/cochi-isotipo-black-friday.png';
      } else if (data.settings.theme.preset !== 'black-friday' && data.settings.theme.isotipo === '/assets/brand/cochi-isotipo-black-friday.png') {
        data.settings.theme.isotipo = '';
      }
      data.settings.theme.customColors ||= {};
      data.settings.theme.customColors[data.settings.theme.preset] ||= {};
      markDirty(); render(); toast('Tema seleccionado. Puedes personalizar sus HEX y guardar los cambios.');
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
    goReadyOrders() { orderFilter = 'ready'; switchTab('comandas'); },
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
    exportOrders() {
      const rows = [['Número', 'Fecha', 'Estado', 'Cliente', 'Teléfono', 'Modalidad', 'Dirección', 'Sector', 'Productos', 'Subtotal USD', 'Descuento USD', 'Cupón', 'Delivery USD', 'Total USD', 'Notas']];
      orders.forEach(o => rows.push([o.id, dateTime(o.createdAt), stageLabel(o), o.name, o.phone, o.mode === 'pickup' ? 'Retiro' : 'Delivery', o.address || '', o.sector || '', (o.items || []).map(it => `${it.quantity} x ${it.name}`).join(', '), csvNumber(o.total), csvNumber(o.discount), o.couponCode || '', hasTotal(o) ? csvNumber(o.deliveryFeeUSD) : '', hasTotal(o) ? csvNumber(o.finalTotalUSD) : '', o.notes || '']));
      downloadCsv(`cochi-comandas-${today()}.csv`, rows); toast(`Se descargaron ${orders.length} comandas.`);
    },
    exportCustomers() {
      const listToExport = filteredExportCustomers();
      const spent = c => (Array.isArray(c.orders) ? c.orders : []).filter(o => !isCancelled(o)).reduce((sum, o) => sum + (Number(o.finalTotalUSD ?? o.total) || 0), 0);
      const rows = [['Nombre y Apellido', 'Teléfono Original', 'Teléfono Internacional (+58)', 'Correo', 'Sector', 'Dirección', 'Referencia', 'Pedidos', 'Total Gastado USD', 'Primer pedido', 'Último pedido', 'Platos pedidos', 'Autorizó WhatsApp']];
      listToExport.forEach(c => {
        const list = Array.isArray(c.orders) ? c.orders : [];
        const itemsSummary = [...new Set(list.flatMap(o => (o.items || []).map(it => `${it.quantity}x ${it.name}`)))].slice(0, 12).join(' | ');
        rows.push([c.name, c.phone, `+${waPhone(c.phone)}`, c.email || '', c.sector || '', c.address || '', c.reference || '', list.length, csvNumber(spent(c)), list.length ? dateTime(list[list.length - 1].createdAt) : '', list[0] ? dateTime(list[0].createdAt) : '', itemsSummary, c.marketingConsent && c.marketingChannel !== 'email' ? 'Sí' : 'No']);
      });
      downloadCsv(`cochi-clientes-${today()}.csv`, rows); toast(`Se descargaron ${listToExport.length} clientes en CSV.`);
    },
    exportCustomersExcel() {
      const listToExport = filteredExportCustomers();
      if (!listToExport.length) { toast('No hay clientes con este filtro para exportar.', true); return; }
      const spent = c => (Array.isArray(c.orders) ? c.orders : []).filter(o => !isCancelled(o)).reduce((sum, o) => sum + (Number(o.finalTotalUSD ?? o.total) || 0), 0);
      const trs = listToExport.map((c, idx) => {
        const list = Array.isArray(c.orders) ? c.orders : [];
        const itemsSummary = [...new Set(list.flatMap(o => (o.items || []).map(it => `${it.quantity}x ${it.name}`)))].slice(0, 15).join(', ');
        return `<tr>
          <td>${idx + 1}</td>
          <td>${esc(c.name)}</td>
          <td style="mso-number-format:'\\@'">+${esc(waPhone(c.phone))}</td>
          <td style="mso-number-format:'\\@'">${esc(c.phone)}</td>
          <td>${esc(c.email || '')}</td>
          <td>${esc(c.sector || '')}</td>
          <td>${esc(c.address || '')}</td>
          <td>${esc(c.reference || '')}</td>
          <td>${list.length}</td>
          <td>${money(spent(c))}</td>
          <td>${list.length ? esc(dateTime(list[list.length - 1].createdAt)) : ''}</td>
          <td>${list[0] ? esc(dateTime(list[0].createdAt)) : ''}</td>
          <td>${esc(itemsSummary)}</td>
          <td>${c.marketingConsent && c.marketingChannel !== 'email' ? 'Sí' : 'No'}</td>
        </tr>`;
      }).join('');
      const html = `\uFEFF<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><style>table{border-collapse:collapse;font-family:Arial,sans-serif;font-size:12px}th{background:#eb140c;color:#ffffff;font-weight:bold;padding:8px;border:1px solid #cccccc}td{padding:6px 8px;border:1px solid #dddddd}</style></head><body><table><thead><tr><th>#</th><th>Nombre y Apellido</th><th>Teléfono Internacional (+58)</th><th>Teléfono Original</th><th>Correo Electrónico</th><th>Sector / Zona</th><th>Dirección</th><th>Referencia</th><th>Cantidad de Pedidos</th><th>Total Gastado (USD)</th><th>Primer Pedido</th><th>Último Pedido</th><th>Historial de Platos</th><th>Autorizó WhatsApp</th></tr></thead><tbody>${trs}</tbody></table></body></html>`;
      const blob = new Blob([html], { type: 'application/vnd.ms-excel;charset=utf-8' });
      const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = `cochi-base-clientes-${today()}.xls`;
      document.body.appendChild(link); link.click();
      setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 500);
      toast(`Archivo Excel descargado con ${listToExport.length} clientes y teléfonos.`);
    },
    exportCustomersPdf() {
      const listToExport = filteredExportCustomers();
      if (!listToExport.length) { toast('No hay clientes con este filtro para exportar en PDF.', true); return; }
      const spent = c => (Array.isArray(c.orders) ? c.orders : []).filter(o => !isCancelled(o)).reduce((sum, o) => sum + (Number(o.finalTotalUSD ?? o.total) || 0), 0);
      const totalOrders = listToExport.reduce((sum, c) => sum + (Array.isArray(c.orders) ? c.orders.length : 0), 0);
      const totalRevenue = listToExport.reduce((sum, c) => sum + spent(c), 0);
      const rowsHtml = listToExport.map((c, idx) => {
        const list = Array.isArray(c.orders) ? c.orders : [];
        const itemsSummary = [...new Set(list.flatMap(o => (o.items || []).map(it => `${it.quantity}× ${it.name}`)))].slice(0, 6).join(', ');
        return `<tr>
          <td>${idx + 1}</td>
          <td><strong>${esc(c.name)}</strong>${c.email ? `<br><small>${esc(c.email)}</small>` : ''}</td>
          <td><strong>+${esc(waPhone(c.phone))}</strong><br><small>${esc(c.phone)}</small></td>
          <td>${esc(c.sector || '—')}${c.address ? `<br><small>${esc(c.address)}</small>` : ''}</td>
          <td style="text-align:center"><strong>${list.length}</strong></td>
          <td style="text-align:right"><strong>${moneyText(spent(c))}</strong></td>
          <td>${list[0] ? esc(dateTime(list[0].createdAt)) : '—'}${itemsSummary ? `<br><small>${esc(itemsSummary)}</small>` : ''}</td>
          <td style="text-align:center">${c.marketingConsent && c.marketingChannel !== 'email' ? 'Sí' : 'No'}</td>
        </tr>`;
      }).join('');
      const pdfHtml = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Base de Datos de Clientes y Teléfonos · Cochi (${today()})</title><style>
        @page{size:A4 portrait;margin:12mm}*{box-sizing:border-box}body{margin:0;font-family:Arial,Helvetica,sans-serif;color:#181614;font-size:11px;line-height:1.4}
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
        @media print{.toolbar{display:none}}
      </style></head><body>
        <div class="toolbar"><span>📄 Vista lista para guardar como PDF (${listToExport.length} clientes y teléfonos)</span><button type="button" onclick="window.print()">🖨️ Guardar como PDF / Imprimir</button></div>
        <header class="head"><div><div class="brand">COCHI · DARK KITCHEN</div><div class="sub">REPORTE DE BASE DE DATOS DE CLIENTES Y TELÉFONOS</div></div><div style="text-align:right"><div class="sub">Fecha de exportación: ${esc(today())}</div><div class="sub">Registros incluidos: ${listToExport.length}</div></div></header>
        <section class="stats">
          <div class="stat"><strong>${listToExport.length}</strong><span>Clientes / Teléfonos</span></div>
          <div class="stat"><strong>${totalOrders}</strong><span>Pedidos Registrados</span></div>
          <div class="stat"><strong>${moneyText(totalRevenue)}</strong><span>Monto Acumulado</span></div>
          <div class="stat"><strong>${listToExport.filter(c => c.marketingConsent && c.marketingChannel !== 'email').length}</strong><span>Autorizaron WhatsApp</span></div>
        </section>
        <table><thead><tr><th>#</th><th>Cliente</th><th>Teléfono (+58)</th><th>Sector / Dirección</th><th>Pedidos</th><th>Total USD</th><th>Último Pedido / Platos</th><th>WhatsApp</th></tr></thead><tbody>${rowsHtml}</tbody></table>
        <script>window.addEventListener('load',()=>setTimeout(()=>window.print(),250));<\/script>
      </body></html>`;
      const win = window.open('', '_blank', 'width=960,height=780');
      if (!win) {
        toast('Permite las ventanas emergentes para abrir y guardar el PDF.', true);
        return;
      }
      win.document.open(); win.document.write(pdfHtml); win.document.close();
      toast('Reporte PDF abierto. Elige "Guardar como PDF" en la ventana de impresión.');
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
    async refreshOrders() { orders = (await api('orders')).orders || []; knownOrderIds = new Set(orders.map(o => String(o.id))); ordersLimit = 50; updateTitle(); render(); toast('Pedidos actualizados.'); },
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
    async refreshCustomers() { customers = (await api('customers')).customers || []; render(); toast('Clientes actualizados.'); },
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
        <script>window.addEventListener('load',()=>setTimeout(()=>window.print(),250));<\/script>
      </body></html>`;
      const win = window.open('', '_blank', 'width=720,height=820');
      if (!win) { toast('Permite las ventanas emergentes para abrir la tarjeta QR.', true); return; }
      win.document.open(); win.document.write(html); win.document.close();
    },
    setSalesReportPeriod(el) {
      salesReportPeriod = el.dataset.period || 'hoy';
      render();
    },
    exportSalesCsv() {
      const range = salesReportRange(salesReportPeriod);
      const list = salesReportOrders();
      if (!list.length) { toast('No hay ventas en este período para exportar.', true); return; }
      const rows = [['Nº Comanda', 'Fecha y Hora', 'Cliente', 'Teléfono', 'Modalidad (Para llevar / Retiro o Delivery)', 'Estado de Entrega / Retiro', 'Sector', 'Dirección', 'Todo lo que pidió (Detalle completo)', 'Cant. Unidades', 'Subtotal Productos USD', 'Descuento USD', 'Cupón', 'Delivery USD', 'Total Pagado USD', 'Total Pagado Bs.', 'Tasa BCV', 'Notas']];
      list.forEach(o => {
        const units = (o.items || []).reduce((s, it) => s + (Number(it.quantity) || 0), 0);
        const paidUsd = Number(o.finalTotalUSD ?? o.total) || 0;
        const rate = orderRate(o);
        rows.push([
          o.id, dateTime(o.createdAt), o.name, `+${waPhone(o.phone)}`, orderModalityLabel(o), orderFulfillmentLabel(o),
          o.sector || '', o.address || '', formatOrderDishes(o, ' | '), units,
          csvNumber(o.productsTotal ?? o.total), csvNumber(o.discount || 0), o.couponCode || '',
          o.mode === 'pickup' ? '0,00' : (hasTotal(o) ? csvNumber(o.deliveryFeeUSD) : 'Por confirmar'),
          csvNumber(paidUsd), rate > 0 ? csvNumber(paidUsd * rate) : '', rate > 0 ? csvNumber(rate) : '', o.notes || ''
        ]);
      });
      downloadCsv(`cochi-ventas-${salesReportPeriod}-${today()}.csv`, rows);
      toast(`Reporte CSV descargado (${list.length} ventas · ${range.label}).`);
    },
    exportSalesExcel() {
      const range = salesReportRange(salesReportPeriod);
      const list = salesReportOrders();
      if (!list.length) { toast('No hay ventas en este período para exportar a Excel.', true); return; }
      const totalUnits = list.reduce((sum, o) => sum + (o.items || []).reduce((s, it) => s + (Number(it.quantity) || 0), 0), 0);
      const totalProducts = list.reduce((sum, o) => sum + (Number(o.total ?? o.productsTotal) || 0), 0);
      const totalDelivery = list.reduce((sum, o) => sum + (Number(o.deliveryFeeUSD) || 0), 0);
      const totalGrandUsd = list.reduce((sum, o) => sum + (Number(o.finalTotalUSD ?? o.total) || 0), 0);
      const totalGrandBs = list.reduce((sum, o) => sum + ((Number(o.finalTotalUSD ?? o.total) || 0) * orderRate(o)), 0);
      const pickupCount = list.filter(o => o.mode === 'pickup').length;
      const deliveryCount = list.length - pickupCount;
      const trs = list.map((o, idx) => {
        const units = (o.items || []).reduce((s, it) => s + (Number(it.quantity) || 0), 0);
        const paidUsd = Number(o.finalTotalUSD ?? o.total) || 0;
        const rate = orderRate(o);
        return `<tr>
          <td>${idx + 1}</td>
          <td><strong>${esc(o.id)}</strong></td>
          <td>${esc(dateTime(o.createdAt))}</td>
          <td>${esc(o.name)}</td>
          <td style="mso-number-format:'\\@'">+${esc(waPhone(o.phone))}</td>
          <td><strong>${esc(orderModalityLabel(o))}</strong></td>
          <td>${esc(orderFulfillmentLabel(o))}</td>
          <td>${esc(o.sector || '')}</td>
          <td>${esc(o.address || '')}</td>
          <td>${esc(formatOrderDishes(o, ' | '))}</td>
          <td style="text-align:center">${units}</td>
          <td style="text-align:right">${money(o.productsTotal ?? o.total)}</td>
          <td style="text-align:right">${money(o.discount || 0)}</td>
          <td style="text-align:right">${o.mode === 'pickup' ? '0.00' : (hasTotal(o) ? money(o.deliveryFeeUSD) : '0.00')}</td>
          <td style="text-align:right"><strong>${money(paidUsd)}</strong></td>
          <td style="text-align:right">${rate > 0 ? fmtBs(paidUsd * rate) : ''}</td>
          <td>${esc(o.notes || '')}</td>
        </tr>`;
      }).join('');
      const html = `\uFEFF<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><style>table{border-collapse:collapse;font-family:Arial,sans-serif;font-size:12px}th{background:#eb140c;color:#ffffff;font-weight:bold;padding:8px;border:1px solid #cccccc}td{padding:6px 8px;border:1px solid #dddddd}.tot td{background:#181614;color:#ffffff;font-weight:bold}</style></head><body>
        <h2>COCHI DARK KITCHEN · REPORTE DE VENTAS</h2>
        <p><strong>Período:</strong> ${esc(range.label)} · <strong>Total Pedidos:</strong> ${list.length} (${deliveryCount} Delivery / ${pickupCount} Para llevar o Retiro) · <strong>Unidades vendidas:</strong> ${totalUnits} · <strong>Total Pagado USD:</strong> $${money(totalGrandUsd)} (${totalGrandBs > 0 ? `Bs. ${fmtBs(totalGrandBs)}` : ''})</p>
        <table><thead><tr><th>#</th><th>Nº Comanda</th><th>Fecha y Hora</th><th>Cliente</th><th>Teléfono (+58)</th><th>Modalidad (Para llevar / Retiro o Delivery)</th><th>Estado (Retiró / Entregado)</th><th>Sector</th><th>Dirección</th><th>Todo lo que pidió (Platos y opciones)</th><th>Unidades</th><th>Productos (USD)</th><th>Descuento (USD)</th><th>Delivery (USD)</th><th>Total Pagado (USD)</th><th>Equivalente (Bs.)</th><th>Notas</th></tr></thead>
        <tbody>${trs}<tr class="tot"><td colspan="10">TOTALES DEL PERÍODO (${esc(range.label)})</td><td style="text-align:center">${totalUnits}</td><td style="text-align:right">$${money(totalProducts)}</td><td></td><td style="text-align:right">$${money(totalDelivery)}</td><td style="text-align:right">$${money(totalGrandUsd)}</td><td style="text-align:right">${totalGrandBs > 0 ? `Bs. ${fmtBs(totalGrandBs)}` : ''}</td><td></td></tr></tbody></table>
      </body></html>`;
      const blob = new Blob([html], { type: 'application/vnd.ms-excel;charset=utf-8' });
      const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = `cochi-reporte-ventas-${salesReportPeriod}-${today()}.xls`;
      document.body.appendChild(link); link.click();
      setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 500);
      toast(`Reporte Excel descargado (${list.length} ventas · ${range.label}).`);
    },
    exportSalesPdf() {
      const range = salesReportRange(salesReportPeriod);
      const list = salesReportOrders();
      if (!list.length) { toast('No hay ventas en este período para exportar a PDF.', true); return; }
      const totalUnits = list.reduce((sum, o) => sum + (o.items || []).reduce((s, it) => s + (Number(it.quantity) || 0), 0), 0);
      const totalProducts = list.reduce((sum, o) => sum + (Number(o.total ?? o.productsTotal) || 0), 0);
      const totalDelivery = list.reduce((sum, o) => sum + (Number(o.deliveryFeeUSD) || 0), 0);
      const totalGrandUsd = list.reduce((sum, o) => sum + (Number(o.finalTotalUSD ?? o.total) || 0), 0);
      const totalGrandBs = list.reduce((sum, o) => sum + ((Number(o.finalTotalUSD ?? o.total) || 0) * orderRate(o)), 0);
      const pickupCount = list.filter(o => o.mode === 'pickup').length;
      const deliveryCount = list.length - pickupCount;
      const dishSummaryMap = new Map();
      list.forEach(o => (o.items || []).forEach(it => {
        const cur = dishSummaryMap.get(it.name) || { qty: 0, usd: 0 };
        cur.qty += Number(it.quantity) || 0;
        cur.usd += Number(it.lineTotal ?? (Number(it.unitPrice || 0) * Number(it.quantity || 1))) || 0;
        dishSummaryMap.set(it.name, cur);
      }));
      const dishRows = [...dishSummaryMap.entries()].sort((a, b) => b[1].qty - a[1].qty).map(([name, v]) => `<tr><td>${esc(name)}</td><td style="text-align:center"><strong>${v.qty}</strong></td><td style="text-align:right">${moneyText(v.usd)}</td></tr>`).join('');
      const rowsHtml = list.map((o, idx) => {
        const paidUsd = Number(o.finalTotalUSD ?? o.total) || 0;
        const rate = orderRate(o);
        return `<tr>
          <td>${idx + 1}</td>
          <td><strong>${esc(o.id)}</strong><br><small>${esc(dateTime(o.createdAt))}</small></td>
          <td><strong>${esc(o.name)}</strong><br><small>+${esc(waPhone(o.phone))}</small>${o.sector ? `<br><small>${esc(o.sector)}${o.address ? ` · ${esc(o.address)}` : ''}</small>` : ''}</td>
          <td><strong>${esc(orderModalityLabel(o))}</strong><br><small>${esc(orderFulfillmentLabel(o))}</small></td>
          <td>${esc(formatOrderDishes(o, ' · '))}${o.notes ? `<br><small><em>Nota: ${esc(o.notes)}</em></small>` : ''}</td>
          <td style="text-align:right;white-space:nowrap"><strong>${moneyText(paidUsd)}</strong><br><small>Prod: ${moneyText(o.total ?? o.productsTotal)}${o.mode === 'pickup' ? ' · Retiro $0' : ` · Deliv: ${hasTotal(o) ? moneyText(o.deliveryFeeUSD) : 'Por conf.'}`}</small>${rate > 0 ? `<br><small>Bs. ${fmtBs(paidUsd * rate)}</small>` : ''}</td>
        </tr>`;
      }).join('');
      const pdfHtml = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Reporte de Ventas · Cochi (${esc(range.label)})</title><style>
        @page{size:A4 landscape;margin:10mm}*{box-sizing:border-box}body{margin:0;font-family:Arial,Helvetica,sans-serif;color:#181614;font-size:10.5px;line-height:1.38}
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
        @media print{.toolbar{display:none}}
      </style></head><body>
        <div class="toolbar"><span>📄 Reporte de Ventas listo para guardar en PDF (${esc(range.label)} · ${list.length} pedidos)</span><button type="button" onclick="window.print()">🖨️ Guardar como PDF / Imprimir</button></div>
        <header class="head">
          <div><div class="brand">COCHI · DARK KITCHEN</div><div class="sub">REPORTE DETALLADO DE VENTAS · ${esc(range.label.toUpperCase())}</div></div>
          <div style="text-align:right"><div class="sub">Generado: ${esc(dateTime(new Date().toISOString()))}</div><div class="sub">${deliveryCount} Delivery · ${pickupCount} Para llevar / Retiro</div></div>
        </header>
        <section class="stats">
          <div class="stat"><strong>${list.length}</strong><span>Total Pedidos (${deliveryCount} Deliv / ${pickupCount} Retiro)</span></div>
          <div class="stat"><strong>${totalUnits} uds.</strong><span>Platos Vendidos</span></div>
          <div class="stat"><strong>${moneyText(totalProducts)}</strong><span>Subtotal Productos</span></div>
          <div class="stat"><strong>${moneyText(totalDelivery)}</strong><span>Total Delivery</span></div>
          <div class="stat"><strong>${moneyText(totalGrandUsd)}</strong><span>Total Cobrado (${totalGrandBs > 0 ? `Bs. ${fmtBs(totalGrandBs)}` : 'USD'})</span></div>
        </section>
        <table>
          <thead><tr><th>#</th><th>Comanda / Fecha</th><th>Cliente / Contacto</th><th>Modalidad (Para llevar / Retiro o Delivery)</th><th>Todo lo que pidió (Detalle completo)</th><th style="text-align:right">Lo que pagó</th></tr></thead>
          <tbody>${rowsHtml}<tr class="tot"><td colspan="4">GRAN TOTAL DEL PERÍODO (${list.length} pedidos · ${totalUnits} unidades)</td><td>Productos: ${moneyText(totalProducts)} · Delivery: ${moneyText(totalDelivery)}</td><td style="text-align:right">${moneyText(totalGrandUsd)}${totalGrandBs > 0 ? `<br>Bs. ${fmtBs(totalGrandBs)}` : ''}</td></tr></tbody>
        </table>
        ${dishRows ? `<h3>Resumen de platos vendidos en este período</h3><table style="max-width:480px"><thead><tr><th>Plato</th><th style="text-align:center">Unidades</th><th style="text-align:right">Monto USD</th></tr></thead><tbody>${dishRows}</tbody></table>` : ''}
        <script>window.addEventListener('load',()=>setTimeout(()=>window.print(),250));<\/script>
      </body></html>`;
      const win = window.open('', '_blank', 'width=1080,height=800');
      if (!win) { toast('Permite las ventanas emergentes para abrir y guardar el reporte PDF.', true); return; }
      win.document.open(); win.document.write(pdfHtml); win.document.close();
      toast('Reporte de ventas en PDF abierto. Elige "Guardar como PDF" en la ventana de impresión.');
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
    if (event.target.matches('[data-customer-select]')) {
      const id = String(event.target.dataset.customerSelect);
      if (event.target.checked) selectedCustomerIds.add(id); else selectedCustomerIds.delete(id);
      campaignLinksReady = false; render(); return;
    }
    if (event.target.id === 'statsPeriod') { statsPeriod = event.target.value; render(); return; }
    if (event.target.id === 'salesReportStatusSelect') { salesReportStatus = event.target.value; render(); return; }
    if (event.target.id === 'ordersToday') { ordersToday = event.target.checked; render(); return; }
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
  // Vista previa: Esc la cierra, tocar el fondo oscuro también, y Tab no se escapa hacia la página de atrás.
  document.addEventListener('click', event => { if (preview && event.target.id === 'receiptModal') closePreview(); });
  document.addEventListener('keydown', event => {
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
    data.cp = await api('coupons').then(r => r.coupons).catch(() => ({ enabled: false, coupons: [] }));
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

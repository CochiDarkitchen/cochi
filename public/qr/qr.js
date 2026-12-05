(() => {
  'use strict';

  const $ = s => document.querySelector(s);

  const DEFAULTS = {
    whatsappNumber: '584242246392',
    qrLinks: {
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
    }
  };

  function showToast(text) {
    const el = $('#qrToast');
    if (!el) return;
    el.textContent = text;
    el.hidden = false;
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => { el.hidden = true; }, 3000);
  }

  function applyTheme(theme = {}) {
    const allowed = ['original', 'black-friday', 'navidad', 'ano-nuevo', 'san-valentin'];
    const preset = allowed.includes(theme.preset) ? theme.preset : 'original';
    document.documentElement.dataset.cochiTheme = preset;
    const iso = $('#qrIsotipo');
    if (iso) {
      const defaultIso = preset === 'black-friday'
        ? '/assets/brand/cochi-isotipo-black-friday.png'
        : preset === 'navidad'
          ? '/assets/brand/cochi-isotipo-navidad.png'
          : '/assets/brand/cochi-isotipo-red.png';
      iso.src = theme.isotipo || defaultIso;
    }
    const wordmark = $('#qrWordmark');
    if (wordmark) {
      wordmark.src = theme.logoHeader || (['navidad', 'ano-nuevo'].includes(preset) ? '/assets/brand/cochi-logo-cream.png' : '/assets/brand/cochi-logo-red.png');
    }
  }

  function normalizeIgUrl(raw) {
    const text = String(raw || '').trim();
    if (!text) return 'https://www.instagram.com/cochi';
    if (/^https?:\/\//i.test(text)) return text;
    const handle = text.replace(/^@+/, '').replace(/[^a-zA-Z0-9._]/g, '');
    return handle ? `https://www.instagram.com/${handle}` : 'https://www.instagram.com/cochi';
  }

  function extractIgHandle(url) {
    const m = /instagram\.com\/([a-zA-Z0-9._]+)/i.exec(String(url || ''));
    return m && m[1] ? `@${m[1]}` : 'INSTAGRAM OFICIAL';
  }

  function updateLiveBadge(settings) {
    const live = $('#qrLiveStatus');
    if (!live) return;
    if (settings.ordersPaused) {
      live.className = 'qr-live is-reserve';
      live.innerHTML = '<i aria-hidden="true"></i><strong>En pausa</strong>';
      return;
    }
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Caracas', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
    const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
    const time = `${p.hour}:${p.minute}`;
    const list = Array.isArray(settings.schedule) && settings.schedule.length === 7 ? settings.schedule : [0,1,2,3,4,5,6].map(d => ({ day: d, open: [0,5,6].includes(d), from: '00:00', to: '23:59' }));
    const endOf = d => (d.to === '23:59' ? '24:00' : d.to);
    const today = list.find(d => d.day === day);
    const open = today && today.open && (today.from < endOf(today) ? time >= today.from && time < endOf(today) : time >= today.from);
    if (open) {
      live.className = 'qr-live';
      live.innerHTML = '<i aria-hidden="true"></i><strong>Abierto hoy</strong>';
    } else {
      live.className = 'qr-live is-reserve';
      live.innerHTML = '<i aria-hidden="true"></i><strong>Reservas activas</strong>';
    }
  }

  function renderSettings(settings) {
    applyTheme(settings.theme || {});
    updateLiveBadge(settings);
    const qr = { ...DEFAULTS.qrLinks, ...(settings.qrLinks || {}) };

    if ($('#qrBadge')) $('#qrBadge').textContent = qr.badge || DEFAULTS.qrLinks.badge;
    if ($('#qrTitle')) {
      const words = String(qr.title || DEFAULTS.qrLinks.title).trim().split(/\s+/);
      $('#qrTitle').innerHTML = words.length > 1
        ? `${words.slice(0, -1).join(' ')} <em>${words[words.length - 1]}.</em>`
        : words[0];
    }
    if ($('#qrTagline')) $('#qrTagline').textContent = qr.tagline || DEFAULTS.qrLinks.tagline;

    // 1. Enlace al Menú Digital / Web
    const menuLink = $('#qrLinkMenu');
    if (menuLink) menuLink.href = qr.menuUrl || '/';
    if ($('#qrMenuLabel')) $('#qrMenuLabel').textContent = qr.menuLabel || DEFAULTS.qrLinks.menuLabel;
    if ($('#qrMenuSub')) $('#qrMenuSub').textContent = qr.menuSub || DEFAULTS.qrLinks.menuSub;

    // 2. Enlace directo a WhatsApp
    const rawWa = String(qr.whatsappNumber || settings.whatsappNumber || DEFAULTS.whatsappNumber).replace(/\D/g, '');
    const waPhone = /^0\d{10}$/.test(rawWa) ? `58${rawWa.slice(1)}` : /^4\d{9}$/.test(rawWa) ? `58${rawWa}` : rawWa;
    const waMsg = String(qr.whatsappMessage || DEFAULTS.qrLinks.whatsappMessage).trim();
    const waUrl = `https://wa.me/${waPhone}${waMsg ? `?text=${encodeURIComponent(waMsg)}` : ''}`;
    const waLink = $('#qrLinkWhatsapp');
    if (waLink) waLink.href = waUrl;
    if ($('#qrWaLabel')) $('#qrWaLabel').textContent = qr.whatsappLabel || DEFAULTS.qrLinks.whatsappLabel;
    if ($('#qrWaSub')) $('#qrWaSub').textContent = qr.whatsappSub || DEFAULTS.qrLinks.whatsappSub;

    // 3. Enlace directo a Instagram
    const igUrl = normalizeIgUrl(qr.instagramUrl);
    const igLink = $('#qrLinkInstagram');
    if (igLink) igLink.href = igUrl;
    if ($('#qrIgHandle')) $('#qrIgHandle').textContent = `INSTAGRAM · ${extractIgHandle(igUrl)}`;
    if ($('#qrIgLabel')) $('#qrIgLabel').textContent = qr.instagramLabel || DEFAULTS.qrLinks.instagramLabel;
    if ($('#qrIgSub')) $('#qrIgSub').textContent = qr.instagramSub || DEFAULTS.qrLinks.instagramSub;

    if ($('#qrCardNote')) $('#qrCardNote').textContent = qr.cardNote || DEFAULTS.qrLinks.cardNote;

    // Píldora del descuento por el día de hoy si está activo
    const dd = settings.dailyDiscount;
    const dealPill = $('#qrDealPill'), dealText = $('#qrDealText');
    if (dealPill && dealText) {
      const hasDeal = dd && dd.enabled !== false && Number(dd.percent) > 0;
      dealPill.hidden = !hasDeal;
      if (hasDeal) dealText.textContent = `Hoy -${dd.percent}% en platos seleccionados · Ver ofertas`;
    }
  }

  async function init() {
    let settings = DEFAULTS;
    try {
      const apiData = await fetch('/api/content', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
      if (apiData && apiData.settings) settings = { ...DEFAULTS, ...apiData.settings };
      else {
        const localSettings = await fetch('/data/settings.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
        if (localSettings) settings = { ...DEFAULTS, ...localSettings };
      }
    } catch { /* usa valores por defecto */ }
    renderSettings(settings);

    const qrTargetUrl = `${location.origin}/qr`;
    if ($('#qrUrlText')) $('#qrUrlText').textContent = qrTargetUrl.replace(/^https?:\/\//, '');
    if (window.CochiQR && $('#qrSvgBox')) {
      $('#qrSvgBox').innerHTML = window.CochiQR.toSvg(qrTargetUrl, { fg: '#181614', bg: '#ffffff', margin: 3 });
    }

    const modal = $('#qrModal');
    $('#openQrModalBtn')?.addEventListener('click', () => { modal?.showModal(); });
    $('#closeQrModalBtn')?.addEventListener('click', () => { modal?.close(); });
    modal?.addEventListener('click', e => { if (e.target === modal) modal.close(); });

    $('#shareQrCardBtn')?.addEventListener('click', async () => {
      const shareData = {
        title: 'Cochi · Enlaces Oficiales',
        text: 'Menú digital, WhatsApp e Instagram oficial de Cochi Dark Kitchen:',
        url: qrTargetUrl
      };
      if (navigator.share) {
        try { await navigator.share(shareData); return; } catch { /* cancelado */ }
      }
      try {
        await navigator.clipboard.writeText(qrTargetUrl);
        showToast('Enlace /qr copiado al portapapeles.');
      } catch {
        showToast(qrTargetUrl);
      }
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();

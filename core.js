/* ╔══════════════════════════════════════════════════════════════════════════╗
   ║  core.js — иконка ПЧТ, App, шина bus, утилиты, IndexedDB, PWA (только ПК) ║
   ╚══════════════════════════════════════════════════════════════════════════╝ */
const PHT_ICON_SVG = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 512 512' width='512' height='512'><defs><linearGradient id='p' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#8b5cf6'/><stop offset='.45' stop-color='#7c3aed'/><stop offset='.8' stop-color='#4338ca'/><stop offset='1' stop-color='#312e81'/></linearGradient></defs><rect width='512' height='512' rx='115' fill='url(#p)'/><text x='256' y='322' fill='#ffffff' font-family='sans-serif' font-weight='900' font-size='185' text-anchor='middle'>ПЧТ</text><circle cx='84' cy='84' r='26' fill='#fb7185'/><circle cx='428' cy='84' r='26' fill='#fbbf24'/><circle cx='428' cy='428' r='26' fill='#38bdf8'/></svg>";
const PHT_ICON_URI = 'data:image/svg+xml,' + encodeURIComponent(PHT_ICON_SVG);

const getAppIconDataUrl = (() => {
  const cache = {};
  return function getAppIconDataUrl(size){
    size = size || 192;
    if (cache[size]) return cache[size];
    const S = size, k = S / 512;
    const c = document.createElement('canvas'); c.width = c.height = S;
    const x = c.getContext('2d');
    const r = 115 * k;
    x.beginPath();
    x.moveTo(r, 0); x.lineTo(S - r, 0); x.quadraticCurveTo(S, 0, S, r);
    x.lineTo(S, S - r); x.quadraticCurveTo(S, S, S - r, S);
    x.lineTo(r, S); x.quadraticCurveTo(0, S, 0, S - r);
    x.lineTo(0, r); x.quadraticCurveTo(0, 0, r, 0); x.closePath();
    const g = x.createLinearGradient(0, 0, 0, S);
    g.addColorStop(0, '#8b5cf6'); g.addColorStop(.45, '#7c3aed');
    g.addColorStop(.8, '#4338ca'); g.addColorStop(1, '#312e81');
    x.fillStyle = g; x.fill();
    x.fillStyle = '#ffffff';
    x.font = '900 ' + Math.round(185 * k) + 'px sans-serif';
    x.textAlign = 'center'; x.textBaseline = 'alphabetic';
    x.fillText('ПЧТ', S / 2, 322 * k);
    const dots = [[84, 84, '#fb7185'], [428, 84, '#fbbf24'], [428, 428, '#38bdf8']];
    dots.forEach(d => {
      x.fillStyle = d[2];
      x.beginPath(); x.arc(d[0] * k, d[1] * k, 26 * k, 0, Math.PI * 2); x.fill();
    });
    const url = c.toDataURL('image/png');
    cache[size] = url;
    return url;
  };
})();

let myPermanentUserId = null;

const App = (() => {
  const L = {};
  const bus = {
    on(e, f){ (L[e] = L[e] || []).push(f); return () => bus.off(e, f); },
    off(e, f){ L[e] = (L[e] || []).filter(x => x !== f); },
    emit(e, d){ (L[e] || []).slice().forEach(f => { try { f(d); } catch(err){ console.warn('[AppBus]', e, err); } }); }
  };
  const modules = {};
  const sessionId = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
    : 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  let deviceId = null;
  try { deviceId = localStorage.getItem('pht_device'); } catch(e){}
  if (!deviceId) { deviceId = 'd' + Math.random().toString(36).slice(2, 10); try { localStorage.setItem('pht_device', deviceId); } catch(e){} }
  try { myPermanentUserId = localStorage.getItem('pht_pid'); } catch(e){}
  if (!myPermanentUserId) {
    myPermanentUserId = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    try { localStorage.setItem('pht_pid', myPermanentUserId); } catch(e){}
  }
  let mySessions = [];
  try { mySessions = JSON.parse(localStorage.getItem('pht_sessions') || '[]'); } catch(e){ mySessions = []; }
  if (!Array.isArray(mySessions)) mySessions = [];
  if (mySessions.indexOf(sessionId) < 0) mySessions.push(sessionId);
  while (mySessions.length > 40) mySessions.shift();
  try { localStorage.setItem('pht_sessions', JSON.stringify(mySessions)); } catch(e){}
  const isMobile = window.matchMedia('(max-width:768px)').matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const state = {
    me: { id: sessionId, permanentId: myPermanentUserId, deviceId, device: isMobile ? 'mobile' : 'desktop',
          name: 'Аноним', avatar: null, theme: 1, lang: 'ru', icons: 'emoji', wm: true, holiday: 'newyear' },
    sound: { micId: '', noise: true, echo: true, agc: true, bitrate: 48, outVol: 100, muted: false },
    notify: false, peoplePanel: false,
    draft: null,
    room: 'general', peers: new Map(), profiles: new Map(), inCall: false, inGame: false
  };
  let db = null;
  function idb(){ return new Promise(res => {
    if (db) return res(db);
    if (!window.indexedDB) return res(null);
    const rq = indexedDB.open('pht-v16', 1);
    rq.onupgradeneeded = () => { if (!rq.result.objectStoreNames.contains('kv')) rq.result.createObjectStore('kv'); };
    rq.onsuccess = () => { db = rq.result; res(db); };
    rq.onerror = () => res(null);
  }); }
  async function sget(k){
    const d = await idb();
    if (!d) { try { return JSON.parse(localStorage.getItem('pht_' + k)); } catch(e){ return null; } }
    return new Promise(res => { const rq = d.transaction('kv').objectStore('kv').get(k); rq.onsuccess = () => res(rq.result ?? null); rq.onerror = () => res(null); });
  }
  async function sset(k, v){
    try { localStorage.setItem('pht_' + k, JSON.stringify(v)); } catch(e){}
    const d = await idb(); if (!d) return;
    return new Promise(res => { const tx = d.transaction('kv', 'readwrite').objectStore('kv').put(v, k); tx.onsuccess = () => res(); tx.onerror = () => res(); });
  }
  async function ensurePermanentId(){
    const stored = await sget('permanent_id');
    if (stored && typeof stored === 'string') myPermanentUserId = stored;
    else await sset('permanent_id', myPermanentUserId);
    state.me.permanentId = myPermanentUserId;
    try { localStorage.setItem('pht_pid', myPermanentUserId); } catch(e){}
    await sset('my_sessions', mySessions);
    return myPermanentUserId;
  }
  const dict = AppConfig.DICT;
  const t = k => (dict[state.me.lang] || dict.ru)[k] || dict.ru[k] || k;
  const tSys = (k, p) => t(k).replace(/\{(\w+)\}/g, (m, n) => (p && p[n] !== undefined) ? p[n] : '');
  function sysText(el){
    const base = t(el.dataset.sys);
    const raw = el.dataset.raw || '';
    const ek = el.dataset.err ? 'err_' + el.dataset.err : '';
    const ex = ek && dict.ru[ek] ? t(ek) : '';
    return base + (raw ? ' — ' + raw : '') + (ex ? ' · ' + ex : '');
  }
  function applyI18n(root){
    const r = root || document;
    r.querySelectorAll('[data-i18n]').forEach(el => el.textContent = t(el.dataset.i18n));
    r.querySelectorAll('[data-i18n-ph]').forEach(el => el.placeholder = t(el.dataset.i18nPh));
    r.querySelectorAll('[data-i18n-title]').forEach(el => el.title = t(el.dataset.i18nTitle));
    r.querySelectorAll('.sys[data-sys]').forEach(el => { el.textContent = sysText(el); });
    r.querySelectorAll('.hist-div .hd-txt').forEach(el => { el.textContent = t('histDivider'); });
    document.documentElement.lang = state.me.lang;
  }
  const $ = id => document.getElementById(id);
  function fmtBytes(b){
    if (!b && b !== 0) return '—';
    if (b < 1024) return b + ' B';
    if (b < 1048576) return (b / 1024).toFixed(1) + ' KB';
    if (b < 1073741824) return (b / 1048576).toFixed(1) + ' MB';
    return (b / 1073741824).toFixed(2) + ' GB';
  }
  function fmtTime(s){
    if (!isFinite(s) || s < 0) return '—';
    s = Math.round(s);
    if (s < 60) return s + 's';
    if (s < 3600) return Math.floor(s / 60) + 'm ' + (s % 60) + 's';
    return Math.floor(s / 3600) + 'h ' + Math.floor((s % 3600) / 60) + 'm';
  }
  const uid = () => Math.random().toString(36).slice(2, 10);
  const newMsgId = () => 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
  function act(name, ...args){
    for (const k in modules) { const api = modules[k]; if (api && typeof api[name] === 'function') return api[name](...args); }
    console.warn('[App.act] no handler:', name);
  }
  function toast(msg, ms){ bus.emit('ui:toast', { msg, ms }); }
  return { bus, state, modules, register(n, api){ modules[n] = api; bus.emit('module:' + n, api); },
           get: n => modules[n] || null, $, t, tSys, sysText, applyI18n, sget, sset, toast, act, CFG, fmtBytes, fmtTime, uid, newMsgId,
           ensurePermanentId, mySessions, getAppIconDataUrl, PHT_ICON_URI, PHT_ICON_SVG };
})();

/* ╔══════════════════════════════════════════════════════════════════════════╗
   ║  PWAModule — манифест и установка ТОЛЬКО на ПК (защита Xiaomi / POCO)     ║
   ╚══════════════════════════════════════════════════════════════════════════╝ */
(function PWAModule(){
  const { state, $, t, bus } = App;
  const isDesktop = window.innerWidth > 768 && !/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  let deferredPrompt = null, installed = false, dismissed = false;
  function isStandalone(){
    return window.matchMedia('(display-mode: standalone)').matches
      || window.matchMedia('(display-mode: fullscreen)').matches
      || window.matchMedia('(display-mode: minimal-ui)').matches
      || window.matchMedia('(display-mode: window-controls-overlay)').matches
      || window.navigator.standalone === true;
  }
  function isMobileUA(){ return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || state.me.device === 'mobile'; }
  function syncManifest(){
    if (!isDesktop) return;
    try {
      let link = $('manifestLink');
      if (!link) {
        link = document.createElement('link');
        link.id = 'manifestLink';
        link.rel = 'manifest';
        document.head.appendChild(link);
      }
      const m = {
        name: 'ПЧТ', short_name: 'ПЧТ', display: 'standalone',
        background_color: '#0f172a', theme_color: '#0f172a',
        icons: [
          { src: App.PHT_ICON_URI, sizes: '512x512', type: 'image/svg+xml', purpose: 'any' },
          { src: App.PHT_ICON_URI, sizes: '512x512', type: 'image/svg+xml', purpose: 'maskable' },
          { src: App.getAppIconDataUrl(192), sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: App.getAppIconDataUrl(512), sizes: '512x512', type: 'image/png', purpose: 'any' }
        ]
      };
      if (location.protocol.startsWith('http')) {
        const base = location.href.split('#')[0].split('?')[0];
        m.start_url = base;
        m.scope = base.replace(/[^/]*$/, '');
      }
      link.href = 'data:application/manifest+json;charset=utf-8,' + encodeURIComponent(JSON.stringify(m));
    } catch(e){}
  }
  async function install(){
    if (!isDesktop) return;
    if (deferredPrompt) {
      try {
        deferredPrompt.prompt();
        const res = await deferredPrompt.userChoice;
        if (res && res.outcome === 'accepted') { App.toast('✅ ' + t('pwaDone')); dismissed = true; App.sset('pwa_banner_off', 1); }
      } catch(e){}
      deferredPrompt = null; refreshUI();
      return;
    }
    App.toast(t('pwaHint'), 5600);
  }
  async function dismiss(){ dismissed = true; await App.sset('pwa_banner_off', 1); refreshUI(); }
  function refreshUI(){
    const st = $('pwaState'), btn = $('pwaInstallBtn'), banner = $('pwaBanner');
    installed = isStandalone();
    document.body.classList.toggle('pwa', installed);
    if (st) {
      let txt;
      if (installed) txt = t('pwaInstalled');
      else if (!isDesktop) txt = t('pwaMenu');
      else if (!location.protocol.startsWith('http')) txt = t('pwaFile');
      else if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') txt = t('pwaInsecure');
      else if (deferredPrompt) txt = t('pwaReady');
      else txt = t('pwaMenu');
      st.textContent = txt;
    }
    const canOffer = isDesktop && !installed && location.protocol.startsWith('http') && (deferredPrompt || isMobileUA());
    if (btn) btn.style.display = canOffer ? 'block' : 'none';
    if (banner) banner.classList.toggle('on', !!(canOffer && !dismissed));
    bus.emit('layout:changed');
  }
  window.addEventListener('beforeinstallprompt', e => {
    if (!isDesktop) return;
    e.preventDefault(); deferredPrompt = e; refreshUI();
  });
  window.addEventListener('appinstalled', () => {
    if (!isDesktop) return;
    deferredPrompt = null; installed = true; dismissed = true; App.sset('pwa_banner_off', 1); refreshUI(); App.toast('✅ ' + t('pwaDone'));
  });
  try {
    ['(display-mode: standalone)','(display-mode: minimal-ui)','(display-mode: fullscreen)'].forEach(q => window.matchMedia(q).addEventListener('change', refreshUI));
  } catch(e){}
  bus.on('lang:changed', () => { syncManifest(); refreshUI(); });
  document.addEventListener('DOMContentLoaded', async () => {
    dismissed = !!(await App.sget('pwa_banner_off'));
    document.body.classList.toggle('pwa', isStandalone());
    syncManifest(); refreshUI();
  });
  App.register('pwa', { install, pwaInstall: install, pwaDismiss: dismiss, refreshUI, isStandalone });
})();
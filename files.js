/* ╔══════════════════════════════════════════════════════════════════════════╗
   ║  files.js — FileP2PModule: гибрид HTTPS (<=10 МБ) + P2P (>10 МБ, до 1 ГБ) ║
   ║  HTTPS: Supabase Broadcast, Base64, чанки 24 КБ / 35 мс — обход mDNS и    ║
   ║         виртуального адаптера Radmin VPN.                               ║
   ║  P2P:   только бесплатные STUN, чанки 16 КБ, порог 256 КБ, writeChain,   ║
   ║         6 секунд ожидания перед сбросом по iceConnectionState=failed.   ║
   ╚══════════════════════════════════════════════════════════════════════════╝ */
(function FileP2PModule(){
  const { bus, state, $, t } = App;

  const HTTPS_LIMIT = 10 * 1024 * 1024;   /* 10 МБ — граница маршрутизации */
  const HTTPS_CHUNK = 24576;              /* 24 КБ (кратно 3 → чистый Base64) */
  const HTTPS_DELAY = 35;                 /* мс между чанками */
  const CHUNK = 16384;                    /* 16 КБ — P2P */
  const LOW_WATER = 65536;                /* bufferedAmountLowThreshold */
  const HIGH_WATER = 262144;              /* 256 КБ — верхний порог буфера */
  const ICE_GRACE = 6000;                 /* 6 с ожидания перед сбросом P2P */

  const transfers = new Map();
  const orphanIce = new Map();            /* кандидаты, пришедшие раньше file-offer */
  let pendingFile = null, pendingIncoming = null;

  const net = () => App.get('net');
  const canStream = () => typeof window.showSaveFilePicker === 'function' && state.me.device !== 'mobile';
  function pickFile(){ if (net()) $('fileInput').click(); }
  function ctrl(T, obj){ try { const dc = T && T.dc; if (dc && dc.readyState === 'open') dc.send(JSON.stringify(obj)); } catch(e){} }

  function p2pBlockedMsg(){
    return state.me.lang === 'en'
      ? 'P2P is blocked (turn off VPN/Radmin or check Wi-Fi)'
      : 'P2P заблокирован (отключите VPN/Radmin или проверьте Wi-Fi)';
  }
  function httpsHintText(){
    return state.me.lang === 'en'
      ? 'Up to 10 MB the file travels over HTTPS (Supabase Broadcast): no WebRTC, so Firefox mDNS and Radmin VPN cannot block it.'
      : 'До 10 МБ файл идёт по HTTPS (Supabase Broadcast): без WebRTC, поэтому mDNS Firefox и Radmin VPN не мешают.';
  }
  function p2pHintText(){
    return state.me.lang === 'en'
      ? 'Over 10 MB the file goes direct P2P (free STUN, no TURN traffic). On desktop it streams to disk, on phones it is saved as a safe Blob.'
      : 'Свыше 10 МБ файл идёт напрямую P2P (бесплатные STUN, без расхода TURN). На ПК пишется на диск, на телефоне — безопасным Blob.';
  }
  function lostMsg(){
    return state.me.lang === 'en' ? 'Transfer incomplete: some chunks were lost' : 'Передача не завершена: часть чанков потеряна';
  }
  function modeLabel(T){
    const tag = T && T.viaHttps ? 'HTTPS' : 'P2P';
    return (T && T.dir === 'out' ? '📤 ' : '📥 ') + tag + ' · ';
  }

  /* ── Base64 без переполнения стека (порции по 8192 байта) ── */
  function bytesToBase64(bytes){
    let bin = '';
    const step = 8192;
    for (let i = 0; i < bytes.length; i += step) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + step, bytes.length)));
    }
    return btoa(bin);
  }
  function base64ToBytes(b64){
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function b64Bytes(str){
    if (!str) return 0;
    let pad = 0;
    if (str.charAt(str.length - 1) === '=') pad++;
    if (str.charAt(str.length - 2) === '=') pad++;
    return Math.floor(str.length * 3 / 4) - pad;
  }

  /* ready уходит только когда «Принять» нажато И канал реально открыт */
  function sendReady(T){
    if (!T || T.readySent || !T.started || T.cancelled) return;
    const dc = T.dc;
    if (!dc || dc.readyState !== 'open') return;
    T.readySent = true;
    ctrl(T, { type: 'ready' });
  }

  function card(T){
    if (T.el && T.el.isConnected) return T.el;
    const el = document.createElement('div'); el.className = 'tr-card';
    const top = document.createElement('div'); top.className = 'tr-top';
    const ico = document.createElement('span'); ico.className = 'tr-ico'; ico.textContent = T.dir === 'out' ? '📤' : '📥';
    const nm = document.createElement('span'); nm.className = 'tr-name'; nm.textContent = T.name;
    const x = document.createElement('button'); x.className = 'tr-x'; x.textContent = '✕'; x.title = t('cancel');
    x.onclick = ev => { ev.stopPropagation(); ev.preventDefault(); cancelTransfer(T.id, true); };
    top.append(ico, nm, x);
    const bar = document.createElement('div'); bar.className = 'tr-bar'; const fill = document.createElement('i'); bar.appendChild(fill);
    const meta = document.createElement('div'); meta.className = 'tr-meta';
    const l = document.createElement('span'); const r = document.createElement('span'); meta.append(l, r);
    el.append(top, bar, meta); $('transferDock').appendChild(el);
    T.el = el; T.fill = fill; T.l = l; T.r = r; T.x = x;
    return el;
  }
  function paint(T){
    card(T);
    const pct = T.size ? Math.min(100, (T.doneBytes / T.size) * 100) : 0;
    T.fill.style.width = pct.toFixed(1) + '%';
    const now = performance.now();
    if (!T.t0) { T.t0 = now; T.b0 = T.doneBytes; }
    if (now - T.t0 > 500) { T.speed = (T.doneBytes - T.b0) / ((now - T.t0) / 1000); T.t0 = now; T.b0 = T.doneBytes; }
    const sp = T.speed || 0;
    T.l.textContent = modeLabel(T) + pct.toFixed(1) + '% · ' + App.fmtBytes(T.doneBytes) + ' / ' + App.fmtBytes(T.size);
    T.r.textContent = sp ? App.fmtBytes(sp) + '/s' : (T.waiting ? t('fileWaiting') : '—');
  }
  function finishCard(T, ok, label, saveUrl){
    card(T);
    T.el.classList.add(ok ? 'done' : 'fail');
    T.fill.style.width = '100%';
    T.l.textContent = label; T.r.textContent = App.fmtBytes(T.size);
    if (saveUrl) {
      const a = document.createElement('a'); a.className = 'tr-save'; a.href = saveUrl; a.download = T.name;
      a.textContent = '⬇ ' + t('fileTapSave'); T.el.appendChild(a);
    }
    T.x.onclick = ev => { ev.stopPropagation(); ev.preventDefault(); dropCard(T); };
    if (!saveUrl) setTimeout(() => { if (T.el) { T.el.remove(); T.el = null; transfers.delete(T.id); } }, ok ? 7000 : 14000);
  }

  /* только бесплатные STUN — ключи Metered TURN не используются */
  function newFilePc(remoteId, T){
    const pc = new RTCPeerConnection({
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' }
      ]
    });
    T.pc = pc;
    if (!Array.isArray(T.pendingIce)) T.pendingIce = [];
    pc.onicecandidate = ev => {
      if (ev.candidate) net().send('file-ice', { to: remoteId, tid: T.id, candidate: ev.candidate.toJSON() });
    };
    pc.oniceconnectionstatechange = () => {
      try {
        const s = pc.iceConnectionState;
        if (s === 'connected' || s === 'completed') {
          T.iceFailed = false;
          clearTimeout(T.iceGraceT); T.iceGraceT = null;
          return;
        }
        if (s === 'failed') armIceGrace(T);
      } catch(e){}
    };
    pc.onconnectionstatechange = () => {
      try {
        const cs = pc.connectionState;
        if (cs === 'connected') { T.iceFailed = false; clearTimeout(T.iceGraceT); T.iceGraceT = null; return; }
        if (cs === 'failed') { armIceGrace(T); return; }
        if (cs === 'closed' && !T.finished) fail(T, T.iceFailed ? p2pBlockedMsg() : '');
      } catch(e){}
    };
    return pc;
  }
  /* Firefox / Radmin VPN: не рвём передачу мгновенно — ждём 6 секунд */
  function armIceGrace(T){
    if (!T || T.finished || T.cancelled) return;
    T.iceFailed = true;
    if (T.iceGraceT) return;
    T.iceGraceT = setTimeout(() => {
      T.iceGraceT = null;
      if (!T || T.finished || T.cancelled) return;
      let st = '';
      try { st = T.pc ? T.pc.iceConnectionState : ''; } catch(e){}
      if (st === 'failed' || st === 'closed' || !T.pc) fail(T, p2pBlockedMsg());
      else T.iceFailed = false;
    }, ICE_GRACE);
  }
  function flushFileIce(T){
    if (!T || !T.pc || !Array.isArray(T.pendingIce)) return;
    while (T.pendingIce.length) {
      const c = T.pendingIce.shift();
      try { T.pc.addIceCandidate(new RTCIceCandidate(c)).catch(()=>{}); } catch(e){}
    }
  }
  function closeChannel(T){
    try { if (T.dc) { T.dc.onopen = T.dc.onmessage = T.dc.onclose = T.dc.onerror = null; T.dc.close(); } } catch(e){}
    try { if (T.pc) { T.pc.onicecandidate = T.pc.ondatachannel = T.pc.oniceconnectionstatechange = T.pc.onconnectionstatechange = null; T.pc.close(); } } catch(e){}
    T.dc = null; T.pc = null;
  }
  function dropCard(T){
    if (!T) return;
    if (T.el) { T.el.remove(); T.el = null; }
    transfers.delete(T.id);
    orphanIce.delete(T.id);
  }
  function releaseDest(T){ if (T && T.resolveDest) { T.resolveDest(); T.resolveDest = null; } }
  function abortWritable(T){ try { if (T && T.writable) T.writable.abort(); } catch(e){} if (T) T.writable = null; }
  function clearTimers(T){
    if (!T) return;
    clearTimeout(T.answerT); T.answerT = null;
    clearTimeout(T.startGuard); T.startGuard = null;
    clearTimeout(T.iceGraceT); T.iceGraceT = null;
    clearTimeout(T.eofRetryT); T.eofRetryT = null;
  }
  function resolveReady(T, reason){
    if (T && T.resolveReady) { T.resolveReady(reason); T.resolveReady = null; }
  }
  /* единая точка оповещения второй стороны об отмене */
  function notifyAbort(T, type){
    if (!T) return;
    if (T.viaHttps) {
      const peer = T.dir === 'out' ? T.to : T.from;
      if (peer) net().send('file-https-abort', { to: peer, tid: T.id, reason: type });
    } else {
      ctrl(T, { type: type });
    }
  }

  /* ══════════════ ОТПРАВКА: маршрутизация по размеру ══════════════ */
  function startSend(to, file){
    if (file.size <= HTTPS_LIMIT) return startSendHttps(to, file);
    return startSendP2P(to, file);
  }

  /* ── ОТПРАВИТЕЛЬ: HTTPS / Supabase Broadcast (без RTCPeerConnection) ── */
  async function startSendHttps(to, file){
    const tid = 'f' + App.uid();
    const T = { id: tid, dir: 'out', viaHttps: true, to, file, name: file.name, size: file.size,
      mime: file.type || 'application/octet-stream', doneBytes: 0, speed: 0,
      cancelled: false, finished: false, waiting: true, readySent: false, iceFailed: false, pendingIce: [] };
    transfers.set(tid, T); paint(T);
    T.readyPromise = new Promise(res => { T.resolveReady = res; });
    T.startGuard = setTimeout(() => { resolveReady(T, 'timeout'); fail(T, t('fileNoAnswer')); }, 90000);
    try {
      net().send('file-offer', { to, tid, viaHttps: true, name: file.name, size: file.size, mime: T.mime });
      App.toast('📤 ' + t('sending') + ': ' + file.name);
      await T.readyPromise;
      clearTimeout(T.startGuard); T.startGuard = null;
      if (T.cancelled || T.finished) return;
      T.waiting = false;
      pumpHttps(T);
    } catch(e){ fail(T); }
  }
  async function pumpHttps(T){
    const file = T.file;
    let off = 0, i = 0, lastPaint = 0;
    try {
      while (off < T.size) {
        if (T.cancelled || T.finished) return;
        const buf = await file.slice(off, Math.min(off + HTTPS_CHUNK, T.size)).arrayBuffer();
        const bytes = new Uint8Array(buf);
        net().send('file-https-chunk', { to: T.to, tid: T.id, i, b: bytesToBase64(bytes) });
        off += bytes.byteLength; T.doneBytes = off; i++;
        const now = performance.now();
        if (now - lastPaint > 100) { paint(T); lastPaint = now; }
        await new Promise(r => setTimeout(r, HTTPS_DELAY));
      }
      if (T.cancelled || T.finished) return;
      paint(T);
      net().send('file-https-eof', { to: T.to, tid: T.id, n: i, size: T.size, name: T.name, mime: T.mime });
      T.finished = true;
      clearTimers(T);
      const preview = T.mime.indexOf('image/') === 0 && T.size < 60 * 1024 * 1024;
      const url = preview ? URL.createObjectURL(file) : null;
      finishCard(T, true, '✅ ' + t('fileSent'));
      postFileMessage(T, url, preview, false);
      App.toast('✅ ' + t('fileSent') + ': ' + T.name);
    } catch(e){ fail(T); }
  }

  /* ── ОТПРАВИТЕЛЬ: прямой P2P (>10 МБ, до 1 ГБ) ── */
  async function startSendP2P(to, file){
    const tid = 'f' + App.uid();
    const T = { id: tid, dir: 'out', viaHttps: false, to, file, name: file.name, size: file.size,
      mime: file.type || 'application/octet-stream', doneBytes: 0, speed: 0,
      cancelled: false, finished: false, waiting: true, readySent: false, iceFailed: false, pendingIce: [] };
    transfers.set(tid, T); paint(T);
    const pc = newFilePc(to, T);
    const dc = pc.createDataChannel('file-transfer', { ordered: true });
    T.dc = dc; dc.binaryType = 'arraybuffer'; dc.bufferedAmountLowThreshold = LOW_WATER;
    T.readyPromise = new Promise(res => { T.resolveReady = res; });
    dc.onopen = async () => {
      ctrl(T, { type: 'meta', name: T.name, size: T.size, mime: T.mime });
      T.startGuard = setTimeout(() => { resolveReady(T, 'timeout'); }, 90000);
      await T.readyPromise;
      clearTimeout(T.startGuard); T.startGuard = null;
      if (T.cancelled || T.finished || !T.dc || dc.readyState !== 'open') return;
      T.waiting = false;
      pumpP2P(T);
    };
    dc.onmessage = e => {
      if (typeof e.data !== 'string') return;
      let j; try { j = JSON.parse(e.data); } catch(err){ return; }
      if (j.type === 'ready') resolveReady(T, 'ready');
      if (j.type === 'decline' || j.type === 'cancel') {
        T.cancelled = true;
        resolveReady(T, 'decline');
        fail(T, t('declined'));
      }
    };
    dc.onclose = () => { if (!T.finished && !T.iceGraceT) fail(T, T.iceFailed ? p2pBlockedMsg() : ''); };
    dc.onerror = () => { if (!T.finished && !T.iceGraceT) fail(T, T.iceFailed ? p2pBlockedMsg() : ''); };
    try {
      const o = await pc.createOffer();
      await pc.setLocalDescription(o);
      net().send('file-offer', { to, tid, viaHttps: false, sdp: { type: o.type, sdp: o.sdp }, name: file.name, size: file.size, mime: T.mime });
      App.toast('📤 ' + t('sending') + ': ' + file.name);
    } catch(e){ fail(T); }
  }
  async function pumpP2P(T){
    const dc = T.dc, file = T.file;
    if (!dc || dc.readyState !== 'open') { fail(T); return; }
    let off = 0, lastPaint = 0, packets = 0;
    const drain = () => new Promise(res => {
      let done = false;
      const onLow = () => {
        if (done) return;
        done = true;
        try { dc.removeEventListener('bufferedamountlow', onLow); } catch(e){}
        clearInterval(guard); clearTimeout(cap); res();
      };
      try { dc.addEventListener('bufferedamountlow', onLow); } catch(e){}
      const guard = setInterval(() => {
        if (dc.bufferedAmount <= LOW_WATER || dc.readyState !== 'open') onLow();
      }, 100);
      const cap = setTimeout(onLow, 3000);
    });
    try {
      while (off < T.size) {
        if (T.cancelled || T.finished || !T.dc || dc.readyState !== 'open') { fail(T, T.iceFailed ? p2pBlockedMsg() : ''); return; }
        if (dc.bufferedAmount > HIGH_WATER) await drain();
        if (T.cancelled || T.finished || !T.dc || dc.readyState !== 'open') { fail(T, T.iceFailed ? p2pBlockedMsg() : ''); return; }
        const buf = await file.slice(off, Math.min(off + CHUNK, T.size)).arrayBuffer();
        dc.send(buf);
        off += buf.byteLength; T.doneBytes = off; packets++;
        if (packets % 16 === 0) await new Promise(r => setTimeout(r, 0));
        const now = performance.now();
        if (now - lastPaint > 100) { paint(T); lastPaint = now; }
      }
      paint(T);
      ctrl(T, { type: 'eof' });
      T.finished = true;
      clearTimers(T);
      const preview = T.mime.indexOf('image/') === 0 && T.size < 60 * 1024 * 1024;
      const url = preview ? URL.createObjectURL(file) : null;
      finishCard(T, true, '✅ ' + t('fileSent'));
      postFileMessage(T, url, preview, false);
      App.toast('✅ ' + t('fileSent') + ': ' + T.name);
      setTimeout(() => closeChannel(T), 4000);
    } catch(e){ fail(T, T.iceFailed ? p2pBlockedMsg() : ''); }
  }

  /* запись файла в ленту чата + широковещательная отметка для остальных */
  function postFileMessage(T, url, preview, savedToDisk){
    const av = App.get('avatar');
    const id = App.newMsgId();
    const own = T.dir === 'out';
    const prof = own ? null : (state.profiles.get(T.from) || {});
    net().renderMsg({
      msgId: id, id,
      from: own ? state.me.id : T.from,
      pid: own ? myPermanentUserId : (prof.pid || null),
      name: own ? state.me.name : (prof.name || 'Guest'),
      avatar: own ? (av ? av.current() : null) : (prof.avatar || null),
      type: 'file', fileName: T.name, mime: T.mime, size: T.size,
      url, preview: !!preview, savedToDisk: !!savedToDisk, ts: Date.now()
    }, true);
    if (own) {
      net().send('msg', {
        msgId: 'n' + id, id: 'n' + id, from: state.me.id, pid: myPermanentUserId,
        name: state.me.name, avatar: av ? av.current() : null,
        type: 'file-note', fileName: T.name, mime: T.mime, size: T.size, ts: Date.now()
      });
    }
  }

  /* ══════════════ ПОЛУЧАТЕЛЬ: общий вход file-offer ══════════════ */
  bus.on('net:file-offer', async d => {
    if (!d || d.to !== state.me.id) return;
    if (d.viaHttps === true) return acceptOfferHttps(d);
    return acceptOfferP2P(d);
  });

  /* ── ПОЛУЧАТЕЛЬ: HTTPS ── */
  function acceptOfferHttps(d){
    const T = { id: d.tid, dir: 'in', viaHttps: true, from: d.from, name: d.name, size: d.size, mime: d.mime,
      doneBytes: 0, speed: 0, parts: [], partCount: 0, totalChunks: 0, writeChain: Promise.resolve(),
      started: false, eof: false, readySent: false, iceFailed: false,
      cancelled: false, finished: false, pendingIce: [] };
    transfers.set(d.tid, T);
    showIncoming(T);
  }
  bus.on('net:file-https-ready', d => {
    if (!d || d.to !== state.me.id) return;
    const T = transfers.get(d.tid); if (!T || T.dir !== 'out' || !T.viaHttps) return;
    clearTimeout(T.startGuard); T.startGuard = null;
    resolveReady(T, 'ready');
  });
  bus.on('net:file-https-chunk', d => {
    if (!d || d.to !== state.me.id) return;
    const T = transfers.get(d.tid);
    if (!T || T.dir !== 'in' || !T.viaHttps || T.cancelled || T.finished || !T.started) return;
    const idx = d.i | 0;
    if (typeof d.b !== 'string' || T.parts[idx]) return;
    T.parts[idx] = d.b;
    T.partCount++;
    T.doneBytes += b64Bytes(d.b);
    const now = performance.now();
    if (!T.lastPaint || now - T.lastPaint > 100) { paint(T); T.lastPaint = now; }
  });
  bus.on('net:file-https-eof', d => {
    if (!d || d.to !== state.me.id) return;
    const T = transfers.get(d.tid);
    if (!T || T.dir !== 'in' || !T.viaHttps || T.cancelled || T.finished) return;
    T.eof = true;
    T.totalChunks = d.n | 0;
    if (d.size) T.size = d.size;
    if (d.name) T.name = d.name;
    if (d.mime) T.mime = d.mime;
    if (T.started) tryFinalizeHttps(T, 0);
  });
  bus.on('net:file-https-abort', d => {
    if (!d || d.to !== state.me.id) return;
    const T = transfers.get(d.tid); if (!T) return;
    const declined = d.reason === 'decline';
    T.cancelled = true;
    resolveReady(T, 'decline');
    releaseDest(T);
    if (T.started || T.dir === 'out') fail(T, declined ? t('declined') : '');
    else { clearTimers(T); closeChannel(T); dropCard(T); }
    if (pendingIncoming && pendingIncoming.id === d.tid) {
      pendingIncoming = null;
      App.act('closeModal', 'fileIncomingModal');
    }
  });
  /* добор потерянных чанков: ждём до 8 секунд после eof */
  function tryFinalizeHttps(T, attempt){
    if (!T || T.cancelled || T.finished) return;
    const total = T.totalChunks || T.partCount;
    let missing = 0;
    for (let i = 0; i < total; i++) if (!T.parts[i]) missing++;
    if (missing > 0) {
      if (attempt < 16) {
        clearTimeout(T.eofRetryT);
        T.eofRetryT = setTimeout(() => tryFinalizeHttps(T, attempt + 1), 500);
      } else {
        fail(T, lostMsg());
      }
      return;
    }
    finishRecvHttps(T);
  }
  async function finishRecvHttps(T){
    if (!T || T.finished || T.cancelled) return;
    T.finished = true;
    clearTimers(T);
    let url = null;
    try {
      const total = T.totalChunks || T.partCount;
      const parts = [];
      for (let i = 0; i < total; i++) parts.push(base64ToBytes(T.parts[i]));
      T.parts = [];
      const blob = new Blob(parts, { type: 'application/octet-stream' });
      url = URL.createObjectURL(blob);
      triggerDownload(url, T.name);
    } catch(e){}
    T.doneBytes = T.size;
    paint(T);
    finishCard(T, true, '✅ ' + t('fileDone'), url);
    postFileMessage(T, url, false, false);
    App.toast('✅ ' + t('fileDone') + ': ' + T.name);
  }

  /* ── ПОЛУЧАТЕЛЬ: P2P, канал строго через pc.ondatachannel ── */
  async function acceptOfferP2P(d){
    const T = { id: d.tid, dir: 'in', viaHttps: false, from: d.from, name: d.name, size: d.size, mime: d.mime,
      doneBytes: 0, speed: 0, chunks: [], writable: null, pendingIce: [],
      started: false, dcOpen: false, eof: false, readySent: false, iceFailed: false,
      cancelled: false, finished: false };
    const early = orphanIce.get(d.tid);
    if (early) { T.pendingIce = early.slice(); orphanIce.delete(d.tid); }
    T.destPromise = new Promise(res => { T.resolveDest = res; });
    T.writeChain = T.destPromise;
    transfers.set(d.tid, T);
    const pc = newFilePc(d.from, T);
    pc.ondatachannel = ev => {
      const dc = ev.channel;
      T.dc = dc; dc.binaryType = 'arraybuffer'; dc.bufferedAmountLowThreshold = LOW_WATER;
      dc.onopen = () => { T.dcOpen = true; sendReady(T); };
      dc.onclose = () => { if (!T.finished && T.started && !T.iceGraceT) fail(T, T.iceFailed ? p2pBlockedMsg() : ''); };
      dc.onerror = () => { if (!T.finished && T.started && !T.iceGraceT) fail(T, T.iceFailed ? p2pBlockedMsg() : ''); };
      dc.onmessage = e => {
        if (typeof e.data === 'string') {
          let j; try { j = JSON.parse(e.data); } catch(err){ return; }
          if (j.type === 'meta') { T.name = j.name || T.name; T.size = j.size || T.size; T.mime = j.mime || T.mime; }
          if (j.type === 'eof') {
            T.eof = true;
            if (T.started) T.writeChain.then(() => { if (!T.cancelled) finishRecvP2P(T); });
          }
          if (j.type === 'cancel' || j.type === 'decline') {
            T.cancelled = true; releaseDest(T);
            if (T.started) fail(T, j.type === 'decline' ? t('declined') : '');
            else { clearTimers(T); closeChannel(T); dropCard(T); }
          }
          return;
        }
        if (T.cancelled || T.finished) return;
        const chunk = e.data;
        T.doneBytes += chunk.byteLength;
        /* последовательная очередь записи: пакеты не обгоняют друг друга */
        T.writeChain = T.writeChain.then(() => {
          if (T.cancelled) return;
          if (T.writable) return T.writable.write(chunk);
          T.chunks.push(chunk);
        }).catch(() => { if (!T.cancelled && !T.finished) fail(T); });
        if (T.started) {
          const now = performance.now();
          if (!T.lastPaint || now - T.lastPaint > 100) { paint(T); T.lastPaint = now; }
        }
      };
      if (dc.readyState === 'open') { T.dcOpen = true; sendReady(T); }
    };
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(d.sdp));
      flushFileIce(T);
      const a = await pc.createAnswer();
      await pc.setLocalDescription(a);
      net().send('file-answer', { to: d.from, tid: d.tid, sdp: { type: a.type, sdp: a.sdp } });
    } catch(e){ releaseDest(T); fail(T); return; }
    showIncoming(T);
  }

  function showIncoming(T){
    pendingIncoming = T;
    const av = App.get('avatar');
    $('fiAva').src = av ? av.forPeer(T.from) : '';
    $('fiFrom').textContent = (state.profiles.get(T.from) || {}).name || 'Guest';
    $('fiName').textContent = T.name;
    $('fiSize').textContent = App.fmtBytes(T.size);
    $('fiHint').textContent = T.viaHttps ? httpsHintText() : p2pHintText();
    App.act('openModal', 'fileIncomingModal');
    bus.emit('sound:blip', 660);
    clearTimeout(T.answerT);
    T.answerT = setTimeout(() => { if (!T.started && pendingIncoming === T) declineFile(); }, 60000);
  }

  function triggerDownload(url, name){
    try {
      const a = document.createElement('a');
      a.href = url; a.download = name || 'file.bin'; a.rel = 'noopener'; a.style.display = 'none';
      document.body.appendChild(a); a.click();
      setTimeout(() => a.remove(), 1500);
    } catch(e){}
  }

  async function acceptFile(){
    const T = pendingIncoming; if (!T) return;
    pendingIncoming = null;
    clearTimeout(T.answerT); T.answerT = null;
    App.act('closeModal', 'fileIncomingModal');
    T.started = true; T.t0 = performance.now(); T.b0 = 0;

    if (T.viaHttps) {
      paint(T);
      T.readySent = true;
      net().send('file-https-ready', { to: T.from, tid: T.id });
      if (T.eof) tryFinalizeHttps(T, 0);
      return;
    }

    if (canStream()) {
      try {
        const handle = await window.showSaveFilePicker({ suggestedName: T.name });
        T.writable = await handle.createWritable();
      } catch(e){
        if (e && e.name === 'AbortError') {
          App.toast(t('declined'));
          T.cancelled = true; releaseDest(T);
          ctrl(T, { type: 'decline' });
          closeChannel(T); dropCard(T);
          return;
        }
        T.writable = null;
      }
    }
    releaseDest(T);
    paint(T);
    sendReady(T);
    if (T.eof) T.writeChain.then(() => { if (!T.cancelled) finishRecvP2P(T); });
  }

  function declineFile(){
    const T = pendingIncoming; pendingIncoming = null;
    App.act('closeModal', 'fileIncomingModal');
    if (!T) return;
    clearTimers(T);
    T.cancelled = true;
    releaseDest(T);
    notifyAbort(T, 'decline');
    abortWritable(T);
    closeChannel(T); dropCard(T);
  }

  async function finishRecvP2P(T){
    if (!T || T.finished || T.cancelled) return;
    T.finished = true;
    clearTimers(T);
    let url = null, savedToDisk = false;
    try {
      /* обязательно дожидаемся всей очереди записи перед закрытием файла */
      await T.writeChain;
      if (T.writable) { await T.writable.close(); T.writable = null; savedToDisk = true; }
      else {
        const blob = new Blob(T.chunks, { type: 'application/octet-stream' });
        T.chunks = [];
        url = URL.createObjectURL(blob);
        triggerDownload(url, T.name);
      }
    } catch(e){}
    paint(T);
    finishCard(T, true, '✅ ' + t('fileDone') + (savedToDisk ? ' 💾' : ''), url);
    postFileMessage(T, url, false, savedToDisk);
    App.toast('✅ ' + t('fileDone') + ': ' + T.name);
    setTimeout(() => closeChannel(T), 4000);
  }

  function fail(T, label){
    if (!T || T.finished) return;
    T.finished = true; T.cancelled = true;
    clearTimers(T);
    resolveReady(T, 'fail');
    releaseDest(T);
    abortWritable(T);
    T.chunks = []; T.parts = [];
    const msg = label || (T.iceFailed ? p2pBlockedMsg() : t('fileFailed'));
    if (T.el || T.started || T.dir === 'out') finishCard(T, false, '⚠ ' + msg);
    if (T.iceFailed) App.toast('⚠ ' + msg, 5200);
    closeChannel(T);
  }

  /* крестик закрывает карточку с первого клика */
  function cancelTransfer(id, notify){
    const T = transfers.get(id);
    if (!T) return;
    const wasFinished = T.finished;
    T.cancelled = true; T.finished = true;
    clearTimers(T);
    resolveReady(T, 'cancel');
    if (notify && !wasFinished) notifyAbort(T, 'cancel');
    releaseDest(T);
    abortWritable(T);
    T.chunks = []; T.parts = [];
    closeChannel(T);
    dropCard(T);
    if (pendingIncoming && pendingIncoming.id === id) {
      pendingIncoming = null;
      App.act('closeModal', 'fileIncomingModal');
    }
  }

  bus.on('net:file-answer', async d => {
    if (!d || d.to !== state.me.id) return;
    const T = transfers.get(d.tid); if (!T || !T.pc) return;
    try { await T.pc.setRemoteDescription(new RTCSessionDescription(d.sdp)); flushFileIce(T); } catch(e){}
  });
  bus.on('net:file-ice', d => {
    if (!d || (d.to && d.to !== state.me.id)) return;
    const T = transfers.get(d.tid);
    if (!T) {
      const list = orphanIce.get(d.tid) || [];
      list.push(d.candidate); orphanIce.set(d.tid, list);
      return;
    }
    if (!T.pc || !T.pc.remoteDescription) { T.pendingIce.push(d.candidate); return; }
    try { T.pc.addIceCandidate(new RTCIceCandidate(d.candidate)).catch(()=>{}); } catch(e){}
  });

  document.addEventListener('DOMContentLoaded', () => {
    $('fileInput').addEventListener('change', e => {
      const f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      pendingFile = f;
      const box = $('fileTargetList'); box.innerHTML = '';
      const list = net().others();
      if (!list.length) { App.toast(t('noPeers')); pendingFile = null; return; }
      const hint = document.createElement('div'); hint.className = 'm-note';
      hint.textContent = f.name + ' · ' + App.fmtBytes(f.size) + ' · ' + (f.size <= HTTPS_LIMIT ? 'HTTPS' : 'P2P');
      box.appendChild(hint);
      list.forEach(p => {
        const b = document.createElement('button'); b.className = 'rec-room';
        b.textContent = '📤 ' + p.name + (p.device === 'mobile' ? ' 📱' : ' 💻');
        b.onclick = () => { App.act('closeModal', 'fileTargetModal'); startSend(p.id, pendingFile); pendingFile = null; };
        box.appendChild(b);
      });
      App.act('openModal', 'fileTargetModal');
    });
  });

  App.register('files', { pickFile, acceptFile, declineFile });
})();
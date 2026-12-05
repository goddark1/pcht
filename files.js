/* ╔══════════════════════════════════════════════════════════════════════════╗
   ║  files.js — FileP2PModule: «Адаптивный эфемерный конвейер»                ║
   ║  WebRTC полностью удалён. Транспорт — Supabase Storage 'temp-relay'.      ║
   ║  Сигналинг идёт через разрешённое событие 'file-ice' (relayKind).         ║
   ║  Умное сжатие: fflate zipSync / zlibSync + MediaRecorder 720p.            ║
   ╚══════════════════════════════════════════════════════════════════════════╝ */
(function FileP2PModule(){
  const { bus, state, $, t } = App;

  const BUCKET = 'temp-relay';
  const CHUNK = 3 * 1024 * 1024;        /* 3 МБ — размер куска конвейера */
  const ACK_TIMEOUT = 40000;            /* страховочный таймер удаления куска */
  const JOIN_WINDOW = 900;              /* окно сбора получателей перед стартом */
  const OFFER_TIMEOUT = 90000;          /* ожидание первого «Принять» */
  const ANSWER_TIMEOUT = 60000;         /* автоотклонение входящего */
  const IDLE_TIMEOUT = 90000;           /* тишина в конвейере у получателя */
  const PHOTO_MAX = 20 * 1024 * 1024;   /* фото и лёгкие файлы — без сжатия */
  const VIDEO_MAX = 300 * 1024 * 1024;  /* видео до 300 МБ — без сжатия */
  const ZIP_MAX = 150 * 1024 * 1024;    /* до 150 МБ — zipSync целиком */
  const HTTP_TRIES = 3;

  const transfers = new Map();
  const incomingQueue = [];
  let pendingFile = null, pendingIncoming = null;

  const net = () => App.get('net');
  const ru = () => state.me.lang !== 'en';
  const canStream = () => typeof window.showSaveFilePicker === 'function' && state.me.device !== 'mobile';
  const F = () => (typeof window.fflate !== 'undefined' ? window.fflate : null);

  function sbUrl(){
    const u = (AppConfig && AppConfig.SUPABASE_URL) ? String(AppConfig.SUPABASE_URL) : '';
    return u.replace(/\/+$/, '');
  }
  function sbKey(){
    if (!AppConfig) return '';
    return String(AppConfig.SUPABASE_ANON_KEY || AppConfig.SUPABASE_KEY || '');
  }
  function objBase(){ return sbUrl() + '/storage/v1/object/' + BUCKET + '/'; }
  function pubBase(){ return sbUrl() + '/storage/v1/object/public/' + BUCKET + '/'; }
  function authHeaders(extra){
    const k = sbKey();
    const h = { 'apikey': k, 'Authorization': 'Bearer ' + k };
    if (extra) Object.keys(extra).forEach(x => { h[x] = extra[x]; });
    return h;
  }
  function pickFile(){ if (net()) $('fileInput').click(); }

  /* ── локализованные служебные строки (config.js не трогаем) ── */
  function L(r, e){ return ru() ? r : e; }
  function msgPreparing(){ return L('🗜 Подготовка', '🗜 Preparing'); }
  function msgCompress(p){ return L('🗜 Сжатие ' + p + '%', '🗜 Compressing ' + p + '%'); }
  function msgTranscode(p){ return L('🎬 Видео 720p ' + p + '%', '🎬 Video 720p ' + p + '%'); }
  function msgUpload(p){ return L('☁ Отправка ' + p + '%', '☁ Sending ' + p + '%'); }
  function msgWaitPeer(){ return L('Ждём получателя…', 'Waiting for the receiver…'); }
  function msgNoPeer(){ return L('Никто не принял файл', 'Nobody accepted the file'); }
  function msgPeerGone(){ return L('Все получатели отменили приём', 'All receivers cancelled'); }
  function msgRelayErr(){ return L('Релей хранилища недоступен (проверьте бакет temp-relay)', 'Storage relay unavailable (check the temp-relay bucket)'); }
  function msgLost(){ return L('Передача не завершена: часть кусков потеряна', 'Transfer incomplete: some chunks were lost'); }
  function msgClosed(){ return L('Отправитель уже начал передачу — попробуйте ещё раз', 'The sender already started — please try again'); }
  function msgNoFflate(){ return L('Библиотека сжатия не загрузилась — отправляю без сжатия', 'Compression library failed to load — sending uncompressed'); }
  function msgVideoAsk(size){
    return L(
      'Видео весит ' + App.fmtBytes(size) + '.\n\nСжать до 720p (2.5 Мбит/с, WebM)?\nЭто заметно уменьшит размер, но займёт время примерно равное длительности ролика.\n\nОК — сжать, Отмена — отправить как есть.',
      'This video is ' + App.fmtBytes(size) + '.\n\nCompress to 720p (2.5 Mbps, WebM)?\nIt shrinks the file a lot but takes about the clip duration.\n\nOK — compress, Cancel — send as is.'
    );
  }
  function msgVideoFail(){ return L('Не удалось сжать видео — отправляю оригинал', 'Video compression failed — sending the original'); }
  function hintIncoming(T){
    const base = L(
      'Файл идёт по HTTPS через временный релей и удаляется с сервера сразу после получения.',
      'The file travels over HTTPS through a temporary relay and is deleted from the server right after receipt.'
    );
    let extra = '';
    if (T.compressed === 'zip') extra = ' ' + L('Упакован в ZIP.', 'Packed as ZIP.');
    else if (T.compressed === 'zlib') extra = ' ' + L('Куски сжаты потоково.', 'Chunks are stream-compressed.');
    else if (T.compressed === 'video') extra = ' ' + L('Перекодирован в 720p WebM.', 'Transcoded to 720p WebM.');
    const disk = canStream()
      ? ' ' + L('На ПК запись идёт сразу на диск.', 'On desktop it streams straight to disk.')
      : ' ' + L('Файл собирается в памяти и скачивается автоматически.', 'The file is assembled in memory and downloaded automatically.');
    return base + extra + disk;
  }

  /* ══════════════ HTTP-хелперы с таймаутами и повторами ══════════════ */
  function sleep(ms){ return new Promise(r => setTimeout(r, ms)); }
  async function httpFetch(url, opts, timeout){
    const ac = new AbortController();
    const timer = setTimeout(() => { try { ac.abort(); } catch(e){} }, timeout || 60000);
    try {
      return await fetch(url, Object.assign({}, opts || {}, { signal: ac.signal, cache: 'no-store' }));
    } finally { clearTimeout(timer); }
  }
  async function uploadChunk(path, bytes){
    const body = new Blob([bytes], { type: 'application/octet-stream' });
    let lastErr = null;
    for (let a = 0; a < HTTP_TRIES; a++) {
      try {
        const res = await httpFetch(objBase() + path, {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/octet-stream', 'x-upsert': 'true' }),
          body
        }, 90000);
        if (res.ok) return true;
        lastErr = new Error('HTTP ' + res.status);
        if (res.status === 400 || res.status === 403 || res.status === 404) break;
      } catch(e){ lastErr = e; }
      await sleep(300 * (a + 1));
    }
    throw lastErr || new Error('upload failed');
  }
  async function downloadChunk(url){
    let lastErr = null;
    for (let a = 0; a < HTTP_TRIES; a++) {
      try {
        const res = await httpFetch(url, { method: 'GET' }, 90000);
        if (res.ok) return await res.arrayBuffer();
        lastErr = new Error('HTTP ' + res.status);
      } catch(e){ lastErr = e; }
      await sleep(350 * (a + 1));
    }
    throw lastErr || new Error('download failed');
  }
  function deleteChunk(path){
    if (!path) return Promise.resolve(false);
    return httpFetch(objBase() + path, { method: 'DELETE', headers: authHeaders() }, 20000)
      .then(r => !!(r && r.ok)).catch(() => false);
  }

  /* ══════════════ Карточка передачи (существующие классы) ══════════════ */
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
    const tag = T.dir === 'out' ? '📤' : '📥';
    T.l.textContent = tag + ' ' + pct.toFixed(1) + '% · ' + App.fmtBytes(T.doneBytes) + ' / ' + App.fmtBytes(T.size);
    T.r.textContent = sp ? App.fmtBytes(sp) + '/s' : (T.waiting ? msgWaitPeer() : '—');
  }
  function paintPhase(T, text, pct){
    card(T);
    T.fill.style.width = Math.max(0, Math.min(100, pct || 0)).toFixed(1) + '%';
    T.l.textContent = text;
    T.r.textContent = App.fmtBytes(T.size || 0);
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
  function dropCard(T){
    if (!T) return;
    if (T.el) { T.el.remove(); T.el = null; }
    transfers.delete(T.id);
  }
  function clearTimers(T){
    if (!T) return;
    clearTimeout(T.answerT); T.answerT = null;
    clearTimeout(T.startGuard); T.startGuard = null;
    clearTimeout(T.joinTimer); T.joinTimer = null;
    clearTimeout(T.ackTimer); T.ackTimer = null;
    clearTimeout(T.idleTimer); T.idleTimer = null;
    clearTimeout(T.eofRetryT); T.eofRetryT = null;
  }
  function releaseDest(T){ if (T && T.resolveDest) { T.resolveDest(); T.resolveDest = null; } }
  function abortWritable(T){ try { if (T && T.writable) T.writable.abort(); } catch(e){} if (T) T.writable = null; }
  function freeMemory(T){
    if (!T) return;
    T.parts = []; T.chunks = []; T.blob = null; T.file = null;
  }

  /* ══════════════ Сигналинг через разрешённое событие 'file-ice' ══════════════ */
  function signal(kind, payload){
    const n = net(); if (!n) return;
    n.send('file-ice', Object.assign({ relayKind: kind, from: state.me.id }, payload || {}));
  }
  function forMe(d){
    if (!d) return false;
    if (d.from && d.from === state.me.id) return false;
    return d.to === '*' || d.to === state.me.id || (Array.isArray(d.to) && d.to.indexOf(state.me.id) >= 0);
  }

  /* ══════════════ Умный анализатор сжатия ══════════════ */
  const IMG_EXT = /\.(jpe?g|png|gif|webp|avif|bmp|heic|heif|svg|ico)$/i;
  const VID_EXT = /\.(mp4|webm|mkv|mov|avi|m4v|wmv|flv|3gp|ts|mpeg|mpg)$/i;
  const AUD_EXT = /\.(mp3|aac|ogg|opus|wav|flac|m4a|wma)$/i;
  function isImage(f){ return (f.type || '').indexOf('image/') === 0 || IMG_EXT.test(f.name || ''); }
  function isVideo(f){ return (f.type || '').indexOf('video/') === 0 || VID_EXT.test(f.name || ''); }
  function isAudio(f){ return (f.type || '').indexOf('audio/') === 0 || AUD_EXT.test(f.name || ''); }
  function isMedia(f){ return isImage(f) || isVideo(f) || isAudio(f); }

  async function prepareFile(T){
    const file = T.file;
    const ff = F();
    T.size = file.size;
    paintPhase(T, msgPreparing(), 0);
    await sleep(0);

    /* 1. Фото и любые лёгкие файлы — оригинал */
    if (isImage(file) || file.size <= PHOTO_MAX) {
      return { blob: file, name: file.name, mime: file.type || 'application/octet-stream', compressed: 'none', enc: 'raw' };
    }

    /* 2. Видео */
    if (isVideo(file)) {
      if (file.size <= VIDEO_MAX) {
        return { blob: file, name: file.name, mime: file.type || 'video/mp4', compressed: 'none', enc: 'raw' };
      }
      let agree = false;
      try { agree = window.confirm(msgVideoAsk(file.size)); } catch(e){ agree = false; }
      if (!agree) {
        return { blob: file, name: file.name, mime: file.type || 'video/mp4', compressed: 'none', enc: 'raw' };
      }
      try {
        const out = await transcodeVideo(T);
        if (out && out.blob && out.blob.size > 0 && out.blob.size < file.size) {
          const base = (file.name || 'video').replace(/\.[^.]+$/, '');
          return { blob: out.blob, name: base + '.webm', mime: 'video/webm', compressed: 'video', enc: 'raw' };
        }
      } catch(e){}
      if (!T.cancelled) App.toast('⚠ ' + msgVideoFail(), 4200);
      return { blob: file, name: file.name, mime: file.type || 'video/mp4', compressed: 'none', enc: 'raw' };
    }

    /* 3. Аудио — медиа, не сжимаем */
    if (isAudio(file)) {
      return { blob: file, name: file.name, mime: file.type || 'application/octet-stream', compressed: 'none', enc: 'raw' };
    }

    /* 4. Тяжёлые не-медиа: архивы, .jar, документы, бинарники */
    if (!ff) {
      App.toast('⚠ ' + msgNoFflate(), 4200);
      return { blob: file, name: file.name, mime: file.type || 'application/octet-stream', compressed: 'none', enc: 'raw' };
    }
    if (file.size <= ZIP_MAX) {
      try {
        paintPhase(T, msgCompress(0), 4);
        await sleep(30);
        let src = new Uint8Array(await file.arrayBuffer());
        if (T.cancelled) { src = null; throw new Error('cancelled'); }
        paintPhase(T, msgCompress(45), 35);
        await sleep(0);
        const level = file.size > 50 * 1024 * 1024 ? 1 : 6;
        const entry = {}; entry[file.name || 'file.bin'] = src;
        const zipped = ff.zipSync(entry, { level: level });
        src = null;
        paintPhase(T, msgCompress(100), 92);
        await sleep(0);
        if (zipped && zipped.byteLength > 0 && zipped.byteLength < file.size) {
          return { blob: new Blob([zipped], { type: 'application/zip' }), name: (file.name || 'file.bin') + '.zip',
                   mime: 'application/zip', compressed: 'zip', enc: 'raw' };
        }
      } catch(e){
        if (T.cancelled) throw e;
      }
      return { blob: file, name: file.name, mime: file.type || 'application/octet-stream', compressed: 'none', enc: 'raw' };
    }
    /* > 150 МБ — потоковое сжатие каждого 3-МБ куска, чтобы не переполнить ОЗУ */
    return { blob: file, name: file.name, mime: file.type || 'application/octet-stream', compressed: 'zlib', enc: 'zlib' };
  }

  /* ── Перекодирование тяжёлого видео: <video> + <canvas> + MediaRecorder ── */
  function transcodeVideo(T){
    return new Promise((resolve, reject) => {
      const file = T.file;
      if (typeof MediaRecorder === 'undefined') { reject(new Error('no MediaRecorder')); return; }
      const url = URL.createObjectURL(file);
      const v = document.createElement('video');
      v.src = url; v.muted = true; v.playsInline = true; v.preload = 'auto';
      v.setAttribute('playsinline', ''); v.setAttribute('muted', '');
      v.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:2px;height:2px;opacity:0;pointer-events:none;';
      document.body.appendChild(v);
      const cv = document.createElement('canvas');
      const cx = cv.getContext('2d', { alpha: false });
      let rec = null, raf = 0, stream = null, capStream = null, done = false;
      const parts = [];

      const cleanup = () => {
        try { if (raf) cancelAnimationFrame(raf); } catch(e){}
        raf = 0;
        try { v.pause(); } catch(e){}
        try { if (stream) stream.getTracks().forEach(tr => tr.stop()); } catch(e){}
        try { if (capStream) capStream.getTracks().forEach(tr => tr.stop()); } catch(e){}
        try { v.removeAttribute('src'); v.load(); } catch(e){}
        try { v.remove(); } catch(e){}
        try { URL.revokeObjectURL(url); } catch(e){}
        stream = null; capStream = null;
        cv.width = cv.height = 0;
      };
      const finish = (err) => {
        if (done) return;
        done = true;
        clearTimeout(guard);
        cleanup();
        if (err) reject(err);
        else resolve({ blob: new Blob(parts, { type: 'video/webm' }) });
      };
      const guard = setTimeout(() => { try { if (rec && rec.state !== 'inactive') rec.stop(); else finish(new Error('timeout')); } catch(e){ finish(e); } }, 3 * 60 * 60 * 1000);

      v.onerror = () => finish(new Error('video load error'));
      v.onloadedmetadata = () => {
        try {
          if (T.cancelled) { finish(new Error('cancelled')); return; }
          const sw = v.videoWidth || 1280, sh = v.videoHeight || 720;
          const k = Math.min(1, 720 / sh);
          cv.width = Math.max(2, Math.round(sw * k / 2) * 2);
          cv.height = Math.max(2, Math.round(sh * k / 2) * 2);
          stream = cv.captureStream(30);
          try {
            capStream = v.captureStream ? v.captureStream() : (v.mozCaptureStream ? v.mozCaptureStream() : null);
            if (capStream) capStream.getAudioTracks().forEach(tr => { try { stream.addTrack(tr); } catch(e){} });
          } catch(e){}
          const types = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
          let mime = '';
          for (const ty of types) { if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(ty)) { mime = ty; break; } }
          if (!mime) { finish(new Error('webm unsupported')); return; }
          rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 2500000, audioBitsPerSecond: 128000 });
          rec.ondataavailable = e => { if (e.data && e.data.size) parts.push(e.data); };
          rec.onerror = () => finish(new Error('recorder error'));
          rec.onstop = () => finish(parts.length ? null : new Error('empty record'));
          const draw = () => {
            if (done) return;
            if (T.cancelled) { try { rec.stop(); } catch(e){ finish(new Error('cancelled')); } return; }
            try { cx.drawImage(v, 0, 0, cv.width, cv.height); } catch(e){}
            if (v.duration && isFinite(v.duration)) {
              const p = Math.max(0, Math.min(99, Math.round(v.currentTime / v.duration * 100)));
              paintPhase(T, msgTranscode(p), p);
            }
            raf = requestAnimationFrame(draw);
          };
          rec.start(1000);
          v.onended = () => { setTimeout(() => { try { if (rec.state !== 'inactive') rec.stop(); } catch(e){ finish(e); } }, 250); };
          const pr = v.play();
          if (pr && pr.catch) pr.catch(() => finish(new Error('play blocked')));
          raf = requestAnimationFrame(draw);
        } catch(e){ finish(e); }
      };
    });
  }

  /* ══════════════ ОТПРАВИТЕЛЬ ══════════════ */
  async function startSend(targets, file){
    const tid = 'f' + App.uid().replace(/[^a-z0-9]/gi, '');
    const T = { id: tid, dir: 'out', file, name: file.name, size: file.size,
      mime: file.type || 'application/octet-stream', compressed: 'none', enc: 'raw',
      doneBytes: 0, speed: 0, waiting: true, cancelled: false, finished: false,
      targets: targets, recipients: new Set(), pendingAcks: new Set(),
      locked: false, curPath: null, total: 0, index: 0 };
    transfers.set(tid, T);
    paintPhase(T, msgPreparing(), 0);

    let prep = null;
    try { prep = await prepareFile(T); }
    catch(e){ prep = null; }
    if (T.cancelled) { freeMemory(T); dropCard(T); return; }
    if (!prep) { fail(T, msgRelayErr()); return; }

    T.blob = prep.blob; T.name = prep.name; T.mime = prep.mime;
    T.compressed = prep.compressed; T.enc = prep.enc;
    T.size = prep.blob.size;
    T.total = Math.max(1, Math.ceil(T.size / CHUNK));
    T.doneBytes = 0; T.t0 = null; T.b0 = 0;
    if (T.el) { const nm = T.el.querySelector('.tr-name'); if (nm) nm.textContent = T.name; }
    paintPhase(T, msgWaitPeer(), 0);

    signal('offer', { to: targets, tid, name: T.name, size: T.size, mime: T.mime,
      totalChunks: T.total, compressed: T.compressed, enc: T.enc });
    App.toast('📤 ' + t('sending') + ': ' + T.name);
    T.startGuard = setTimeout(() => { if (!T.locked && !T.finished) fail(T, msgNoPeer()); }, OFFER_TIMEOUT);
  }

  async function startPipeline(T){
    if (T.locked || T.cancelled || T.finished) return;
    T.locked = true;
    clearTimeout(T.startGuard); T.startGuard = null;
    clearTimeout(T.joinTimer); T.joinTimer = null;
    if (!T.recipients.size) { fail(T, msgNoPeer()); return; }
    T.waiting = false;
    const ff = F();
    try {
      for (let i = 0; i < T.total; i++) {
        if (T.cancelled || T.finished) return;
        T.index = i;
        const off = i * CHUNK;
        const raw = new Uint8Array(await T.blob.slice(off, Math.min(off + CHUNK, T.size)).arrayBuffer());
        if (T.cancelled || T.finished) return;
        let payload = raw, enc = 'raw';
        if (T.enc === 'zlib' && ff) {
          try { payload = ff.zlibSync(raw, { level: 1 }); enc = 'zlib'; } catch(e){ payload = raw; enc = 'raw'; }
        }
        const path = T.id + '/' + i + '.bin';
        T.curPath = path;
        await uploadChunk(path, payload);
        payload = null;
        if (T.cancelled || T.finished) { deleteChunk(path); T.curPath = null; return; }
        T.pendingAcks = new Set(T.recipients);
        signal('chunk-ready', { to: '*', tid: T.id, i, path,
          url: pubBase() + path, enc, rawSize: raw.byteLength, total: T.total });
        await waitAcks(T);
        await deleteChunk(path);
        T.curPath = null;
        if (T.cancelled || T.finished) return;
        if (!T.recipients.size) { fail(T, msgPeerGone()); return; }
        T.doneBytes = Math.min(T.size, off + raw.byteLength);
        paint(T);
        await sleep(0);
      }
      signal('eof', { to: '*', tid: T.id, total: T.total, name: T.name, size: T.size, mime: T.mime, compressed: T.compressed });
      T.finished = true;
      clearTimers(T);
      T.doneBytes = T.size;
      const preview = (T.mime || '').indexOf('image/') === 0 && T.size < 60 * 1024 * 1024;
      const url = preview && T.blob ? URL.createObjectURL(T.blob) : null;
      finishCard(T, true, '✅ ' + t('fileSent'));
      postFileMessage(T, url, preview, false);
      App.toast('✅ ' + t('fileSent') + ': ' + T.name);
      freeMemory(T);
    } catch(e){
      if (T.curPath) { deleteChunk(T.curPath); T.curPath = null; }
      if (!T.cancelled) fail(T, msgRelayErr());
    }
  }
  function waitAcks(T){
    return new Promise(res => {
      if (!T.pendingAcks.size) { res('empty'); return; }
      T.ackResolve = res;
      T.ackTimer = setTimeout(() => {
        T.ackTimer = null;
        const r = T.ackResolve; T.ackResolve = null;
        if (r) r('timeout');
      }, ACK_TIMEOUT);
    });
  }
  function resolveAcks(T){
    if (T.pendingAcks.size) return;
    clearTimeout(T.ackTimer); T.ackTimer = null;
    const r = T.ackResolve; T.ackResolve = null;
    if (r) r('ok');
  }

  /* ══════════════ ПОЛУЧАТЕЛЬ ══════════════ */
  function onOffer(d){
    if (transfers.has(d.tid)) return;
    const T = { id: d.tid, dir: 'in', from: d.from, name: d.name, size: d.size,
      mime: d.mime || 'application/octet-stream', compressed: d.compressed || 'none',
      total: d.totalChunks || 0, parts: [], got: 0, doneBytes: 0, speed: 0,
      started: false, eof: false, cancelled: false, finished: false, writable: null };
    T.destPromise = new Promise(res => { T.resolveDest = res; });
    T.writeChain = T.destPromise;
    transfers.set(T.id, T);
    incomingQueue.push(T);
    pumpIncoming();
  }
  function pumpIncoming(){
    if (pendingIncoming) return;
    let T = null;
    while (incomingQueue.length) {
      const c = incomingQueue.shift();
      if (c && !c.cancelled && !c.finished && !c.started) { T = c; break; }
    }
    if (!T) return;
    pendingIncoming = T;
    const av = App.get('avatar');
    $('fiAva').src = av ? av.forPeer(T.from) : '';
    $('fiFrom').textContent = (state.profiles.get(T.from) || {}).name || 'Guest';
    $('fiName').textContent = T.name;
    $('fiSize').textContent = App.fmtBytes(T.size);
    $('fiHint').textContent = hintIncoming(T);
    App.act('openModal', 'fileIncomingModal');
    bus.emit('sound:blip', 660);
    clearTimeout(T.answerT);
    T.answerT = setTimeout(() => { if (!T.started && !T.finished) declineOne(T); }, ANSWER_TIMEOUT);
  }
  function armIdle(T){
    clearTimeout(T.idleTimer);
    T.idleTimer = setTimeout(() => { if (!T.finished && !T.cancelled) fail(T, msgLost()); }, IDLE_TIMEOUT);
  }
  function onChunkReady(d){
    const T = transfers.get(d.tid);
    if (!T || T.dir !== 'in' || !T.started || T.cancelled || T.finished) return;
    const i = d.i | 0;
    if (T.parts[i] || (T.written && T.written[i])) return;
    armIdle(T);
    T.writeChain = T.writeChain.then(async () => {
      if (T.cancelled || T.finished) return;
      const buf = await downloadChunk(d.url);
      if (T.cancelled || T.finished) return;
      let bytes = new Uint8Array(buf);
      if (d.enc === 'zlib') {
        const ff = F();
        if (!ff) throw new Error('fflate missing');
        bytes = ff.inflateSync(bytes);
      }
      if (T.writable) {
        await T.writable.write(bytes);
        if (!T.written) T.written = {};
        T.written[i] = 1;
      } else {
        T.parts[i] = bytes;
      }
      T.got++;
      T.doneBytes += bytes.byteLength;
      paint(T);
      signal('chunk-ack', { to: T.from, tid: T.id, i });
      bytes = null;
    }).catch(() => { if (!T.cancelled && !T.finished) fail(T, msgRelayErr()); });
  }
  function onEof(d){
    const T = transfers.get(d.tid);
    if (!T || T.dir !== 'in' || T.cancelled || T.finished) return;
    T.eof = true;
    if (d.total) T.total = d.total;
    if (d.name) T.name = d.name;
    if (d.size) T.size = d.size;
    if (d.mime) T.mime = d.mime;
    if (T.started) tryFinalize(T, 0);
  }
  function tryFinalize(T, attempt){
    if (!T || T.cancelled || T.finished) return;
    const total = T.total || T.got;
    if (T.got < total) {
      if (attempt < 20) {
        clearTimeout(T.eofRetryT);
        T.eofRetryT = setTimeout(() => tryFinalize(T, attempt + 1), 500);
      } else fail(T, msgLost());
      return;
    }
    T.writeChain.then(() => { if (!T.cancelled) finishRecv(T); });
  }
  async function finishRecv(T){
    if (!T || T.finished || T.cancelled) return;
    T.finished = true;
    clearTimers(T);
    let url = null, savedToDisk = false;
    try {
      await T.writeChain;
      if (T.writable) { await T.writable.close(); T.writable = null; savedToDisk = true; }
      else {
        const total = T.total || T.got;
        const ordered = [];
        for (let i = 0; i < total; i++) if (T.parts[i]) ordered.push(T.parts[i]);
        T.parts = [];
        const blob = new Blob(ordered, { type: 'application/octet-stream' });
        url = URL.createObjectURL(blob);
        triggerDownload(url, T.name);
      }
    } catch(e){}
    T.doneBytes = T.size;
    paint(T);
    finishCard(T, true, '✅ ' + t('fileDone') + (savedToDisk ? ' 💾' : ''), url);
    postFileMessage(T, url, false, savedToDisk);
    App.toast('✅ ' + t('fileDone') + ': ' + T.name);
    freeMemory(T);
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
    if (canStream()) {
      try {
        const handle = await window.showSaveFilePicker({ suggestedName: T.name });
        T.writable = await handle.createWritable();
      } catch(e){
        if (e && e.name === 'AbortError') {
          App.toast(t('declined'));
          T.cancelled = true; releaseDest(T);
          signal('peer-abort', { to: T.from, tid: T.id });
          clearTimers(T); dropCard(T); pumpIncoming();
          return;
        }
        T.writable = null;
      }
    }
    releaseDest(T);
    paint(T);
    armIdle(T);
    signal('ready', { to: T.from, tid: T.id });
    if (T.eof) tryFinalize(T, 0);
    pumpIncoming();
  }
  function declineFile(){
    const T = pendingIncoming; pendingIncoming = null;
    App.act('closeModal', 'fileIncomingModal');
    if (T) declineOne(T);
    pumpIncoming();
  }
  function declineOne(T){
    if (!T) return;
    const k = incomingQueue.indexOf(T);
    if (k >= 0) incomingQueue.splice(k, 1);
    clearTimers(T);
    T.cancelled = true; T.finished = true;
    releaseDest(T);
    signal('peer-abort', { to: T.from, tid: T.id, reason: 'decline' });
    abortWritable(T);
    freeMemory(T);
    dropCard(T);
    if (pendingIncoming === T) {
      pendingIncoming = null;
      App.act('closeModal', 'fileIncomingModal');
      pumpIncoming();
    }
  }

  /* ══════════════ Единый маршрутизатор сигналов ══════════════ */
  bus.on('net:file-ice', d => {
    if (!d || !d.relayKind) return;
    const kind = d.relayKind;

    if (kind === 'offer') { if (forMe(d)) onOffer(d); return; }

    if (kind === 'ready') {
      if (!forMe(d)) return;
      const T = transfers.get(d.tid);
      if (!T || T.dir !== 'out' || T.cancelled || T.finished) return;
      if (T.locked) { signal('closed', { to: d.from, tid: T.id }); return; }
      T.recipients.add(d.from);
      if (!T.joinTimer) {
        T.joinTimer = setTimeout(() => { T.joinTimer = null; startPipeline(T); }, JOIN_WINDOW);
      }
      return;
    }

    if (kind === 'chunk-ready') { if (forMe(d)) onChunkReady(d); return; }

    if (kind === 'chunk-ack') {
      if (!forMe(d)) return;
      const T = transfers.get(d.tid);
      if (!T || T.dir !== 'out' || T.cancelled || T.finished) return;
      T.pendingAcks.delete(d.from);
      resolveAcks(T);
      return;
    }

    if (kind === 'eof') { if (forMe(d)) onEof(d); return; }

    if (kind === 'peer-abort') {
      if (!forMe(d)) return;
      const T = transfers.get(d.tid);
      if (!T) return;
      if (T.dir === 'out') {
        T.recipients.delete(d.from);
        T.pendingAcks.delete(d.from);
        resolveAcks(T);
        if (T.locked && !T.recipients.size && !T.finished) fail(T, msgPeerGone());
      } else {
        if (T.started) fail(T, d.reason === 'decline' ? t('declined') : '');
        else declineSilent(T);
      }
      return;
    }

    if (kind === 'abort') {
      if (!forMe(d)) return;
      const T = transfers.get(d.tid);
      if (!T) return;
      if (T.started || T.dir === 'out') fail(T, t('declined'));
      else declineSilent(T);
      return;
    }

    if (kind === 'closed') {
      if (!forMe(d)) return;
      const T = transfers.get(d.tid);
      if (T && !T.finished) fail(T, msgClosed());
      return;
    }
  });

  function declineSilent(T){
    if (!T) return;
    const k = incomingQueue.indexOf(T);
    if (k >= 0) incomingQueue.splice(k, 1);
    clearTimers(T);
    T.cancelled = true; T.finished = true;
    releaseDest(T); abortWritable(T); freeMemory(T); dropCard(T);
    if (pendingIncoming === T) {
      pendingIncoming = null;
      App.act('closeModal', 'fileIncomingModal');
      pumpIncoming();
    }
  }

  function fail(T, label){
    if (!T || T.finished) return;
    T.finished = true; T.cancelled = true;
    clearTimers(T);
    const r = T.ackResolve; T.ackResolve = null; if (r) r('fail');
    releaseDest(T); abortWritable(T);
    if (T.curPath) { deleteChunk(T.curPath); T.curPath = null; }
    const msg = label || t('fileFailed');
    if (T.el || T.started || T.dir === 'out') finishCard(T, false, '⚠ ' + msg);
    freeMemory(T);
  }

  /* крестик: мгновенная отмена + удаление текущего куска + закрытие с 1-го клика */
  function cancelTransfer(id, notify){
    const T = transfers.get(id);
    if (!T) return;
    const wasFinished = T.finished;
    T.cancelled = true; T.finished = true;
    clearTimers(T);
    const r = T.ackResolve; T.ackResolve = null; if (r) r('cancel');
    if (notify && !wasFinished) {
      if (T.dir === 'out') signal('abort', { to: '*', tid: T.id });
      else signal('peer-abort', { to: T.from, tid: T.id });
    }
    if (T.curPath) { deleteChunk(T.curPath); T.curPath = null; }
    releaseDest(T); abortWritable(T); freeMemory(T);
    dropCard(T);
    const k = incomingQueue.indexOf(T);
    if (k >= 0) incomingQueue.splice(k, 1);
    if (pendingIncoming && pendingIncoming.id === id) {
      pendingIncoming = null;
      App.act('closeModal', 'fileIncomingModal');
      pumpIncoming();
    }
  }

  /* ══════════════ Запись в ленту чата ══════════════ */
  function postFileMessage(T, url, preview, savedToDisk){
    const n = net(); if (!n) return;
    const av = App.get('avatar');
    const id = App.newMsgId();
    const own = T.dir === 'out';
    const prof = own ? null : (state.profiles.get(T.from) || {});
    n.renderMsg({
      msgId: id, id,
      from: own ? state.me.id : T.from,
      pid: own ? myPermanentUserId : (prof.pid || null),
      name: own ? state.me.name : (prof.name || 'Guest'),
      avatar: own ? (av ? av.current() : null) : (prof.avatar || null),
      type: 'file', fileName: T.name, mime: T.mime, size: T.size,
      url, preview: !!preview, savedToDisk: !!savedToDisk, ts: Date.now()
    }, true);
    if (own) {
      n.send('msg', {
        msgId: 'n' + id, id: 'n' + id, from: state.me.id, pid: myPermanentUserId,
        name: state.me.name, avatar: av ? av.current() : null,
        type: 'file-note', fileName: T.name, mime: T.mime, size: T.size, ts: Date.now()
      });
    }
  }

  /* ══════════════ Выбор получателя: группа + участники ══════════════ */
  document.addEventListener('DOMContentLoaded', () => {
    $('fileInput').addEventListener('change', e => {
      const f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      pendingFile = f;
      const box = $('fileTargetList'); box.innerHTML = '';
      const n = net();
      const list = n ? n.others() : [];

      const hint = document.createElement('div');
      hint.className = 'm-note';
      hint.textContent = f.name + ' · ' + App.fmtBytes(f.size);
      box.appendChild(hint);

      const all = document.createElement('button');
      all.className = 'm-btn';
      all.textContent = L('📢 Отправить всем в комнате', '📢 Send to everyone in the room');
      all.onclick = () => {
        App.act('closeModal', 'fileTargetModal');
        const file = pendingFile; pendingFile = null;
        if (file) startSend('*', file);
      };
      box.appendChild(all);

      if (!list.length) {
        const d = document.createElement('div');
        d.className = 'm-note';
        d.textContent = t('noPeers');
        box.appendChild(d);
      }
      list.forEach(p => {
        const b = document.createElement('button');
        b.className = 'rec-room';
        b.textContent = '📤 ' + p.name + (p.device === 'mobile' ? ' 📱' : ' 💻');
        b.onclick = () => {
          App.act('closeModal', 'fileTargetModal');
          const file = pendingFile; pendingFile = null;
          if (file) startSend([p.id], file);
        };
        box.appendChild(b);
      });
      App.act('openModal', 'fileTargetModal');
    });
  });

  window.addEventListener('pagehide', () => {
    transfers.forEach(T => {
      if (T && T.curPath) deleteChunk(T.curPath);
      clearTimers(T);
      abortWritable(T);
    });
  });

  App.register('files', { pickFile, acceptFile, declineFile });
})();
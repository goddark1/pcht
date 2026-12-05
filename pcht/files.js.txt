/* ╔══════════════════════════════════════════════════════════════════════════╗
   ║  files.js — FileP2PModule: STUN-only, pendingIce, ready, writeChain       ║
   ╚══════════════════════════════════════════════════════════════════════════╝ */
(function FileP2PModule(){
  const { bus, state, $, t, CFG } = App;
  const CHUNK = 16384;          /* 16 КБ */
  const LOW_WATER = 65536;      /* bufferedAmountLowThreshold */
  const HIGH_WATER = 262144;    /* 256 КБ — пауза отправки */
  const transfers = new Map();
  let pendingFile = null, pendingIncoming = null;
  const net = () => App.get('net');
  const canStream = () => typeof window.showSaveFilePicker === 'function' && state.me.device !== 'mobile';
  function pickFile(){ if (net()) $('fileInput').click(); }
  function ctrl(T, obj){ try { const dc = T && T.dc; if (dc && dc.readyState === 'open') dc.send(JSON.stringify(obj)); } catch(e){} }

  /* ready отправляется только когда «Принять» нажато И канал открыт */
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
    T.l.textContent = pct.toFixed(1) + '% · ' + App.fmtBytes(T.doneBytes) + ' / ' + App.fmtBytes(T.size);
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
      T.x.onclick = ev => { ev.stopPropagation(); T.el.remove(); transfers.delete(T.id); };
    } else {
      setTimeout(() => { if (T.el) { T.el.remove(); transfers.delete(T.id); } }, ok ? 7000 : 12000);
    }
  }
  /* только бесплатные STUN — трафик Metered TURN не расходуется */
  function newFilePc(remoteId, T){
    const pc = new RTCPeerConnection({ iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' }
    ] });
    T.pc = pc;
    T.pendingIce = [];
    pc.onicecandidate = ev => { if (ev.candidate) net().send('file-ice', { to: remoteId, tid: T.id, candidate: ev.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      if ((pc.connectionState === 'failed' || pc.connectionState === 'closed') && !T.finished) fail(T);
    };
    return pc;
  }
  function flushFileIce(T){
    if (!T.pc || !T.pendingIce) return;
    while (T.pendingIce.length) {
      const c = T.pendingIce.shift();
      try { T.pc.addIceCandidate(new RTCIceCandidate(c)).catch(()=>{}); } catch(e){}
    }
  }
  function closeChannel(T){
    try { if (T.dc) { T.dc.onopen = T.dc.onmessage = T.dc.onclose = T.dc.onerror = null; T.dc.close(); } } catch(e){}
    try { if (T.pc) { T.pc.onicecandidate = T.pc.ondatachannel = T.pc.onconnectionstatechange = null; T.pc.close(); } } catch(e){}
    T.dc = null; T.pc = null;
  }
  function dropCard(T){ if (T.el) { T.el.remove(); T.el = null; } transfers.delete(T.id); }
  function releaseDest(T){ if (T.resolveDest) { T.resolveDest(); T.resolveDest = null; } }
  function abortWritable(T){ try { if (T.writable) T.writable.abort(); } catch(e){} T.writable = null; }

  /* ── ОТПРАВИТЕЛЬ ── */
  async function startSend(to, file){
    const tid = 'f' + App.uid();
    const T = { id: tid, dir: 'out', to, file, name: file.name, size: file.size,
      mime: file.type || 'application/octet-stream', doneBytes: 0, speed: 0,
      cancelled: false, finished: false, waiting: true, readySent: false, pendingIce: [] };
    transfers.set(tid, T); paint(T);
    const pc = newFilePc(to, T);
    const dc = pc.createDataChannel('file-transfer', { ordered: true });
    T.dc = dc; dc.binaryType = 'arraybuffer'; dc.bufferedAmountLowThreshold = LOW_WATER;
    T.readyPromise = new Promise(res => { T.resolveReady = res; });
    dc.onopen = async () => {
      ctrl(T, { type: 'meta', name: T.name, size: T.size, mime: T.mime });
      await T.readyPromise;
      if (T.cancelled || !T.dc || dc.readyState !== 'open') return;
      T.waiting = false;
      pump(T);
    };
    dc.onmessage = e => {
      if (typeof e.data !== 'string') return;
      let j; try { j = JSON.parse(e.data); } catch(err){ return; }
      if (j.type === 'ready') { if (T.resolveReady) { T.resolveReady('ready'); T.resolveReady = null; } }
      if (j.type === 'decline' || j.type === 'cancel') {
        T.cancelled = true;
        if (T.resolveReady) { T.resolveReady('decline'); T.resolveReady = null; }
        fail(T, t('declined'));
      }
    };
    dc.onclose = () => { if (!T.finished) fail(T); };
    dc.onerror = () => { if (!T.finished) fail(T); };
    try {
      const o = await pc.createOffer();
      await pc.setLocalDescription(o);
      net().send('file-offer', { to, tid, sdp: { type: o.type, sdp: o.sdp }, name: file.name, size: file.size, mime: T.mime });
      App.toast('📤 ' + t('sending') + ': ' + file.name);
    } catch(e){ fail(T); }
  }
  async function pump(T){
    const dc = T.dc, file = T.file;
    if (!dc || dc.readyState !== 'open') { fail(T); return; }
    let off = 0, lastPaint = 0, packets = 0;
    const drain = () => new Promise(res => {
      let done = false;
      const onLow = () => { if (done) return; done = true; try { dc.removeEventListener('bufferedamountlow', onLow); } catch(e){} res(); };
      try { dc.addEventListener('bufferedamountlow', onLow); } catch(e){}
      const guard = setInterval(() => { if (dc.bufferedAmount <= LOW_WATER || dc.readyState !== 'open') { clearInterval(guard); onLow(); } }, 100);
      setTimeout(() => { clearInterval(guard); onLow(); }, 3000);
    });
    try {
      while (off < T.size) {
        if (T.cancelled || !T.dc || dc.readyState !== 'open') { fail(T); return; }
        if (dc.bufferedAmount > HIGH_WATER) await drain();
        if (T.cancelled || !T.dc || dc.readyState !== 'open') { fail(T); return; }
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
      const preview = T.mime.indexOf('image/') === 0 && T.size < 60 * 1024 * 1024;
      const url = preview ? URL.createObjectURL(file) : null;
      finishCard(T, true, '✅ ' + t('fileSent'));
      const av = App.get('avatar');
      const id = App.newMsgId();
      net().renderMsg({ msgId: id, id, from: state.me.id, pid: myPermanentUserId, name: state.me.name, avatar: av ? av.current() : null,
        type: 'file', fileName: T.name, mime: T.mime, size: T.size, url, preview, ts: Date.now() }, true);
      net().send('msg', { msgId: 'n' + id, id: 'n' + id, from: state.me.id, pid: myPermanentUserId, name: state.me.name,
        avatar: av ? av.current() : null, type: 'file-note', fileName: T.name, mime: T.mime, size: T.size, ts: Date.now() });
      App.toast('✅ ' + t('fileSent') + ': ' + T.name);
      setTimeout(() => closeChannel(T), 4000);
    } catch(e){ fail(T); }
  }

  /* ── ПОЛУЧАТЕЛЬ: канал строго через pc.ondatachannel ── */
  bus.on('net:file-offer', async d => {
    if (!d || d.to !== state.me.id) return;
    const T = { id: d.tid, dir: 'in', from: d.from, name: d.name, size: d.size, mime: d.mime,
      doneBytes: 0, speed: 0, chunks: [], writable: null, pendingIce: [],
      started: false, dcOpen: false, eof: false, readySent: false,
      cancelled: false, finished: false };
    T.destPromise = new Promise(res => { T.resolveDest = res; });
    T.writeChain = T.destPromise;
    transfers.set(d.tid, T);
    const pc = newFilePc(d.from, T);
    pc.ondatachannel = ev => {
      const dc = ev.channel;
      T.dc = dc; dc.binaryType = 'arraybuffer'; dc.bufferedAmountLowThreshold = LOW_WATER;
      dc.onopen = () => { T.dcOpen = true; sendReady(T); };
      dc.onclose = () => { if (!T.finished && T.started) fail(T); };
      dc.onerror = () => { if (!T.finished && T.started) fail(T); };
      dc.onmessage = e => {
        if (typeof e.data === 'string') {
          let j; try { j = JSON.parse(e.data); } catch(err){ return; }
          if (j.type === 'meta') { T.name = j.name || T.name; T.size = j.size || T.size; T.mime = j.mime || T.mime; }
          if (j.type === 'eof') {
            T.eof = true;
            if (T.started) T.writeChain.then(() => { if (!T.cancelled) finishRecv(T); });
          }
          if (j.type === 'cancel') { T.cancelled = true; releaseDest(T); if (T.started) fail(T); else dropCard(T); }
          return;
        }
        if (T.cancelled) return;
        const chunk = e.data;
        T.doneBytes += chunk.byteLength;
        /* последовательная очередь записи — пакеты не обгоняют друг друга */
        T.writeChain = T.writeChain.then(() => {
          if (T.cancelled) return;
          if (T.writable) return T.writable.write(chunk);
          T.chunks.push(chunk);
        }).catch(() => { if (!T.cancelled && !T.finished) fail(T, t('fileFailed')); });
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
    pendingIncoming = T;
    const av = App.get('avatar');
    $('fiAva').src = av ? av.forPeer(d.from) : '';
    $('fiFrom').textContent = (state.profiles.get(d.from) || {}).name || 'Guest';
    $('fiName').textContent = d.name;
    $('fiSize').textContent = App.fmtBytes(d.size);
    $('fiHint').textContent = t('fileSafeBlob');
    App.act('openModal', 'fileIncomingModal');
    bus.emit('sound:blip', 660);
    clearTimeout(T.answerT);
    T.answerT = setTimeout(() => { if (!T.started && pendingIncoming === T) declineFile(); }, 60000);
  });

  async function acceptFile(){
    const T = pendingIncoming; if (!T) return;
    pendingIncoming = null;
    clearTimeout(T.answerT);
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
    if (T.eof) T.writeChain.then(() => { if (!T.cancelled) finishRecv(T); });
  }
  function declineFile(){
    const T = pendingIncoming; pendingIncoming = null;
    App.act('closeModal', 'fileIncomingModal');
    if (!T) return;
    clearTimeout(T.answerT);
    T.cancelled = true;
    releaseDest(T);
    ctrl(T, { type: 'decline' });
    abortWritable(T);
    closeChannel(T); dropCard(T);
  }
  async function finishRecv(T){
    if (T.finished || T.cancelled) return;
    T.finished = true;
    let url = null, savedToDisk = false;
    try {
      if (T.writable) { await T.writable.close(); T.writable = null; savedToDisk = true; }
      else {
        const blob = new Blob(T.chunks, { type: 'application/octet-stream' });
        T.chunks = [];
        url = URL.createObjectURL(blob);
        try {
          const a = document.createElement('a');
          a.href = url; a.download = T.name || 'file.bin'; a.rel = 'noopener'; a.style.display = 'none';
          document.body.appendChild(a); a.click();
          setTimeout(() => a.remove(), 1500);
        } catch(e){}
      }
    } catch(e){}
    paint(T);
    finishCard(T, true, '✅ ' + t('fileDone') + (savedToDisk ? ' 💾' : ''), url);
    const prof = state.profiles.get(T.from) || {};
    const id = App.newMsgId();
    net().renderMsg({ msgId: id, id, from: T.from, pid: prof.pid || null, name: prof.name || 'Guest',
      avatar: prof.avatar || null, type: 'file', fileName: T.name, mime: T.mime, size: T.size, url, preview: false, savedToDisk, ts: Date.now() }, true);
    App.toast('✅ ' + t('fileDone') + ': ' + T.name);
    setTimeout(() => closeChannel(T), 4000);
  }
  function fail(T, label){
    if (T.finished) return;
    T.finished = true; T.cancelled = true;
    releaseDest(T);
    abortWritable(T);
    T.chunks = [];
    if (T.el || T.started || T.dir === 'out') finishCard(T, false, '⚠ ' + (label || t('fileFailed')));
    closeChannel(T);
  }
  /* крестик: карточка исчезает с первого клика */
  function cancelTransfer(id, notify){
    const T = transfers.get(id); if (!T) return;
    T.cancelled = true; T.finished = true;
    if (notify) ctrl(T, { type: 'cancel' });
    releaseDest(T);
    abortWritable(T);
    T.chunks = [];
    closeChannel(T);
    dropCard(T);
  }
  bus.on('net:file-answer', async d => {
    if (!d || d.to !== state.me.id) return;
    const T = transfers.get(d.tid); if (!T || !T.pc) return;
    try { await T.pc.setRemoteDescription(new RTCSessionDescription(d.sdp)); flushFileIce(T); } catch(e){}
  });
  bus.on('net:file-ice', d => {
    if (!d || (d.to && d.to !== state.me.id)) return;
    const T = transfers.get(d.tid);
    if (!T) return;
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
      const hint = document.createElement('div'); hint.className = 'm-note'; hint.textContent = f.name + ' · ' + App.fmtBytes(f.size);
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
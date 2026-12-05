/* ╔══════════════════════════════════════════════════════════════════════════╗
   ║  calls.js — CallModule: WebRTC Full Mesh, микрофон, громкость, окно звонка║
   ║  Фиксы: полная сетка 3+, громкость 1.0, эхо/шум + фолбэк, полный сброс,   ║
   ║         рабочая кнопка «Добавить участника».                            ║
   ╚══════════════════════════════════════════════════════════════════════════╝ */
(function CallModule(){
  const { bus, state, $, t, CFG } = App;
  const peers = new Map();
  const activeCallPeers = new Map();
  let callId = null, localStream = null, mediaPromise = null, audioCtx = null, masterGain = null;
  let micOn = true, pinned = null, speaker = null, speakerHold = 0, stageId = null;
  let levelInt = null, timerInt = null, seconds = 0, ringTimeout = null, meshInt = null, meshTicks = 0;
  let wakeLock = null, pipOn = false, pipLoop = null, unlockBound = false;
  let localAnalyser = null, localLevel = 0, localSrcNode = null;
  const avatarImgs = new Map();
  const audioPool = [];
  const net = () => App.get('net');
  const snd = () => state.sound;
  const isMobile = () => state.me.device === 'mobile';
  function sig(ev, p){ const n = net(); if (n && callId) n.send(ev, Object.assign({ callId, from: state.me.id }, p)); }

  /* список активных участников — основа полной сетки и фильтра «Добавить участника» */
  function members(){
    const ids = new Set(activeCallPeers.keys());
    ids.add(state.me.id);
    peers.forEach((P, id) => { if (P && (P.self || P.pc)) ids.add(id); });
    return [...ids];
  }
  function getCallId(){ return callId; }

  function ensureCtx(){
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (!masterGain && audioCtx) { masterGain = audioCtx.createGain(); masterGain.connect(audioCtx.destination); }
      if (masterGain) masterGain.gain.value = snd().muted ? 0 : snd().outVol / 100;
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(()=>{});
      audioCtx.onstatechange = () => { peers.forEach(P => routeAudio(P)); updateUnlock(); };
    } catch(e){}
    return audioCtx;
  }
  function ctxRunning(){ return !!(audioCtx && audioCtx.state === 'running'); }

  /* ── пул <audio>: создаётся и «прогревается» внутри клика по звонку/ответу ── */
  function makeAudioRec(){
    const a = document.createElement('audio');
    a.autoplay = true; a.playsInline = true;
    a.setAttribute('playsinline',''); a.setAttribute('webkit-playsinline',''); a.setAttribute('autoplay','');
    a.preload = 'auto'; a.style.display = 'none';
    a.volume = 1.0; a.muted = false;
    document.body.appendChild(a);
    const rec = { el: a, busy: false }; audioPool.push(rec); return rec;
  }
  function safePlay(el){
    if (!el) return;
    try { const pr = el.play(); if (pr && typeof pr.catch === 'function') pr.catch(()=>{ updateUnlock(); }); }
    catch(e){ updateUnlock(); }
  }
  function primeAudio(){
    const c = ensureCtx();
    if (c && c.state === 'suspended') { try { c.resume().catch(()=>{}); } catch(e){} }
    const url = silentUrl();
    try { const ka = $('keepAlive'); if (ka && !ka.src) ka.src = url; if (ka) { ka.volume = .001; safePlay(ka); } } catch(e){}
    while (audioPool.length < 6) makeAudioRec();
    audioPool.forEach(r => {
      if (r.busy) return;
      try {
        if (!r.el.srcObject) r.el.src = url;
        r.el.volume = .001; r.el.muted = false;
        safePlay(r.el);
      } catch(e){}
    });
  }
  function takeAudio(){
    let r = audioPool.find(x => !x.busy);
    if (!r) r = makeAudioRec();
    r.busy = true;
    try { r.el.volume = 1.0; r.el.muted = false; } catch(e){}
    return r.el;
  }
  function releaseAudio(el){
    if (!el) return;
    const r = audioPool.find(x => x.el === el);
    try { el.pause(); el.srcObject = null; el.removeAttribute('src'); el.load(); } catch(e){}
    try { el.volume = 1.0; el.muted = false; } catch(e){}
    if (r) r.busy = false;
  }
  function drainAudioPool(){
    while (audioPool.length) {
      const r = audioPool.pop();
      try { r.el.pause(); r.el.srcObject = null; r.el.removeAttribute('src'); r.el.load(); } catch(e){}
      try { r.el.remove(); } catch(e){}
    }
  }

  function attachRemoteAudio(P){
    if (!P.stream) return;
    if (!P.audioEl) P.audioEl = takeAudio();
    try {
      if (P.audioEl.srcObject !== P.stream) P.audioEl.srcObject = P.stream;
      /* ФИКС громкости: строго 1.0 (100%) при каждом новом подключении */
      P.audioEl.volume = 1.0;
      P.audioEl.muted = false;
    } catch(e){}
    safePlay(P.audioEl);
    const c = ensureCtx();
    if (c) {
      try {
        if (P.srcNode) { try { P.srcNode.disconnect(); } catch(e){} }
        P.srcNode = c.createMediaStreamSource(P.stream);
        if (!P.analyser) { P.analyser = c.createAnalyser(); P.analyser.fftSize = 512; P.analyser.smoothingTimeConstant = .55; }
        if (!P.gain) P.gain = c.createGain();
        P.gain.gain.value = 1.0;
        P.srcNode.connect(P.analyser); P.srcNode.connect(P.gain); P.gain.connect(masterGain);
      } catch(e){}
    }
    routeAudio(P);
    updateUnlock(); refreshPeerUi(P);
  }
  /* плавная регулировка без хрипов: setTargetAtTime вместо резкого value */
  function routeAudio(P, smooth){
    if (!P) return;
    const run = ctxRunning(), muted = snd().muted;
    const v = Math.max(0, Math.min(200, P.vol)) / 100;
    if (P.audioEl) {
      try {
        P.audioEl.volume = run ? 1.0 : Math.max(0, Math.min(1, v));
        P.audioEl.muted = run || muted;
      } catch(e){}
    }
    if (P.gain) {
      const target = (run && !muted) ? v : 0;
      if (smooth && audioCtx) {
        try { P.gain.gain.setTargetAtTime(target, audioCtx.currentTime, 0.025); }
        catch(e){ try { P.gain.gain.value = target; } catch(_){} }
      } else {
        try { if (audioCtx) P.gain.gain.cancelScheduledValues(audioCtx.currentTime); } catch(e){}
        try { P.gain.gain.value = target; } catch(e){}
      }
    }
  }
  function updateUnlock(){
    const b = $('unlockBanner'); if (!b) return;
    const blocked = state.inCall && !snd().muted && (!ctxRunning() || [...peers.values()].some(P => P.audioEl && P.audioEl.paused && P.stream));
    b.textContent = t('unlock'); b.classList.toggle('on', !!blocked);
  }
  function unlockAudio(){
    primeAudio();
    peers.forEach(P => { if (P.audioEl) safePlay(P.audioEl); routeAudio(P); });
    setTimeout(updateUnlock, 220);
    App.toast('🔊 ' + t('unlocked'));
  }
  function bindUnlock(){
    if (unlockBound) return; unlockBound = true;
    const un = () => {
      if (!state.inCall) return;
      primeAudio();
      peers.forEach(P => { if (P.audioEl && P.audioEl.paused) safePlay(P.audioEl); routeAudio(P); });
      updateUnlock();
    };
    window.addEventListener('pointerdown', un, { passive: true });
    window.addEventListener('keydown', un);
  }
  function tuneOpus(sdp){
    const lines = sdp.split('\r\n');
    const idx = lines.findIndex(l => /^a=rtpmap:(\d+) opus\/48000/i.test(l));
    if (idx < 0) return sdp;
    const pt = lines[idx].match(/^a=rtpmap:(\d+)/)[1];
    const br = snd().bitrate * 1000;
    const params = ['usedtx=1','maxaveragebitrate=' + br,'maxplaybackrate=' + Math.max(48000, br),'stereo=' + (br >= 96000 ? 1 : 0),'sprop-stereo=' + (br >= 96000 ? 1 : 0),'cbr=0'];
    const fi = lines.findIndex(l => l.indexOf('a=fmtp:' + pt + ' ') === 0);
    if (fi >= 0) {
      const keep = lines[fi].slice(('a=fmtp:' + pt + ' ').length).split(';').map(x => x.trim()).filter(Boolean)
        .filter(p => !/^(usedtx|maxaveragebitrate|maxplaybackrate|stereo|sprop-stereo|cbr)=/.test(p));
      lines[fi] = 'a=fmtp:' + pt + ' ' + keep.concat(params).join(';');
    } else lines.splice(idx + 1, 0, 'a=fmtp:' + pt + ' ' + params.join(';'));
    return lines.join('\r\n');
  }
  function tuneSenders(pc){
    pc.getSenders().forEach(s => {
      if (!s.track || s.track.kind !== 'audio' || !s.setParameters) return;
      try { const p = s.getParameters(); p.encodings = p.encodings || [{}]; p.encodings[0].maxBitrate = snd().bitrate * 1000; s.setParameters(p).catch(()=>{}); } catch(e){}
    });
  }
  function youBadge(){ const b = document.createElement('span'); b.className = 'you-badge'; b.textContent = t('you'); return b; }
  function ensurePeer(id, name, self, avatar, mic){
    if (peers.has(id)) {
      const P = peers.get(id);
      if (name) P.name = name;
      if (avatar) P.avatar = avatar;
      if (mic !== undefined) P.mic = mic;
      refreshPeerUi(P); return P;
    }
    const P = { id, name: name || 'Guest', self: !!self, avatar: avatar || (App.get('avatar') ? App.get('avatar').forPeer(id) : ''),
                mic: mic !== false, vol: 100, level: 0, pendingIce: [], pc: null, stream: null, audioEl: null, watchdog: null, connecting: false };
    peers.set(id, P); buildTile(P); buildRow(P); layoutStrip(); renderStage(); updateStatus();
    return P;
  }
  async function readyMedia(){ if (mediaPromise) { try { await mediaPromise; } catch(e){} } return localStream; }
  function addActive(id, info){
    if (!id) return;
    if (id === state.me.id) {
      activeCallPeers.set(id, { id, name: state.me.name, avatar: App.get('avatar') ? App.get('avatar').current() : null, mic: micOn });
      return;
    }
    const prev = activeCallPeers.get(id) || {};
    const rec = Object.assign({}, prev, info || {}, { id });
    activeCallPeers.set(id, rec);
    ensurePeer(id, rec.name, false, rec.avatar, rec.mic);
  }

  /* ── FULL MESH: offer всегда создаёт участник с меньшим строковым ID ── */
  function pcDead(P){
    if (!P.pc) return false;
    try {
      return P.pc.signalingState === 'closed' || P.pc.connectionState === 'closed' || P.pc.iceConnectionState === 'closed';
    } catch(e){ return true; }
  }
  async function ensureMesh(){
    if (!state.inCall || !callId) return;
    await readyMedia();
    if (!localStream || !state.inCall || !callId) return;
    for (const [id, info] of activeCallPeers) {
      if (id === state.me.id) continue;
      const P = ensurePeer(id, info.name, false, info.avatar, info.mic);
      if (pcDead(P)) { try { killPeer(P); } catch(e){} }
      if (P.pc || P.connecting) continue;
      if (String(state.me.id) < String(id)) await makeOffer(P);
    }
    updateStatus();
  }
  async function makeOffer(P){
    if (!P || P.pc || P.connecting) return;
    P.connecting = true;
    try {
      const pc = createPC(P);
      const o = await pc.createOffer();
      await pc.setLocalDescription({ type: o.type, sdp: tuneOpus(o.sdp) });
      sig('rtc-offer', { to: P.id, name: state.me.name, avatar: App.get('avatar') ? App.get('avatar').current() : null,
        sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
    } catch(e){
      try { if (P.pc) P.pc.close(); } catch(_){}
      P.pc = null;
    } finally { P.connecting = false; refreshPeerUi(P); }
  }
  function createPC(P){
    if (P.pc) return P.pc;
    const pc = new RTCPeerConnection({ iceServers: AppConfig.ICE_SERVERS, iceCandidatePoolSize: 4 });
    P.pc = pc;
    pc.onicecandidate = ev => { if (ev.candidate) sig('rtc-ice', { to: P.id, candidate: ev.candidate.toJSON() }); };
    pc.ontrack = ev => {
      P.stream = (ev.streams && ev.streams[0]) ? ev.streams[0] : new MediaStream([ev.track]);
      attachRemoteAudio(P);
      if (!levelInt) startLevels();
    };
    pc.onconnectionstatechange = () => {
      if (!P.pc) return;
      refreshPeerUi(P);
      if (pc.connectionState === 'connected') {
        tuneSenders(pc);
        if (!timerInt) startTimer();
        bus.emit('sound:stop-ring'); clearTimeout(ringTimeout);
        updateStatus(); updateUnlock();
      } else if (pc.connectionState === 'failed') {
        try { pc.restartIce(); } catch(e){}
        armWatchdog(P, 9000);
      } else if (pc.connectionState === 'closed') {
        if (state.inCall && activeCallPeers.has(P.id)) { killPeer(P); ensureMesh(); }
      }
    };
    pc.oniceconnectionstatechange = () => {
      if (!P.pc) return;
      if (pc.iceConnectionState === 'disconnected') { showBar('🔄 ' + t('restoring')); try { pc.restartIce(); } catch(e){} armWatchdog(P, 12000); }
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') { clearTimeout(P.watchdog); updateStatus(); }
      if (pc.iceConnectionState === 'failed') armWatchdog(P, 9000);
      refreshPeerUi(P);
    };
    pc.onnegotiationneeded = async () => {
      try {
        if (!P.pc || pc.signalingState !== 'stable' || !pc.localDescription) return;
        if (String(state.me.id) > String(P.id)) return;
        const o = await pc.createOffer({ iceRestart: true });
        if (pc.signalingState !== 'stable') return;
        await pc.setLocalDescription(o);
        sig('rtc-reneg', { to: P.id, sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
      } catch(e){}
    };
    if (localStream) localStream.getTracks().forEach(tr => { try { pc.addTrack(tr, localStream); } catch(e){} });
    return pc;
  }
  function armWatchdog(P, ms){
    clearTimeout(P.watchdog);
    P.watchdog = setTimeout(() => {
      if (!P.pc) return;
      const ok = P.pc.iceConnectionState === 'connected' || P.pc.iceConnectionState === 'completed';
      if (!ok && state.inCall && activeCallPeers.has(P.id)) { killPeer(P); ensureMesh(); }
    }, ms);
  }

  /* ── микрофон: безопасные ограничения + фолбэк для Android / POCO ── */
  async function getMedia(){
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      const e = new Error(state.me.lang === 'en' ? 'getUserMedia is unavailable in this context' : 'getUserMedia недоступен в этом контексте');
      e.name = 'NotSupportedError'; throw e;
    }
    const s = snd();
    const safeAudio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    const attempts = [];
    if (!isMobile() && s.micId) {
      attempts.push({ audio: { deviceId: { exact: s.micId }, echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
    }
    attempts.push({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    attempts.push({ audio: safeAudio, video: false });
    attempts.push({ audio: true, video: false });
    attempts.push({ audio: true });
    let stream = null, lastErr = null;
    for (const c of attempts) {
      try { stream = await navigator.mediaDevices.getUserMedia(c); break; }
      catch(err){ lastErr = err; }
    }
    if (!stream) throw lastErr || new Error('getUserMedia failed');
    localStream = stream; micOn = true;
    const tr = localStream.getAudioTracks()[0];
    if (tr) {
      try { await tr.applyConstraints({ echoCancellation: s.echo !== false, noiseSuppression: s.noise !== false, autoGainControl: s.agc !== false }); } catch(e){}
    }
    const c = ensureCtx();
    if (c) {
      try {
        localSrcNode = c.createMediaStreamSource(localStream);
        localAnalyser = c.createAnalyser(); localAnalyser.fftSize = 512;
        localSrcNode.connect(localAnalyser);
      } catch(e){}
    }
    return localStream;
  }
  function reportMicError(err, key){
    const n = net();
    const name = err && err.name ? err.name : 'Error';
    const msg = err && err.message ? err.message : String(err);
    if (n) n.sysRaw(key, name + ': ' + msg, name);
    App.toast('⚠ ' + t(key), 4200);
  }
  function announceJoin(){ sig('call-join', { name: state.me.name, avatar: App.get('avatar') ? App.get('avatar').current() : null, mic: micOn }); }

  async function callUser(d){
    primeAudio();                       /* разблокировка звука строго внутри клика */
    resetSession(true);
    callId = d.callId; state.inCall = true;
    $('callScreen').classList.add('on'); showBar('📲 ' + t('ringing'));
    bus.emit('sound:ring', 'out'); bindUnlock();
    ensurePeer(state.me.id, state.me.name, true, App.get('avatar').current(), true);
    addActive(state.me.id);
    mediaPromise = getMedia();
    clearTimeout(ringTimeout);
    ringTimeout = setTimeout(() => { if (activeCallPeers.size <= 1) { App.toast('⏱ ' + t('noAnswer')); leaveCall(); } }, 25000);
    try {
      await mediaPromise;
      startLevels(); startPipLoop(); backgroundOn(); net().track(); updateStatus(); updateUnlock();
      announceJoin(); startMeshLoop();
    } catch(err){ reportMicError(err, 'micErr'); leaveCall(); }
  }
  async function acceptCall(inv){
    primeAudio();                       /* разблокировка звука строго внутри клика «Ответить» */
    resetSession(true);
    callId = inv.callId; state.inCall = true;
    $('callScreen').classList.add('on'); showBar('🔗 ' + t('linking'));
    bindUnlock();
    ensurePeer(state.me.id, state.me.name, true, App.get('avatar').current(), true);
    addActive(state.me.id);
    mediaPromise = getMedia();
    try {
      await mediaPromise;
      startLevels(); startPipLoop(); backgroundOn(); net().track();
      announceJoin();
      setTimeout(() => { if (state.inCall) announceJoin(); }, 1200);
      startMeshLoop(); updateStatus(); updateUnlock();
    } catch(err){ reportMicError(err, 'micErrAccept'); sig('call-mic-fail', {}); leaveCall(); }
  }
  function startMeshLoop(){
    clearInterval(meshInt);
    meshTicks = 0;
    meshInt = setInterval(() => {
      if (!state.inCall) return;
      meshTicks++;
      if (meshTicks % 3 === 0) announceJoin();   /* периодическая сверка состава сетки */
      ensureMesh();
    }, CFG.MESH_TICK);
    ensureMesh();
  }

  bus.on('call:start-out', callUser);
  bus.on('call:accept', acceptCall);
  bus.on('call:peer-declined', () => { if (activeCallPeers.size <= 1 && !timerInt) leaveCall(); });
  bus.on('net:call-mic-fail', d => { if (!d || d.callId !== callId) return; const n = net(); if (n) n.sysRaw('micErrCall', '', ''); });
  bus.on('net:call-join', async d => {
    if (!d || d.callId !== callId || d.from === state.me.id || !state.inCall) return;
    clearTimeout(ringTimeout); bus.emit('sound:stop-ring');
    addActive(d.from, { name: d.name, avatar: d.avatar, mic: d.mic });
    sig('call-roster', { to: d.from, members: [...activeCallPeers.values()].map(x => ({ id: x.id, name: x.name, avatar: x.avatar, mic: x.self ? micOn : x.mic })) });
    await ensureMesh();
  });
  bus.on('net:call-roster', async d => {
    if (!d || d.to !== state.me.id || d.callId !== callId) return;
    (d.members || []).forEach(m => { if (m && m.id) addActive(m.id, { name: m.name, avatar: m.avatar, mic: m.mic }); });
    await ensureMesh();
  });
  bus.on('net:rtc-offer', async d => {
    if (!d || d.to !== state.me.id || d.callId !== callId) return;
    await readyMedia();
    if (!localStream) return;
    addActive(d.from, { name: d.name, avatar: d.avatar });
    const P = ensurePeer(d.from, d.name, false, d.avatar);
    if (pcDead(P)) killPeer(P);
    const pc = createPC(P);
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(d.sdp));
      flushIce(P);
      const a = await pc.createAnswer();
      await pc.setLocalDescription({ type: a.type, sdp: tuneOpus(a.sdp) });
      sig('rtc-answer', { to: d.from, sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
    } catch(e){}
  });
  bus.on('net:rtc-answer', async d => {
    if (!d || d.to !== state.me.id || d.callId !== callId) return;
    const P = peers.get(d.from); if (!P || !P.pc) return;
    try { await P.pc.setRemoteDescription(new RTCSessionDescription(d.sdp)); flushIce(P); } catch(e){}
  });
  bus.on('net:rtc-ice', d => {
    if (!d || (d.to && d.to !== state.me.id) || d.callId !== callId) return;
    const P = peers.get(d.from); if (!P) return;
    if (P.pc && P.pc.remoteDescription && P.pc.remoteDescription.type) {
      try { P.pc.addIceCandidate(new RTCIceCandidate(d.candidate)).catch(()=>{}); } catch(e){}
    } else {
      P.pendingIce.push(d.candidate);
    }
  });
  function flushIce(P){
    if (!P || !P.pendingIce) return;
    while (P.pendingIce.length && P.pc) {
      const c = P.pendingIce.shift();
      try { P.pc.addIceCandidate(new RTCIceCandidate(c)).catch(()=>{}); } catch(e){}
    }
    if (!P.pc) P.pendingIce = [];
  }
  bus.on('net:rtc-reneg', async d => {
    if (!d || d.to !== state.me.id || d.callId !== callId) return;
    const P = peers.get(d.from); if (!P || !P.pc) return;
    try {
      if (P.pc.signalingState === 'have-local-offer' && String(state.me.id) < String(d.from)) return;
      await P.pc.setRemoteDescription(new RTCSessionDescription(d.sdp)); flushIce(P);
      const a = await P.pc.createAnswer(); await P.pc.setLocalDescription(a);
      sig('rtc-reneg-answer', { to: d.from, sdp: { type: a.type, sdp: a.sdp } });
    } catch(e){}
  });
  bus.on('net:rtc-reneg-answer', async d => {
    if (!d || d.to !== state.me.id) return;
    const P = peers.get(d.from); if (!P || !P.pc || P.pc.signalingState !== 'have-local-offer') return;
    try { await P.pc.setRemoteDescription(new RTCSessionDescription(d.sdp)); flushIce(P); } catch(e){}
  });
  bus.on('net:call-mic', d => {
    if (!d || d.callId !== callId || d.from === state.me.id) return;
    const P = peers.get(d.from); if (!P) return;
    P.mic = !!d.mic;
    const a = activeCallPeers.get(d.from); if (a) a.mic = P.mic;
    refreshPeerUi(P);
  });
  bus.on('net:call-leave', d => { if (d && d.callId === callId) dropPeer(d.from, false); });

  function killPeer(P){
    if (!P) return;
    clearTimeout(P.watchdog); P.watchdog = null;
    if (P.pc) {
      try {
        P.pc.onicecandidate = P.pc.ontrack = P.pc.onconnectionstatechange = P.pc.oniceconnectionstatechange = P.pc.onnegotiationneeded = P.pc.ondatachannel = null;
      } catch(e){}
      try { P.pc.getSenders().forEach(s => { try { s.replaceTrack(null); } catch(e){} }); } catch(e){}
      try { P.pc.getReceivers().forEach(r => { try { if (r.track) r.track.stop(); } catch(e){} }); } catch(e){}
      try { P.pc.close(); } catch(e){}
      P.pc = null;
    }
    if (P.srcNode) { try { P.srcNode.disconnect(); } catch(e){} P.srcNode = null; }
    if (P.gain) { try { P.gain.disconnect(); } catch(e){} P.gain = null; }
    if (P.analyser) { try { P.analyser.disconnect(); } catch(e){} P.analyser = null; }
    if (P.audioEl) { releaseAudio(P.audioEl); P.audioEl = null; }
    if (P.stream) { try { P.stream.getTracks().forEach(tr => { try { tr.stop(); } catch(e){} }); } catch(e){} P.stream = null; }
    P.pendingIce = []; P.level = 0; P.connecting = false;
  }
  function removePeerUi(P){ if (P.tile) { P.tile.remove(); P.tile = null; } if (P.row) { P.row.remove(); P.row = null; } }
  function dropPeer(id, notify){
    const P = peers.get(id);
    const name = P ? P.name : (activeCallPeers.get(id) || {}).name || '';
    activeCallPeers.delete(id);
    if (P) { killPeer(P); removePeerUi(P); peers.delete(id); }
    if (pinned === id) pinned = null;
    if (speaker === id) speaker = null;
    layoutStrip(); renderStage(); updateStatus();
    if (notify) App.toast('📴 ' + name + ' ' + t('peerLeft'));
    if (activeCallPeers.size <= 1 && state.inCall) leaveCall();
  }

  /* ── ПОЛНЫЙ СБРОС СЕССИИ: второй и последующие звонки стартуют с нуля ── */
  function resetSession(silent){
    clearTimeout(ringTimeout); ringTimeout = null;
    clearInterval(levelInt); levelInt = null;
    clearInterval(meshInt); meshInt = null; meshTicks = 0;
    clearInterval(timerInt); timerInt = null; seconds = 0;
    const ct = $('callTimer'); if (ct) ct.textContent = '00:00';
    peers.forEach(P => { killPeer(P); removePeerUi(P); }); peers.clear();
    activeCallPeers.clear();
    if (localSrcNode) { try { localSrcNode.disconnect(); } catch(e){} localSrcNode = null; }
    if (localAnalyser) { try { localAnalyser.disconnect(); } catch(e){} localAnalyser = null; }
    if (localStream) { localStream.getTracks().forEach(tr => { try { tr.stop(); } catch(e){} }); localStream = null; }
    mediaPromise = null; localLevel = 0;
    pinned = null; speaker = null; stageId = null; speakerHold = 0; micOn = true;
    callId = null; state.inCall = false;
    const sl = $('sideList'); if (sl) sl.innerHTML = '';
    const strip = $('strip'); if (strip) strip.querySelectorAll('.tile:not(#moreTile)').forEach(x => x.remove());
    const mt = $('moreTile'); if (mt) mt.classList.remove('on');
    const mb = $('micBtn'); if (mb) { mb.textContent = '🎤'; mb.classList.remove('off'); }
    const cb = $('cbMic'); if (cb) { cb.textContent = '🎤'; cb.classList.remove('off'); }
    const ub = $('unlockBanner'); if (ub) ub.classList.remove('on');
    const sv = $('stageVol'); if (sv) { sv.value = 100; const p = $('stageVolPct'); if (p) p.textContent = '100%'; }
    if (!silent) {
      drainAudioPool();                 /* временные <audio> удаляются из DOM */
      const cs = $('callScreen'); if (cs) cs.classList.remove('on');
      const cbar = $('callBar'); if (cbar) cbar.classList.remove('on');
      const cb1 = $('callBtn'); if (cb1) cb1.classList.remove('live');
      const cb2 = $('callBtnMobile'); if (cb2) cb2.classList.remove('live');
      const side = $('side'); if (side) side.classList.remove('on');
      backgroundOff(); stopPipLoop();
      try { if (document.pictureInPictureElement) document.exitPictureInPicture().catch(()=>{}); } catch(e){}
      pipOn = false;
      bus.emit('sound:stop-ring'); bus.emit('call:ended');
      const n = net(); if (n) n.track();
    }
    bus.emit('layout:changed');
  }

  function linkState(P){
    if (P.self) return '🎙';
    if (!P.pc) return '⌛';
    const s = P.pc.connectionState;
    return s === 'connected' ? '🔗' : s === 'failed' ? '⚠' : '⌛';
  }
  function buildTile(P){
    const el = document.createElement('div'); el.className = 'tile';
    const im = document.createElement('img'); im.className = 't-ava'; im.src = P.avatar;
    const nm = document.createElement('div'); nm.className = 't-name';
    const mc = document.createElement('div'); mc.className = 't-mic';
    const lk = document.createElement('div'); lk.className = 't-link';
    el.append(im, nm, mc, lk);
    el.onclick = () => togglePin(P.id);
    el.oncontextmenu = e => { e.preventDefault(); togglePin(P.id); };
    P.tile = el; P.tileAva = im; P.tileName = nm; P.tileMic = mc; P.tileLink = lk;
    $('strip').insertBefore(el, $('moreTile'));
    refreshPeerUi(P);
  }
  function buildRow(P){
    const row = document.createElement('div'); row.className = 'p-row';
    const im = document.createElement('img'); im.src = P.avatar;
    const info = document.createElement('div'); info.className = 'p-info';
    const nm = document.createElement('div'); nm.className = 'p-name';
    const st = document.createElement('div'); st.className = 'p-status';
    const vw = document.createElement('div'); vw.className = 'p-volwrap';
    const lbl = document.createElement('span'); lbl.textContent = t('vol');
    const vol = document.createElement('input'); vol.type = 'range'; vol.min = 0; vol.max = 200; vol.value = P.vol; vol.className = 'p-vol';
    const pct = document.createElement('span'); pct.textContent = P.vol + '%';
    vol.oninput = () => setVol(P.id, +vol.value);
    if (P.self) { vol.disabled = true; vol.style.opacity = .35; }
    vw.append(lbl, vol, pct); info.append(nm, st, vw);
    const pin = document.createElement('button'); pin.className = 'p-pin'; pin.textContent = '📌'; pin.title = t('pinTitle');
    pin.onclick = () => togglePin(P.id);
    row.append(im, info, pin);
    P.row = row; P.rowAva = im; P.rowName = nm; P.rowStatus = st; P.rowPin = pin; P.rowVol = vol; P.rowPct = pct;
    $('sideList').appendChild(row);
    refreshPeerUi(P);
  }
  function setVol(id, v){
    const P = peers.get(id); if (!P || P.self) return;
    P.vol = Math.max(0, Math.min(200, v));
    routeAudio(P, true);
    if (P.rowVol) { P.rowVol.value = P.vol; P.rowPct.textContent = P.vol + '%'; }
    if (stageId === id) { $('stageVol').value = P.vol; $('stageVolPct').textContent = P.vol + '%'; }
  }
  function refreshPeerUi(P){
    if (!P) return;
    if (P.tileMic) P.tileMic.textContent = P.mic ? '🎤' : '🔇';
    if (P.tileLink) P.tileLink.textContent = linkState(P);
    if (P.tileAva) P.tileAva.src = P.avatar;
    if (P.rowAva) P.rowAva.src = P.avatar;
    if (P.rowStatus) P.rowStatus.textContent = (P.mic ? '🎤 ' + t('talking') : '🔇 ' + t('micOff')) + (P.self ? '' : ' · ' + linkState(P) + ' ' + (P.pc && P.pc.connectionState === 'connected' ? t('linked') : t('waiting')));
    if (P.rowPin) P.rowPin.classList.toggle('on', pinned === P.id);
    if (P.tile) P.tile.classList.toggle('pinned', pinned === P.id);
    if (P.tileName) { P.tileName.textContent = P.name; if (P.self) P.tileName.appendChild(youBadge()); }
    if (P.rowName) { P.rowName.textContent = P.name; if (P.self) P.rowName.appendChild(youBadge()); }
    if (P.rowVol) { P.rowVol.value = P.vol; P.rowPct.textContent = P.vol + '%'; }
  }
  function layoutStrip(){
    const strip = $('strip'), more = $('moreTile');
    if (!strip || !more) return;
    const tiles = [...strip.querySelectorAll('.tile:not(#moreTile)')];
    tiles.forEach(el => el.style.display = '');
    more.classList.remove('on');
    const avail = strip.clientWidth - 70;
    let used = 0, hidden = 0;
    tiles.forEach(el => { const w = el.offsetWidth + 10; if (used + w > avail) { el.style.display = 'none'; hidden++; } else used += w; });
    if (hidden > 0) { more.textContent = '+' + hidden; more.classList.add('on'); }
  }
  function togglePin(id){ pinned = (pinned === id) ? null : id; peers.forEach(refreshPeerUi); renderStage(); }
  function renderStage(){
    const id = pinned || speaker || [...peers.keys()].find(k => k !== state.me.id) || state.me.id;
    const P = peers.get(id); if (!P) return;
    stageId = id;
    $('stageAva').src = P.avatar;
    const box = $('stageName'); box.innerHTML = '';
    const nm = document.createElement('span'); nm.textContent = P.name; box.appendChild(nm);
    if (P.self) box.appendChild(youBadge());
    if (speaker === id) { const s = document.createElement('span'); s.textContent = '🟢 ' + t('speaking'); s.style.fontSize = '12px'; box.appendChild(s); }
    if (pinned === id) { const s = document.createElement('span'); s.textContent = '📌 ' + t('pinned'); s.style.fontSize = '12px'; box.appendChild(s); }
    $('pinBadge').classList.toggle('on', pinned === id);
    $('stage').classList.toggle('speaking', speaker === id);
    $('stagePinBtn').classList.toggle('on', pinned === id);
    $('stagePinBtn').title = pinned === id ? t('unpin') : t('pin');
    const sv = $('stageVol');
    sv.disabled = P.self; sv.style.opacity = P.self ? .35 : 1;
    sv.value = P.vol; $('stageVolPct').textContent = P.vol + '%';
  }
  $('stageVol').addEventListener('input', e => { if (stageId) setVol(stageId, +e.target.value); });
  $('stagePinBtn').addEventListener('click', () => { if (stageId) togglePin(stageId); });
  function openSide(){ $('side').classList.add('on'); }
  function toggleSide(){ $('side').classList.toggle('on'); }
  function rms(an){ if (!an) return 0; const a = new Uint8Array(an.fftSize); an.getByteTimeDomainData(a); let s = 0; for (let i = 0; i < a.length; i++) { const v = (a[i] - 128) / 128; s += v * v; } return Math.sqrt(s / a.length); }
  function startLevels(){
    clearInterval(levelInt);
    levelInt = setInterval(() => {
      localLevel = rms(localAnalyser);
      let best = null, bestL = .045;
      peers.forEach(P => {
        P.level = P.self ? (micOn ? localLevel : 0) : rms(P.analyser);
        if (P.level > bestL) { best = P.id; bestL = P.level; }
        if (P.tile) P.tile.classList.toggle('speaking', P.level > .045);
        if (P.row) P.row.classList.toggle('speaking', P.level > .045);
      });
      if (best) { speaker = best; speakerHold = Date.now(); }
      else if (Date.now() - speakerHold > 1400) speaker = null;
      renderStage();
    }, 110);
  }
  function startTimer(){
    clearInterval(timerInt); seconds = 0;
    timerInt = setInterval(() => {
      seconds++;
      $('callTimer').textContent = String(Math.floor(seconds / 60)).padStart(2,'0') + ':' + String(seconds % 60).padStart(2,'0');
    }, 1000);
  }
  function showBar(x){ $('callStatus').textContent = x; $('callBar').classList.add('on'); bus.emit('layout:changed'); }
  function updateStatus(){
    $('cRoom').textContent = state.room === 'general' ? t('generalRoom') : state.room;
    const linked = [...peers.values()].filter(P => !P.self && P.pc && P.pc.connectionState === 'connected').length;
    $('cSub').textContent = activeCallPeers.size + ' · ' + linked + ' ' + t('linked') + ' · ' + snd().bitrate + ' kbps';
    showBar('🟢 ' + t('talking') + ' · ' + activeCallPeers.size);
    $('callBtn').classList.add('live'); $('callBtnMobile').classList.add('live');
  }
  async function backgroundOn(){
    try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch(e){}
    try {
      const ka = $('keepAlive');
      if (ka) { if (!ka.src) ka.src = silentUrl(); ka.volume = 0.001; safePlay(ka); }
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({ title: t('brand'), artist: state.me.name, album: t('inCall'),
          artwork: [{ src: App.getAppIconDataUrl(192), sizes: '192x192', type: 'image/png' }] });
        navigator.mediaSession.playbackState = 'playing';
        navigator.mediaSession.setActionHandler('play', () => { micOn = true; applyMic(); });
        navigator.mediaSession.setActionHandler('pause', () => { micOn = false; applyMic(); });
        navigator.mediaSession.setActionHandler('stop', () => leaveCall());
      }
    } catch(e){}
  }
  function backgroundOff(){
    try { if (wakeLock) wakeLock.release(); } catch(e){} wakeLock = null;
    try { $('keepAlive').pause(); } catch(e){}
    try { if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'none'; } catch(e){}
  }
  document.addEventListener('visibilitychange', () => {
    if (!state.inCall) return;
    if (document.hidden) { if (!pipOn) togglePip(); }
    else { backgroundOn(); unlockAudio(); ensureMesh(); }
  });
  function silentUrl(){
    const sr = 8000, n = 800, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const ws = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    ws(0,'RIFF'); v.setUint32(4, 36 + n * 2, true); ws(8,'WAVE'); ws(12,'fmt ');
    v.setUint32(16,16,true); v.setUint16(20,1,true); v.setUint16(22,1,true);
    v.setUint32(24,sr,true); v.setUint32(28,sr*2,true); v.setUint16(32,2,true); v.setUint16(34,16,true);
    ws(36,'data'); v.setUint32(40, n * 2, true);
    return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  }
  function drawPip(){
    const cv = $('pipCanvas'), cx = cv.getContext('2d');
    const g = cx.createLinearGradient(0,0,480,270); g.addColorStop(0,'#12101c'); g.addColorStop(1,'#241b3f');
    cx.fillStyle = g; cx.fillRect(0,0,480,270);
    const P = peers.get(stageId || state.me.id);
    if (P) {
      const lvl = P.self ? (micOn ? localLevel : 0) : P.level, speaking = lvl > .045;
      let im = avatarImgs.get(P.avatar);
      if (!im) { im = new Image(); im.src = P.avatar; avatarImgs.set(P.avatar, im); }
      if (im.complete && im.naturalWidth) { cx.save(); cx.beginPath(); cx.arc(240,112,68,0,7); cx.clip(); cx.drawImage(im,172,44,136,136); cx.restore(); }
      cx.lineWidth = 6; cx.strokeStyle = speaking ? '#28c840' : 'rgba(255,255,255,.22)';
      cx.beginPath(); cx.arc(240,112,74,0,7); cx.stroke();
      for (let i = 0; i < 5; i++) {
        const h = 6 + Math.min(1, lvl * 6) * 26 * (0.5 + 0.5 * Math.sin(Date.now() / 120 + i));
        cx.fillStyle = speaking ? '#28c840' : 'rgba(255,255,255,.35)';
        cx.fillRect(200 + i * 18, 208 - h, 10, h);
      }
      cx.fillStyle = '#fff'; cx.font = '700 19px sans-serif'; cx.textAlign = 'center';
      cx.fillText(P.name + (speaking ? ' 🟢' : ''), 240, 245);
    }
    cx.fillStyle = 'rgba(255,255,255,.55)'; cx.font = '700 14px sans-serif'; cx.textAlign = 'left';
    cx.fillText(t('brand') + ' · ' + activeCallPeers.size, 14, 24);
  }
  function startPipLoop(){ stopPipLoop(); drawPip(); pipLoop = setInterval(drawPip, 66); }
  function stopPipLoop(){ clearInterval(pipLoop); pipLoop = null; }
  async function togglePip(){
    const pv = $('pipVideo');
    try {
      if (document.pictureInPictureElement) { await document.exitPictureInPicture(); pipOn = false; App.toast(t('pipOff')); return; }
      if (!pv.srcObject) pv.srcObject = $('pipCanvas').captureStream(15);
      await pv.play().catch(()=>{});
      if (pv.webkitSupportsPresentationMode && typeof pv.webkitSetPresentationMode === 'function') { pv.webkitSetPresentationMode('picture-in-picture'); pipOn = true; App.toast(t('pipOn')); return; }
      await pv.requestPictureInPicture(); pipOn = true; App.toast(t('pipOn'));
    } catch(e){ App.toast('⚠ ' + t('pipErr')); }
  }
  $('pipVideo').addEventListener('leavepictureinpicture', () => { pipOn = false; });
  $('pipVideo').addEventListener('enterpictureinpicture', () => { pipOn = true; });
  function applyMic(){
    if (localStream) localStream.getAudioTracks().forEach(tr => { try { tr.enabled = micOn; } catch(e){} });
    $('micBtn').textContent = micOn ? '🎤' : '🔇'; $('micBtn').classList.toggle('off', !micOn);
    const cb = $('cbMic'); cb.textContent = micOn ? '🎤' : '🔇'; cb.classList.toggle('off', !micOn);
    const P = peers.get(state.me.id); if (P) { P.mic = micOn; refreshPeerUi(P); }
    const a = activeCallPeers.get(state.me.id); if (a) a.mic = micOn;
    sig('call-mic', { mic: micOn });
  }
  function toggleMic(){ micOn = !micOn; applyMic(); }
  async function applySound(){
    if (masterGain) masterGain.gain.value = snd().muted ? 0 : snd().outVol / 100;
    peers.forEach(P => { if (P.pc) tuneSenders(P.pc); routeAudio(P, true); });
    updateUnlock();
    if (!state.inCall || !localStream) return;
    for (const tr of localStream.getAudioTracks()) {
      try { await tr.applyConstraints({ echoCancellation: snd().echo !== false, noiseSuppression: snd().noise !== false, autoGainControl: snd().agc !== false }); } catch(e){}
    }
    updateStatus();
  }
  bus.on('sound:changed', () => { applySound(); });
  function minimizeCall(){ $('callScreen').classList.remove('on'); if (!pipOn) togglePip(); }
  function expandCall(){ if (state.inCall) $('callScreen').classList.add('on'); }
  function leaveCall(){
    sig('call-leave', {});
    resetSession(false);
    App.toast('📴 ' + t('callEnded'));
  }

  /* «Добавить участника»: прогреваем звук в жесте и держим состав сетки актуальным */
  const addBtn = $('addMemberBtn');
  if (addBtn) {
    addBtn.addEventListener('click', () => {
      if (!state.inCall) return;
      primeAudio();
      ensureMesh();
    }, true);
  }

  window.addEventListener('resize', layoutStrip);
  bus.on('lang:changed', () => { if (state.inCall) { updateStatus(); peers.forEach(refreshPeerUi); renderStage(); updateUnlock(); } });
  bus.on('profile:changed', () => {
    const P = peers.get(state.me.id);
    if (P) { P.avatar = App.get('avatar') ? App.get('avatar').current() : P.avatar; P.name = state.me.name; refreshPeerUi(P); renderStage(); }
    if (state.inCall) addActive(state.me.id);
  });

  App.register('call', { toggleMic, leaveCall, toggleSide, openSide, togglePip, minimizeCall, expandCall, togglePin, setVol, unlockAudio,
    members, getCallId, ensureMesh });
})();
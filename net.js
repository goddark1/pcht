/* ╔══════════════════════════════════════════════════════════════════════════╗
   ║  net.js — NetworkModule: Supabase, Presence, Broadcast, лента, история    ║
   ╚══════════════════════════════════════════════════════════════════════════╝ */
(function NetworkModule(){
  const { bus, state, $, t, tSys, CFG } = App;
  let sb = null, channel = null, ready = false, hbTimer = null;
  let replyTo = null, typingSent = false, typingStopT = null, typingHideT = null;
  let pendingInvite = null, inviteTimeout = null;
  let history = [], histSaveT = null;
  const invitedNow = new Set();
  const msgIndex = new Map();

  function send(event, payload){ if (channel && ready) return channel.send({ type: 'broadcast', event, payload }); return Promise.resolve('offline'); }
  function myAvatar(){ const av = App.get('avatar'); return av ? av.current() : null; }
  function profilePayload(){ return { name: state.me.name, avatar: state.me.avatar, lang: state.me.lang, theme: state.me.theme, pid: myPermanentUserId }; }
  function track(){
    if (!channel || !ready) return;
    channel.track(Object.assign({ deviceId: state.me.deviceId, device: state.me.device,
      inCall: state.inCall, inGame: state.inGame, ts: Date.now() }, profilePayload())).catch(()=>{});
  }
  function untrack(){ try { if (channel) channel.untrack(); } catch(e){} }
  function sanitize(s){ return (s || '').toString().trim().toLowerCase().replace(/\s+/g, '_').replace(/[^a-zа-яё0-9_-]/gi, '').slice(0, 40); }
  function channelId(slug){ return 'pht_room_' + slug; }
  function isMine(m){
    if (!m) return false;
    if (m._mine === true) return true;
    if (m.senderId && m.senderId === myPermanentUserId) return true;
    if (m.pid && m.pid === myPermanentUserId) return true;
    return m.from === state.me.id;
  }

  function historyCount(){ return history.length; }
  function persistable(m){ return m && (m.type === 'text' || m.type === 'game' || m.type === 'file-note'); }
  function scheduleHistSave(){
    clearTimeout(histSaveT);
    histSaveT = setTimeout(() => { App.sset('hist_general', history); bus.emit('history:changed'); }, 350);
  }
  function pushHistory(m){
    if (state.room !== 'general' || !persistable(m) || m._hist) return;
    const mine = isMine(m);
    history.push({
      msgId: m.msgId || null,
      text: m.text || '',
      senderId: mine ? myPermanentUserId : (m.pid || null),
      senderName: m.name || (mine ? state.me.name : 'Guest'),
      senderAvatar: m.avatar || (mine ? myAvatar() : (App.get('avatar') ? App.get('avatar').forPeer(m.from) : null)),
      time: m.ts || Date.now(),
      isMine: mine, type: m.type, reply: m.reply || null,
      fileName: m.fileName, mime: m.mime, size: m.size, deleted: false, edited: false
    });
    while (history.length > CFG.HIST_MAX) history.shift();
    scheduleHistSave();
  }
  function histPatch(msgId, patch){
    if (!msgId) return;
    const rec = history.find(h => h.msgId === msgId);
    if (rec) { Object.assign(rec, patch); scheduleHistSave(); }
  }
  function migrateLegacy(h){
    if (h && Object.prototype.hasOwnProperty.call(h, 'senderId')) { if (!('msgId' in h)) h.msgId = null; return h; }
    const mine = App.mySessions.indexOf(h.from) >= 0;
    return { msgId: null, text: h.text, senderId: mine ? myPermanentUserId : null,
      senderName: h.name, senderAvatar: null, time: h.ts || Date.now(), isMine: mine,
      type: h.type || 'text', reply: h.reply || null, fileName: h.fileName, mime: h.mime, size: h.size,
      deleted: false, edited: false };
  }
  async function loadHistory(){
    const raw = await App.sget('hist_general');
    history = Array.isArray(raw) ? raw.slice(-CFG.HIST_MAX).map(migrateLegacy) : [];
    bus.emit('history:changed');
  }
  async function clearHistory(){
    history = [];
    clearTimeout(histSaveT);
    await App.sset('hist_general', []);
    document.querySelectorAll('#messages [data-hist]').forEach(el => el.remove());
    bus.emit('history:changed');
    App.toast('🗑 ' + t('historyCleared'));
  }
  function renderHistory(){
    if (!history.length) return;
    const box = $('messages');
    const div = document.createElement('div');
    div.className = 'hist-div'; div.dataset.hist = '1';
    const ic = document.createElement('span'); ic.textContent = '💾';
    const tx = document.createElement('span'); tx.className = 'hd-txt'; tx.textContent = t('histDivider');
    div.append(ic, tx); box.appendChild(div);
    history.forEach(h => {
      const mine = (h.senderId && h.senderId === myPermanentUserId) || h.isMine === true;
      renderMsg({
        msgId: h.msgId || null,
        from: mine ? state.me.id : ('h_' + (h.senderId || h.senderName || 'x')),
        pid: h.senderId, name: h.senderName, avatar: h.senderAvatar,
        type: h.type || 'text', text: h.text, reply: h.reply,
        fileName: h.fileName, mime: h.mime, size: h.size,
        ts: h.time, deleted: !!h.deleted, edited: !!h.edited, _hist: true, _mine: mine
      }, true);
    });
  }

  function joinRoom(slug){
    slug = sanitize(slug) || 'general';
    if (state.inCall) App.act('leaveCall');
    bus.emit('sb:force-end');
    if (channel) { untrack(); try { sb.removeChannel(channel); } catch(e){} channel = null; ready = false; }
    state.room = slug;
    msgIndex.clear();
    $('roomTitle').textContent = slug === 'general' ? t('generalRoom') : t('room') + ': ' + slug;
    $('backBtn').classList.toggle('show', slug !== 'general');
    $('messages').innerHTML = ''; $('jumpBtn').classList.remove('on');
    state.peers = new Map(); updatePresence(); cancelReply(); setTyping(''); setDot('wait');
    if (slug === 'general') renderHistory();
    channel = sb.channel(channelId(slug), { config: { presence: { key: state.me.id }, broadcast: { self: false } } })
      .on('presence', { event: 'sync' }, onPresence)
      .on('presence', { event: 'join' }, onPresence)
      .on('presence', { event: 'leave' }, onPresence)
      .on('broadcast', { event: 'msg' },        p => onMsg(p.payload))
      .on('broadcast', { event: 'msg-edit' },   p => onRemoteEdit(p.payload))
      .on('broadcast', { event: 'msg-delete' }, p => onRemoteDelete(p.payload))
      .on('broadcast', { event: 'typing' },     p => onTyping(p.payload))
      .on('broadcast', { event: 'profile' },    p => { if (p.payload && p.payload.id) { state.profiles.set(p.payload.id, p.payload); bus.emit('peers:changed'); } })
      .on('broadcast', { event: 'profile-hello' }, p => { if (p.payload !== state.me.id) send('profile', Object.assign({ id: state.me.id }, profilePayload())); })
      .on('broadcast', { event: 'call-invite' },  p => onInvite(p.payload))
      .on('broadcast', { event: 'call-decline' }, p => bus.emit('net:call-decline', p.payload))
      .on('broadcast', { event: 'call-busy' },    p => bus.emit('net:call-busy', p.payload))
      .on('broadcast', { event: 'call-join' },    p => bus.emit('net:call-join', p.payload))
      .on('broadcast', { event: 'call-mic' },     p => bus.emit('net:call-mic', p.payload))
      .on('broadcast', { event: 'call-mic-fail' },p => bus.emit('net:call-mic-fail', p.payload))
      .on('broadcast', { event: 'call-roster' },  p => bus.emit('net:call-roster', p.payload))
      .on('broadcast', { event: 'call-leave' },   p => bus.emit('net:call-leave', p.payload))
      .on('broadcast', { event: 'rtc-offer' },    p => bus.emit('net:rtc-offer', p.payload))
      .on('broadcast', { event: 'rtc-answer' },   p => bus.emit('net:rtc-answer', p.payload))
      .on('broadcast', { event: 'rtc-ice' },      p => bus.emit('net:rtc-ice', p.payload))
      .on('broadcast', { event: 'rtc-reneg' },    p => bus.emit('net:rtc-reneg', p.payload))
      .on('broadcast', { event: 'rtc-reneg-answer' }, p => bus.emit('net:rtc-reneg-answer', p.payload))
      .on('broadcast', { event: 'file-offer' },   p => bus.emit('net:file-offer', p.payload))
      .on('broadcast', { event: 'file-answer' },  p => bus.emit('net:file-answer', p.payload))
      .on('broadcast', { event: 'file-ice' },     p => bus.emit('net:file-ice', p.payload))
      .on('broadcast', { event: 'file-https-ready' }, p => bus.emit('net:file-https-ready', p.payload))
      .on('broadcast', { event: 'file-https-chunk' }, p => bus.emit('net:file-https-chunk', p.payload))
      .on('broadcast', { event: 'file-https-eof' },   p => bus.emit('net:file-https-eof', p.payload))
      .on('broadcast', { event: 'file-https-abort' }, p => bus.emit('net:file-https-abort', p.payload))
      .on('broadcast', { event: 'sb-invite' },    p => bus.emit('net:sb-invite', p.payload))
      .on('broadcast', { event: 'sb-accept' },    p => bus.emit('net:sb-accept', p.payload))
      .on('broadcast', { event: 'sb-decline' },   p => bus.emit('net:sb-decline', p.payload))
      .on('broadcast', { event: 'sb-ready' },     p => bus.emit('net:sb-ready', p.payload))
      .on('broadcast', { event: 'sb-shot' },      p => bus.emit('net:sb-shot', p.payload))
      .on('broadcast', { event: 'sb-result' },    p => bus.emit('net:sb-result', p.payload))
      .on('broadcast', { event: 'sb-leave' },     p => bus.emit('net:sb-leave', p.payload))
      .on('broadcast', { event: 'sb-rematch' },   p => bus.emit('net:sb-rematch', p.payload))
      .subscribe(st => {
        if (st === 'SUBSCRIBED') {
          ready = true; setDot('ok'); track();
          send('profile', Object.assign({ id: state.me.id }, profilePayload()));
          send('profile-hello', state.me.id);
          sysMsg(slug === 'general' ? 'sysJoinGeneral' : 'sysJoinPrivate');
          clearInterval(hbTimer);
          hbTimer = setInterval(() => { track(); onPresence(); }, CFG.HEARTBEAT);
        } else if (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT') { ready = false; setDot('err'); sysMsg('sysNetErr'); }
        else if (st === 'CLOSED') setDot('wait');
      });
    if (slug !== 'general') saveRecent(slug);
    renderRecent();
    bus.emit('room:changed', slug);
    bus.emit('history:changed');
  }
  function setDot(s){
    const d = $('connDot');
    d.className = 'conn' + (s === 'ok' ? '' : ' ' + s);
    d.textContent = s === 'ok' ? '✓' : s === 'err' ? '!' : '…';
    d.title = s === 'ok' ? t('connOk') : s === 'err' ? t('connErr') : t('connWait');
  }
  function onPresence(){
    if (!channel) return;
    let st = {};
    try { st = channel.presenceState(); } catch(e){ return; }
    const now = Date.now();
    const map = new Map();
    Object.entries(st).forEach(([sid, metas]) => {
      if (!metas || !metas.length) return;
      let best = metas[0];
      metas.forEach(m => { if ((m.ts || 0) >= (best.ts || 0)) best = m; });
      const entry = { id: sid, pid: best.pid || null, name: best.name || 'Guest', deviceId: best.deviceId || sid,
        device: best.device || 'desktop', avatar: best.avatar || null,
        inCall: !!best.inCall, inGame: !!best.inGame, ts: best.ts || 0 };
      const staleOwnTab = entry.deviceId === state.me.deviceId && sid !== state.me.id && entry.ts && (now - entry.ts) > CFG.STALE;
      if (staleOwnTab) return;
      map.set(sid, entry);
      if (sid !== state.me.id) state.profiles.set(sid, { name: entry.name, avatar: entry.avatar, lang: best.lang, theme: best.theme, pid: best.pid });
    });
    map.set(state.me.id, { id: state.me.id, pid: myPermanentUserId, name: state.me.name, deviceId: state.me.deviceId,
      device: state.me.device, avatar: state.me.avatar, inCall: state.inCall, inGame: state.inGame, ts: now });
    state.peers = map;
    updatePresence();
    bus.emit('peers:changed');
  }
  function others(){ return [...state.peers.values()].filter(p => p.id !== state.me.id); }
  function updatePresence(){
    const list = [...state.peers.values()];
    const n = Math.max(1, list.length);
    if (state.peoplePanel) {
      $('presenceLine').textContent = t('online') + ': ' + n;
    } else {
      const names = list.map(p => p.name + (p.device === 'mobile' ? ' 📱' : ' 💻'));
      $('presenceLine').textContent = t('online') + ': ' + n + ' (' + names.slice(0, 3).join(', ') + (names.length > 3 ? ' +' + (names.length - 3) : '') + ')';
    }
    const av = App.get('avatar'); if (av) $('myAva').src = av.current();
    if ($('inviteModal').classList.contains('on')) buildInviteList();
  }
  bus.on('profile:changed', () => { track(); send('profile', Object.assign({ id: state.me.id }, profilePayload())); onPresence(); });
  bus.on('people:changed', updatePresence);
  bus.on('call:ended', () => { pendingInvite = null; clearTimeout(inviteTimeout); inviteTimeout = null; invitedNow.clear(); bus.emit('sound:stop-ring'); });

  function nearBottom(){ const m = $('messages'); return m.scrollHeight - m.scrollTop - m.clientHeight < 120; }
  function scrollBottom(){ const m = $('messages'); m.scrollTop = m.scrollHeight; $('jumpBtn').classList.remove('on'); }
  function jumpToBottom(){ $('messages').scrollTo({ top: $('messages').scrollHeight, behavior: 'smooth' }); $('jumpBtn').classList.remove('on'); }
  function limit(){
    const b = $('messages');
    while (b.children.length > 140) {
      const first = b.firstChild;
      if (first && first.id && first.id.indexOf('m_') === 0) msgIndex.delete(first.id.slice(2));
      b.removeChild(first);
    }
  }
  function pushSys(el){ $('messages').appendChild(el); limit(); scrollBottom(); }
  function sysMsg(key){
    const d = document.createElement('div'); d.className = 'sys';
    d.dataset.sys = key; d.textContent = tSys(key, {});
    pushSys(d);
  }
  function sysRaw(key, raw, errName){
    const known = ['NotAllowedError','NotFoundError','NotReadableError','OverconstrainedError','SecurityError','NotSupportedError','AbortError','TypeError'];
    const d = document.createElement('div'); d.className = 'sys';
    d.dataset.sys = key; d.dataset.raw = raw || '';
    d.dataset.err = known.indexOf(errName) >= 0 ? errName : (errName ? 'unknown' : '');
    d.textContent = App.sysText(d);
    pushSys(d);
  }
  function updateCharCount(){
    const inp = $('msgInput'), cc = $('charCount');
    const n = inp.value.length;
    cc.textContent = n + '/' + CFG.MSG_MAX;
    cc.classList.toggle('on', n > CFG.MSG_MAX - 600);
    cc.classList.toggle('warn', n > CFG.MSG_MAX - 120);
  }
  function sendText(){
    const inp = $('msgInput');
    let text = inp.value.trim();
    if (!text) return;
    if (text.length > CFG.MSG_MAX) text = text.slice(0, CFG.MSG_MAX);
    if (!ready) { sysMsg('sysNoNet'); return; }
    const msgId = App.newMsgId();
    const m = { msgId, id: msgId, from: state.me.id, pid: myPermanentUserId,
      name: state.me.name, avatar: myAvatar(), type: 'text', text, reply: replyTo, ts: Date.now() };
    send('msg', m); renderMsg(m);
    inp.value = ''; inp.style.height = 'auto'; updateCharCount(); cancelReply(); sendTyping(false);
  }
  function onMsg(d){
    if (!d || d.from === state.me.id) return;
    renderMsg(d, nearBottom());
    if (d.type === 'text' || d.type === 'game') {
      bus.emit('notify:msg', { name: d.name, text: d.text, from: d.from,
        avatar: d.avatar || (App.get('avatar') ? App.get('avatar').forPeer(d.from) : null) });
    }
  }

  function buildActs(rec){
    const a = rec.acts; if (!a) return;
    a.innerHTML = '';
    const ed = document.createElement('button'); ed.className = 'msg-act'; ed.textContent = '✏️'; ed.title = t('edit');
    ed.onclick = ev => { ev.stopPropagation(); startEdit(rec); };
    const dl = document.createElement('button'); dl.className = 'msg-act'; dl.textContent = '🗑️'; dl.title = t('del');
    dl.onclick = ev => { ev.stopPropagation(); askDelete(rec); };
    a.append(ed, dl);
  }
  function askDelete(rec){
    const a = rec.acts; if (!a) return;
    a.innerHTML = '';
    const q = document.createElement('span'); q.className = 'del-q'; q.textContent = t('delAsk');
    const yes = document.createElement('button'); yes.className = 'msg-act ok'; yes.textContent = '✓'; yes.title = t('del');
    const no = document.createElement('button'); no.className = 'msg-act'; no.textContent = '✕'; no.title = t('cancel');
    yes.onclick = ev => { ev.stopPropagation(); applyDelete(rec.data.msgId, true); };
    no.onclick = ev => { ev.stopPropagation(); buildActs(rec); };
    a.append(q, yes, no);
    clearTimeout(rec.delT);
    rec.delT = setTimeout(() => { if (rec.acts && rec.acts.isConnected && !rec.data.deleted) buildActs(rec); }, 5000);
  }
  function startEdit(rec){
    if (rec.editing || rec.data.deleted) return;
    rec.editing = true;
    const textEl = rec.el.querySelector('.text');
    if (!textEl) { rec.editing = false; return; }
    textEl.style.display = 'none';
    const box = document.createElement('div'); box.className = 'edit-box';
    const ta = document.createElement('textarea'); ta.value = rec.data.text || ''; ta.maxLength = CFG.MSG_MAX;
    const row = document.createElement('div'); row.className = 'edit-row';
    const ok = document.createElement('button'); ok.className = 'pri'; ok.textContent = t('save');
    const no = document.createElement('button'); no.textContent = t('cancel');
    row.append(ok, no); box.append(ta, row);
    textEl.parentNode.insertBefore(box, textEl.nextSibling);
    const done = () => { box.remove(); textEl.style.display = ''; rec.editing = false; };
    ok.onclick = ev => {
      ev.stopPropagation();
      const v = ta.value.trim().slice(0, CFG.MSG_MAX);
      done();
      if (v && v !== rec.data.text) applyEdit(rec.data.msgId, v, true);
    };
    no.onclick = ev => { ev.stopPropagation(); done(); };
    ta.onkeydown = ev => {
      ev.stopPropagation();
      if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); ok.click(); }
      if (ev.key === 'Escape') { ev.preventDefault(); no.click(); }
    };
    ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  }
  function applyEdit(msgId, text, broadcast){
    const rec = msgIndex.get(msgId); if (!rec || rec.data.deleted) return;
    rec.data.text = text; rec.data.edited = true;
    const el = rec.el.querySelector('.text'); if (el) el.textContent = text;
    let mark = rec.el.querySelector('.edited');
    if (!mark) {
      mark = document.createElement('span'); mark.className = 'edited';
      const meta = rec.el.querySelector('.meta'); if (meta) meta.insertBefore(mark, meta.firstChild);
    }
    mark.textContent = '· ' + t('edited');
    histPatch(msgId, { text, edited: true });
    if (broadcast) {
      send('msg-edit', { msgId, text, pid: myPermanentUserId, from: state.me.id, ts: Date.now() });
      bus.emit('sound:fx', 'edit');
      App.toast('✏️ ' + t('editSaved'));
    }
  }
  function applyDelete(msgId, broadcast){
    const rec = msgIndex.get(msgId); if (!rec) return;
    clearTimeout(rec.delT);
    rec.data.deleted = true; rec.data.text = '';
    rec.el.classList.add('deleted');
    const el = rec.el.querySelector('.text'); if (el) el.textContent = t('deleted');
    const box = rec.el.querySelector('.edit-box'); if (box) box.remove();
    if (rec.acts) rec.acts.remove();
    rec.acts = null;
    histPatch(msgId, { deleted: true, text: '' });
    if (broadcast) {
      send('msg-delete', { msgId, pid: myPermanentUserId, from: state.me.id, ts: Date.now() });
      bus.emit('sound:fx', 'del');
      App.toast('🗑️ ' + t('msgDeleted'));
    }
  }
  function onRemoteEdit(d){
    if (!d || !d.msgId) return;
    const rec = msgIndex.get(d.msgId);
    if (!rec || !rec.data.pid || rec.data.pid !== d.pid) return;
    applyEdit(d.msgId, String(d.text || '').slice(0, CFG.MSG_MAX), false);
  }
  function onRemoteDelete(d){
    if (!d || !d.msgId) return;
    const rec = msgIndex.get(d.msgId);
    if (!rec || !rec.data.pid || rec.data.pid !== d.pid) return;
    applyDelete(d.msgId, false);
  }

  function renderMsg(m, stick){
    const own = isMine(m);
    const key = m.msgId || m.id || App.newMsgId();
    const el = document.createElement('div');
    el.className = 'msg' + (own ? ' own' : '') + (m.deleted ? ' deleted' : '');
    el.id = 'm_' + key;
    if (m._hist) el.dataset.hist = '1';
    const data = { msgId: m.msgId || null, pid: m.pid || (own ? myPermanentUserId : null),
      text: m.text || '', type: m.type, deleted: !!m.deleted, edited: !!m.edited, own };
    if (m.reply) {
      const q = document.createElement('div'); q.className = 'quote';
      const b = document.createElement('b'); b.textContent = m.reply.author;
      const s = document.createElement('span'); s.textContent = m.reply.text;
      q.append(b, s); q.onclick = () => scrollToMsg(m.reply.id); el.appendChild(q);
    }
    if (!own) {
      const a = document.createElement('div'); a.className = 'author';
      const av = App.get('avatar');
      const src = m.avatar || (av ? (m._hist ? av.hashAva(m.pid || m.name || 'x') : av.forPeer(m.from)) : null);
      if (src) { const im = document.createElement('img'); im.src = src; im.alt = ''; a.appendChild(im); }
      const nm = document.createElement('span'); nm.textContent = m.name || 'Guest';
      nm.style.color = App.get('ui') ? App.get('ui').nameColor(m.name || 'Guest') : 'inherit';
      a.appendChild(nm); el.appendChild(a);
    }
    if (m.type === 'game') { const g = document.createElement('div'); g.className = 'game-text'; g.textContent = m.text; el.appendChild(g); }
    else if (m.type === 'file' || m.type === 'file-note') { el.appendChild(fileCard(m)); }
    else {
      const x = document.createElement('div'); x.className = 'text';
      x.textContent = m.deleted ? t('deleted') : m.text;
      el.appendChild(x);
    }
    const meta = document.createElement('div'); meta.className = 'meta';
    if (m.edited && !m.deleted) { const em = document.createElement('span'); em.className = 'edited'; em.textContent = '· ' + t('edited'); meta.appendChild(em); }
    const tm = document.createElement('span'); tm.textContent = new Date(m.ts || Date.now()).toLocaleTimeString(state.me.lang === 'en' ? 'en' : 'ru', { hour: '2-digit', minute: '2-digit' });
    meta.appendChild(tm);
    let rec = null;
    if (own && data.msgId && m.type === 'text' && !m.deleted) {
      const acts = document.createElement('span'); acts.className = 'acts';
      meta.appendChild(acts);
      rec = { el, data, acts, editing: false, delT: null };
      buildActs(rec);
      el.addEventListener('click', () => {
        document.querySelectorAll('.msg.show-acts').forEach(x => { if (x !== el) x.classList.remove('show-acts'); });
        el.classList.toggle('show-acts');
      });
    }
    const rb = document.createElement('button'); rb.className = 'reply-btn'; rb.textContent = '↩'; rb.title = t('replyTo');
    rb.onclick = ev => { ev.stopPropagation(); setReply(m); };
    meta.appendChild(rb); el.appendChild(meta);
    $('messages').appendChild(el);
    if (data.msgId) msgIndex.set(data.msgId, rec || { el, data, acts: null, editing: false });
    limit();
    pushHistory(m);
    if (own || stick !== false) scrollBottom(); else $('jumpBtn').classList.add('on');
  }
  function fileCard(m){
    const wrap = document.createElement('div');
    if (m.url && m.preview && m.mime && m.mime.indexOf('image/') === 0) {
      const im = document.createElement('img'); im.className = 'img-prev'; im.src = m.url; im.onclick = () => window.open(m.url, '_blank'); wrap.appendChild(im);
    }
    const c = document.createElement('div'); c.className = 'file-card';
    const fi = document.createElement('span'); fi.className = 'fi'; fi.textContent = (m.mime && m.mime.indexOf('image/') === 0) ? '🖼️' : '📄';
    const info = document.createElement('div'); info.style.minWidth = '0';
    const fn = document.createElement('div'); fn.className = 'fn'; fn.textContent = m.fileName;
    const fs = document.createElement('div'); fs.className = 'fs'; fs.textContent = App.fmtBytes(m.size || 0) + ' · P2P ✓' + (m.savedToDisk ? ' · 💾' : '');
    info.append(fn, fs); c.append(fi, info);
    if (m.url) { const a = document.createElement('a'); a.href = m.url; a.download = m.fileName; a.textContent = '⬇'; a.title = t('fileTapSave'); c.appendChild(a); }
    wrap.appendChild(c); return wrap;
  }
  function setReply(m){
    replyTo = { id: m.msgId || m.id, author: m.name || 'Guest', text: (m.text || m.fileName || 'file').slice(0, 90) };
    $('rpAuthor').textContent = t('replyTo') + ': ' + replyTo.author; $('rpText').textContent = replyTo.text;
    $('replyPreview').classList.add('on'); $('msgInput').focus();
  }
  function cancelReply(){ replyTo = null; $('replyPreview').classList.remove('on'); }
  function scrollToMsg(id){
    const el = $('m_' + id); if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600);
  }
  function onTypingInput(){ if (!typingSent) { typingSent = true; send('typing', { id: state.me.id, name: state.me.name, on: true }); } clearTimeout(typingStopT); typingStopT = setTimeout(() => sendTyping(false), 2000); }
  function sendTyping(on){ clearTimeout(typingStopT); if (typingSent || on) { typingSent = on; send('typing', { id: state.me.id, name: state.me.name, on }); } }
  function onTyping(d){ if (!d || d.id === state.me.id) return; if (d.on) { setTyping('[' + d.name + '] ' + t('typing')); clearTimeout(typingHideT); typingHideT = setTimeout(() => setTyping(''), 3200); } else setTyping(''); }
  function setTyping(x){ $('typingLine').textContent = x; }

  function openRooms(){ App.act('openModal', 'roomsModal'); }
  function enterRoom(){ const v = $('roomCode').value; $('roomCode').value = ''; joinRoom(v); App.act('closeModal', 'roomsModal'); }
  function goGeneral(){ joinRoom('general'); }
  function saveRecent(s){ App.sget('recent').then(r => { r = (r || []).filter(x => x !== s); r.unshift(s); if (r.length > 6) r.pop(); App.sset('recent', r); }); }
  function renderRecent(){ App.sget('recent').then(r => {
    const box = $('recentRooms'); box.innerHTML = ''; if (!r || !r.length) return;
    const h = document.createElement('div'); h.className = 'm-note'; h.textContent = t('recent'); box.appendChild(h);
    r.forEach(s => { const b = document.createElement('button'); b.className = 'rec-room'; b.textContent = '🚪 ' + s; b.onclick = () => { joinRoom(s); App.act('closeModal', 'roomsModal'); }; box.appendChild(b); });
  }); }
  function openGames(){ App.act('openModal', 'gamesModal'); }
  function playGame(kind){
    if (!ready) return; App.act('closeModal', 'gamesModal');
    let text;
    if (kind === 'dice') text = '🎲 ' + state.me.name + ': ' + (1 + Math.floor(Math.random() * 6));
    else if (kind === 'coin') text = '🪙 ' + state.me.name + ': ' + (Math.random() < .5 ? (state.me.lang === 'en' ? 'Heads' : 'Орёл') : (state.me.lang === 'en' ? 'Tails' : 'Решка'));
    else { const list = state.peers.size ? [...state.peers.values()] : [{ name: state.me.name }]; text = '🎯 ' + state.me.name + ' → ' + list[Math.floor(Math.random() * list.length)].name; }
    const id = App.newMsgId();
    const m = { msgId: id, id, from: state.me.id, pid: myPermanentUserId, name: state.me.name, avatar: myAvatar(), type: 'game', text, ts: Date.now() };
    send('msg', m); renderMsg(m);
  }

  function callMembers(){ const c = App.get('call'); return c && c.members ? c.members() : []; }
  function currentCallId(){ const c = App.get('call'); return c && c.getCallId ? c.getCallId() : null; }
  function buildInviteList(){
    const box = $('invList'); if (!box) return;
    const inCall = state.inCall && !!currentCallId();
    const members = new Set(callMembers());
    $('invTitle').textContent = inCall ? t('addMemberTitle') : t('inviteTitle');
    $('invNote').textContent = inCall ? t('addMemberNote').replace('participants', String(members.size)) : t('voiceOnly');
    $('invSelBtn').style.display = inCall ? 'none' : 'block';
    $('invAllBtn').style.display = inCall ? 'none' : 'block';
    const prev = new Set([...box.querySelectorAll('input:checked')].map(i => i.value));
    box.innerHTML = '';
    const list = others().filter(p => !inCall || !members.has(p.id));
    if (!list.length) {
      const d = document.createElement('div'); d.className = 'm-note';
      d.textContent = inCall ? t('allInCall') : t('noPeers'); box.appendChild(d); return;
    }
    list.forEach(p => {
      const row = document.createElement('div'); row.className = 'peer-row';
      if (!inCall) {
        row.style.cursor = 'pointer';
        const cb = document.createElement('input'); cb.type = 'checkbox'; cb.value = p.id; cb.checked = prev.size ? prev.has(p.id) : true;
        row.appendChild(cb);
        row.onclick = e => { if (e.target !== cb) cb.checked = !cb.checked; };
      }
      const im = document.createElement('img'); im.src = App.get('avatar') ? App.get('avatar').forPeer(p.id) : '';
      const nm = document.createElement('span'); nm.className = 'p-name'; nm.textContent = p.name + (p.device === 'mobile' ? ' 📱' : ' 💻');
      row.append(im, nm);
      if (inCall) {
        const b = document.createElement('button'); b.className = 'p-invite';
        b.textContent = invitedNow.has(p.id) ? '✓ ' + t('inviteSent') : t('inviteOne');
        b.disabled = invitedNow.has(p.id);
        b.onclick = () => inviteOne(p.id, b);
        row.appendChild(b);
      } else {
        const st = document.createElement('span'); st.className = 'p-state'; st.textContent = p.inCall ? '🔴 ' + t('busy') : '🟢 ' + t('free');
        row.appendChild(st);
      }
      box.appendChild(row);
    });
  }
  function inviteOne(id, btn){
    const cid = currentCallId(); if (!cid) return;
    send('call-invite', { callId: cid, from: state.me.id, name: state.me.name, avatar: myAvatar(), targets: [id] });
    invitedNow.add(id);
    if (btn) { btn.textContent = '✓ ' + t('inviteSent'); btn.disabled = true; }
    App.toast('📨 ' + t('inviteSent'));
  }
  function invitePeer(id){
    if (!ready) { App.toast('⚠ ' + t('netErr')); return; }
    if (state.inCall && currentCallId()) { inviteOne(id); return; }
    startInvite([id]);
  }
  function openInvite(){
    if (!ready) { App.toast('⚠ ' + t('netErr')); return; }
    buildInviteList(); App.act('openModal', 'inviteModal');
  }
  function startInvite(targets){
    App.act('closeModal', 'inviteModal');
    const callId = 'c' + App.uid();
    bus.emit('call:start-out', { callId, targets });
    send('call-invite', { callId, from: state.me.id, name: state.me.name, avatar: myAvatar(), targets });
  }
  function inviteSelected(){
    const ids = [...document.querySelectorAll('#invList input:checked')].map(i => i.value);
    if (!ids.length) { App.toast(t('noPeers')); return; }
    startInvite(ids);
  }
  function inviteAll(){ if (!others().length) { App.toast(t('noPeers')); return; } startInvite('all'); }
  function onInvite(d){
    if (!d || d.from === state.me.id) return;
    if (d.targets !== 'all' && !d.targets.includes(state.me.id)) return;
    if (state.inCall && d.callId === currentCallId()) return;
    if (state.inCall || pendingInvite) { send('call-busy', { to: d.from, from: state.me.id }); return; }
    pendingInvite = d;
    $('incName').textContent = d.name;
    $('incAva').src = d.avatar || (App.get('avatar') ? App.get('avatar').hashAva(d.from) : '');
    $('incSub').textContent = '🎙 ' + t('wantsCall');
    App.act('openModal', 'incomingModal');
    bus.emit('sound:ring', 'in');
    bus.emit('notify:call', { name: d.name, from: d.from, avatar: d.avatar || null });
    clearTimeout(inviteTimeout);
    inviteTimeout = setTimeout(() => declineInvite(), 25000);
  }
  function acceptInvite(){
    if (!pendingInvite) return;
    clearTimeout(inviteTimeout); inviteTimeout = null; bus.emit('sound:stop-ring');
    const inv = pendingInvite; pendingInvite = null;
    App.act('closeModal', 'incomingModal');
    bus.emit('call:accept', inv);
  }
  function declineInvite(){
    clearTimeout(inviteTimeout); inviteTimeout = null; bus.emit('sound:stop-ring');
    if (pendingInvite) send('call-decline', { to: pendingInvite.from, from: state.me.id });
    pendingInvite = null; App.act('closeModal', 'incomingModal');
  }
  bus.on('net:call-decline', d => { if (d && d.to === state.me.id) { bus.emit('sound:stop-ring'); bus.emit('call:peer-declined', d); } });
  bus.on('net:call-busy', d => { if (d && d.to === state.me.id) { bus.emit('sound:stop-ring'); App.toast('🔴 ' + t('busyMsg')); bus.emit('call:peer-declined', d); } });

  document.addEventListener('DOMContentLoaded', async () => {
    const inp = $('msgInput');
    inp.maxLength = CFG.MSG_MAX;
    inp.addEventListener('input', () => { inp.style.height = 'auto'; inp.style.height = Math.min(inp.scrollHeight, 140) + 'px'; updateCharCount(); onTypingInput(); });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendText(); } });
    updateCharCount();
    await App.ensurePermanentId();
    await loadHistory();
    if (typeof window.supabase === 'undefined') { setDot('err'); sysMsg('sysSdkErr'); return; }
    sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY);
    joinRoom('general');
    window.addEventListener('beforeunload', untrack);
    window.addEventListener('pagehide', () => { untrack(); if (state.inCall) App.act('leaveCall'); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { track(); onPresence(); } });
  });
  bus.on('lang:changed', () => {
    $('roomTitle').textContent = state.room === 'general' ? t('generalRoom') : t('room') + ': ' + state.room;
    updatePresence(); renderRecent(); setDot(ready ? 'ok' : 'wait');
    msgIndex.forEach(rec => {
      if (rec.data && rec.data.deleted) { const el = rec.el.querySelector('.text'); if (el) el.textContent = t('deleted'); }
      const em = rec.el.querySelector('.edited'); if (em) em.textContent = '· ' + t('edited');
      if (rec.acts) buildActs(rec);
    });
    if ($('inviteModal').classList.contains('on')) buildInviteList();
  });

  App.register('net', { send, joinRoom, openRooms, enterRoom, goGeneral, sendText, cancelReply, jumpToBottom, openGames, playGame,
    openInvite, inviteSelected, inviteAll, invitePeer, acceptInvite, declineInvite, sysMsg, sysRaw, renderMsg, track, others,
    clearHistory, historyCount });
})();
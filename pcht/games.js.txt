/* ╔══════════════════════════════════════════════════════════════════════════╗
   ║  games.js — SeaBattleModule: морской бой 1×1 поверх звонка                ║
   ╚══════════════════════════════════════════════════════════════════════════╝ */
(function SeaBattleModule(){
  const { bus, state, $, t } = App;
  const FLEET = [4,3,3,2,2,2,1,1,1,1];
  const LETTERS_RU = 'АБВГДЕЖЗИК', LETTERS_EN = 'ABCDEFGHIJ';
  let G = null, pending = null, inviteTimeout = null, shotWatchdog = null;
  const net = () => App.get('net');
  const send = (ev, p) => { const n = net(); if (n) n.send(ev, Object.assign({ gid: G ? G.id : (pending ? pending.gid : ''), from: state.me.id }, p)); };
  const letters = () => state.me.lang === 'en' ? LETTERS_EN : LETTERS_RU;
  const coord = i => letters()[i % 10] + (Math.floor(i / 10) + 1);
  function blank(){
    return { id: null, opp: null, initiator: null, phase: 'place', myTurn: false, busy: false,
      ships: [], board: new Array(100).fill(-1), theirShots: new Map(), enemyShots: new Map(),
      hits: 0, losses: 0, readyMe: false, readyOpp: false, horiz: true, lastMy: -1, lastEn: -1, log: [] };
  }
  function cellsOf(x, y, len, horiz){
    const out = [];
    for (let i = 0; i < len; i++) {
      const nx = x + (horiz ? i : 0), ny = y + (horiz ? 0 : i);
      if (nx > 9 || ny > 9) return null;
      out.push(ny * 10 + nx);
    }
    return out;
  }
  function fits(cells, board){
    if (!cells) return false;
    for (const i of cells) {
      const x = i % 10, y = Math.floor(i / 10);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx > 9 || ny < 0 || ny > 9) continue;
        if (board[ny * 10 + nx] >= 0) return false;
      }
    }
    return true;
  }
  function place(cells){
    const idx = G.ships.length;
    G.ships.push({ cells, hits: 0 });
    cells.forEach(i => G.board[i] = idx);
  }
  function randomFleet(){
    G.ships = []; G.board = new Array(100).fill(-1);
    for (const len of FLEET) {
      let ok = false;
      for (let tries = 0; tries < 400 && !ok; tries++) {
        const horiz = Math.random() < .5;
        const x = Math.floor(Math.random() * 10), y = Math.floor(Math.random() * 10);
        const cells = cellsOf(x, y, len, horiz);
        if (fits(cells, G.board)) { place(cells); ok = true; }
      }
      if (!ok) return randomFleet();
    }
    render();
  }
  function nextLen(){
    const used = G.ships.map(s => s.cells.length);
    const pool = FLEET.slice();
    used.forEach(u => { const k = pool.indexOf(u); if (k >= 0) pool.splice(k, 1); });
    return pool[0] || 0;
  }
  function clearFleet(){ G.ships = []; G.board = new Array(100).fill(-1); render(); }
  function rotate(){ G.horiz = !G.horiz; render(); }
  function manualPlace(i){
    if (G.phase !== 'place') return;
    const len = nextLen(); if (!len) return;
    const cells = cellsOf(i % 10, Math.floor(i / 10), len, G.horiz);
    if (!fits(cells, G.board)) { bus.emit('sound:fx', 'miss'); return; }
    place(cells); bus.emit('sound:blip', 720); render();
  }
  function preview(i, on){
    if (!G || G.phase !== 'place') return;
    const len = nextLen(); if (!len) return;
    const cells = cellsOf(i % 10, Math.floor(i / 10), len, G.horiz);
    const ok = fits(cells, G.board);
    (cells || [i]).forEach(k => {
      const el = $('sbMy').children[k];
      if (!el) return;
      el.classList.remove('pok','pbad');
      if (on) el.classList.add(ok ? 'pok' : 'pbad');
    });
  }
  function openInvite(){
    if (!net()) return;
    if (G && G.phase !== 'over') { open(); return; }
    buildInviteList(); App.act('openModal', 'sbInviteModal');
  }
  function buildInviteList(){
    const box = $('sbInviteList'); box.innerHTML = '';
    const list = net().others();
    if (!list.length) { const d = document.createElement('div'); d.className = 'm-note'; d.textContent = t('noPeers'); box.appendChild(d); return; }
    list.forEach(p => {
      const b = document.createElement('button'); b.className = 'rec-room';
      b.textContent = '⚓ ' + p.name + (p.device === 'mobile' ? ' 📱' : ' 💻') + (p.inGame ? ' · 🎮' : '');
      b.onclick = () => invite(p.id, p.name);
      box.appendChild(b);
    });
  }
  function invite(id, name){
    App.act('closeModal', 'sbInviteModal');
    G = blank(); G.id = 'sb' + App.uid(); G.opp = { id, name }; G.initiator = state.me.id;
    state.inGame = true; net().track();
    send('sb-invite', { to: id, name: state.me.name, avatar: App.get('avatar').current() });
    App.toast('⚓ ' + t('sbInvited'));
    randomFleet(); open();
    clearTimeout(inviteTimeout);
    inviteTimeout = setTimeout(() => { if (G && G.phase === 'place' && !G.readyOpp) { App.toast('⏱ ' + t('noAnswer')); endGame(null); } }, 30000);
    syncBadges();
  }
  bus.on('net:sb-invite', d => {
    if (!d || d.to !== state.me.id || d.from === state.me.id) return;
    if (G && G.phase !== 'over') { net().send('sb-decline', { gid: d.gid, from: state.me.id, to: d.from, reason: 'busy' }); return; }
    pending = d;
    $('sbIncName').textContent = d.name;
    $('sbIncAva').src = d.avatar || App.get('avatar').hashAva(d.from);
    App.act('openModal', 'sbIncomingModal');
    bus.emit('sound:ring', 'in');
    setTimeout(() => { if (pending === d) decline(); }, 30000);
  });
  function accept(){
    if (!pending) return;
    const d = pending; pending = null;
    bus.emit('sound:stop-ring');
    App.act('closeModal', 'sbIncomingModal');
    G = blank(); G.id = d.gid; G.opp = { id: d.from, name: d.name }; G.initiator = d.from;
    state.inGame = true; net().track();
    send('sb-accept', { to: d.from, name: state.me.name, avatar: App.get('avatar').current() });
    randomFleet(); open(); syncBadges();
  }
  function decline(){
    bus.emit('sound:stop-ring');
    if (pending) net().send('sb-decline', { gid: pending.gid, from: state.me.id, to: pending.from });
    pending = null; App.act('closeModal', 'sbIncomingModal');
  }
  bus.on('net:sb-accept', d => {
    if (!G || !d || d.to !== state.me.id || d.from !== G.opp.id) return;
    clearTimeout(inviteTimeout);
    G.opp.name = d.name || G.opp.name;
    log('🎮 ' + t('sbStarted')); render();
  });
  bus.on('net:sb-decline', d => {
    if (!G || !d || d.to !== state.me.id) return;
    App.toast('✕ ' + (d.reason === 'busy' ? t('sbBusy') : t('declined')));
    endGame(null);
  });
  function ready(){
    if (!G || G.ships.length !== FLEET.length) return;
    G.readyMe = true; send('sb-ready', { to: G.opp.id });
    tryStart(); render();
  }
  bus.on('net:sb-ready', d => {
    if (!G || !d || d.from !== G.opp.id) return;
    G.readyOpp = true; clearTimeout(inviteTimeout); tryStart(); render();
  });
  function tryStart(){
    if (!G.readyMe || !G.readyOpp || G.phase === 'play') return;
    G.phase = 'play';
    G.myTurn = (G.initiator === state.me.id);
    bus.emit('sound:fx', 'start');
    log('⚔ ' + t('sbStarted')); render();
  }
  function shoot(i){
    if (!G || G.phase !== 'play' || !G.myTurn || G.busy || G.enemyShots.has(i)) return;
    G.busy = true; G.lastEn = i;
    send('sb-shot', { to: G.opp.id, i });
    clearTimeout(shotWatchdog);
    shotWatchdog = setTimeout(() => { if (G && G.busy) { G.busy = false; render(); App.toast('⚠ ' + t('netErr')); } }, 10000);
    render();
  }
  bus.on('net:sb-shot', d => {
    if (!G || !d || d.from !== G.opp.id || G.phase !== 'play') return;
    const i = d.i, si = G.board[i];
    let r = 'miss', cells = null;
    G.theirShots.set(i, 'miss');
    if (si >= 0) {
      const ship = G.ships[si];
      ship.hits++; G.losses++;
      r = ship.hits === ship.cells.length ? 'kill' : 'hit';
      G.theirShots.set(i, r);
      if (r === 'kill') {
        cells = ship.cells.slice();
        cells.forEach(c => G.theirShots.set(c, 'kill'));
        surround(cells).forEach(c => { if (!G.theirShots.has(c)) G.theirShots.set(c, 'miss'); });
      }
    }
    const lose = G.losses >= 20;
    if (r === 'miss') G.myTurn = true;
    G.lastMy = i;
    send('sb-result', { to: G.opp.id, i, r, cells, lose });
    bus.emit('sound:fx', r === 'miss' ? 'miss' : r === 'hit' ? 'hit' : 'kill');
    log((r === 'miss' ? '• ' : r === 'hit' ? '✕ ' : '💥 ') + t('sbOpp') + ' → ' + coord(i) + ' · ' + t(r === 'miss' ? 'sbMiss' : r === 'hit' ? 'sbHit' : 'sbKill'));
    if (lose) { G.phase = 'over'; G.winner = G.opp.id; bus.emit('sound:fx', 'lose'); }
    render();
  });
  bus.on('net:sb-result', d => {
    if (!G || !d || d.from !== G.opp.id) return;
    clearTimeout(shotWatchdog);
    G.busy = false;
    G.enemyShots.set(d.i, d.r);
    if (d.r === 'kill' && d.cells) {
      d.cells.forEach(c => G.enemyShots.set(c, 'kill'));
      surround(d.cells).forEach(c => { if (!G.enemyShots.has(c)) G.enemyShots.set(c, 'miss'); });
      G.hits += d.cells.length;
    } else if (d.r === 'hit') G.hits++;
    G.myTurn = d.r !== 'miss';
    bus.emit('sound:fx', d.r === 'miss' ? 'miss' : d.r === 'hit' ? 'hit' : 'kill');
    log((d.r === 'miss' ? '• ' : d.r === 'hit' ? '✕ ' : '💥 ') + t('sbYou') + ' → ' + coord(d.i) + ' · ' + t(d.r === 'miss' ? 'sbMiss' : d.r === 'hit' ? 'sbHit' : 'sbKill'));
    if (d.lose) { G.phase = 'over'; G.winner = state.me.id; bus.emit('sound:fx', 'win'); }
    render();
  });
  function surround(cells){
    const set = new Set();
    cells.forEach(i => {
      const x = i % 10, y = Math.floor(i / 10);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx > 9 || ny < 0 || ny > 9) continue;
        const k = ny * 10 + nx;
        if (!cells.includes(k)) set.add(k);
      }
    });
    return [...set];
  }
  function resign(){
    if (!G) return;
    if (G.phase !== 'over') send('sb-leave', { to: G.opp.id, reason: 'resign' });
    endGame('resign');
  }
  bus.on('net:sb-leave', d => {
    if (!G || !d || d.from !== G.opp.id) return;
    G.phase = 'over'; G.winner = state.me.id; G.endReason = d.reason === 'resign' ? 'oppResigned' : 'oppLeft';
    bus.emit('sound:fx', 'win'); render(); syncBadges();
  });
  function rematch(){
    if (!G || !G.opp) return;
    const opp = G.opp, init = G.initiator === state.me.id ? G.opp.id : state.me.id;
    G = blank(); G.id = 'sb' + App.uid(); G.opp = opp; G.initiator = init;
    send('sb-rematch', { to: opp.id, gid: G.id, initiator: init });
    randomFleet(); render(); syncBadges();
  }
  bus.on('net:sb-rematch', d => {
    if (!d || d.to !== state.me.id || !G || d.from !== G.opp.id) return;
    const opp = G.opp;
    G = blank(); G.id = d.gid; G.opp = opp; G.initiator = d.initiator;
    randomFleet(); render(); syncBadges();
    App.toast('⚓ ' + t('sbRematch'));
  });
  function endGame(reason){
    if (G && reason === 'resign') { G.phase = 'over'; G.winner = G.opp.id; G.endReason = 'resigned'; render(); }
    else { G = null; state.inGame = false; App.act('closeModal', 'sbModal'); }
    clearTimeout(inviteTimeout); clearTimeout(shotWatchdog);
    if (net()) net().track();
    syncBadges();
  }
  bus.on('sb:force-end', () => { G = null; pending = null; state.inGame = false; App.act('closeModal', 'sbModal'); syncBadges(); });
  bus.on('peers:changed', () => {
    if ($('sbInviteModal').classList.contains('on')) buildInviteList();
    if (G && G.phase !== 'over' && G.opp && !state.peers.has(G.opp.id)) {
      G.phase = 'over'; G.winner = state.me.id; G.endReason = 'oppLeft'; render(); syncBadges();
    }
  });
  function buildGrid(el, enemy){
    el.innerHTML = '';
    for (let i = 0; i < 100; i++) {
      const b = document.createElement('button'); b.className = 'sb-cell'; b.type = 'button'; b.dataset.i = i;
      if (enemy) b.onclick = () => shoot(i);
      else { b.onclick = () => manualPlace(i); b.onmouseenter = () => preview(i, true); b.onmouseleave = () => preview(i, false); }
      el.appendChild(b);
    }
  }
  function render(){
    if (!G) return;
    const my = $('sbMy'), en = $('sbEn');
    if (my.children.length !== 100) buildGrid(my, false);
    if (en.children.length !== 100) buildGrid(en, true);
    for (let i = 0; i < 100; i++) {
      const c = my.children[i];
      c.className = 'sb-cell';
      if (G.board[i] >= 0) c.classList.add('ship');
      const s = G.theirShots.get(i);
      if (s) c.classList.add(s);
      if (G.lastMy === i) c.classList.add('last');
      const e = en.children[i];
      e.className = 'sb-cell';
      const es = G.enemyShots.get(i);
      if (es) e.classList.add(es);
      if (G.lastEn === i) e.classList.add('last');
    }
    $('sbMyTitle').textContent = t('sbMyFleet');
    $('sbEnTitle').textContent = t('sbEnemy') + (G.opp ? ': ' + G.opp.name : '');
    $('sbMyCount').textContent = (FLEET.length - G.ships.length) ? (FLEET.length - G.ships.length) + ' ' + t('sbShips') : '20/20';
    $('sbEnCount').textContent = G.hits + '/20';
    $('sbTools').style.display = G.phase === 'place' ? 'flex' : 'none';
    $('sbRotBtn').textContent = G.horiz ? t('sbRotateH') : t('sbRotateV');
    const fleet = $('sbFleet'); fleet.innerHTML = '';
    FLEET.forEach(len => {
      const s = document.createElement('span');
      s.textContent = '▮'.repeat(len);
      const placedCount = G.ships.filter(x => x.cells.length === len).length;
      const need = FLEET.filter(x => x === len).length;
      if (placedCount >= need) s.classList.add('done');
      fleet.appendChild(s);
    });
    const st = $('sbStatus'), txt = $('sbStatusText');
    st.classList.toggle('myturn', G.phase === 'play' && G.myTurn && !G.busy);
    if (G.phase === 'place') txt.textContent = G.readyMe ? t('sbWait') : (G.ships.length === FLEET.length ? t('sbReady') + ' →' : t('sbPlace'));
    else if (G.phase === 'play') txt.textContent = G.busy ? '…' : (G.myTurn ? t('sbYourTurn') : t('sbOppTurn'));
    else txt.textContent = t('sbLeft');
    const banner = $('sbBanner');
    if (G.phase === 'over') {
      banner.classList.add('on');
      banner.textContent = G.endReason ? t('sb' + G.endReason.charAt(0).toUpperCase() + G.endReason.slice(1)) : (G.winner === state.me.id ? t('sbWin') : t('sbLose'));
    } else banner.classList.remove('on');
    const rb = $('sbReadyBtn'), rs = $('sbResignBtn');
    if (G.phase === 'over') { rb.textContent = t('sbRematch'); rb.disabled = false; rb.onclick = rematch; rs.textContent = t('sbClose'); rs.onclick = () => endGame(null); }
    else if (G.phase === 'place') { rb.textContent = t('sbReady'); rb.disabled = G.ships.length !== FLEET.length || G.readyMe; rb.onclick = ready; rs.textContent = t('sbResign'); rs.onclick = resign; }
    else { rb.textContent = t('sbYourTurn'); rb.disabled = true; rb.onclick = null; rs.textContent = t('sbResign'); rs.onclick = resign; }
    const lg = $('sbLog'); lg.innerHTML = '';
    G.log.slice(-8).forEach(x => { const d = document.createElement('div'); d.textContent = x; lg.appendChild(d); });
    syncBadges();
  }
  function log(s){ if (!G) return; G.log.push(s); }
  function syncBadges(){
    const on = !!G && G.phase !== 'over';
    $('sbCallBtn').classList.toggle('on', !!G);
    $('sbCtrlBtn').classList.toggle('on', !!G);
    $('cbSb').classList.toggle('on', !!G);
    state.inGame = on;
  }
  function open(){ if (!G) { openInvite(); return; } App.act('openModal', 'sbModal'); render(); }
  function close(){ App.act('closeModal', 'sbModal'); }
  function refresh(){ if (G) render(); }
  document.addEventListener('DOMContentLoaded', () => { buildGrid($('sbMy'), false); buildGrid($('sbEn'), true); });
  bus.on('lang:changed', refresh);
  App.register('seabattle', { sbOpenInvite: openInvite, sbAccept: accept, sbDecline: decline, sbOpen: open, sbClose: close,
    sbRandom: randomFleet, sbRotate: rotate, sbClear: clearFleet, sbReady: ready, sbResign: resign, refresh });
})();
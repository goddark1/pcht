/* ╔══════════════════════════════════════════════════════════════════════════╗
   ║  ui.js — ThemeAndSettings, Avatar, HolidayTheme, Notify, PeoplePanel      ║
   ╚══════════════════════════════════════════════════════════════════════════╝ */

/* ══════════ БЛОК 1: ThemeAndSettingsModule ══════════ */
(function ThemeAndSettingsModule(){
  const { bus, state, $, t } = App;

  const NEWS = [
    { v:'16.4', date:'02.12.2026',
      ru:{ title:'Полная автономность в одном файле и объёмная гирлянда-спираль',
        items:['Приложение снова целиком в одном HTML: иконка ПЧТ (градиент #3b82f6 → #06b6d4, белые буквы) и манифест встроены прямо в head как data-URI. Ссылок на ./manifest.json и ./icon.png больше нет — хостинг с одним файлом работает.',
              'Edge, Chrome и Firefox ставят ПЧТ как отдельное приложение: display standalone, фон и тема #0f172a, иконка 512×512 «any maskable», мета-теги mobile-web-app-capable и apple-mobile-web-app-capable.',
              'Кнопка «Скачать иконку ПЧТ (icon.png)» убрана из настроек — она больше не нужна.',
              'Плоская гирлянда заменена объёмной волнистой спиралью на SVG: провод закручивается вокруг верхней шапки и спускается по левому и правому краям.',
              'Настоящая иллюзия закручивания: дальняя половина витка уходит за панель — приглушается, размывается и просвечивает сквозь стекло, ближняя выходит вперёд с бликом на проводе.',
              'На витках висят мягко светящиеся огоньки — красный, золотой, изумрудный, голубой — с плавным переливанием и разнобоем по фазе.',
              'Гирлянда полностью pointer-events: none и живёт по переключателю «Праздничное оформление: Новый год».',
              'На телефонах боковые спирали тоньше и приглушены, добавлены зазоры в ленте — текст сообщений и кнопки не перекрываются.'] },
      en:{ title:'Full single-file autonomy and a volumetric spiral garland',
        items:['The app is one HTML file again: the PCHT icon (gradient #3b82f6 → #06b6d4, white letters) and the manifest are inlined in head as data URIs. No more ./manifest.json or ./icon.png — single-file hosting works.',
              'Edge, Chrome and Firefox install PCHT as a standalone app: standalone display, #0f172a background and theme, a 512×512 “any maskable” icon, plus mobile-web-app-capable and apple-mobile-web-app-capable meta tags.',
              'The “Download PCHT icon (icon.png)” button is removed from settings — it is no longer needed.',
              'The flat garland is replaced by a volumetric wavy SVG spiral: the cable coils around the top header and descends along the left and right edges.',
              'A real wrap illusion: the far half of each turn passes behind the panel — dimmed, blurred and faintly visible through the glass — while the near half comes forward with a specular highlight.',
              'Softly glowing bulbs hang on the turns — red, gold, emerald and blue — shimmering smoothly out of phase.',
              'The garland is fully pointer-events: none and follows the “Holiday look: New Year” switch.',
              'On phones the side spirals are thinner and dimmed with extra padding in the feed, so message text and buttons stay clear.'] } },
    { v:'16.3', date:'02.12.2026',
      ru:{ title:'Групповой звонок «каждый с каждым» и история на устройстве', items:['Full Mesh: offer создаёт участник с меньшим ID.','Кнопка «Добавить участника» во время звонка.','Громкость 1.0 по умолчанию.','Удалён виртуальный Service Worker.','Лимит 3 000 символов.','100 сообщений в IndexedDB и фоновые уведомления.'] },
      en:{ title:'Full-mesh group calls and on-device history', items:['Full Mesh: the lower ID creates the offer.','Add-participant button during a call.','Volume 1.0 by default.','Virtual Service Worker removed.','3,000-character limit.','100 messages in IndexedDB and background notifications.'] } },
    { v:'16.1-fix', date:'01.12.2026',
      ru:{ title:'Точечный патч: звонки на телефоне', items:['Совместимый getUserMedia({ audio: true }).','Понятные ошибки микрофона.','Разблокировка звука внутри клика.'] },
      en:{ title:'Targeted patch: phone calls', items:['Compatible getUserMedia({ audio: true }).','Clear microphone errors.','Audio unlock inside the tap.'] } },
    { v:'16.1', date:'01.12.2026',
      ru:{ title:'Режим приложения и чистые настройки', items:['Манифест и мета-теги Apple.','Ссылка «Правила и политика проекта».','Сегментные переключатели.','Полный сброс WebRTC-сессии.'] },
      en:{ title:'App mode and tidy settings', items:['Manifest and Apple meta tags.','Rules & policy link.','Segmented controls.','Full WebRTC reset.'] } },
    { v:'16.0', date:'01.12.2026',
      ru:{ title:'Новогодний вайб и морской бой', items:['Уникальный sessionId на вкладку.','Снегопад и гирлянда.','Морской бой 1 на 1.','Меню ☰ справа.'] },
      en:{ title:'New Year vibe and Sea Battle', items:['Unique sessionId per tab.','Snowfall and garland.','Sea Battle 1 vs 1.','☰ menu on the right.'] } },
    { v:'15.5', date:'30.11.2026', ru:{ title:'Гигабайты напрямую', items:['Файлы 1–5+ ГБ через RTCDataChannel.','Битрейт 24/48/96 кбит/с.'] }, en:{ title:'Gigabytes peer-to-peer', items:['1–5+ GB files via RTCDataChannel.','24/48/96 kbps.'] } },
    { v:'15.4', date:'30.11.2026', ru:{ title:'Голос на ПК заработал', items:['Audio-элемент + AnalyserNode.'] }, en:{ title:'Desktop voice fixed', items:['Audio element + AnalyserNode.'] } },
    { v:'15.0', date:'30.11.2026', ru:{ title:'Модульный монолит', items:['Автономные блоки на шине AppBus.'] }, en:{ title:'Modular monolith', items:['Autonomous blocks on AppBus.'] } },
    { v:'14.2', date:'30.11.2026', ru:{ title:'Мобильные звонки', items:['Metered 443 TLS + ExpressTURN 3478.'] }, en:{ title:'Mobile calls', items:['Metered 443 TLS + ExpressTURN 3478.'] } },
    { v:'14.0', date:'29.11.2026', ru:{ title:'Стабильность и удобство', items:['Водяной знак, быстрые броски, комнаты.'] }, en:{ title:'Stability & comfort', items:['Watermark, quick rolls, rooms.'] } },
    { v:'13.5', date:'28.11.2026', ru:{ title:'Ответы и звонки', items:['Ответы на сообщения и P2P-звонки.'] }, en:{ title:'Replies & calls', items:['Message replies and P2P calls.'] } },
    { v:'13.0', date:'27.11.2026', ru:{ title:'Мини-игры и фон', items:['Темы «Чисто белая» и «Тёплый чёрный».'] }, en:{ title:'Mini-games & background', items:['Pure white & Warm black themes.'] } },
    { v:'12.5', date:'26.11.2026', ru:{ title:'10 тем и Realtime', items:['Supabase Realtime без БД.'] }, en:{ title:'10 themes & Realtime', items:['Supabase Realtime without DB.'] } },
    { v:'12.0', date:'25.11.2026', ru:{ title:'Группы и файлы', items:['Комнаты по кодовому слову.'] }, en:{ title:'Groups & files', items:['Code-word rooms.'] } },
    { v:'11.0', date:'24.11.2026', ru:{ title:'Адаптив', items:['Стеклянные панели.'] }, en:{ title:'Responsive', items:['Glass panels.'] } },
    { v:'10.0', date:'22.11.2026', ru:{ title:'Переход на Supabase', items:['Отказ от Nostr/MQTT.'] }, en:{ title:'Switch to Supabase', items:['Dropped Nostr/MQTT.'] } },
    { v:'1.0', date:'19.11.2026', ru:{ title:'Рождение ПЧТ', items:['Первый P2P-чат.'] }, en:{ title:'Birth of PCHT', items:['First P2P chat.'] } }
  ];
  function renderNews(){
    const box = $('newsList'); box.innerHTML = '';
    const lang = state.me.lang === 'en' ? 'en' : 'ru';
    NEWS.forEach(n => {
      const d = document.createElement('div'); d.className = 'news-item';
      const head = document.createElement('div');
      const bv = document.createElement('span'); bv.className = 'nv'; bv.textContent = 'v' + n.v;
      const bd = document.createElement('span'); bd.className = 'nd'; bd.textContent = n.date;
      head.append(bv, bd);
      const tt = document.createElement('b'); tt.className = 'nt'; tt.textContent = n[lang].title;
      const ul = document.createElement('ul');
      n[lang].items.forEach(i => { const li = document.createElement('li'); li.textContent = i; ul.appendChild(li); });
      d.append(head, tt, ul); box.appendChild(d);
    });
  }
  function openNews(){ renderNews(); openModal('newsModal'); }
  function renderPolicy(){
    const box = $('policyBody'); box.innerHTML = '';
    const lead = document.createElement('p'); lead.className = 'pol-lead'; lead.textContent = t('policyLead'); box.appendChild(lead);
    for (let i = 1; i <= 4; i++) {
      const s = document.createElement('div'); s.className = 'pol-sec';
      const b = document.createElement('b'); b.textContent = t('policy' + i + 't');
      const p = document.createElement('p'); p.textContent = t('policy' + i + 'p');
      s.append(b, p); box.appendChild(s);
    }
    const f = document.createElement('p'); f.className = 'pol-foot'; f.textContent = t('policyFoot'); box.appendChild(f);
  }
  function openPolicy(){ renderPolicy(); openModal('policyModal'); }

  const THEMES_RU = ['Аметист','Тёплый чёрный','Чисто белая','Океан','Изумруд','Закат','Роза','Лаванда','Мята','Песок','Полночь','Неон'];
  const THEMES_EN = ['Amethyst','Warm black','Pure white','Ocean','Emerald','Sunset','Rose','Lavender','Mint','Sand','Midnight','Neon'];
  const ICONS = {
    emoji: { rooms:'💬', call:'📞', games:'🎲', news:'📰', settings:'⚙', attach:'📎', send:'➤', back:'↩', pip:'🗔' },
    alt:   { rooms:'🗨', call:'🎙', games:'🎯', news:'📄', settings:'🛠', attach:'🧷', send:'▶', back:'⬅', pip:'🖼' }
  };
  let nameLight = 74, audioCtx = null, ringInt = null, toastT = null, savedSnapshot = null;

  function applyTheme(n, persist){
    if (n < 1 || n > 12) n = 1;
    state.me.theme = n;
    const pwa = document.body.classList.contains('pwa');
    const people = document.body.classList.contains('people-on');
    const paused = document.body.classList.contains('gl-paused');
    document.body.className = 'theme-' + n + (state.me.holiday && state.me.holiday !== 'off' ? ' holiday-on' : '') + (pwa ? ' pwa' : '') + (people ? ' people-on' : '') + (paused ? ' gl-paused' : '');
    const cs = getComputedStyle(document.body);
    nameLight = parseFloat(cs.getPropertyValue('--name-light')) || 74;
    document.querySelector('meta[name="theme-color"]').content = (cs.getPropertyValue('--accent') || '#8b7cf8').trim();
    if (persist) App.sset('profile', state.me);
    document.querySelectorAll('#themeGrid .sw').forEach((s, i) => s.classList.toggle('sel', i + 1 === n));
    bus.emit('theme:changed', n);
  }
  function buildThemes(){
    const names = state.me.lang === 'en' ? THEMES_EN : THEMES_RU;
    const g = $('themeGrid'); if (!g) return; g.innerHTML = '';
    for (let i = 1; i <= 12; i++) {
      const d = document.createElement('div');
      d.className = 'sw theme-' + i + (i === state.me.theme ? ' sel' : '');
      d.innerHTML = '<div class="sw-dot"></div>';
      const nm = document.createElement('span'); nm.className = 'sw-name'; nm.textContent = names[i - 1];
      d.appendChild(nm);
      d.onclick = () => { applyTheme(i, false); if (state.draft) state.draft.me.theme = i; };
      g.appendChild(d);
    }
  }
  function refreshIcons(){
    const pack = ICONS[state.me.icons] || ICONS.emoji;
    document.querySelectorAll('[data-ico]').forEach(b => {
      const k = b.dataset.ico; if (!pack[k]) return;
      if (b.classList.contains('ic')) { b.textContent = pack[k]; return; }
      const ic = b.querySelector('.ic');
      if (ic) ic.textContent = pack[k]; else b.textContent = pack[k];
    });
    const festive = state.me.holiday && state.me.holiday !== 'off';
    const fav = $('faviconLink');
    if (fav) {
      fav.href = festive
        ? 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text y=".9em" font-size="90">🎄</text></svg>')
        : App.PHT_ICON_URI;
    }
    const apple = $('appleIconLink');
    if (apple) apple.href = App.PHT_ICON_URI;
  }
  function refreshBrandIcons(){
    const url = App.PHT_ICON_URI;
    ['newsBrandIcon','ppBrandIcon','pbIcon'].forEach(id => { const el = $(id); if (el) el.src = url; });
  }
  function nameColor(name){ let h = 0; for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360; return 'hsl(' + h + ',72%,' + nameLight + '%)'; }
  function applyBrand(){
    $('watermark').textContent = t('brand');
    ['brand','brandDr'].forEach(id => { const b = $(id); if (b) b.textContent = t('brand'); });
    document.title = t('brand') + ' v' + App.CFG.VERSION + ' — ' + t('appTitle');
    refreshBrandIcons();
  }
  function applyLangLive(){
    App.applyI18n(); applyBrand(); buildThemes(); renderNews(); renderDrawer(); syncSegs();
    if ($('policyModal').classList.contains('on')) renderPolicy();
    bus.emit('lang:changed', state.me.lang);
  }
  function applyAvatarLive(){ const av = App.get('avatar'); if (av) { $('myAva').src = av.current(); $('drAva').src = av.current(); } }

  function ctx(){ try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); if (audioCtx.state === 'suspended') audioCtx.resume(); } catch(e){} return audioCtx; }
  function tone(f, dur, when, vol){
    if (state.sound.muted) return;
    const c = ctx(); if (!c) return;
    try { const o = c.createOscillator(), g = c.createGain(); o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(.0001, when); g.gain.exponentialRampToValueAtTime(vol, when + .02);
      g.gain.exponentialRampToValueAtTime(.0001, when + dur);
      o.connect(g); g.connect(c.destination); o.start(when); o.stop(when + dur + .05); } catch(e){}
  }
  bus.on('sound:ring', kind => {
    clearInterval(ringInt);
    if (state.sound.muted) return;
    const tick = () => { const c = ctx(); if (!c) return; const tt = c.currentTime + .02;
      if (kind === 'in') { tone(880,.12,tt,.05); tone(1174,.12,tt+.18,.05); tone(880,.12,tt+.36,.05); }
      else { tone(440,.8,tt,.03); tone(480,.8,tt,.03); } };
    tick(); ringInt = setInterval(tick, kind === 'in' ? 1700 : 3000);
  });
  bus.on('sound:stop-ring', () => { clearInterval(ringInt); ringInt = null; });
  bus.on('sound:blip', f => { const c = ctx(); if (c) tone(f || 880, .12, c.currentTime + .02, .05); });
  bus.on('sound:fx', kind => {
    if (state.sound.muted) return;
    const c = ctx(); if (!c) return; const t0 = c.currentTime + .01;
    if (kind === 'miss') tone(200, .14, t0, .035);
    else if (kind === 'hit') { tone(520,.1,t0,.06); tone(780,.12,t0+.08,.05); }
    else if (kind === 'kill') [440,660,880].forEach((f,i) => tone(f,.16,t0+i*.09,.06));
    else if (kind === 'win') [523,659,784,1047].forEach((f,i) => tone(f,.22,t0+i*.12,.06));
    else if (kind === 'lose') [440,330,220].forEach((f,i) => tone(f,.26,t0+i*.14,.05));
    else if (kind === 'start') { tone(660,.1,t0,.05); tone(990,.12,t0+.1,.05); }
    else if (kind === 'msg') { tone(760,.09,t0,.045); tone(1020,.1,t0+.09,.04); }
    else if (kind === 'edit') { tone(620,.08,t0,.04); tone(880,.09,t0+.08,.035); }
    else if (kind === 'del') { tone(320,.1,t0,.04); tone(200,.14,t0+.09,.035); }
  });
  bus.on('ui:toast', payload => {
    const o = typeof payload === 'string' ? { msg: payload } : (payload || {});
    const el = $('toast'); el.textContent = o.msg || ''; el.classList.add('on');
    clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('on'), o.ms || 2800);
  });
  function refreshSoundBtn(){
    const b = $('soundBtn');
    b.textContent = state.sound.muted ? '🔕' : '🔔';
    b.style.opacity = state.sound.muted ? .6 : 1;
    b.title = t('soundToggle') + ' · ' + (state.sound.muted ? t('soundMuted') : t('soundOn'));
  }
  async function toggleSound(){
    state.sound.muted = !state.sound.muted;
    if (state.sound.muted) bus.emit('sound:stop-ring');
    refreshSoundBtn();
    await App.sset('sound', state.sound);
    bus.emit('sound:changed', state.sound);
    App.toast(state.sound.muted ? '🔕 ' + t('soundMuted') : '🔔 ' + t('soundOn'));
  }

  function openModal(id){ $(id).classList.add('on'); }
  function closeModal(id){ $(id).classList.remove('on'); }
  function setTab(n){
    for (let i = 1; i <= 3; i++) { $('tabBtn' + i).classList.toggle('on', i === n); $('tabPage' + i).classList.toggle('on', i === n); }
    if (n === 3) fillMics();
  }
  function toggleDrawer(){ const on = !$('drawer').classList.contains('on'); $('drawer').classList.toggle('on', on); $('drawerScrim').classList.toggle('on', on); if (on) renderDrawer(); }
  function closeDrawer(){ $('drawer').classList.remove('on'); $('drawerScrim').classList.remove('on'); }
  function renderDrawer(){
    const av = App.get('avatar');
    $('drAva').src = av ? av.current() : '';
    $('drName').textContent = state.me.name;
    const list = [...state.peers.values()];
    $('drOnlineTitle').textContent = t('online') + ': ' + Math.max(1, list.length);
    const box = $('drOnlineList'); box.innerHTML = '';
    (list.length ? list : [{ id: state.me.id, name: state.me.name, device: state.me.device, inCall: state.inCall }]).forEach(p => {
      const row = document.createElement('div'); row.className = 'dr-peer';
      const im = document.createElement('img'); im.src = av ? (p.id === state.me.id ? av.current() : av.forPeer(p.id)) : '';
      const nm = document.createElement('span'); nm.className = 'dp-n'; nm.textContent = p.name;
      row.append(im, nm);
      const dev = document.createElement('span'); dev.className = 'dev-ico'; dev.textContent = p.device === 'mobile' ? '📱' : '💻'; row.appendChild(dev);
      if (p.id === state.me.id) { const b = document.createElement('span'); b.className = 'you-badge'; b.textContent = t('you'); row.appendChild(b); }
      const s = document.createElement('span'); s.className = 'dp-s' + (p.inCall ? ' busy' : ''); row.appendChild(s);
      box.appendChild(row);
    });
  }
  bus.on('peers:changed', renderDrawer);

  function syncSegs(){
    const lang = state.draft ? state.draft.me.lang : state.me.lang;
    document.querySelectorAll('#langSeg button').forEach(b => b.classList.toggle('on', b.dataset.v === lang));
    const br = String(state.draft ? state.draft.sound.bitrate : state.sound.bitrate);
    document.querySelectorAll('#brSeg button').forEach(b => b.classList.toggle('on', b.dataset.v === br));
    const hint = $('brHint');
    if (hint) hint.textContent = br === '24' ? t('brHintEco') : br === '96' ? t('brHintMax') : t('brHintStd');
  }
  function refreshHistoryState(){
    const el = $('histState'); if (!el) return;
    const n = App.get('net'); const c = n && n.historyCount ? n.historyCount() : 0;
    el.textContent = c + ' ' + t('histCount');
  }
  function openSettings(tab){
    savedSnapshot = { me: Object.assign({}, state.me), sound: Object.assign({}, state.sound) };
    state.draft = { me: Object.assign({}, state.me), sound: Object.assign({}, state.sound) };
    $('setName').value = state.me.name;
    $('holidaySel').value = state.me.holiday || 'newyear';
    $('iconsSel').value = state.me.icons;
    $('outVol').value = state.sound.outVol;
    $('outVolPct').textContent = state.sound.outVol + '%';
    $('wmSwitch').classList.toggle('on', state.me.wm);
    $('ntSwitch').classList.toggle('on', !!state.notify);
    $('ppSwitch').classList.toggle('on', !!state.peoplePanel);
    $('nsSwitch').classList.toggle('on', state.sound.noise);
    $('ecSwitch').classList.toggle('on', state.sound.echo);
    $('agcSwitch').classList.toggle('on', state.sound.agc);
    buildThemes(); syncSegs(); refreshHistoryState();
    const av = App.get('avatar'); if (av) av.renderSettings();
    const pwa = App.get('pwa'); if (pwa) pwa.refreshUI();
    const nt = App.get('notify'); if (nt) nt.refreshUI();
    fillMics(); setTab(tab || 1); openModal('settingsModal');
    const box = $('settingsModal').querySelector('.modal'); if (box) box.scrollTop = 0;
  }
  function draftSet(key, val){
    if (!state.draft) return;
    if (key === 'name') { state.draft.me.name = String(val).slice(0, 24); return; }
    if (key === 'lang') { state.draft.me.lang = (val === 'en' ? 'en' : 'ru'); state.me.lang = state.draft.me.lang; applyLangLive(); const av = App.get('avatar'); if (av) av.renderSettings(); const sb = App.get('seabattle'); if (sb) sb.refresh(); const pwa = App.get('pwa'); if (pwa) pwa.refreshUI(); refreshHistoryState(); return; }
    if (key === 'icons') { state.draft.me.icons = (val === 'alt' ? 'alt' : 'emoji'); state.me.icons = state.draft.me.icons; refreshIcons(); return; }
    if (key === 'holiday') { state.draft.me.holiday = val; state.me.holiday = val; applyTheme(state.me.theme, false); refreshIcons(); bus.emit('holiday:changed', val); return; }
    state.draft.me[key] = val;
  }
  function draftToggle(key){
    if (!state.draft) return;
    state.draft.me[key] = !state.draft.me[key];
    if (key === 'wm') { state.me.wm = state.draft.me.wm; $('wmSwitch').classList.toggle('on', state.me.wm); $('watermark').classList.toggle('off', !state.me.wm); }
  }
  function draftSound(key, val){ if (!state.draft) return; state.draft.sound[key] = val; if (key === 'bitrate') syncSegs(); }
  function draftSoundToggle(key){
    if (!state.draft) return;
    state.draft.sound[key] = !state.draft.sound[key];
    const map = { noise:'nsSwitch', echo:'ecSwitch', agc:'agcSwitch' };
    if (map[key]) $(map[key]).classList.toggle('on', state.draft.sound[key]);
  }
  function draftAvatar(url){
    if (!state.draft) return;
    state.draft.me.avatar = url; state.me.avatar = url;
    applyAvatarLive();
    const av = App.get('avatar'); if (av) av.markSelected();
    App.toast('🖼 ' + t('avaApplied'));
  }
  function revertDraft(){
    if (!savedSnapshot) return;
    const keep = { id: state.me.id, permanentId: state.me.permanentId, deviceId: state.me.deviceId, device: state.me.device };
    Object.assign(state.me, savedSnapshot.me, keep);
    Object.assign(state.sound, savedSnapshot.sound);
    applyTheme(state.me.theme, false); applyLangLive(); refreshIcons(); applyAvatarLive(); refreshSoundBtn(); syncSegs();
    $('watermark').classList.toggle('off', !state.me.wm);
    bus.emit('holiday:changed', state.me.holiday);
    bus.emit('sound:changed', state.sound); bus.emit('profile:changed', state.me);
  }
  function cancelSettings(){
    micTestStop();
    const had = !!state.draft;
    state.draft = null; closeModal('settingsModal');
    if (had) { revertDraft(); App.toast(t('reverted')); }
    savedSnapshot = null;
  }
  async function saveAll(){
    micTestStop();
    const keep = { id: state.me.id, permanentId: state.me.permanentId, deviceId: state.me.deviceId, device: state.me.device };
    if (state.draft) { Object.assign(state.me, state.draft.me); Object.assign(state.sound, state.draft.sound); }
    Object.assign(state.me, keep);
    state.me.name = (state.me.name || '').trim() || (state.me.lang === 'en' ? 'Anonymous' : 'Аноним');
    state.draft = null; savedSnapshot = null;
    const profile = Object.assign({}, state.me); delete profile.id; delete profile.permanentId; delete profile.deviceId; delete profile.device;
    await App.sset('profile', profile);
    await App.sset('sound', state.sound);
    applyTheme(state.me.theme, false); applyLangLive(); refreshIcons(); applyAvatarLive(); refreshSoundBtn(); syncSegs();
    $('watermark').classList.toggle('off', !state.me.wm);
    bus.emit('holiday:changed', state.me.holiday);
    bus.emit('sound:changed', state.sound); bus.emit('profile:changed', state.me);
    closeModal('settingsModal');
    App.toast(t('saved'));
  }
  async function fillMics(){
    const sel = $('micSel'); if (!sel) return;
    try {
      const ds = await navigator.mediaDevices.enumerateDevices();
      const cur = state.draft ? state.draft.sound.micId : state.sound.micId;
      sel.innerHTML = '';
      const def = document.createElement('option'); def.value = ''; def.textContent = state.me.lang === 'en' ? 'System default' : 'Системный по умолчанию';
      sel.appendChild(def);
      ds.filter(d => d.kind === 'audioinput').forEach((d, i) => {
        const o = document.createElement('option'); o.value = d.deviceId;
        o.textContent = d.label || ((state.me.lang === 'en' ? 'Microphone ' : 'Микрофон ') + (i + 1));
        sel.appendChild(o);
      });
      sel.value = cur || '';
    } catch(e){}
  }
  let testCtx = null, testStream = null, testRaf = null, testing = false;
  async function micTest(){
    if (testing) { micTestStop(); return; }
    const s = state.draft ? state.draft.sound : state.sound;
    try {
      const constraints = state.me.device === 'mobile' ? { audio: true } : { audio: { echoCancellation: s.echo, noiseSuppression: s.noise, autoGainControl: s.agc } };
      testStream = await navigator.mediaDevices.getUserMedia(constraints);
      testCtx = new (window.AudioContext || window.webkitAudioContext)();
      const src = testCtx.createMediaStreamSource(testStream);
      const an = testCtx.createAnalyser(); an.fftSize = 512; src.connect(an);
      testing = true; $('micTestBtn').textContent = t('micTestStop');
      const buf = new Uint8Array(an.fftSize);
      const loop = () => {
        if (!testing) return;
        an.getByteTimeDomainData(buf);
        let sum = 0; for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
        const rms = Math.sqrt(sum / buf.length);
        $('vuFill').style.width = Math.min(100, Math.round(rms * 320)) + '%';
        $('micTestHint').textContent = rms > .05 ? t('micLoud') : rms > .012 ? t('micQuiet') : t('micSilent');
        testRaf = requestAnimationFrame(loop);
      };
      loop(); fillMics();
    } catch(e){ App.toast('⚠ ' + t('micDenied') + ' — ' + (e && e.name ? e.name + ': ' + e.message : e)); }
  }
  function micTestStop(){
    testing = false;
    if (testRaf) cancelAnimationFrame(testRaf); testRaf = null;
    if (testStream) { testStream.getTracks().forEach(x => x.stop()); testStream = null; }
    if (testCtx) { try { testCtx.close(); } catch(e){} testCtx = null; }
    const b = $('micTestBtn'); if (b) b.textContent = t('micTest');
    const f = $('vuFill'); if (f) f.style.width = '0%';
    const h = $('micTestHint'); if (h) h.textContent = t('micTestHint');
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const saved = await App.sget('profile');
    if (saved) { const p = Object.assign({}, saved); delete p.id; delete p.permanentId; delete p.deviceId; delete p.device; Object.assign(state.me, p); }
    if (!state.me.holiday) state.me.holiday = 'newyear';
    const snd = await App.sget('sound');
    if (snd) { const s = Object.assign({}, snd); delete s.callBg; Object.assign(state.sound, s); }
    applyTheme(state.me.theme, false);
    buildThemes(); refreshIcons(); App.applyI18n(); applyBrand(); renderNews(); applyAvatarLive(); refreshSoundBtn(); renderDrawer(); syncSegs();
    $('watermark').classList.toggle('off', !state.me.wm);
    $('wmSwitch').classList.toggle('on', state.me.wm);
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().then(ok => { if (ok) App.toast(t('persistOk')); }).catch(()=>{});
    document.querySelectorAll('.overlay').forEach(o => o.addEventListener('click', e => {
      if (e.target !== o) return;
      if (o.id === 'incomingModal' || o.id === 'sbIncomingModal') return;
      if (o.id === 'settingsModal') { cancelSettings(); return; }
      if (o.id === 'fileIncomingModal') { App.act('declineFile'); return; }
      o.classList.remove('on');
    }));
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if ($('policyModal').classList.contains('on')) { closeModal('policyModal'); return; }
      if ($('drawer').classList.contains('on')) { closeDrawer(); return; }
      if ($('incomingModal').classList.contains('on')) { App.act('declineInvite'); return; }
      if ($('fileIncomingModal').classList.contains('on')) { App.act('declineFile'); return; }
      if ($('settingsModal').classList.contains('on')) { cancelSettings(); return; }
      document.querySelectorAll('.overlay.on').forEach(o => o.classList.remove('on'));
    });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', () => {
        if (document.activeElement === $('msgInput')) { const m = $('messages'); m.scrollTop = m.scrollHeight; }
      });
    }
    bus.emit('profile:changed', state.me);
    bus.emit('sound:changed', state.sound);
    bus.emit('holiday:changed', state.me.holiday);
  });
  bus.on('history:changed', refreshHistoryState);

  App.register('ui', { openModal, closeModal, openSettings, openNews, openPolicy, setTab, saveAll, cancelSettings,
    draftSet, draftToggle, draftSound, draftSoundToggle, draftAvatar, micTest, nameColor, applyTheme,
    toggleDrawer, closeDrawer, toggleSound, renderDrawer, refreshHistoryState, refreshBrandIcons });
})();

/* ══════════ БЛОК 2: AvatarModule ══════════ */
(function AvatarModule(){
  const { state, $, t } = App;
  const BGS = ['#8b7cf8','#f59e0b','#38bdf8','#34d399','#ff7a59','#ec4899','#60a5fa','#22ff88'];
  const BG_KEYS = ['colorViolet','colorAmber','colorSky','colorMint','colorCoral','colorPink','colorBlue','colorNeon'];
  const SHAPES = ['circle','square','hex'], EYES = ['dot','happy','wink','star'], MOUTHS = ['smile','open','flat','cat'];
  const constr = { bg: 0, shape: 0, eyes: 1, mouth: 0 };
  function shapeSvg(s, f){
    return s === 'circle' ? '<circle cx="48" cy="48" r="46" fill="' + f + '"/>'
      : s === 'square' ? '<rect x="2" y="2" width="92" height="92" rx="20" fill="' + f + '"/>'
      : '<polygon points="48,2 90,25 90,71 48,94 6,71 6,25" fill="' + f + '"/>';
  }
  function eyesSvg(e, ink){
    const L = e === 'dot' ? '<circle cx="34" cy="42" r="5.5" fill="' + ink + '"/>'
      : e === 'happy' ? '<path d="M28 44 q6 -9 12 0" stroke="' + ink + '" stroke-width="4.5" fill="none" stroke-linecap="round"/>'
      : e === 'wink' ? '<circle cx="34" cy="42" r="5.5" fill="' + ink + '"/>'
      : '<path d="M34 34 l2.6 5.4 6 .7 -4.3 4.1 1 6 -5.3 -3 -5.3 3 1 -6 -4.3 -4.1 6 -.7z" fill="' + ink + '"/>';
    const R = e === 'wink' ? '<path d="M56 42 h13" stroke="' + ink + '" stroke-width="4.5" stroke-linecap="round"/>'
      : e === 'dot' ? '<circle cx="62" cy="42" r="5.5" fill="' + ink + '"/>'
      : e === 'happy' ? '<path d="M56 44 q6 -9 12 0" stroke="' + ink + '" stroke-width="4.5" fill="none" stroke-linecap="round"/>'
      : '<path d="M62 34 l2.6 5.4 6 .7 -4.3 4.1 1 6 -5.3 -3 -5.3 3 1 -6 -4.3 -4.1 6 -.7z" fill="' + ink + '"/>';
    return L + R;
  }
  function mouthSvg(m, ink){
    return m === 'smile' ? '<path d="M34 60 q14 13 28 0" stroke="' + ink + '" stroke-width="4.5" fill="none" stroke-linecap="round"/>'
      : m === 'open' ? '<ellipse cx="48" cy="64" rx="9" ry="7.5" fill="' + ink + '"/>'
      : m === 'flat' ? '<path d="M38 64 h20" stroke="' + ink + '" stroke-width="4.5" stroke-linecap="round"/>'
      : '<path d="M38 62 q5 7 10 0 q5 7 10 0" stroke="' + ink + '" stroke-width="4.5" fill="none" stroke-linecap="round"/>';
  }
  function svg(bg, s, e, m){
    return 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">' + shapeSvg(s, bg) + eyesSvg(e, '#14141f') + mouthSvg(m, '#14141f') + '</svg>');
  }
  function partSvg(kind, key){
    const inner = kind === 'shape' ? shapeSvg(key, '#cfc9ff') : kind === 'eyes' ? eyesSvg(key, '#f2f1f7') : mouthSvg(key, '#f2f1f7');
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">' + inner + '</svg>';
  }
  const PRESETS = [
    svg(BGS[0],'circle','happy','smile'), svg(BGS[1],'square','dot','open'),
    svg(BGS[2],'hex','star','cat'),       svg(BGS[3],'circle','wink','smile'),
    svg(BGS[4],'square','happy','cat'),   svg(BGS[5],'circle','dot','smile'),
    svg(BGS[6],'hex','happy','open'),     svg(BGS[7],'square','star','flat')
  ];
  function hashAva(id){ let h = 0; const s = String(id); for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return PRESETS[h % PRESETS.length]; }
  function current(){ return state.me.avatar || hashAva(state.me.permanentId); }
  function forPeer(id){ const p = state.profiles.get(id); return (p && p.avatar) || hashAva(id); }
  function constrSvg(){ return svg(BGS[constr.bg], SHAPES[constr.shape], EYES[constr.eyes], MOUTHS[constr.mouth]); }
  function commitPreview(url){ App.act('draftAvatar', url); $('avaPreview').src = url; }
  function markSelected(){
    const cur = state.draft ? state.draft.me.avatar : state.me.avatar;
    document.querySelectorAll('#avaGrid .ava-opt').forEach((b, i) => b.classList.toggle('sel', PRESETS[i] === cur));
    $('avaPreview').src = cur || current();
  }
  function tile(kind, key, idx, label){
    const b = document.createElement('button'); b.className = 'pick'; b.type = 'button'; b.title = label;
    b.innerHTML = partSvg(kind, key);
    const n = document.createElement('span'); n.className = 'pk-name'; n.textContent = label; b.appendChild(n);
    b.onclick = () => { constr[kind] = idx; renderPickers(); commitPreview(constrSvg()); };
    return b;
  }
  function renderPickers(){
    const bgBox = $('pickBg'); bgBox.innerHTML = '';
    BGS.forEach((c, i) => {
      const b = document.createElement('button'); b.className = 'pick color' + (constr.bg === i ? ' sel' : ''); b.type = 'button'; b.title = t(BG_KEYS[i]);
      const chip = document.createElement('span'); chip.className = 'chip'; chip.style.background = c; b.appendChild(chip);
      b.onclick = () => { constr.bg = i; renderPickers(); commitPreview(constrSvg()); };
      bgBox.appendChild(b);
    });
    const fill = (box, arr, kind, prefix) => {
      box.innerHTML = '';
      arr.forEach((s, i) => { const b = tile(kind, s, i, t(prefix + s[0].toUpperCase() + s.slice(1))); b.classList.toggle('sel', constr[kind] === i); box.appendChild(b); });
    };
    fill($('pickShape'), SHAPES, 'shape', 'shape');
    fill($('pickEyes'), EYES, 'eyes', 'eyes');
    fill($('pickMouth'), MOUTHS, 'mouth', 'mouth');
  }
  function renderSettings(){
    const g = $('avaGrid'); g.innerHTML = '';
    PRESETS.forEach(p => {
      const b = document.createElement('button'); b.className = 'ava-opt'; b.type = 'button';
      const im = document.createElement('img'); im.src = p; b.appendChild(im);
      b.onclick = () => commitPreview(p);
      g.appendChild(b);
    });
    renderPickers(); markSelected();
  }
  async function fromPhoto(file){
    const url = URL.createObjectURL(file);
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const S = 96, cv = document.createElement('canvas'); cv.width = S; cv.height = S;
    const cx = cv.getContext('2d');
    const k = Math.max(S / img.width, S / img.height), w = img.width * k, h = img.height * k;
    cx.drawImage(img, (S - w) / 2, (S - h) / 2, w, h);
    URL.revokeObjectURL(url);
    const blob = await new Promise(res => {
      let q = .8;
      const step = () => cv.toBlob(b => { if (!b) return res(null); if (b.size <= 4096 || q <= .25) res(b); else { q -= .1; step(); } }, 'image/webp', q);
      step();
    });
    if (blob && blob.size <= 4096) return await toDataURL(blob);
    const jb = await new Promise(res => cv.toBlob(res, 'image/jpeg', .5));
    return jb ? await toDataURL(jb) : current();
  }
  function toDataURL(b){ return new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(b); }); }
  document.addEventListener('DOMContentLoaded', () => {
    $('avaFile').addEventListener('change', async e => {
      const f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      try { commitPreview(await fromPhoto(f)); } catch(err){ App.toast('⚠ ' + err.message); }
    });
  });
  App.register('avatar', { current, forPeer, hashAva, renderSettings, markSelected, PRESETS });
})();

/* ══════════ БЛОК 6: HolidayThemeModule — снег + объёмная гирлянда-спираль ══════════ */
(function HolidayThemeModule(){
  const { bus, state, $ } = App;
  const HOLIDAYS = {
    off:     { snow: false, garland: false },
    newyear: { snow: true,  garland: true }
  };

  const cv = $('snowCanvas'), cx = cv.getContext('2d', { alpha: true });
  let flakes = [], raf = null, last = 0, sprite = null, snowOn = false, dpr = 1;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function makeSprite(){
    const s = document.createElement('canvas'); s.width = s.height = 24;
    const c = s.getContext('2d');
    const g = c.createRadialGradient(12, 12, 0, 12, 12, 12);
    g.addColorStop(0, 'rgba(255,255,255,.95)'); g.addColorStop(.4, 'rgba(255,255,255,.55)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.beginPath(); c.arc(12, 12, 12, 0, 7); c.fill();
    return s;
  }
  function resizeSnow(){
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    cv.width = Math.floor(innerWidth * dpr); cv.height = Math.floor(innerHeight * dpr);
    cv.style.width = innerWidth + 'px'; cv.style.height = innerHeight + 'px';
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    seedSnow();
  }
  function seedSnow(){
    const mobile = innerWidth <= 768;
    const count = reduced ? 0 : (mobile ? 34 : 70);
    flakes = [];
    for (let i = 0; i < count; i++) {
      flakes.push({ x: Math.random() * innerWidth, y: Math.random() * innerHeight,
        r: 1.6 + Math.random() * (mobile ? 3 : 4.4), vy: 14 + Math.random() * 34,
        sw: 6 + Math.random() * 16, ph: Math.random() * Math.PI * 2, sp: .4 + Math.random() * .9, a: .35 + Math.random() * .5 });
    }
  }
  function snowLoop(ts){
    if (!snowOn) return;
    const dt = Math.min(.05, (ts - last) / 1000 || .016); last = ts;
    cx.clearRect(0, 0, innerWidth, innerHeight);
    for (const f of flakes) {
      f.y += f.vy * dt; f.ph += f.sp * dt; f.x += Math.sin(f.ph) * f.sw * dt;
      if (f.y > innerHeight + 12) { f.y = -12; f.x = Math.random() * innerWidth; }
      if (f.x < -14) f.x = innerWidth + 10; else if (f.x > innerWidth + 14) f.x = -10;
      cx.globalAlpha = f.a;
      const d = f.r * 2.6;
      cx.drawImage(sprite, f.x - d / 2, f.y - d / 2, d, d);
    }
    cx.globalAlpha = 1;
    raf = requestAnimationFrame(snowLoop);
  }
  function startSnow(){
    if (snowOn || reduced) return;
    sprite = sprite || makeSprite();
    resizeSnow(); snowOn = true; last = performance.now(); raf = requestAnimationFrame(snowLoop);
  }
  function stopSnow(){ snowOn = false; if (raf) cancelAnimationFrame(raf); raf = null; cx.clearRect(0, 0, innerWidth, innerHeight); }

  const Lamps = [
    { k:'r', c:'#ff4d6d', l:'#ffe1e7' },
    { k:'g', c:'#ffd166', l:'#fff6da' },
    { k:'e', c:'#34d399', l:'#ddfff2' },
    { k:'b', c:'#38bdf8', l:'#e0f5ff' }
  ];
  const front = $('garlandFront'), back = $('garlandBack');
  let glRaf = 0, glRO = null, lampSeq = 0;

  function defs(W, H, p){
    let s = '<defs>';
    s += '<linearGradient id="' + p + 'wire" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="' + W + '" y2="' + H + '">'
      + '<stop offset="0" stop-color="#0e7490"/><stop offset=".3" stop-color="#22d3ee"/>'
      + '<stop offset=".58" stop-color="#0891b2"/><stop offset=".82" stop-color="#2dd4bf"/>'
      + '<stop offset="1" stop-color="#155e75"/></linearGradient>';
    Lamps.forEach(o => {
      s += '<radialGradient id="' + p + 'halo' + o.k + '">'
        + '<stop offset="0" stop-color="' + o.c + '" stop-opacity=".8"/>'
        + '<stop offset=".4" stop-color="' + o.c + '" stop-opacity=".3"/>'
        + '<stop offset="1" stop-color="' + o.c + '" stop-opacity="0"/></radialGradient>';
      s += '<radialGradient id="' + p + 'glass' + o.k + '" cx=".34" cy=".28" r=".9">'
        + '<stop offset="0" stop-color="' + o.l + '"/>'
        + '<stop offset=".42" stop-color="' + o.c + '"/>'
        + '<stop offset="1" stop-color="' + o.c + '" stop-opacity=".78"/></radialGradient>';
    });
    s += '<radialGradient id="' + p + 'knot" cx=".35" cy=".3" r=".85">'
      + '<stop offset="0" stop-color="#e8fbff"/><stop offset=".5" stop-color="#67e8f9"/><stop offset="1" stop-color="#0e7490"/></radialGradient>';
    s += '</defs>';
    return s;
  }
  const n2 = v => Math.round(v * 100) / 100;
  function pathD(pts){
    let d = 'M' + n2(pts[0].x) + ' ' + n2(pts[0].y);
    for (let i = 1; i < pts.length; i++) d += 'L' + n2(pts[i].x) + ' ' + n2(pts[i].y);
    return d;
  }
  function helix(x0, y0, x1, y1, per, amp, phase, sign){
    const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const nx = sign * uy, ny = -sign * ux;
    const steps = Math.max(30, Math.ceil(len / 2.4));
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const s = len * i / steps;
      const t = phase + s / per * Math.PI * 2;
      const a = amp * (0.84 + 0.16 * Math.sin(s / 190 + phase));
      const off = a * Math.sin(t) + a * 0.17 * Math.sin(2 * t + 0.7);
      pts.push({ x: x0 + ux * s + nx * off, y: y0 + uy * s + ny * off, d: Math.cos(t), s });
    }
    return { pts, len, per, phase };
  }
  function runs(pts, wantFront){
    const out = []; let cur = null;
    for (let i = 0; i < pts.length; i++) {
      const isF = pts[i].d >= 0;
      if (isF === wantFront) {
        if (!cur) { cur = []; if (i > 0) cur.push(pts[i - 1]); }
        cur.push(pts[i]);
      } else if (cur) { cur.push(pts[i]); out.push(cur); cur = null; }
    }
    if (cur && cur.length > 1) out.push(cur);
    return out.filter(r => r.length > 1);
  }
  function wire(seg, w, isFront, p){
    const d = pathD(seg);
    if (isFront) {
      return '<path d="' + d + '" fill="none" stroke="#03181f" stroke-opacity=".55" stroke-width="' + n2(w + 2.2) + '" stroke-linecap="round"/>'
        + '<path d="' + d + '" fill="none" stroke="url(#' + p + 'wire)" stroke-width="' + n2(w) + '" stroke-linecap="round"/>'
        + '<path d="' + d + '" fill="none" stroke="#ecfeff" stroke-opacity=".5" stroke-width="' + n2(w * 0.3) + '" stroke-linecap="round" transform="translate(-0.5,-0.95)"/>';
    }
    return '<path d="' + d + '" fill="none" stroke="url(#' + p + 'wire)" stroke-width="' + n2(w * 0.7) + '" stroke-linecap="round"/>';
  }
  function lamp(pt, col, sc, isFront, p, idx){
    const stem = 4.2 * sc, r = 3.5 * sc, halo = 11.5 * sc;
    const bx = pt.x, by = pt.y + stem + r * 0.95;
    const dl = ((idx * 0.41) % 3.6).toFixed(2), dur = (2.7 + (idx % 5) * 0.44).toFixed(2);
    let s = '<g' + (isFront ? ' style="--dl:' + dl + 's;--dur:' + dur + 's"' : '') + '>';
    s += '<path d="M' + n2(pt.x) + ' ' + n2(pt.y) + 'L' + n2(bx) + ' ' + n2(by - r * 0.75) + '" stroke="#0b3a4a" stroke-width="' + n2(1.15 * sc) + '" fill="none" stroke-linecap="round"/>';
    if (isFront) s += '<circle class="gl-halo" cx="' + n2(bx) + '" cy="' + n2(by) + '" r="' + n2(halo) + '" fill="url(#' + p + 'halo' + col.k + ')"/>';
    s += '<ellipse' + (isFront ? ' class="gl-core"' : '') + ' cx="' + n2(bx) + '" cy="' + n2(by) + '" rx="' + n2(r) + '" ry="' + n2(r * 1.3) + '" fill="url(#' + p + 'glass' + col.k + ')"/>';
    if (isFront) s += '<circle cx="' + n2(bx - r * .33) + '" cy="' + n2(by - r * .45) + '" r="' + n2(r * .3) + '" fill="#fff" fill-opacity=".85"/>';
    return s + '</g>';
  }
  function coil(h, cfg, p, sideClass){
    let f = '', b = '';
    runs(h.pts, true).forEach(seg => { f += wire(seg, cfg.w, true, p); });
    runs(h.pts, false).forEach(seg => { b += wire(seg, cfg.w, false, p); });
    const turns = Math.ceil(h.len / h.per * 2) + 2;
    for (let k = 0; k < turns; k++) {
      const s = (k * Math.PI - h.phase) * h.per / (2 * Math.PI);
      if (s < 8 || s > h.len - 8) continue;
      const idx = Math.min(h.pts.length - 1, Math.max(0, Math.round(s / h.len * (h.pts.length - 1))));
      const pt = h.pts[idx];
      const col = Lamps[lampSeq % Lamps.length];
      const isF = pt.d >= 0;
      const html = lamp(pt, col, isF ? cfg.bs : cfg.bs * 0.7, isF, p, lampSeq);
      lampSeq++;
      if (isF) f += html; else b += html;
    }
    if (sideClass) { f = '<g class="gl-side">' + f + '</g>'; b = '<g class="gl-side">' + b + '</g>'; }
    return { f, b };
  }
  function knot(x, y, p, sc){
    return '<g><circle class="gl-halo" style="--dl:.2s;--dur:3.4s" cx="' + n2(x) + '" cy="' + n2(y + 5 * sc) + '" r="' + n2(13 * sc) + '" fill="url(#' + p + 'halog)"/>'
      + '<circle cx="' + n2(x) + '" cy="' + n2(y) + '" r="' + n2(4.2 * sc) + '" fill="url(#' + p + 'knot)"/>'
      + '<circle cx="' + n2(x - 1.3 * sc) + '" cy="' + n2(y - 1.4 * sc) + '" r="' + n2(1.3 * sc) + '" fill="#fff" fill-opacity=".8"/></g>';
  }
  function clearGarland(){ front.innerHTML = ''; back.innerHTML = ''; }
  function buildGarland(){
    const app = $('app'), mw = $('msgWrap');
    if (!app || !mw) return;
    const W = Math.max(1, innerWidth), H = Math.max(1, innerHeight);
    const r = app.getBoundingClientRect(), m = mw.getBoundingClientRect();
    if (r.width < 40 || m.height < 40) { clearGarland(); return; }
    const mobile = W <= 768;
    [front, back].forEach(s => {
      s.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
      s.setAttribute('width', W); s.setAttribute('height', H);
    });
    const axisY = m.top;
    const L = r.left, R = r.right;
    const topCfg  = { w: mobile ? 1.9 : 2.9, bs: mobile ? 0.72 : 1, per: mobile ? 54 : 84, amp: mobile ? 7 : 12 };
    const sideCfg = { w: mobile ? 1.15 : 2.3, bs: mobile ? 0.5 : 0.86, per: mobile ? 48 : 72, amp: mobile ? 3.6 : 9 };
    const inset = mobile ? 4.5 : 4;
    lampSeq = 0;

    const top = helix(L - 10, axisY, R + 10, axisY, topCfg.per, topCfg.amp, 0, -1);
    const parts = [coil(top, topCfg, 'F', false)];
    const partsB = [coil(top, topCfg, 'B', false)];

    const sTop = axisY - 6, sBot = m.bottom - 6;
    let sideF = '', sideB = '', sideFB = '', sideBB = '';
    if (sBot - sTop > 90) {
      const lh = helix(L + inset, sTop, L + inset, sBot, sideCfg.per, sideCfg.amp, 0.55, -1);
      const rh = helix(R - inset, sTop, R - inset, sBot, sideCfg.per, sideCfg.amp, 2.15, 1);
      const lc = coil(lh, sideCfg, 'F', true), rc = coil(rh, sideCfg, 'F', true);
      sideF = lc.f + rc.f; sideB = lc.b + rc.b;
      const lcB = coil(lh, sideCfg, 'B', true), rcB = coil(rh, sideCfg, 'B', true);
      sideFB = lcB.f + rcB.f; sideBB = lcB.b + rcB.b;
    }
    const knots = knot(L + inset, axisY, 'F', mobile ? .7 : 1) + knot(R - inset, axisY, 'F', mobile ? .7 : 1);

    front.innerHTML = defs(W, H, 'F')
      + '<g class="gl-ghost">' + parts[0].b + sideB + '</g>'
      + parts[0].f + sideF + sideFB + knots;
    back.innerHTML = defs(W, H, 'B') + partsB[0].b + sideBB;
  }
  function scheduleGarland(){
    if (glRaf) return;
    glRaf = requestAnimationFrame(() => { glRaf = 0; if (state.me.holiday !== 'off') buildGarland(); });
  }
  function observeLayout(){
    if (!window.ResizeObserver) return;
    if (glRO) glRO.disconnect();
    glRO = new ResizeObserver(scheduleGarland);
    const a = $('app'), m = $('msgWrap');
    if (a) glRO.observe(a);
    if (m) glRO.observe(m);
  }

  function apply(mode){
    const h = HOLIDAYS[mode] || HOLIDAYS.off;
    document.body.classList.toggle('holiday-on', !!(h.snow || h.garland));
    if (h.garland) { scheduleGarland(); observeLayout(); }
    else { clearGarland(); if (glRO) { glRO.disconnect(); glRO = null; } }
    if (h.snow && !document.hidden) startSnow(); else stopSnow();
  }

  let rzT = null;
  window.addEventListener('resize', () => {
    clearTimeout(rzT);
    rzT = setTimeout(() => { if (snowOn) resizeSnow(); scheduleGarland(); }, 180);
  });
  window.addEventListener('orientationchange', () => setTimeout(() => { if (snowOn) resizeSnow(); scheduleGarland(); }, 320));
  document.addEventListener('visibilitychange', () => {
    document.body.classList.toggle('gl-paused', document.hidden);
    const h = HOLIDAYS[state.me.holiday || 'newyear'] || HOLIDAYS.off;
    if (document.hidden) stopSnow();
    else { if (h.snow) startSnow(); scheduleGarland(); }
  });
  bus.on('holiday:changed', m => apply(m || 'off'));
  bus.on('layout:changed', scheduleGarland);
  bus.on('people:changed', scheduleGarland);
  bus.on('room:changed', scheduleGarland);
  document.addEventListener('DOMContentLoaded', () => {
    apply(state.me.holiday || 'newyear');
    setTimeout(scheduleGarland, 260);
    setTimeout(scheduleGarland, 900);
  });
  App.register('holiday', { apply, HOLIDAYS, rebuildGarland: scheduleGarland });
})();

/* ══════════ БЛОК 9: NotifyModule ══════════ */
(function NotifyModule(){
  const { bus, state, $, t } = App;
  let lastMsgAt = 0, askedOnce = false;
  const rasterCache = new Map();
  const supported = () => typeof window.Notification !== 'undefined';
  const permission = () => supported() ? Notification.permission : 'unsupported';
  const isPhone = () => window.matchMedia('(max-width:768px)').matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  function hidden(){ return document.hidden || (typeof document.hasFocus === 'function' && !document.hasFocus()); }
  function enabled(){ return supported() && isPhone() && state.notify && Notification.permission === 'granted'; }
  function rasterAvatar(url){
    return new Promise(res => {
      if (!url) return res(null);
      if (rasterCache.has(url)) return res(rasterCache.get(url));
      if (/^data:image\/(png|webp|jpeg)/.test(url)) { rasterCache.set(url, url); return res(url); }
      try {
        const img = new Image();
        img.onload = () => {
          try {
            const S = 192, c = document.createElement('canvas'); c.width = c.height = S;
            c.getContext('2d').drawImage(img, 0, 0, S, S);
            const out = c.toDataURL('image/png');
            rasterCache.set(url, out); res(out);
          } catch(e){ res(null); }
        };
        img.onerror = () => res(null);
        img.src = url;
      } catch(e){ res(null); }
    });
  }
  async function requestPermission(fromUser){
    if (!supported()) { App.toast('⚠ ' + t('notifyUnsupported')); return 'unsupported'; }
    if (Notification.permission === 'granted') return 'granted';
    if (Notification.permission === 'denied') { if (fromUser) App.toast('⚠ ' + t('notifyBlocked'), 4200); return 'denied'; }
    try {
      const p = await Notification.requestPermission();
      if (p === 'granted' && fromUser) App.toast('🔔 ' + t('notifyGranted'));
      return p;
    } catch(e){ return 'default'; }
  }
  async function toggleNotify(){
    if (!supported()) { App.toast('⚠ ' + t('notifyUnsupported')); refreshUI(); return; }
    if (!state.notify) { const p = await requestPermission(true); state.notify = p === 'granted'; }
    else state.notify = false;
    await App.sset('notify', state.notify);
    refreshUI();
    App.toast(state.notify ? '🔔 ' + t('notifyOn') : '🔕 ' + t('notifyOff'));
  }
  function refreshUI(){
    const sw = $('ntSwitch'), hint = $('ntHint');
    if (sw) sw.classList.toggle('on', !!state.notify && permission() === 'granted');
    if (hint) hint.textContent = !supported() ? t('notifyUnsupported') : permission() === 'denied' ? t('notifyBlocked') : t('notifyHint');
  }
  async function show(opts){
    if (!enabled() || !hidden()) return;
    const badge = App.getAppIconDataUrl(192);
    const avatar = await rasterAvatar(opts.avatar);
    try {
      const notif = new Notification(opts.title, {
        body: opts.body || '', tag: opts.tag || 'pht',
        icon: avatar || badge, badge,
        renotify: true, silent: false, requireInteraction: !!opts.sticky
      });
      notif.onclick = () => { try { window.focus(); } catch(e){} try { notif.close(); } catch(e){} };
      setTimeout(() => { try { notif.close(); } catch(e){} }, opts.sticky ? 25000 : 9000);
    } catch(e){
      try {
        if (navigator.serviceWorker && navigator.serviceWorker.ready) {
          const reg = await navigator.serviceWorker.ready;
          reg.showNotification(opts.title, { body: opts.body || '', icon: avatar || badge, badge, tag: opts.tag || 'pht' });
        }
      } catch(_){}
    }
  }
  bus.on('notify:msg', d => {
    if (!d || d.from === state.me.id) return;
    const now = Date.now();
    if (now - lastMsgAt < 1200) return;
    lastMsgAt = now;
    bus.emit('sound:fx', 'msg');
    show({ title: (d.name || t('brand')) + ' • ' + t('brand'), body: String(d.text || '').slice(0, 180), tag: 'pht-msg', avatar: d.avatar });
  });
  bus.on('notify:call', d => {
    if (!d) return;
    show({ title: '📞 ' + t('notifyCallTitle') + ' • ' + t('brand'),
      body: (d.name || '') + ' ' + t('notifyCallBody'), tag: 'pht-call', avatar: d.avatar, sticky: true });
  });
  document.addEventListener('DOMContentLoaded', async () => {
    state.notify = !!(await App.sget('notify'));
    if (state.notify && permission() !== 'granted') state.notify = false;
    refreshUI();
    const first = async () => {
      if (askedOnce) return;
      askedOnce = true;
      if (!isPhone() || !supported() || Notification.permission !== 'default') return;
      if (await App.sget('notify_asked')) return;
      App.sset('notify_asked', 1);
      const p = await requestPermission(false);
      if (p === 'granted') { state.notify = true; await App.sset('notify', true); App.toast('🔔 ' + t('notifyOn')); }
      refreshUI();
    };
    window.addEventListener('pointerdown', first, { once: true, passive: true });
    window.addEventListener('keydown', first, { once: true });
  });
  bus.on('lang:changed', refreshUI);
  App.register('notify', { toggleNotify, refreshUI, requestPermission });
})();

/* ══════════ БЛОК 10: PeoplePanelModule ══════════ */
(function PeoplePanelModule(){
  const { bus, state, $, t } = App;
  function render(){
    const list = [...state.peers.values()];
    const av = App.get('avatar');
    const rows = list.length ? list : [{ id: state.me.id, name: state.me.name, device: state.me.device, inCall: state.inCall }];
    $('ppCount').textContent = String(Math.max(1, rows.length));
    const inCall = rows.filter(p => p.inCall).length;
    $('ppSub').textContent = inCall > 0 ? ('🎙 ' + inCall + ' ' + t('peopleInCall')) : t('peopleFree');
    const box = $('ppList'); box.innerHTML = '';
    rows.forEach(p => {
      const row = document.createElement('div'); row.className = 'pp-row';
      const im = document.createElement('img');
      im.src = av ? (p.id === state.me.id ? av.current() : av.forPeer(p.id)) : '';
      im.alt = '';
      const nm = document.createElement('span'); nm.className = 'pp-n'; nm.textContent = p.name;
      row.append(im, nm);
      const dev = document.createElement('span'); dev.className = 'dev-ico'; dev.textContent = p.device === 'mobile' ? '📱' : '💻'; row.appendChild(dev);
      if (p.id === state.me.id) { const b = document.createElement('span'); b.className = 'you-badge'; b.textContent = t('you'); row.appendChild(b); }
      else {
        const call = document.createElement('button'); call.className = 'pp-call'; call.textContent = '📞';
        call.title = t('inviteOne'); call.onclick = () => App.act('invitePeer', p.id);
        row.appendChild(call);
      }
      const s = document.createElement('span'); s.className = 'pp-s' + (p.inCall ? ' busy' : '');
      s.title = p.inCall ? t('peopleInCall') : t('peopleFree');
      row.appendChild(s);
      box.appendChild(row);
    });
  }
  function applyClass(){ document.body.classList.toggle('people-on', !!state.peoplePanel); }
  async function toggle(){
    state.peoplePanel = !state.peoplePanel;
    applyClass();
    const sw = $('ppSwitch'); if (sw) sw.classList.toggle('on', state.peoplePanel);
    await App.sset('people_panel', state.peoplePanel);
    render();
    bus.emit('people:changed');
    App.toast(state.peoplePanel ? '👥 ' + t('peopleOn') : '🧹 ' + t('peopleOff'));
  }
  bus.on('peers:changed', render);
  bus.on('lang:changed', render);
  bus.on('profile:changed', render);
  document.addEventListener('DOMContentLoaded', async () => {
    state.peoplePanel = !!(await App.sget('people_panel'));
    applyClass();
    const sw = $('ppSwitch'); if (sw) sw.classList.toggle('on', state.peoplePanel);
    render();
    bus.emit('people:changed');
  });
  App.register('people', { togglePeoplePanel: toggle, renderPeople: render });
})();
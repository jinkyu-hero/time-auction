// 화면·컨트롤러. 규칙은 engine.js(window.TA), 통신은 net.js(Firebase).
import { initNet, hostRoom, joinRoom } from './net.js';

const TA = window.TA;
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (ds) => { ds = Math.max(0, Math.floor(ds)); const m = Math.floor(ds / 600), s = Math.floor(ds / 10) % 60; return `${m}:${String(s).padStart(2, '0')}.${ds % 10}`; };
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
const rid = (n, abc = 'abcdefghjkmnpqrstuvwxyz23456789') => Array.from({ length: n }, () => abc[Math.floor(Math.random() * abc.length)]).join('');
const now = () => performance.now();
const show = (id) => ['home', 'lobby', 'game', 'over'].forEach((x) => ($(x).hidden = x !== id));
const LV = { easy: '쉬움', normal: '보통', hard: '어려움' };

// ---------- 연결 ----------
let net = null, netReady = false;
const netP = initNet().then((n) => { net = n; netReady = true; netNote(); return n; });
function netNote() {
  $('netNote').textContent = !netReady ? '온라인 연결 확인 중…' : net ? '방장에게 받은 4자리 코드를 입력하세요.' : '온라인 연결을 쓸 수 없어요(Firebase 설정 확인). 방을 만들어 컴퓨터와 연습할 수 있습니다.';
  $('bJoin').disabled = netReady && !net;
}

const app = { mode: null, code: '', pid: '', name: '', conn: null, host: null, meta: null, g: null, input: { hold: false, rep: null }, players: {}, lastSeen: {}, hostOnline: false, seenHost: false, hostLostAt: 0 };

function myName() { const n = $('myName').value.trim().slice(0, 10) || '플레이어'; store.set('ta-name', n); return n; }
$('myName').value = store.get('ta-name') || '';

async function closeConn(removeRoom) {
  const c = app.conn; app.conn = null;
  if (c) await c.close(removeRoom);
}
function sendInput(patch) {
  Object.assign(app.input, patch);
  if (app.mode === 'guest' && app.conn) app.conn.send({ name: app.name, hold: !!app.input.hold, rep: app.input.rep || null });
}

// ---------- 방장 ----------
function cfgFromForm() {
  const n = +$('sN').value || 4;
  const T = Math.max(5, Math.min(3600, (+$('sMin').value || 0) * 60 + (+$('sSec').value || 0)));
  return { N: n, T, R: Math.max(1, Math.min(30, Math.round(+$('sR').value || 7))), ready: Math.max(2, Math.min(15, Math.round(+$('sReady').value || 5))), lv: $('sLv').value };
}
function cfgToForm(c) { $('sN').value = c.N; $('sR').value = c.R; $('sMin').value = Math.floor(c.T / 60); $('sSec').value = c.T % 60; $('sReady').value = c.ready; $('sLv').value = c.lv; }
$('sN').innerHTML = [2, 3, 4, 5, 6, 7, 8].map((n) => `<option value="${n}"${n === 4 ? ' selected' : ''}>${n}명</option>`).join('');

async function createRoom(resume) {
  await closeConn(false);
  app.mode = 'host'; app.name = myName();
  await netP;
  if (resume) {
    app.code = resume.code; app.name = resume.name; app.meta = resume.meta;
    app.host = resume.s ? new TA.Host(resume.s, Date.now(), resume.ai) : null;
  } else {
    app.code = rid(4);
    app.meta = { gid: rid(8), cfg: store.get('ta-cfg') || { N: 4, T: 180, R: 7, ready: 5, lv: 'normal' }, seatPids: [], lobby: [] };
    app.host = null;
  }
  app.pid = net ? net.uid : (resume && resume.pid) || rid(10);
  cfgToForm(app.meta.cfg);
  app.input = { hold: false, rep: null }; app.players = {};
  app.lastSeen = {}; (app.meta.seatPids || []).forEach((p) => { if (p) app.lastSeen[p] = Date.now() + 6000; });
  show('lobby'); $('lCode').textContent = app.code.toUpperCase();
  $('lNet').textContent = '연결 중…';
  if (net) {
    for (let i = 0; i < 5 && !app.conn; i++) {
      app.conn = await hostRoom(app.code, (p) => { app.players = p; });
      if (!app.conn) { if (resume) break; app.code = rid(4); }
    }
    $('lCode').textContent = app.code.toUpperCase();
  }
  $('lNet').textContent = app.conn ? '친구에게 이 코드를 알려 주세요. 같은 주소로 들어와 "방 참가"를 누르면 됩니다.' : '온라인 연결을 쓸 수 없어 컴퓨터와만 플레이합니다.';
  hostLoopStart();
}
let hostTimer = null, lastPub = '', lastSave = 0;
function hostLoopStart() { clearInterval(hostTimer); lastPub = ''; hostTimer = setInterval(hostLoop, 50); hostLoop(); }
function peerInputs() {
  const out = {};
  for (const pid in app.players) {
    const pr = app.players[pid] || {};
    if (pid === app.pid) continue;
    out[pid] = { name: String(pr.name || '플레이어').slice(0, 10), hold: pr.hold === true, rep: pr.rep && typeof pr.rep === 'object' ? pr.rep : null };
  }
  out[app.pid] = { name: app.name, hold: !!app.input.hold, rep: app.input.rep };
  return out;
}
function hostLoop() {
  const t = Date.now(), m = app.meta, inp = peerInputs();
  for (const pid in inp) app.lastSeen[pid] = t;
  if (!app.host) {
    m.cfg = cfgFromForm();
    const keep = m.lobby.filter((x) => inp[x.pid]);
    for (const pid in inp) if (!keep.find((x) => x.pid === pid)) keep.push({ pid, name: inp[pid].name });
    keep.forEach((x) => { x.name = inp[x.pid].name; });
    keep.sort((a, b) => (a.pid === app.pid ? -1 : b.pid === app.pid ? 1 : 0));
    m.lobby = keep;
  } else {
    const h = app.host, s0 = h.s;
    m.seatPids.forEach((pid, i) => {
      if (!pid) return;
      const x = inp[pid], gone = !x && t - (app.lastSeen[pid] || 0) > 4000;
      if (gone !== h.s.absent[i]) h.apply({ type: 'absent', seat: i, on: gone, t });
      if (!x) return;
      if (x.hold !== h.s.holds[i] && !h.s.absent[i]) h.apply({ type: 'hold', seat: i, on: x.hold, t });
      const r = x.rep;
      if (r && r.g === m.gid && r.r === h.s.round && h.s.reports[i] === null) h.apply({ type: 'report', seat: i, r: r.r, v: +r.v, t });
    });
    h.tick(t);
    if (h.s !== s0 || t - lastSave > 2000) { lastSave = t; store.set('ta-host', { code: app.code, pid: app.pid, name: app.name, meta: m, s: h.s, ai: h.ai, at: t }); }
  }
  publish(t);
}
function buildG() {
  const m = app.meta;
  const base = { id: m.gid, code: app.code, cfg: m.cfg };
  if (!app.host) return Object.assign(base, { phase: 'lobby', lobby: m.lobby.slice(0, 12) });
  const s = app.host.s;
  return Object.assign(base, {
    phase: s.phase, round: s.round,
    seats: s.seats.map((x, i) => ({ n: x.name, k: x.kind, pid: m.seatPids[i] || null })),
    scores: s.scores, wins: s.history.map((h) => h.winners),
    wait: s.phase === 'ready' ? s.seats.map((_, i) => i).filter((i) => !s.holds[i] && !s.absent[i]) : [],
    final: s.over ? { rem: s.remaining, reason: s.endReason } : null,
    _cdEnd: s.phase === 'countdown' ? s.cdEnd : 0,
  });
}
function publish(t) {
  const g = buildG(), cdEnd = g._cdEnd; delete g._cdEnd;
  const sig = JSON.stringify(g);
  if (sig === lastPub) return;
  lastPub = sig;
  g.cd = cdEnd ? Math.max(0, cdEnd - t) : 0;
  if (app.conn) app.conn.publish(g);
  onG(g);
}
function startGame() {
  const m = app.meta, cfg = cfgFromForm(); m.cfg = cfg; store.set('ta-cfg', cfg);
  const seats = [], pids = [];
  m.lobby.slice(0, cfg.N).forEach((x) => { seats.push({ name: x.name, kind: 'h' }); pids.push(x.pid); });
  let c = 1;
  while (seats.length < cfg.N) { seats.push({ name: '컴퓨터 ' + c++, kind: 'c', level: cfg.lv }); pids.push(null); }
  m.seatPids = pids; m.gid = rid(8);
  app.host = new TA.Host(TA.setup({ T: cfg.T, R: cfg.R, ready: cfg.ready }, seats), Date.now());
  app.host.start(Date.now());
  app.lastSeen = {};
}

// ---------- 참가자 ----------
let guestTimer = null;
async function joinGame(code) {
  code = code.trim().toLowerCase();
  if (!/^[a-z0-9]{4}$/.test(code)) { $('netNote').textContent = '4자리 코드를 확인해 주세요.'; return; }
  await netP;
  if (!net) { netNote(); return; }
  await closeConn(false); clearInterval(hostTimer); app.host = null;
  app.mode = 'guest'; app.code = code; app.name = myName(); app.pid = net.uid;
  store.set('ta-guest', { code, at: Date.now() });
  app.g = null; app.seenHost = false; app.hostOnline = false; app.hostLostAt = Date.now(); app._lastGj = '';
  app.conn = joinRoom(code, onHost);
  app.input = { hold: false, rep: store.get('ta-rep-' + code) || null };
  sendInput({});
  show('lobby'); $('lCode').textContent = code.toUpperCase(); $('lNet').textContent = '방장을 찾는 중…';
  $('lSettings').hidden = true; $('bStart').hidden = true; $('lWait').hidden = false; $('lPlayers').innerHTML = '';
  clearInterval(guestTimer); guestTimer = setInterval(guestWatch, 500);
}
function onHost(h) {
  const online = !!(h && h.online && typeof h.gj === 'string');
  if (online !== app.hostOnline) { app.hostOnline = online; if (!online) app.hostLostAt = Date.now(); }
  if (!online) return;
  app.seenHost = true; $('veil').hidden = true;
  if (h.gj !== app._lastGj) {
    app._lastGj = h.gj;
    try { onG(JSON.parse(h.gj)); } catch {}
  }
}
function guestWatch() {
  if (app.mode !== 'guest') return;
  const lost = !app.hostOnline && Date.now() - app.hostLostAt > 3000;
  $('veil').hidden = !lost;
  $('vTitle').textContent = app.seenHost ? '방장과 연결이 끊겼어요' : '방을 찾지 못했어요';
  $('vMsg').textContent = app.seenHost ? '다시 연결되기를 기다리는 중…' : '코드가 맞는지, 방장이 화면을 열어 두었는지 확인해 주세요.';
}

// ---------- 공통: 내 상태 ----------
const me = { gid: '', rem: 0, reps: {}, pressing: false, bidding: false, t0: 0, abstained: false, key: '', cdAt: 0, seat: -1, T: 0 };
function loadMe(g) {
  me.gid = g.id; me.T = g.cfg.T * 10;
  const st = store.get('ta-me-' + g.id);
  me.rem = st ? st.rem : me.T; me.reps = st ? st.reps : {};
  me.bidding = false; me.abstained = false; me.key = '';
}
function saveMe() { store.set('ta-me-' + me.gid, { rem: me.rem, reps: me.reps }); }
const phaseOf = () => (app.g ? app.g.phase : '');
function holdFlag() {
  const p = phaseOf(), r = app.g && app.g.round;
  if (me.seat < 0) return false;
  if (p === 'ready') return me.pressing;
  if (p === 'countdown') return me.pressing && !me.abstained && me.reps[r] === undefined;
  if (p === 'bid') return me.bidding;
  return false;
}
function syncHold() { const h = holdFlag(); if (h !== app.input.hold) sendInput({ hold: h }); }
function report(r, v) {
  me.reps[r] = v; saveMe();
  const rep = { g: me.gid, r, v };
  if (app.mode === 'guest') store.set('ta-rep-' + app.code, rep);
  sendInput({ rep, hold: false });
}
function finishBid() {
  if (!me.bidding) return;
  const ds = Math.min(Math.floor((now() - me.t0) / 100), me.rem);
  me.bidding = false; me.rem -= ds;
  report(app.g.round, ds);
  try { navigator.vibrate && navigator.vibrate(60); } catch {}
}
function onG(g) {
  if (!g || typeof g !== 'object' || typeof g.id !== 'string' || !g.cfg) return;
  app.g = g;
  if (g.phase === 'lobby') { me.gid = ''; renderLobby(g); syncHold(); return; }
  if (g.id !== me.gid) loadMe(g);
  me.seat = Array.isArray(g.seats) ? g.seats.findIndex((x) => x.pid === app.pid) : -1;
  const key = g.round + '-' + g.phase;
  if (key !== me.key) {
    me.key = key;
    if (g.phase === 'ready') { me.abstained = false; me.bidding = false; }
    if (g.phase === 'countdown') me.cdAt = now() + (+g.cd || 0);
    if (g.phase === 'bid' && me.seat >= 0 && me.reps[g.round] === undefined) {
      if (me.pressing && !me.abstained && me.rem > 0) { me.bidding = true; me.t0 = now(); }
      else { me.abstained = true; report(g.round, -1); }
    }
    if (g.phase === 'result' || g.phase === 'over') {
      me.bidding = false;
      try { if (g.phase === 'result' && g.wins[g.round - 1].includes(me.seat)) navigator.vibrate && navigator.vibrate([80, 60, 80]); } catch {}
    }
  }
  syncHold();
  render();
}

// ---------- 버튼 입력 ----------
const hb = $('hold');
function press() {
  if (me.pressing) return;
  me.pressing = true; hb.classList.add('down');
  syncHold(); render();
}
function release() {
  if (!me.pressing) return;
  me.pressing = false; hb.classList.remove('down');
  const p = phaseOf(), r = app.g && app.g.round;
  if (p === 'countdown' && me.seat >= 0 && !me.abstained && me.reps[r] === undefined) { me.abstained = true; report(r, -1); }
  if (me.bidding) finishBid();
  syncHold(); render();
}
hb.addEventListener('pointerdown', (e) => { if (e.button > 0) return; e.preventDefault(); try { hb.setPointerCapture(e.pointerId); } catch {} press(); });
['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => hb.addEventListener(ev, release));
hb.addEventListener('contextmenu', (e) => e.preventDefault());
hb.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
document.addEventListener('keydown', (e) => { if (e.code === 'Space' && !e.repeat && !$('game').hidden) { e.preventDefault(); press(); } });
document.addEventListener('keyup', (e) => { if (e.code === 'Space' && !$('game').hidden) { e.preventDefault(); release(); } });
window.addEventListener('blur', release);
document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });

// ---------- 그리기 ----------
function renderLobby(g) {
  show('lobby');
  const host = app.mode === 'host';
  $('lCode').textContent = g.code.toUpperCase();
  $('lSettings').hidden = !host; $('bStart').hidden = !host; $('lWait').hidden = host; $('lSummary').hidden = host;
  const c = g.cfg, list = Array.isArray(g.lobby) ? g.lobby : [];
  $('lSummary').textContent = `${c.N}명 · 시간 ${fmt(c.T * 10).replace(/\.0$/, '')} · ${c.R}라운드 · 준비 ${c.ready}초 · 컴퓨터 ${LV[c.lv] || ''}`;
  $('lPlayers').innerHTML = list.map((x, i) => `<li><span>${esc(x.name)}${x.pid === app.pid ? ' <span class="tag">(나)</span>' : ''}</span><span class="tag">${i === 0 ? '방장' : i < c.N ? '참가' : '관전 (자리 없음)'}</span></li>`).join('')
    + Array.from({ length: Math.max(0, c.N - list.length) }, () => '<li><span class="muted">빈자리</span><span class="tag">컴퓨터가 채움</span></li>').join('');
  const empty = Math.max(0, c.N - list.length);
  $('bStart').textContent = empty ? `시작 (빈자리 ${empty}개는 컴퓨터)` : '시작';
  if (!host) $('lNet').textContent = '방에 들어왔어요.';
}
function render() {
  const g = app.g; if (!g || g.phase === 'lobby') return;
  if (g.phase === 'over') return renderOver(g);
  show('game');
  const p = g.phase, r = g.round, spect = me.seat < 0;
  $('gRound').textContent = `라운드 ${r} / ${g.cfg.R}`;
  $('gCode').textContent = '방 ' + g.code.toUpperCase();
  $('gChips').innerHTML = g.seats.map((x, i) => `<span class="chip${i === me.seat ? ' me' : ''}">${p === 'ready' ? `<i class="dot${g.wait.includes(i) ? '' : ' on'}"></i>` : ''}${esc(x.n)}${x.k === 'c' ? ' <span class="tag">컴</span>' : ''}<b>${+g.scores[i] || 0}</b></span>`).join('');
  $('gHist').innerHTML = histHtml(g);
  const rep = me.reps[r];
  let big = '', sm = '', st = '', dis = spect;
  if (spect) { big = '관전'; st = '자리가 없어 관전 중입니다.'; }
  else if (p === 'ready') {
    big = me.pressing ? '누르는 중' : '누르세요';
    sm = me.rem <= 0 ? '시간 소진' : '';
    const waitN = g.wait.filter((i) => i !== me.seat).map((i) => esc(g.seats[i].n));
    st = me.rem <= 0 ? '시간을 다 썼어요. 들키지 않게 버튼은 함께 눌러 주세요.' : (me.pressing ? (waitN.length ? `기다리는 중: ${waitN.join(', ')}` : '곧 시작합니다') : '모두 버튼을 누르면 카운트다운이 시작됩니다.');
  } else if (p === 'countdown') {
    if (me.abstained || rep !== undefined) { big = '불참'; st = '이번 라운드는 시간을 쓰지 않고 쉽니다.'; dis = true; }
    else { big = '<span id="cdNum"></span>'; sm = '손 떼면 불참'; st = me.pressing ? '그대로 누르고 있으면 경매에 참여합니다.' : '다시 누르세요!'; }
  } else if (p === 'bid') {
    if (me.bidding) { big = '<span id="elNum">0.0</span>'; sm = '버티는 중'; st = '<span class="disp">경매 중</span>손을 떼면 포기, 쓴 시간은 돌아오지 않습니다.'; }
    else { dis = true; big = rep >= 0 ? '포기' : '불참'; sm = rep >= 0 ? `${(rep / 10).toFixed(1)}초 투입` : ''; st = me.rem <= 0 && rep < 0 ? '시간이 없어 이번 라운드는 참여할 수 없어요.' : '다른 사람을 기다리는 중…'; }
  } else if (p === 'result') {
    dis = true;
    const w = g.wins[r - 1] || [];
    big = w.includes(me.seat) ? '낙찰!' : '종료';
    sm = rep >= 0 ? `${(rep / 10).toFixed(1)}초 투입` : '';
    st = `<span class="disp">${w.length ? w.map((j) => esc(g.seats[j].n)).join(', ') + ' 낙찰' : '낙찰자 없음'}</span>${w.length > 1 ? '동시에 손을 떼어 모두 1점' : '잠시 후 다음 라운드'}`;
  }
  $('hBig').innerHTML = big; $('hSm').textContent = sm; $('gStatus').innerHTML = st;
  hb.disabled = dis && !me.pressing;
  frame(true);
}
const histHtml = (g) => g.wins.map((w, i) => `<span>R${i + 1} ${w.length ? w.map((j) => esc(g.seats[j] ? g.seats[j].n : '?')).join('·') : '낙찰 없음'}</span>`).join('');
function frame(once) {
  const g = app.g;
  if (g && g.phase !== 'lobby' && g.phase !== 'over') {
    if (me.bidding && now() - me.t0 >= me.rem * 100) { finishBid(); render(); }
    const el = me.bidding ? Math.floor((now() - me.t0) / 100) : 0;
    $('gMine').textContent = fmt(me.rem - el);
    const ring = $('ring'); let f = me.T ? (me.rem - el) / me.T : 0;
    if (g.phase === 'countdown') {
      const left = Math.max(0, me.cdAt - now());
      f = left / (g.cfg.ready * 1000);
      const n = $('cdNum'); if (n) n.textContent = Math.ceil(left / 1000) || '!';
    }
    ring.style.strokeDashoffset = (590.6 * (1 - Math.max(0, Math.min(1, f)))).toFixed(1);
    ring.style.stroke = g.phase === 'countdown' ? 'var(--wine)' : 'var(--brass)';
    const e = $('elNum'); if (e) e.textContent = (el / 10).toFixed(1);
  }
  if (!once) requestAnimationFrame(() => frame(false));
}
requestAnimationFrame(() => frame(false));

function renderOver(g) {
  show('over');
  const sc = g.scores, rem = (g.final && g.final.rem) || [];
  const { order, rank } = TA.ranking(sc, g.seats.map((_, i) => +rem[i] || 0));
  const champs = order.filter((i) => rank[i] === 1);
  $('oTitle').textContent = champs.map((i) => g.seats[i].n).join(', ') + (champs.length > 1 ? ' 공동 우승' : ' 우승');
  $('oReason').textContent = (g.final && g.final.reason === 'time' ? '모두 시간을 다 써서 끝났습니다.' : `${g.cfg.R}라운드가 모두 끝났습니다.`) + ' 이제 남은 시간이 공개됩니다.' + (order.length > 1 && sc[order[0]] === sc[order[1]] && rank[order[1]] !== 1 ? ' 승점이 같아 남은 시간으로 순위를 가렸습니다.' : '');
  $('oBody').innerHTML = order.map((i) => { return `<tr><td>${rank[i]}${rank[i] === 1 ? ' <span class="crown">★</span>' : ''}</td><td>${esc(g.seats[i].n)}${i === me.seat ? ' <span class="tag">(나)</span>' : ''}</td><td class="n">${sc[i]}</td><td class="n">${fmt(rem[i] || 0)}</td></tr>`; }).join('');
  $('oHist').innerHTML = histHtml(g);
  $('bAgain').hidden = app.mode !== 'host'; $('oWait').hidden = app.mode === 'host';
  if (app.mode === 'host') store.del('ta-host');
}

// ---------- 버튼 연결 ----------
$('bCreate').onclick = () => createRoom(null);
$('bJoin').onclick = () => joinGame($('joinCode').value);
$('joinCode').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinGame($('joinCode').value); });
$('bStart').onclick = () => { if (app.mode === 'host' && !app.host) startGame(); };
$('bAgain').onclick = () => { if (app.mode !== 'host') return; app.host = null; app.meta.gid = rid(8); store.del('ta-host'); };
async function goHome() {
  const wasHost = app.mode === 'host';
  clearInterval(hostTimer); clearInterval(guestTimer);
  if (wasHost) store.del('ta-host');
  if (app.mode === 'guest') store.del('ta-guest');
  app.mode = null; app.host = null; app.g = null; me.gid = ''; lastPub = '';
  $('veil').hidden = true; show('home'); initResume();
  await closeConn(wasHost); // 방장이 나가면 방 데이터 삭제
}
$('bLeave').onclick = goHome; $('bHome').onclick = goHome; $('vHome').onclick = goHome;
function initResume() {
  const h = store.get('ta-host'), gu = store.get('ta-guest'), b = $('bResume');
  b.hidden = true;
  if (h && Date.now() - h.at < 3 * 3600e3 && h.meta) { b.hidden = false; b.textContent = `진행 중이던 방 ${h.code.toUpperCase()} 이어서 진행`; b.onclick = () => createRoom(h); }
  else if (gu && Date.now() - gu.at < 3 * 3600e3) $('joinCode').value = gu.code.toUpperCase();
}
initResume(); netNote();

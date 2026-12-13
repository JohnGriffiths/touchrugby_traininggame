import { createGame, step, snapshot, claim, release, setTarget, newSet, PATTERNS, MOVES, SLOTS, SLOT_NAMES, W, INGOAL } from './sim.js';
import { hostRoom, joinRoom, randomCode } from './net.js';

const $ = id => document.getElementById(id);
const query = new URLSearchParams(location.search);

// ---------- shared UI state ----------
let role = null;              // 'host' | 'client'
let mySlot = -1;
let view = null;              // snapshot currently being drawn
let showHints = true;
let showPistons = true;
let showCall = true;
let myTarget = null;          // where I last tapped (instant feedback)
let lastEvId = 0;
let bannerTimer = 0;

// host only
let game = null, room = null;
const owner = [null, null, null, null, null, null];   // 'local' | peer id | null
const seen = new Map();       // peer id -> last time we heard from it
// client only
let wantSlot = -1;
let link = null, snapPrev = null, snapLast = null, snapAt = 0, snapGap = 66;

const nameInput = $('name');
nameInput.value = localStorage.getItem('tdt-name') || '';
const myName = () => nameInput.value.trim().slice(0, 10);

// ---------- home screen ----------
if (query.get('room')) {
  $('code').value = query.get('room').toUpperCase().slice(0, 4);
  $('hostBtn').hidden = true; $('orLine').hidden = true;
}
$('hostBtn').onclick = () => startHost();
$('joinBtn').onclick = () => {
  const code = $('code').value.trim().toUpperCase();
  if (code.length !== 4) { $('homeMsg').textContent = 'Enter the 4-letter game code.'; return; }
  startClient(code);
};

function enterGame() {
  localStorage.setItem('tdt-name', myName());
  $('home').hidden = true; $('game').hidden = false;
  resize();
  if (navigator.wakeLock) navigator.wakeLock.request('screen').catch(() => {});
  requestAnimationFrame(frame);
}

// ---------- host ----------
function startHost() {
  role = 'host';
  game = createGame();
  game.paused = true;
  game.speed = 0.75;
  const saved = sessionStorage.getItem('tdt-room');
  room = hostRoom(saved || randomCode(), {
    onOpen(code) {
      sessionStorage.setItem('tdt-room', code);
      const url = location.origin + location.pathname + '?room=' + code;
      $('roomCode').textContent = code;
      $('joinLink').textContent = url; $('joinLink').href = url;
      joinUrl = url;
      $('roomCode2').textContent = code;
      $('siteUrl').textContent = (location.host + location.pathname).replace(/\/$/, '');
      const qr = qrcode(0, 'M'); qr.addData(url); qr.make();
      $('qr').innerHTML = qr.createSvgTag({ cellSize: 6, margin: 0, scalable: true });
    },
    onJoin() {},
    onLeave(id) { seen.delete(id); owner.forEach((o, i) => { if (o === id) { owner[i] = null; release(game, i); } }); },
    onMessage(id, m) {
      if (!m || typeof m !== 'object') return;
      seen.set(id, performance.now());
      if (m.t === 'claim') hostClaim(id, m.slot | 0, String(m.name || '').slice(0, 10));
      else if (m.t === 'release') hostRelease(id);
      else if (m.t === 'go') setTarget(game, owner.indexOf(id), +m.x, +m.y);
    },
    onError(text) { $('netMsg').textContent = text; },
  });
  $('roomCode').textContent = '…';
  setInterval(() => room.broadcast(snapshot(game)), 66);
  // a phone that goes quiet (locked, closed, out of range) hands its player back to the AI
  setInterval(() => {
    const now = performance.now();
    owner.forEach((o, i) => { if (o && o !== 'local' && now - (seen.get(o) || 0) > 7000) hostRelease(o); });
  }, 1000);
  enterGame();
  openPanel();
}

function hostRelease(id) {
  const cur = owner.indexOf(id);
  if (cur >= 0) { owner[cur] = null; release(game, cur); }
  if (id === 'local') mySlot = -1; else room.sendTo(id, { t: 'you', slot: -1 });
}
function hostClaim(id, slot, name) {
  if (slot < 0 || slot > 5) return;
  if (owner[slot] && owner[slot] !== id) { room.sendTo(id, { t: 'full' }); return; }   // taken
  hostRelease(id);
  owner[slot] = id; claim(game, slot, name);
  if (id === 'local') mySlot = slot; else room.sendTo(id, { t: 'you', slot });
}

// ---------- client ----------
function startClient(code) {
  $('homeMsg').textContent = 'Connecting…';
  $('joinBtn').disabled = true;
  link = joinRoom(code, {
    onOpen() {
      role = 'client';
      $('roomCode').textContent = code;
      $('inviteBox').hidden = true; $('hostControls').hidden = true;
      enterGame();
      // heartbeat, so the host can hand my player to the AI if I vanish
      setInterval(() => {
        link.send({ t: 'ping' });
        if (mySlot < 0 && wantSlot >= 0 && !document.hidden) link.send({ t: 'claim', slot: wantSlot, name: myName() });
      }, 2000);
    },
    onMessage(m) {
      if (m.t === 's') {
        const now = performance.now();
        if (snapLast) snapGap = Math.min(250, Math.max(30, now - snapAt));
        snapPrev = snapLast; snapLast = m; snapAt = now;
      } else if (m.t === 'you') { mySlot = m.slot; myTarget = null; }
      else if (m.t === 'full') wantSlot = -1;
    },
    onClose(text) {
      $('joinBtn').disabled = false;
      if (role === 'client') { alert(text + ' Reloading.'); location.reload(); }
      else $('homeMsg').textContent = text;
    },
  });
}

const lerp = (a, b, k) => a + (b - a) * k;
function interpolated() {
  if (!snapLast) return null;
  if (!snapPrev || snapPrev.ev[0] !== snapLast.ev[0] && snapLast.ph === 'rollball' && snapLast.tc === 0) return snapLast;
  const k = Math.min(1, (performance.now() - snapAt) / snapGap);
  const mix = (p, q) => p.map((v, i) => [lerp(v[0], q[i][0], k), lerp(v[1], q[i][1], k), ...q[i].slice(2)]);
  return {
    ...snapLast,
    d: mix(snapPrev.d, snapLast.d), a: mix(snapPrev.a, snapLast.a), h: mix(snapPrev.h, snapLast.h),
    b: [lerp(snapPrev.b[0], snapLast.b[0], k), lerp(snapPrev.b[1], snapLast.b[1], k), snapLast.b[2]],
  };
}

// ---------- input ----------
const canvas = $('field'), ctx = canvas.getContext('2d');
const VIEW_Y0 = -INGOAL - 1;
let VIEW_Y1 = 47;                              // grows to fill tall screens
let scale = 8, ox = 0, oy = 0, cw = 0, ch = 0;

function resize() {
  const r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  cw = r.width; ch = r.height;
  canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  scale = Math.min(cw / (W + 2), ch / (47 - VIEW_Y0));
  VIEW_Y1 = Math.min(76, VIEW_Y0 + ch / scale);
  ox = (cw - W * scale) / 2;
  oy = (ch - (VIEW_Y1 - VIEW_Y0) * scale) / 2;
}
window.addEventListener('resize', resize);
const sx = x => ox + x * scale;
const sy = y => oy + (VIEW_Y1 - y) * scale;

function pointer(e) {
  if (mySlot < 0 || !view) return;
  const r = canvas.getBoundingClientRect();
  const x = Math.max(0, Math.min(W, (e.clientX - r.left - ox) / scale));
  const y = Math.max(-INGOAL, Math.min(VIEW_Y1, VIEW_Y1 - (e.clientY - r.top - oy) / scale));
  myTarget = { x, y };
  if (role === 'host') setTarget(game, mySlot, x, y);
  else link.send({ t: 'go', x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });
}
let dragging = false;
canvas.addEventListener('pointerdown', e => { dragging = true; pointer(e); e.preventDefault(); });
canvas.addEventListener('pointermove', e => { if (dragging) pointer(e); });
window.addEventListener('pointerup', () => { dragging = false; });
window.addEventListener('pointercancel', () => { dragging = false; });

// position buttons
const slotBtns = SLOTS.map((s, i) => {
  const b = document.createElement('button');
  b.title = SLOT_NAMES[s];
  b.onclick = () => {
    if (i === mySlot) {
      if (role === 'host') hostRelease('local'); else link.send({ t: 'release' });
    } else if (role === 'host') hostClaim('local', i, myName());
    else link.send({ t: 'claim', slot: i, name: myName() });
    wantSlot = i === mySlot ? -1 : i;
    myTarget = null;
  };
  $('slots').appendChild(b);
  return b;
});

// panel
let joinUrl = '';
async function copyLink() {
  try { await navigator.clipboard.writeText(joinUrl); }
  catch (e) { prompt('Copy this link:', joinUrl); return; }
  $('copyBtn').textContent = 'Copied!';
  setTimeout(() => { $('copyBtn').textContent = 'Copy link'; }, 1500);
}
$('copyBtn').onclick = copyLink;
$('shareBtn').hidden = !navigator.share;
$('shareBtn').onclick = () => {
  navigator.share({ title: 'Touch Defence Trainer', text: 'Join my touch defence game', url: joinUrl }).catch(() => {});
};
function openPanel() { $('panel').hidden = false; }
$('menuBtn').onclick = openPanel;
$('closePanel').onclick = () => { $('panel').hidden = true; };
$('panel').onclick = e => { if (e.target === $('panel')) $('panel').hidden = true; };
$('hints').onchange = e => { showHints = e.target.checked; };
$('showPistons').onchange = e => { showPistons = e.target.checked; };
$('pauseBtn').onclick = () => {
  game.paused = !game.paused;
  if (!game.paused) $('panel').hidden = true;
};
$('resetBtn').onclick = () => {
  game.score = { sets: 0, tries: 0, pens: 0 };
  game.def.forEach(d => { d.touches = d.offs = d.posT = d.playT = 0; });
};
for (const b of $('speedSeg').children) b.onclick = () => { game.speed = +b.dataset.speed; };
const moveChips = Object.keys(MOVES).filter(id => id !== 'drive').map(id => {
  const b = document.createElement('button');
  b.textContent = MOVES[id].name; b.title = MOVES[id].about; b.dataset.id = id;
  b.onclick = () => { game.attack.moves[id] = game.attack.moves[id] > 0 ? 0 : 1; };
  $('moveChips').appendChild(b);
  return b;
});
$('resetMid').onchange = e => { game.attack.reset = e.target.checked; };
$('showCall').onchange = e => { showCall = e.target.checked; };
const cfgSegs = [...document.querySelectorAll('.seg[data-cfg]')];
for (const seg of cfgSegs) for (const b of seg.children) b.onclick = () => {
  const k = +seg.dataset.cfg, val = b.dataset.val;
  if (k === 0) game.pattern.open = val;
  else if (k === 1) game.pattern.tryline = val;
  else if (k === 3) game.defLevel = val;
  else if (game.start !== val) { game.start = val; newSet(game); }
};

// ---------- HUD ----------
const touchDots = Array.from({ length: 6 }, () => $('touches').appendChild(document.createElement('i')));
let hudKey = '';
function updateHud(v) {
  const key = JSON.stringify([v.tc, v.sc, v.n, v.d.map(d => d[3]), mySlot, v.ph, v.pa, v.sp, mySlot >= 0 && v.d[mySlot][2], v.st, v.kind, mySlot >= 0 && v.r[mySlot], v.cfg, v.ac]);
  if (key !== hudKey) {
    hudKey = key;
    touchDots.forEach((el, i) => el.classList.toggle('on', i < v.tc));
    $('score').innerHTML = `Sets won <b>${v.sc[0]}</b> · Tries <b>${v.sc[1]}</b> · Pens <b>${v.sc[2]}</b>`;
    slotBtns.forEach((b, i) => {
      const human = v.d[i][3];
      b.className = i === mySlot ? 'mine' : human ? 'taken' : '';
      b.innerHTML = `${SLOTS[i]}<small>${i === mySlot ? 'YOU' : human ? (v.n[i] || 'player') : 'AI'}</small>`;
      b.disabled = human && i !== mySlot;
    });
    const p = $('prompt');
    let text, cls = '';
    if (v.pa) text = role === 'host' ? 'Paused - open ☰ and press Start' : 'Waiting for the host to start…';
    else if (mySlot < 0) text = 'Tap a position below to play';
    else {
      const on = v.d[mySlot][2], dist = v.kind === 'tap' ? 10 : 7;
      if (v.ph === 'rollball') {
        if (on) { text = v.r[mySlot] === 'next' ? 'SET - your pair is UP next' : 'HOLD the line - wait for the ball'; cls = 'hold'; }
        else { text = `GET BACK ${dist} m - behind the dashed line!`; cls = 'back'; }
      } else if (on) {
        const role = v.r[mySlot];
        cls = role === 'hold' || role === 'shut' ? 'hold' : 'go';
        text = {
          up: 'UP! Go with your partner - make the touch',
          touch: 'Ball is on you - make the touch',
          hold: 'HOLD the line - the other pair is up',
          corner: 'CORNER! Shoot off the line at the receiver',
          shut: 'SHUT - squeeze in and stay on the line',
          line: 'GO! Move up together as a line',
        }[role] || 'GO!';
      }
      else { text = 'OFFSIDE - get back to the line first'; cls = 'back'; }
    }
    p.textContent = text; p.className = cls;
    if (role === 'host') {
      $('pauseBtn').textContent = v.pa ? (game.t > 0 ? 'Resume' : 'Start') : 'Pause';
      for (const b of $('speedSeg').children) b.classList.toggle('on', +b.dataset.speed === v.sp);
      for (const seg of cfgSegs) for (const b of seg.children) b.classList.toggle('on', b.dataset.val === v.cfg[+seg.dataset.cfg]);
      for (const b of moveChips) b.classList.toggle('on', v.ac[1].includes(b.dataset.id));
      $('resetMid').checked = !!v.ac[0];
    }
    $('stats').innerHTML = mySlot < 0 ? '' :
      `You (${SLOTS[mySlot]}): <b>${v.st[mySlot][0]}</b> touches · <b>${v.st[mySlot][1]}</b> offside · ` +
      `in position <b>${v.st[mySlot][2] < 0 ? '–' : v.st[mySlot][2] + '%'}</b>`;
  }
  if (v.ev[0] !== lastEvId) {
    lastEvId = v.ev[0]; myTarget = v.ph === 'rollball' && v.tc === 0 ? null : myTarget;
    const b = $('banner');
    b.textContent = v.ev[1]; b.className = 'show ' + v.ev[2];
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => { b.className = v.ev[2]; }, 1800);
  }
}

// ---------- drawing ----------
function line(x1, y1, x2, y2) { ctx.beginPath(); ctx.moveTo(sx(x1), sy(y1)); ctx.lineTo(sx(x2), sy(y2)); ctx.stroke(); }
function disc(x, y, r, fill, stroke, lw) {
  ctx.beginPath(); ctx.arc(sx(x), sy(y), r, 0, Math.PI * 2);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 2; ctx.stroke(); }
}

function draw(v) {
  ctx.clearRect(0, 0, cw, ch);
  // turf, in 7 m bands
  for (let y = VIEW_Y0; y < VIEW_Y1; y += 7) {
    ctx.fillStyle = (Math.floor((y - VIEW_Y0) / 7) % 2) ? '#22693c' : '#1f6138';
    const top = sy(Math.min(VIEW_Y1, y + 7));
    ctx.fillRect(sx(0), top, W * scale, sy(y) - top);
  }
  ctx.fillStyle = 'rgba(59,140,255,0.22)';
  ctx.fillRect(sx(0), sy(0), W * scale, sy(VIEW_Y0) - sy(0));
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 2; ctx.setLineDash([]);
  line(0, 0, W, 0); line(0, 35, W, 35); line(0, 70, W, 70); line(0, VIEW_Y0, 0, VIEW_Y1); line(W, VIEW_Y0, W, VIEW_Y1);
  ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.lineWidth = 1; ctx.setLineDash([6, 6]);
  line(0, 7, W, 7);
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.font = '11px system-ui'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
  if (v.oy !== 0) ctx.fillText('YOUR TRY LINE', sx(0) + 4, sy(0) - 2);
  ctx.fillText('7 m', sx(0) + 4, sy(7) - 2);
  ctx.fillText('HALFWAY', sx(0) + 4, sy(35) - 2);

  // onside line + the mark
  const me = mySlot >= 0 ? v.d[mySlot] : null;
  const lineCol = v.ph === 'rollball' ? '#ffd23f' : 'rgba(255,210,63,0.35)';
  ctx.strokeStyle = lineCol; ctx.lineWidth = 3; ctx.setLineDash([10, 7]);
  line(0, v.oy, W, v.oy);
  ctx.setLineDash([]);
  ctx.fillStyle = lineCol; ctx.textAlign = 'right';
  ctx.fillText(`${v.oy === 0 ? 'ON THE TRY LINE' : `ONSIDE LINE (${v.kind === 'tap' ? 10 : 7} m)`} · ${PATTERNS[v.pat[0]][v.pat[1]].toUpperCase()}`, sx(W) - 4, sy(v.oy) - 3);
  if (v.ph === 'rollball') {
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    const mx = sx(v.mk[0]), my = sy(v.mk[1]);
    ctx.beginPath(); ctx.moveTo(mx - 6, my - 6); ctx.lineTo(mx + 6, my + 6); ctx.moveTo(mx + 6, my - 6); ctx.lineTo(mx - 6, my + 6); ctx.stroke();
  }

  const R = Math.max(8, scale * 1.25);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';

  // my target and coach hint
  if (me) {
    if (showHints) {
      const h = v.h[mySlot];
      ctx.setLineDash([4, 4]); disc(h[0], h[1], R + 3, 'rgba(255,255,255,0.12)', '#fff', 2); ctx.setLineDash([]);
    }
    if (myTarget && Math.hypot(me[0] - myTarget.x, me[1] - myTarget.y) < 0.4) myTarget = null;
    if (myTarget) {
      ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 2;
      line(me[0], me[1], myTarget.x, myTarget.y);
      disc(myTarget.x, myTarget.y, 5, '#fff');
    }
  }

  // attackers, numbered by where they are across the field: 1 wing, 2 link, 3 middle
  const rank = v.a.map((_, j) => j).sort((p, q) => v.a[p][0] - v.a[q][0]);
  ctx.font = `700 ${Math.max(9, R * 0.85)}px system-ui`;
  v.a.forEach((a, j) => {
    disc(a[0], a[1], R, '#f25c54', j === v.b[2] ? '#fff' : 'rgba(0,0,0,0.4)', 2);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillText('123321'[rank.indexOf(j)], sx(a[0]), sy(a[1]) + 0.5);
  });
  if (showCall && v.mv) {
    ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.font = '700 12px system-ui';
    ctx.fillStyle = 'rgba(242,92,84,0.95)';
    ctx.fillText('ATTACK: ' + v.mv.toUpperCase(), sx(0) + 6, oy + 6 > 0 ? Math.max(6, oy + 6) : 6);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  }
  // defenders
  v.d.forEach((d, i) => {
    const mine = i === mySlot;
    disc(d[0], d[1], R, d[3] ? '#3b8cff' : '#2b62b0', d[2] ? (mine ? '#fff' : 'rgba(0,0,0,0.4)') : '#ff3b30', mine || !d[2] ? 3 : 2);
    if (mine) disc(d[0], d[1], R + 5, null, '#ffd23f', 2);
    if (showPistons && v.pp.includes(i)) {
      // small double chevron above the two players whose turn it is to go up
      const cx = sx(d[0]), cy = sy(d[1]) - R - (mine ? 8 : 4), w = R * 0.6;
      ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 2.5; ctx.lineJoin = 'round';
      ctx.globalAlpha = v.ph === 'play' ? 1 : 0.5;
      for (const o of [0, 6]) {
        ctx.beginPath(); ctx.moveTo(cx - w, cy - o); ctx.lineTo(cx, cy - o - w * 0.8); ctx.lineTo(cx + w, cy - o); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = '#fff'; ctx.font = `700 ${Math.max(9, R * 0.85)}px system-ui`;
    ctx.fillText(SLOTS[i], sx(d[0]), sy(d[1]) + 0.5);
    if (d[3] && (v.n[i] || mine)) {
      ctx.font = '10px system-ui'; ctx.fillStyle = mine ? '#ffd23f' : 'rgba(255,255,255,0.85)';
      ctx.fillText(mine ? 'YOU' : v.n[i], sx(d[0]), sy(d[1]) + R + 9);
    }
  });
  // ball
  disc(v.b[0] + 0.5, v.b[1] - 0.5, Math.max(4, scale * 0.55), '#ffd23f', '#3a2c00', 1.5);
}

// ---------- main loop ----------
let lastT = 0;
function frame(t) {
  const dt = Math.min(0.05, (t - lastT) / 1000 || 0);
  lastT = t;
  if (role === 'host') { step(game, dt); view = snapshot(game); }
  else view = interpolated();
  if (view) { updateHud(view); draw(view); }
  requestAnimationFrame(frame);
}

// test hook
window.__tdt = { get view() { return view; }, get mySlot() { return mySlot; }, get game() { return game; } };

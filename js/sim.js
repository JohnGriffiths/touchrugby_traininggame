// Touch rugby defence trainer - pure game simulation (no DOM, no network).
// Units are metres and seconds. The defended try line is y = 0 and the
// attack runs "down" the field towards it (decreasing y). x runs 0..50
// from the defenders' left sideline to their right sideline.

export const W = 50;          // field width
export const L = 70;          // try line to try line
export const INGOAL = 5;
export const SLOTS = ['LW', 'LL', 'LM', 'RM', 'RL', 'RW'];
export const SLOT_NAMES = {
  LW: 'Left wing', LL: 'Left link', LM: 'Left middle',
  RM: 'Right middle', RL: 'Right link', RW: 'Right wing',
};

const LANES = [5, 13, 21, 29, 37, 45];
const DEF_SPEED = 6.2;
const ATT_SPEED = 5.8;
const TOUCH_R = 1.2;
const PASS_SPEED = 14;
const ROLL_DIST = 7;          // defenders retreat 7 m at a rollball
const TAP_DIST = 10;          // and 10 m at a tap
const ONSIDE_TOL = 0.5;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function moveTo(p, tx, ty, speed, dt) {
  const dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy), s = speed * dt;
  if (d <= s) { p.x = tx; p.y = ty; } else { p.x += dx / d * s; p.y += dy / d * s; }
}

// Keep a left-to-right list of x positions at least `gap` apart inside [lo, hi].
function spread(xs, gap, lo, hi) {
  for (let i = 0; i < xs.length; i++) xs[i] = Math.max(xs[i], i ? xs[i - 1] + gap : lo);
  for (let i = xs.length - 1; i >= 0; i--) xs[i] = Math.min(xs[i], i < xs.length - 1 ? xs[i + 1] - gap : hi);
  return xs;
}

export function createGame() {
  const g = {
    t: 0, speed: 1, paused: false,
    touch: 0, phase: 'rollball', timer: 0, kind: 'tap',
    mark: { x: 25, y: 35 }, offY: 25,
    def: SLOTS.map((slot, i) => ({
      slot, x: LANES[i], y: 25, tx: LANES[i], ty: 25, hx: LANES[i], hy: 25,
      human: false, name: '', onside: true, role: 'set',
      touches: 0, offs: 0, posT: 0, playT: 0,
    })),
    att: LANES.map(x => ({ x, y: 37 })),
    ball: { holder: 0, to: -1, p: 0, fx: 0, fy: 0, d0: 1, x: 25, y: 35 },
    roller: 0, half: -1, halfHas: false, holdT: 0, passes: 0,
    piston: 0,
    pattern: { open: 'pistons', tryline: 'cornershut' },
    start: 'restart',           // 'restart' (tap near halfway) | 'tryline' (rollball 6 m out)
    score: { sets: 0, tries: 0, pens: 0 },
    ev: { id: 0, text: '', kind: 'info' },
  };
  newSet(g);
  return g;
}

function event(g, text, kind) { g.ev = { id: g.ev.id + 1, text, kind }; }

export function newSet(g) {
  g.touch = 0;
  g.piston = Math.random() < 0.5 ? 0 : 1;
  const tl = g.start === 'tryline';
  const mark = tl ? { x: 12 + Math.random() * 26, y: 5 + Math.random() * 2 }
    : { x: 15 + Math.random() * 20, y: 28 + Math.random() * 7 };
  g.roller = Math.random() < 0.5 ? 2 : 3;
  g.att.forEach((a, j) => { a.x = mark.x + (j - g.roller) * 7.5; a.y = mark.y + 2; });
  beginRestart(g, mark, tl ? 'roll' : 'tap', 3.5);
  const f = formation(g);
  g.att.forEach((a, j) => { a.x = f[j].x; a.y = f[j].y; });
  g.def.forEach((d, i) => {
    d.x = d.tx = LANES[i]; d.y = d.ty = g.offY; d.onside = true;
  });
}

function beginRestart(g, mark, kind, delay) {
  g.mark = { x: clamp(mark.x, 1, W - 1), y: mark.y };
  g.kind = kind;
  g.offY = Math.max(0, g.mark.y - (kind === 'tap' ? TAP_DIST : ROLL_DIST));
  g.phase = 'rollball';
  g.timer = delay;
  g.passes = 0; g.halfHas = false; g.holdT = 0;
  g.ball.holder = g.roller; g.ball.to = -1;
  g.half = -1;
  if (kind === 'roll') {
    let best = 1e9;
    g.att.forEach((a, j) => {
      if (j === g.roller) return;
      const d = dist(a, g.mark);
      if (d < best) { best = d; g.half = j; }
    });
  }
}

// Attacking shape around a focus player (index f at position fp).
function shape(g, f, fp, depth0) {
  const xs = spread(g.att.map((_, j) => fp.x + (j - f) * 7.5), 3, 1.5, W - 1.5);
  // keep the focus player where they are; others fan out and back
  return g.att.map((_, j) => j === f
    ? { x: fp.x, y: fp.y }
    : { x: xs[j], y: Math.min(L - 1, fp.y + depth0 + Math.abs(j - f)) });
}

function formation(g) {
  const f = shape(g, g.roller, g.mark, 2);
  if (g.half >= 0) f[g.half] = { x: g.mark.x, y: g.mark.y + 0.8 };
  return f;
}

// Who/where the defence should be focused on right now.
function focus(g) {
  if (g.phase === 'rollball') return { i: g.roller, x: g.mark.x, y: g.mark.y };
  const i = g.ball.holder >= 0 ? g.ball.holder : g.ball.to;
  return { i, x: g.att[i].x, y: g.att[i].y };
}

// Defensive patterns the host can choose between.
export const PATTERNS = {
  open: { pistons: 'Pistons', line: 'Flat line' },          // away from the try line
  tryline: { cornershut: 'Corner / shut', line: 'Hold line' }, // defending on the try line
};

export function activePattern(g) {
  return g.offY === 0 ? ['tryline', g.pattern.tryline] : ['open', g.pattern.open];
}

// The "coach": where each defender ideally should be and what their job is
// under the selected pattern. Drives the AI defenders, and the hint ring and
// role prompt shown to human players.
//
//  pistons     - the four central defenders work as two mid + link pairs
//                (LL + RM, LM + RL). One pair goes UP together to make the
//                touch while the other pair and the wings HOLD on the onside
//                line; after the touch the pairs swap. Up, back, up, back.
//  flat line   - everyone moves up together a few metres off the onside line.
//  corner/shut - on the try line: the defender beside the ruck on the side the
//                ball goes is the CORNER and shoots off the line at the
//                receiver; everyone else SHUTs - squeezes in towards the ball
//                and stays on the line.
//  hold line   - on the try line: stay on the line, nearest makes the touch.
export const PISTON_PAIRS = [[1, 3], [2, 4]];
const pistonsOn = g => g.offY !== 0 && g.pattern.open === 'pistons';
export const pistonPair = g => pistonsOn(g) ? PISTON_PAIRS[g.piston] : [];

function coach(g) {
  const f = focus(g);
  const [zone, pat] = activePattern(g);
  const shut = zone === 'tryline' && pat === 'cornershut';
  const order = g.att.map((_, j) => j).sort((a, b) => g.att[a].x - g.att[b].x);
  const xs = spread(g.def.map((_, i) => {
    const a = g.att[order[i]];
    return shut
      ? a.x + (f.x - a.x) * 0.3                    // squeeze in on the ball
      : a.x + clamp(f.x - a.x, -2, 2) * 0.5;       // shade to the inside shoulder
  }), shut ? 2.5 : 3, 1, W - 1);
  const lineY = g.offY === 0 ? 0 : g.offY - 0.2;
  const play = g.phase === 'play';
  let nearest = -1, best = 1e9, corner = -1, cbest = 1e9;
  const ahead = d => d.onside && d.y <= f.y + 0.5;   // still goal-side of the ball
  let nearestAhead = -1, abest = 1e9;
  if (play) {
    const side = Math.sign(f.x - g.mark.x);
    g.def.forEach((d, i) => {
      if (!d.onside) return;
      const dd = dist(d, f);
      if (dd < best) { best = dd; nearest = i; }
      if (ahead(d) && dd < abest) { abest = dd; nearestAhead = i; }
      const off = (xs[i] - g.mark.x) * side;
      if (side && off > 0.5 && off < cbest) { cbest = off; corner = i; }
    });
    if (corner < 0) corner = nearest;
  }
  g.def.forEach((d, i) => {
    d.hx = xs[i]; d.hy = lineY;
    if (!play) { d.role = !d.onside ? 'back' : pistonPair(g).includes(i) ? 'next' : 'set'; return; }
    if (!d.onside) { d.role = 'back'; return; }
    const dd = dist(d, f);
    // run to where the carrier is going, not where they are
    const attack = () => { d.hx = f.x; d.hy = Math.max(0, f.y - 0.3 - Math.min(6, Math.abs(f.x - d.x) * 0.9)); };
    const cover = lead => { d.hy = Math.max(0, Math.min(lineY + lead, f.y - 1.5)); };
    if (shut) {
      if (!g.halfHas && (i === corner || dd < 2.5)) { d.role = 'corner'; attack(); }
      else { d.role = 'shut'; cover(0); }
    } else if (zone === 'open' && pat === 'pistons') {
      const pair = PISTON_PAIRS[g.piston];
      if (pair.includes(i)) {
        // the pair goes up together: the nearer one takes the ball carrier,
        // the partner comes up level alongside
        const mate = g.def[pair[0] === i ? pair[1] : pair[0]];
        d.role = 'up';
        if (dd < 2.5 || !mate.onside || dd <= dist(mate, f)) attack();
        else d.hy = Math.max(0, f.y - 0.8);
      } else if (dd < 3 || (i === nearestAhead && dd < 7 && pair.every(k => !ahead(g.def[k]) || dist(g.def[k], f) > dd))) {
        // the ball has come to me and the pair can't get there first
        d.role = 'touch'; attack();
      }
      else { d.role = 'hold'; cover(0); d.hx += clamp(f.x - d.hx, -4, 4) * 0.5; }   // pinch in behind the pair
    } else {
      if ((i === nearest && dd < 7) || dd < 3) { d.role = 'up'; attack(); }
      else { d.role = 'line'; cover(zone === 'open' ? 3 : 1); }
    }
  });
}

function openness(g, p) {
  let m = 1e9;
  for (const d of g.def) m = Math.min(m, dist(d, p));
  return m;
}

function pass(g, from, to) {
  const b = g.ball;
  b.holder = -1; b.to = to; b.p = 0;
  b.fx = g.att[from].x; b.fy = g.att[from].y;
  b.d0 = Math.max(1, dist(g.att[from], g.att[to]));
  g.passes++; g.halfHas = false;
}

function pickReceiver(g, c, minGain) {
  const me = g.att[c], mine = openness(g, me);
  let best = -1, bestScore = -1e9;
  g.att.forEach((a, j) => {
    if (j === c) return;
    const d = dist(a, me);
    if (a.y < me.y - 0.3 || d > 16) return;        // no forward passes
    const o = openness(g, a);
    if (o < mine + minGain) return;
    const s = o - d * 0.25 + Math.random() * 2;
    if (s > bestScore) { bestScore = s; best = j; }
  });
  return best;
}

function carrierRun(g, c, dt) {
  const me = g.att[c];
  // steer for the best gap in the defensive line ahead
  const xs = g.def.filter(d => d.y < me.y + 1 && me.y - d.y < 15).map(d => d.x).sort((a, b) => a - b);
  const pts = [0, ...xs, W];
  let tx = me.x, bestScore = -1e9;
  for (let i = 0; i < pts.length - 1; i++) {
    let w = pts[i + 1] - pts[i];
    if (i === 0 || i === pts.length - 2) w *= 0.6;   // the sideline is a defender too
    const cx = (pts[i] + pts[i + 1]) / 2;
    const s = w - 0.5 * Math.abs(cx - me.x);
    if (s > bestScore) { bestScore = s; tx = cx; }
  }
  const lat = clamp((tx - me.x) / 4, -0.8, 0.8);
  const n = Math.hypot(lat, 1);
  me.x = clamp(me.x + lat / n * ATT_SPEED * dt, 0.5, W - 0.5);
  me.y -= 1 / n * ATT_SPEED * dt;
}

function touchMade(g, d, c) {
  const me = g.att[c];
  if (!d.onside) {
    d.offs++; g.score.pens++; g.touch = 0; g.roller = c;
    event(g, `OFFSIDE - ${d.slot}! Penalty, back 10 m`, 'bad');
    beginRestart(g, me, 'tap', 2.4);
    return;
  }
  d.touches++;
  if (g.halfHas) {
    g.score.sets++;
    event(g, `Half caught by ${d.slot}! Turnover`, 'good');
    newSet(g);
    return;
  }
  g.touch++;
  if (g.touch >= 6) {
    g.score.sets++;
    event(g, 'Six touches! Turnover - great defence', 'good');
    newSet(g);
    return;
  }
  event(g, `Touch ${g.touch} - ${d.slot}`, 'info');
  g.piston ^= 1;                                 // other pair is up next
  g.roller = c;
  beginRestart(g, me, 'roll', 1.5);
}

export function step(g, realDt) {
  if (g.paused) return;
  const dt = realDt * g.speed;
  g.t += dt;

  coach(g);
  for (const d of g.def) {
    if (!d.human) { d.tx = d.hx; d.ty = d.hy; }
    moveTo(d, d.tx, d.ty, DEF_SPEED, dt);
    d.x = clamp(d.x, 0, W); d.y = clamp(d.y, -INGOAL, L);
    if (d.human) {
      d.playT += dt;
      if (Math.hypot(d.x - d.hx, d.y - d.hy) < 5) d.posT += dt;
    }
  }

  const b = g.ball;
  if (g.phase === 'rollball') {
    for (const d of g.def) d.onside = d.y <= g.offY + ONSIDE_TOL;
    const f = formation(g);
    g.att.forEach((a, j) => moveTo(a, f[j].x, f[j].y, ATT_SPEED * 1.1, dt));
    g.timer -= dt;
    const halfReady = g.half < 0 || dist(g.att[g.half], g.mark) < 1.2;
    if (g.timer <= 0 && halfReady) {
      g.phase = 'play'; g.holdT = 0;
      if (g.half >= 0) { b.holder = g.half; g.halfHas = true; }
    }
  } else {
    for (const d of g.def) if (!d.onside && d.y <= g.offY + ONSIDE_TOL) d.onside = true;

    if (b.holder < 0) {
      b.p += dt * PASS_SPEED / b.d0;
      if (b.p >= 1) { b.holder = b.to; b.to = -1; g.holdT = 0; }
    } else {
      const c = b.holder, me = g.att[c];
      g.holdT += dt;
      if (g.halfHas) {
        // the half must pass - they turn the ball over if touched
        if (g.holdT > 0.25) {
          let r = pickReceiver(g, c, -1e9);
          if (r === g.roller || r < 0) r = c + (c < 5 ? 1 : -1) === g.roller ? (c > 0 ? c - 1 : c + 2) : c + (c < 5 ? 1 : -1);
          pass(g, c, clamp(r, 0, 5));
        }
      } else {
        carrierRun(g, c, dt);
        if (g.holdT > 0.35 && g.passes < 3 && openness(g, me) < 3.5 && Math.random() < 4 * dt) {
          const r = pickReceiver(g, c, 1.5);
          if (r >= 0) pass(g, c, r);
        }
      }
    }

    // support runners hold their shape behind the ball
    const f = focus(g);
    const sh = shape(g, f.i, f, 1.5);
    g.att.forEach((a, j) => { if (j !== f.i) moveTo(a, sh[j].x, sh[j].y, ATT_SPEED * 1.05, dt); });

    if (b.holder >= 0) {
      const c = b.holder, me = g.att[c];
      if (me.y <= 0) {
        g.score.tries++;
        event(g, 'TRY conceded', 'bad');
        newSet(g);
      } else {
        let near = null, nd = TOUCH_R;
        for (const d of g.def) { const dd = dist(d, me); if (dd < nd) { nd = dd; near = d; } }
        if (near) touchMade(g, near, c);
      }
    }
  }

  if (b.holder >= 0) { b.x = g.att[b.holder].x; b.y = g.att[b.holder].y; }
  else { const a = g.att[b.to]; b.x = b.fx + (a.x - b.fx) * b.p; b.y = b.fy + (a.y - b.fy) * b.p; }
}

export function claim(g, i, name) {
  const d = g.def[i];
  d.human = true; d.name = name || ''; d.tx = d.x; d.ty = d.y;
  d.touches = d.offs = d.posT = d.playT = 0;
}
export function release(g, i) { g.def[i].human = false; g.def[i].name = ''; }
export function setTarget(g, i, x, y) {
  const d = g.def[i];
  if (!d || !d.human || !isFinite(x) || !isFinite(y)) return;
  d.tx = clamp(x, 0, W); d.ty = clamp(y, -INGOAL, L);
}

const r2 = v => Math.round(v * 100) / 100;

// Compact state for rendering and for sending to joined phones.
export function snapshot(g) {
  return {
    t: 's', ph: g.phase, tc: g.touch, kind: g.kind,
    mk: [r2(g.mark.x), r2(g.mark.y)], oy: r2(g.offY),
    d: g.def.map(d => [r2(d.x), r2(d.y), d.onside ? 1 : 0, d.human ? 1 : 0, r2(d.tx), r2(d.ty)]),
    h: g.def.map(d => [r2(d.hx), r2(d.hy)]),
    n: g.def.map(d => d.name),
    st: g.def.map(d => [d.touches, d.offs, d.playT > 1 ? Math.round(100 * d.posT / d.playT) : -1]),
    a: g.att.map(a => [r2(a.x), r2(a.y)]),
    b: [r2(g.ball.x), r2(g.ball.y), g.ball.holder],
    sc: [g.score.sets, g.score.tries, g.score.pens],
    ev: [g.ev.id, g.ev.text, g.ev.kind],
    sp: g.speed, pa: g.paused ? 1 : 0,
    r: g.def.map(d => d.role), pp: pistonPair(g), pat: activePattern(g), cfg: [g.pattern.open, g.pattern.tryline, g.start],
  };
}

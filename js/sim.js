// Touch rugby defence trainer - pure game simulation (no DOM, no network).
// Units are metres and seconds. The defended try line is y = 0 and the
// attack runs "down" the field towards it (decreasing y). x runs 0..50
// from the defenders' left sideline to their right sideline.

import { MOVES, DEFAULT_ATTACK, DEFAULT_DEFENCE } from './playbook.js';
export { MOVES };

export const W = 50;          // field width
export const L = 70;          // try line to try line
export const INGOAL = 5;
export const SLOTS = ['LW', 'LL', 'LM', 'RM', 'RL', 'RW'];
export const SLOT_NAMES = {
  LW: 'Left wing', LL: 'Left link', LM: 'Left middle',
  RM: 'Right middle', RL: 'Right link', RW: 'Right wing',
};

const LANES = [5, 13, 21, 29, 37, 45];
const DEF_SPEED = 6.0;
const ATT_SPEED = 6.6;
const TOUCH_R = 1.2;
const PASS_SPEED = 14;
const ROLL_DIST = 7;          // defenders retreat 7 m at a rollball
const TAP_DIST = 10;          // and 10 m at a tap
const ONSIDE_TOL = 0.5;
const REACT = 0.3;            // defenders' reaction time once the ball is played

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

// How good the computer-run defenders are. They always know the pattern, but
// lower levels see the play later, move slower and stand a little off their spot.
export const DEF_LEVELS = {
  sharp: { name: 'Sharp', lag: 0, speed: 1, drift: 0 },
  club: { name: 'Club', lag: 0.15, speed: 0.97, drift: 0.7 },
  social: { name: 'Social', lag: 0.22, speed: 0.94, drift: 1.2 },
};

export function createGame() {
  const g = {
    t: 0, speed: 1, paused: false,
    touch: 0, phase: 'rollball', timer: 0, kind: 'tap',
    mark: { x: 25, y: 35 }, offY: 25,
    def: SLOTS.map((slot, i) => ({
      slot, x: LANES[i], y: 25, tx: LANES[i], ty: 25, hx: LANES[i], hy: 25,
      human: false, name: '', onside: true, role: 'set', hist: [], lagK: 1, driftK: 0,
      touches: 0, offs: 0, posT: 0, playT: 0,
    })),
    att: LANES.map(x => ({ x, y: 37 })),
    ball: { holder: 0, to: -1, p: 0, fx: 0, fy: 0, d0: 1, x: 25, y: 35 },
    sincePlay: 0, roller: 0, half: -1, halfHas: false, holdT: 0, passes: 0,
    piston: 0,
    pattern: { ...DEFAULT_DEFENCE },                                   // defensive policy
    attack: { ...DEFAULT_ATTACK, moves: { ...DEFAULT_ATTACK.moves } }, // attacking policy
    play: null,                 // the move the attack is running this phase
    defLevel: 'club',           // quality of the computer-run defenders (DEF_LEVELS)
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
    d.x = d.tx = LANES[i]; d.y = d.ty = g.offY; d.onside = true; d.hist.length = 0;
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
  g.play = null;
  if (g.half >= 0) chooseMove(g);
  // each computer defender is a bit different on every play
  for (const d of g.def) { d.lagK = 0.4 + Math.random() * 1.2; d.driftK = Math.random() * 2 - 1; }
}

// Support shape around a focus player (index f at position fp): the others
// fan out either side, in their current left-to-right order, and sit deeper.
function shape(g, f, fp, depth0) {
  const order = g.att.map((_, j) => j).sort((a, b) => (g.att[a].x - g.att[b].x) || a - b);
  const rank = []; order.forEach((j, r) => { rank[j] = r; });
  const xs = spread(order.map(j => fp.x + (rank[j] - rank[f]) * 7.5), 3, 1.5, W - 1.5);
  return g.att.map((_, j) => j === f
    ? { x: fp.x, y: fp.y }
    : { x: xs[rank[j]], y: Math.min(L - 1, fp.y + depth0 + Math.abs(rank[j] - rank[f])) });
}

// How the attack lines up at a rollball: half behind the ruck, everyone else
// split either side in proportion to the room there is.
function split(g) {
  const others = g.att.map((_, j) => j).filter(j => j !== g.roller && j !== g.half)
    .sort((a, b) => (g.att[a].x - g.att[b].x) || a - b);
  const n = others.length;
  let nL = Math.round(n * g.mark.x / W);
  if (g.mark.x > 8) nL = Math.max(1, nL);
  if (g.mark.x < W - 8) nL = Math.min(n - 1, nL);
  return { others, n, nL };
}

function formation(g) {
  const { others, n, nL } = split(g), m = g.mark, f = [];
  f[g.roller] = { x: m.x, y: m.y };
  if (g.half >= 0) f[g.half] = { x: m.x, y: m.y + 0.8 };
  others.forEach((j, r) => {
    const left = r < nL, k = left ? nL - r : r - nL + 1;       // k-th out from the ruck
    const outside = left ? r : n - 1 - r;                        // players between me and the sideline
    const w = 4.5 + 7.5 * (k - 1);                              // first runner is tight to the ruck
    const x = left ? Math.max(1.5 + 3 * outside, m.x - w) : Math.min(W - 1.5 - 3 * outside, m.x + w);
    f[j] = { x, y: Math.min(L - 1, m.y + 1.2 + 0.8 * k) };
  });
  return f;
}

// Pick the move for this rollball from the attacking policy.
function chooseMove(g) {
  const P = g.attack, off = g.mark.x - W / 2, toMid = off > 0 ? -1 : 1;
  const coin = () => (Math.random() < 0.5 ? -1 : 1);
  const { n, nL } = split(g);
  const count = side => (side > 0 ? n - nL : nL);
  const ok = (m, side) => m.needs.every(r => (r[0] === 'A' ? count(side) : count(-side)) >= +r[1]);
  const liked = Object.keys(P.moves).filter(id => P.moves[id] > 0 && MOVES[id]);
  let id = 'drive';
  const resetting = P.reset && Math.abs(off) > P.middle && g.touch < 5;
  if (liked.length && !resetting) {
    let r = Math.random() * liked.reduce((t, k) => t + P.moves[k], 0);
    id = liked.find(k => (r -= P.moves[k]) < 0) || liked[0];
  }
  let m = MOVES[id];
  let s = m.side === 'middle' ? toMid : m.side === 'open' && Math.abs(off) >= 2 ? toMid : coin();
  if (!ok(m, s)) {
    if (ok(m, -s)) s = -s;
    else { id = 'drive'; m = MOVES.drive; s = ok(m, toMid) ? toMid : -toMid; }
  }
  g.play = { id, s, roles: null, start: [], flags: [], step: 0, t: 0, done: false };
}

// Name the players relative to the ruck once the half picks the ball up.
function resolveRoles(g) {
  const pl = g.play, m = g.mark;
  const side = j => (g.att[j].x - m.x) * pl.s;
  const rest = g.att.map((_, j) => j).filter(j => j !== g.roller && j !== g.half);
  const A = rest.filter(j => side(j) > 0).sort((a, b) => side(a) - side(b));
  const B = rest.filter(j => side(j) <= 0).sort((a, b) => side(b) - side(a));
  pl.roles = { R: g.roller, H: g.half };
  A.forEach((j, k) => { pl.roles['A' + (k + 1)] = j; });
  B.forEach((j, k) => { pl.roles['B' + (k + 1)] = j; });
  pl.start = g.att.map(a => a.x);
  pl.spec = [];
  for (const [role, spec] of Object.entries(MOVES[pl.id].runs)) if (pl.roles[role] != null) pl.spec[pl.roles[role]] = spec;
}

// Where a player on a scripted run line is heading. Returns a point for a
// loop that is still going round, otherwise just the x to steer for.
function lineTarget(g, pl, j, capY) {
  const spec = pl.spec[j], a = g.att[j], s = pl.s;
  if (spec.dx != null) return { x: pl.start[j] + s * spec.dx };
  if (spec.gap) {
    const rel = d => (d.x - g.mark.x) * s;
    const P = g.def.filter(d => rel(d) > -1).sort((p, q) => rel(p) - rel(q));
    const B = g.def.filter(d => rel(d) <= -1).sort((p, q) => rel(q) - rel(p));
    const pick = i => (i >= 0 ? P[i] : B[-i - 1]);
    const d1 = pick(spec.gap[0]), d2 = pick(spec.gap[1]);
    return { x: d1 && d2 ? (d1.x + d2.x) / 2 : a.x };
  }
  if (spec.around) {
    const ref = g.att[pl.roles[spec.around]];
    if (!ref || pl.flags[j]) return { x: a.x };
    if ((a.x - ref.x) * s >= spec.out - 1) { pl.flags[j] = true; return { x: a.x }; }
    return { x: ref.x + s * spec.out, y: Math.max(capY, ref.y + 1.2) };
  }
  return { x: a.x };
}

function runLine(a, tx, fwd, speed, dt) {
  const lat = clamp((tx - a.x) / 3, -0.9, 0.9), n = Math.hypot(lat, fwd) || 1;
  a.x = clamp(a.x + lat / n * speed * dt, 0.5, W - 0.5);
  a.y -= fwd / n * speed * dt;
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
  // the defence takes a moment to react to the ball being played
  const play = g.phase === 'play' && g.sincePlay >= REACT;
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
      } else if (dd < 3 || (i === nearestAhead && dd < 7 && f.y < lineY + 2.5)) {
        // the ball has reached the line in my channel - holders do not cover
        // for the pair any earlier than that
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
  const lv = DEF_LEVELS[g.defLevel] || DEF_LEVELS.sharp;
  for (const d of g.def) {
    if (!d.human) {
      // act on where the coach wanted me a moment ago, not right now
      const lag = lv.lag * d.lagK;
      d.hist.push([g.t, d.hx + lv.drift * d.driftK, d.hy]);
      while (d.hist.length > 1 && d.hist[1][0] <= g.t - lag) d.hist.shift();
      d.tx = clamp(d.hist[0][1], 0, W); d.ty = d.hist[0][2];
    } else d.hist.length = 0;
    moveTo(d, d.tx, d.ty, DEF_SPEED * (d.human ? 1 : lv.speed), dt);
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
      g.phase = 'play'; g.holdT = 0; g.sincePlay = 0;
      if (g.half >= 0) { b.holder = g.half; g.halfHas = true; resolveRoles(g); }
    }
  } else {
    g.sincePlay += dt;
    for (const d of g.def) if (!d.onside && d.y <= g.offY + ONSIDE_TOL) d.onside = true;

    if (b.holder < 0) {
      b.p += dt * PASS_SPEED / b.d0;
      if (b.p >= 1) { b.holder = b.to; b.to = -1; g.holdT = 0; if (g.play) g.play.t = 0; }
    } else {
      const c = b.holder, me = g.att[c];
      const pl = g.play, mv = pl && MOVES[pl.id];
      g.holdT += dt;
      // the called move: release each pass when its trigger comes up
      if (pl && !pl.done) {
        const st = mv.steps[pl.step], to = st && pl.roles[st.pass];
        pl.t += dt;
        if (!st || to == null) pl.done = true;
        else if ((st.t != null ? pl.t >= st.t : openness(g, me) < st.pressure) && g.att[to].y >= me.y - 0.3) {
          pass(g, c, to); pl.step++; pl.t = 0;
        } else if (pl.t > 2.5) pl.done = true;
      }
      if (b.holder === c) {
        if (g.halfHas) {
          // the half must pass - they turn the ball over if touched
          if ((!pl || pl.done) && g.holdT > 0.25) {
            let r = pickReceiver(g, c, -1e9);
            if (r === g.roller || r < 0) r = g.att.findIndex((a, j) => j !== c && j !== g.roller);
            pass(g, c, r);
          }
        } else if (pl && pl.spec[c] && (!pl.done || mv.hold)) {
          runLine(me, lineTarget(g, pl, c, me.y).x, 1, ATT_SPEED, dt);
        } else {
          carrierRun(g, c, dt);
          if (!(mv && mv.hold) && g.holdT > 0.35 && g.passes < 4 && openness(g, me) < 3.5 && Math.random() < 4 * dt) {
            const r = pickReceiver(g, c, 1.5);
            if (r >= 0) pass(g, c, r);
          }
        }
      }
    }

    // off the ball: players in the move run their lines (staying behind the
    // ball), everyone else holds a support shape
    const f = focus(g), pl = g.play;
    const sh = shape(g, f.i, f, 1.5);
    const capY = b.holder >= 0 ? g.att[b.holder].y + 1 : b.fy + 0.3;
    g.att.forEach((a, j) => {
      if (j === b.holder) return;
      if (pl && !pl.done && pl.spec[j]) {
        const t = lineTarget(g, pl, j, capY);
        if (t.y != null) moveTo(a, t.x, t.y, ATT_SPEED * 1.2, dt);
        else runLine(a, t.x, a.y > capY ? 1 : -0.4, ATT_SPEED * 1.1, dt);
      } else if (j !== f.i) moveTo(a, sh[j].x, sh[j].y, ATT_SPEED * 1.05, dt);
    });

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
    mv: g.play ? MOVES[g.play.id].name : '', ac: [g.attack.reset ? 1 : 0, Object.keys(g.attack.moves).filter(k => g.attack.moves[k] > 0)],
    r: g.def.map(d => d.role), pp: pistonPair(g), pat: activePattern(g), cfg: [g.pattern.open, g.pattern.tryline, g.start, g.defLevel],
  };
}

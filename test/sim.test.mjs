// Smoke test: run the simulation headless and check it stays sane.
import assert from 'node:assert';
import { createGame, step, snapshot, claim, setTarget } from '../js/sim.js';

function run(seconds, setup) {
  const g = createGame();
  g.defLevel = 'sharp';
  if (setup) setup(g);
  let touches = 0, lastEv = 0;
  for (let t = 0; t < seconds; t += 1 / 60) {
    step(g, 1 / 60);
    if (g.ev.id !== lastEv) { lastEv = g.ev.id; if (g.ev.text.startsWith('Touch')) touches++; }
    for (const p of [...g.def, ...g.att, g.ball]) {
      assert(Number.isFinite(p.x) && Number.isFinite(p.y), 'position is finite');
      assert(p.x >= -0.01 && p.x <= 50.01, `x in field: ${p.x}`);
    }
  }
  JSON.stringify(snapshot(g));
  return { ...g.score, touches };
}

// All-AI defence should hold out nearly every set.
const ai = run(1200);
console.log('all AI      ', ai);
assert(ai.sets > 20, 'AI defence completes sets');
assert(ai.sets > ai.tries * 3, 'AI defence mostly wins');

// A human who never moves leaves a hole and gets caught offside.
const idle = run(1200, g => { g.pattern.open = 'line'; claim(g, 2, 'idle'); });
console.log('idle LM     ', idle);
assert(idle.tries + idle.pens > ai.tries + ai.pens, 'an idle player hurts the defence');

// A human who always follows the coach hint behaves like the AI.
const g = createGame();
g.defLevel = 'sharp';
claim(g, 3, 'good');
for (let t = 0; t < 600; t += 1 / 60) { setTarget(g, 3, g.def[3].hx, g.def[3].hy); step(g, 1 / 60); }
console.log('hint-follower', g.score, snapshot(g).st[3]);
assert(snapshot(g).st[3][2] > 65, 'hint follower is in position');

// Every pattern / start combination runs cleanly.
for (const open of ['pistons', 'line']) for (const tryline of ['cornershut', 'line']) for (const start of ['restart', 'tryline']) {
  const r = run(900, g => { g.pattern = { open, tryline }; g.start = start; });
  console.log(open.padEnd(8), tryline.padEnd(11), start.padEnd(8), r);
  assert(r.sets + r.tries > 10, 'sets are completed');
}

// Weaker computer defenders concede more.
const levels = ['sharp', 'club', 'social'].map(l => run(2400, g => { g.defLevel = l; }));
console.log('levels', levels.map(r => `${r.tries}/${r.sets + r.tries} tries, ${r.pens} pens`).join(' | '));
assert(levels[2].tries + levels[2].pens > levels[0].tries + levels[0].pens, 'social defence is weaker than sharp');

console.log('ok');

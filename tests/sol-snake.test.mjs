// Runs the real rules pulled out of sol-snake.html:  node --test tests/sol-snake.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const html = readFileSync(new URL('../sol-snake.html', import.meta.url), 'utf8');
const grab = id => {
  const m = html.match(new RegExp(`<script id="${id}">([\\s\\S]*?)</script>`));
  assert.ok(m, `script #${id} is missing`);
  return m[1];
};
const simSrc = grab('sim'), uiSrc = grab('ui');
const Sim = vm.runInNewContext(simSrc + '\n;Sim;', {});
const C = Sim.CONFIG;

// A world with only the listed snakes, going straight, and no coins in the way
function bare(...snakes){
  const w = Sim.createWorld(1);
  for(const s of w.snakes){ s.alive = false; s.respawnAt = Infinity; s.bot = null; }
  snakes.forEach(([x,y,heading,bag], id) => Sim.placeSnake(w, w.snakes[id], x, y, heading, bag, true));
  clear(w);
  return w;
}
const clear = w => { for(const c of w.coins){ c.x = 0; c.y = -1700; } };
const deaths = w => [...w.events].filter(e => e.type === 'death');
const loose = w => w.coins.filter(c => !c.ambient);
const run = (w, n, input) => { const d = []; for(let i = 0; i < n; i++){ Sim.step(w, input); d.push(...deaths(w)); } return d; };

test('page: rules are sealed off and the UI uses them', () => {
  assert.doesNotMatch(simSrc, /Math\.random|\bDate\b|performance|document|window|localStorage/);
  assert.match(uiSrc, /Sim\.step\(/);
  assert.doesNotMatch(uiSrc, /function step\b/);
  assert.doesNotMatch(html, /https?:\/\/|goatcounter|@import|src=/i);
  assert.doesNotMatch(uiSrc, /shadowBlur|innerHTML|fetch\(/);
});

test('numbers match the reviewed plan', () => {
  assert.deepEqual([C.ARENA_R, C.COINS, C.BOTS, C.SPILL, C.BOOST, 1/C.BOOST_EVERY, C.SPEED], [1800, 350, 14, 0.7, 1.75, 2, 180]);
  assert.ok(C.SPACING <= 0.65*Sim.radius(C.BOOST_FLOOR), 'body has no gaps');
});

test('a new game: you in the middle with 10, 14 others at least 500 away', () => {
  for(let seed = 0; seed < 50; seed++){
    const w = Sim.createWorld(seed), p = w.snakes[0];
    assert.deepEqual([p.x, p.y, p.bag, w.snakes.length, w.coins.length], [0, 0, 10, 15, 350]);
    for(const s of w.snakes.slice(1)) assert.ok(Math.hypot(s.x, s.y) >= 500);
  }
});

test('eating a coin adds 1 and the floor is topped back up', () => {
  const w = bare([0,0,0,10]);
  w.coins[0].x = 40; w.coins[0].y = 0;
  run(w, 20);
  assert.equal(w.snakes[0].bag, 11);
  assert.equal(w.ambient, 350);
});

test('steering from inputs alone finds food', () => {
  const w = Sim.createWorld(3);
  for(const s of w.snakes.slice(1)){ s.alive = false; s.respawnAt = Infinity; }
  for(let i = 0; i < 1200; i++){
    const p = w.snakes[0];
    let near = null, bd = Infinity;
    for(const c of w.coins){
      const d = Math.hypot(c.x-p.x, c.y-p.y), off = Math.abs(Math.atan2(Math.sin(Math.atan2(c.y-p.y,c.x-p.x)-p.heading), Math.cos(Math.atan2(c.y-p.y,c.x-p.x)-p.heading)));
      if(d < bd && !(d < 110 && off > 1)){ bd = d; near = c; }
    }
    Sim.step(w, {targetAngle: Math.atan2(near.y-p.y, near.x-p.x), turn:0, boost:false});
  }
  assert.ok(w.snakes[0].alive && w.snakes[0].bag >= 18, `bag ${w.snakes[0].bag}`);
});

test('hitting a body kills you, spills exactly 70%, not edible the same step', () => {
  const w = bare([0,-100,Math.PI/2,53], [120,0,0,60]);   // 1 lies across 0's path
  let d = [];
  while(!d.length && w.tick < 200) d = run(w, 1);
  assert.deepEqual([d[0].id, d[0].by], [0, 1]);
  assert.equal(loose(w).reduce((a,c) => a+c.v, 0), Math.floor(0.7*53));
  assert.equal(w.snakes[1].bag, 60);
  assert.equal(w.snakes[1].kills, 1);
});

test('spill adds up for every bag size', () => {
  for(const bag of [1,2,8,9,10,11,37,100,428,429,1000,5000]){
    const w = bare([1790,0,0,bag]);
    run(w, 1);
    const l = loose(w);
    assert.equal(l.reduce((a,c) => a+c.v, 0), Math.floor(0.7*bag));
    assert.ok(l.length <= 60 && l.every(c => c.v >= 1 && Math.hypot(c.x,c.y) < C.ARENA_R));
  }
});

test('your own body never hurts you', () => {
  const w = bare([0,0,0,400]);
  assert.equal(run(w, 1200, {turn:1}).length, 0);
});

test('the wall kills', () => {
  const w = bare([1700,0,0,10]);
  const d = run(w, 60);
  assert.deepEqual(d.map(e => [e.id, e.by]), [[0,-1]]);
});

test('head to head: smaller loses, equal both lose', () => {
  assert.deepEqual(run(bare([-100,0,0,30],[100,0,Math.PI,20]), 60).map(e => e.id), [1]);
  assert.deepEqual(run(bare([-100,0,0,20],[100,0,Math.PI,20]), 60).map(e => e.id), [0,1]);
});

test('several crashes in one step all count, once each', () => {
  // 0 runs into 1 while 1 runs into 2
  const w = bare([-60,-28,Math.PI/2,10], [0,0,0,10], [31,60,Math.PI/2,40]);
  Sim.step(w, null);
  assert.deepEqual(deaths(w).map(e => [e.id, e.by]), [[0,1],[1,2]]);
  assert.equal(w.coins.filter(c => !c.ambient).reduce((a,c) => a+c.v, 0), 14);
});

test('a boosting snake never slips through a thin body, from any angle', () => {
  for(let deg = 0; deg < 360; deg += 5) for(let off = 0; off < 8; off += 2){
    const a = deg*Math.PI/180;
    const w = bare([0,0,0,40], [4000,0,0,10]);
    const wall = w.snakes[1];
    Sim.placeSnake(w, wall, 60, 0, 0, 10, true);         // body runs from x=60 back past x=-60
    const mid = -20 + off;
    Sim.placeSnake(w, w.snakes[0], mid - Math.cos(a)*200, -Math.sin(a)*200, a, 40, false);
    // hold the other snake still so the aim is exact
    let hit = false;
    for(let i = 0; i < 60 && !hit; i++){
      Sim.step(w, {targetAngle:a, turn:0, boost:true});
      hit = deaths(w).length > 0;
      if(!hit) Sim.placeSnake(w, wall, 60, 0, 0, 10, true);
    }
    assert.ok(hit, `slipped through at ${deg} degrees`);
  }
});

test('boost: starts at 12, stops at 10, burns 2 a second from the tail, 1.75x speed', () => {
  let w = bare([-1000,0,0,11]);
  run(w, 60, {boost:true});
  assert.equal(w.snakes[0].bag, 11);
  assert.ok(Math.abs(w.snakes[0].x + 1000 - 180) < 1e-6);

  w = bare([-1000,0,0,30]);
  run(w, 60, {boost:true});
  assert.equal(w.snakes[0].bag, 28);
  assert.ok(Math.abs(w.snakes[0].x + 1000 - 315) < 1e-6);
  assert.ok(loose(w).every(c => c.x < w.snakes[0].x - 150), 'coins drop at the tail');

  w = bare([-1000,0,0,12]);
  run(w, 300, {boost:true});
  assert.equal(w.snakes[0].bag, 10);
  assert.equal(w.snakes[0].boosting, false);
});

test('dropped coins fade after 25 seconds', () => {
  const w = bare([1790,0,0,50]);
  run(w, 1);
  assert.ok(loose(w).length > 0);
  run(w, 24*60); assert.ok(loose(w).length > 0);
  run(w, 2*60);  assert.equal(loose(w).length, 0);
});

test('snakes come back after 2 seconds, never on top of anyone', () => {
  let count = 0, tight = 0;
  for(let seed = 0; count < 1000; seed++){
    const w = Sim.createWorld(seed);
    for(let round = 0; round < 10; round++){
      const s = w.snakes[1 + (seed+round) % 14];
      Sim.placeSnake(w, w.snakes[0], 0, 0, 0, 10, false);
      s.alive = false; s.respawnAt = w.time;
      Sim.step(w, null);
      if(!s.alive) continue;
      count++;
      assert.equal(s.n, 1, 'starts as a point');
      assert.ok(Math.hypot(s.x, s.y) <= C.ARENA_R*0.8);
      let gap = Math.hypot(s.x-w.snakes[0].x, s.y-w.snakes[0].y) - 900;
      for(const o of w.snakes) if(o !== s && o.alive) for(let i = 0; i < o.n; i++)
        gap = Math.min(gap, Math.hypot(s.x-Sim.ptX(o,i), s.y-Sim.ptY(o,i)) - 250);
      if(gap < 0) tight++;
      assert.ok(gap > -250 + 60, `landed ${gap+250} from a body`);
    }
  }
  assert.ok(tight/count < 0.02, `${tight} of ${count} missed the full gap`);
  const w = bare([1790,0,0,10]);
  run(w, 1);
  assert.ok(Math.abs(w.snakes[0].respawnAt - w.time - 2) < 1e-9);
});

test('same seed and inputs give the same game', () => {
  const play = () => {
    const w = Sim.createWorld(99);
    for(let i = 0; i < 3000; i++) Sim.step(w, {targetAngle: Math.sin(i/90)*3, turn:0, boost: i%200 < 40});
    return JSON.stringify([w.snakes.map(s => [s.x,s.y,s.bag,s.n,s.kills]), w.coins.length]);
  };
  assert.equal(play(), play());
});

test('10 minutes of play on 5 seeds stays healthy', t => {
  let ms = 0, steps = 0;
  for(let seed = 1; seed <= 5; seed++){
    const w = Sim.createWorld(seed), lives = [];
    let most = 0, top = 0;
    for(let i = 0; i < 36000; i++){
      const t0 = process.hrtime.bigint();
      Sim.step(w, null);
      ms += Number(process.hrtime.bigint()-t0)/1e6; steps++;
      most = Math.max(most, w.coins.length);
      for(const e of deaths(w)) if(e.id) lives.push(e.life);
      for(const s of w.snakes) top = Math.max(top, s.alive ? s.bag : 0);
      if(i % 600 === 0) for(const s of w.snakes) assert.ok(Number.isFinite(s.x+s.y+s.bag+s.heading) && Number.isInteger(s.bag));
    }
    lives.sort((a,b) => a-b);
    const mid = lives[lives.length >> 1];
    t.diagnostic(`seed ${seed}: ${lives.length} bot deaths, middle life ${mid?.toFixed(0)}s, most coins ${most}, biggest bag ${top}`);
    assert.ok(most <= 2000);
    assert.ok(lives.length >= 10);
    assert.ok(mid > 15);
  }
  t.diagnostic(`average step ${(ms/steps).toFixed(3)} ms`);
  assert.ok(ms/steps < 1);
});

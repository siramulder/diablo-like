// Run: node collision-tests.cjs — Step 4.2 collision (GDD section 23).
// Real game.js in the shared Node VM harness; simulated Canvas, pointer input and frame clock.
const assert = require('node:assert/strict');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {simulate} = require('./step1-tests.cjs');
const results = [];
function test(id, name, run) {
  try { results.push({id, name, status: 'Pass', evidence: run()}); }
  catch (error) { results.push({id, name, status: 'Fail', evidence: error.stack}); }
}
const RADIUS = 14, EPS = 1e-9;
function near(a, b, tolerance = 1e-9, label = '') {
  assert(Math.abs(a - b) <= tolerance, label + a + ' differs from ' + b);
}
// Independent copy of the obstacle specification (GDD 22.7), not read from the game.
const RECTS = {
  'corridor-left': {x: 700, y: 250, width: 80, height: 450},
  'corridor-right': {x: 1220, y: 250, width: 80, height: 450},
  'lower-left': {x: 400, y: 1300, width: 450, height: 80},
  'lower-right': {x: 1150, y: 1300, width: 450, height: 80},
  'pillar-nw': {x: 400, y: 500, width: 80, height: 80},
  'pillar-sw': {x: 400, y: 900, width: 80, height: 80},
  'pillar-ne': {x: 1520, y: 500, width: 80, height: 80},
  'pillar-se': {x: 1520, y: 900, width: 80, height: 80}
};
function gapTo(rect, x, y) {
  const dx = Math.max(rect.x - x, 0, x - rect.x - rect.width);
  const dy = Math.max(rect.y - y, 0, y - rect.y - rect.height);
  return Math.hypot(dx, dy);
}
function minGap(x, y) { return Math.min(...Object.values(RECTS).map(rect => gapTo(rect, x, y))); }
function inside(x, y) {
  return Object.values(RECTS).some(r => x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height);
}
function snap(sim) { return sim.evaluate('({player,camera,destination,trip})'); }
function markers(sim) { return sim.calls.filter(c => c.method === 'arc' && c.args[2] === 8); }

// Checks every frame: no overlap, inside world, consistent trip/destination/speed.
function checkFrame(sim) {
  const {player, destination, trip} = snap(sim);
  assert([player.x, player.y, player.currentSpeed, player.visualAngle, player.facingAngle].every(Number.isFinite));
  const gap = minGap(player.x, player.y);
  assert(gap >= RADIUS - EPS, 'Overlap: gap ' + gap + ' at ' + player.x + ',' + player.y);
  assert(player.x >= 14 && player.x <= 1986 && player.y >= 14 && player.y <= 1986);
  assert(player.currentSpeed >= 0 && player.currentSpeed <= 220);
  assert.equal(trip === null, destination === null);
  if (trip) assert(Object.values(trip).every(Number.isFinite));
  else assert.equal(player.currentSpeed, 0);
  assert.equal(sim.pendingFrames(), 1);
  return gap;
}

// Frame clock on an exact grid of k*1000/fps (or a fixed step), plus exact extra timestamps.
function runner({fps = 60, step = null} = {}) {
  const sim = simulate();
  let time = 0, index = 0, smallest = Infinity, frames = 0;
  sim.frame(0);
  const nextGrid = () => step ? time + step : (Math.floor(time * fps / 1000 + 1e-9) + 1) * 1000 / fps;
  function frameAt(ms) {
    time = ms; sim.frame(ms); frames++;
    smallest = Math.min(smallest, checkFrame(sim));
  }
  function frame() { frameAt(nextGrid()); }
  function untilTime(ms) { while (nextGrid() < ms - 1e-9) frame(); frameAt(ms); }
  function set(x, y) { sim.evaluate('(setDestination({x:' + x + ',y:' + y + '}),true)'); }
  function settle(limit = 2000) {
    for (let i = 0; i < limit && sim.state().destination; i++) frame();
    assert.equal(sim.state().destination, null, 'Trip did not end');
    return pos();
  }
  function go(x, y) { set(x, y); return settle(); }
  function pos() { const p = sim.state().player; return [p.x, p.y]; }
  // Real pointer click at a world point, which must be visible on the canvas.
  function click(x, y) {
    const camera = sim.evaluate('camera'), sx = x - camera.x, sy = y - camera.y;
    assert(sx >= 0 && sx < 960 && sy >= 0 && sy < 540, 'World point ' + x + ',' + y + ' is off screen');
    sim.click(sx, sy);
  }
  return {sim, frame, frameAt, untilTime, set, settle, go, pos, click,
    get time() { return time; }, get smallest() { return smallest; }, get frames() { return frames; }};
}
function prepare(run, waypoints) {
  for (const [x, y] of waypoints) assert.deepEqual(run.go(x, y), [x, y], 'Preparation leg ' + x + ',' + y);
}

// Reference stops from GDD 23.2: [label, obstacle, preparation, click, expected stop].
const s2 = Math.SQRT1_2 * 14;
const SIDE_CASES = [
  ['corridor-left bottom', 'corridor-left', [[740, 760]], [740, 150], [740, 714]],
  ['corridor-left left', 'corridor-left', [[600, 800], [600, 450]], [900, 450], [686, 450]],
  ['corridor-left right', 'corridor-left', [[900, 450]], [600, 450], [794, 450]],
  ['corridor-left top', 'corridor-left', [[1000, 150], [740, 150]], [740, 760], [740, 236]],
  ['pillar-se left', 'pillar-se', [[1400, 940]], [1700, 940], [1506, 940]],
  ['pillar-se right', 'pillar-se', [[1700, 1050], [1700, 940]], [1400, 940], [1614, 940]],
  ['pillar-se top', 'pillar-se', [[1560, 800]], [1560, 1100], [1560, 886]],
  ['pillar-se bottom', 'pillar-se', [[1560, 1100]], [1560, 800], [1560, 994]]
];
const ANGLE_CASES = [
  ['oblique face', 'corridor-right', [[1100, 500]], [1400, 350], [1206, 447], null],
  ['corner head-on', 'pillar-sw', [[600, 1100]], [350, 850], [480 + s2, 980 + s2], [494, 994]],
  ['corner graze', 'pillar-sw', [[600, 990]], [300, 990], [480 + Math.sqrt(96), 990], [494, 990]]
];
// Runs one reference case and returns the stop point.
function stopCase(run, [label, id, prep, [cx, cy], expected]) {
  prepare(run, prep);
  run.set(cx, cy);
  assert.deepEqual(run.sim.state().destination, {x: cx, y: cy}, label + ': open-floor click accepted');
  const stop = run.settle();
  near(stop[0], expected[0], 1e-9, label + ' x: '); near(stop[1], expected[1], 1e-9, label + ' y: ');
  near(gapTo(RECTS[id], stop[0], stop[1]), RADIUS, 1e-9, label + ' gap: ');
  const {player, trip} = snap(run.sim);
  assert.equal(player.currentSpeed, 0); assert.equal(trip, null);
  return stop;
}

test('AT-65', 'Straight hits on all four sides of a wall and a pillar stop 14px from the surface', () => {
  for (const item of SIDE_CASES) stopCase(runner(), item);
  // Hit distance on all 32 faces: start 60px outside each face center, heading inward.
  const sim = simulate();
  let faces = 0;
  for (const rect of Object.values(RECTS)) {
    const cx = rect.x + rect.width / 2, cy = rect.y + rect.height / 2;
    for (const [nx, ny, fx, fy] of [[0, -1, cx, rect.y], [0, 1, cx, rect.y + rect.height],
        [-1, 0, rect.x, cy], [1, 0, rect.x + rect.width, cy]]) {
      const hit = sim.evaluate('findFirstHitDistance(' + [fx + nx * 60, fy + ny * 60, -nx, -ny, 200] + ')');
      near(hit, 46, 1e-9, 'face hit: ');
      faces++;
    }
  }
  assert.equal(faces, 32);
  return '8 walked side hits stop at 14px; findFirstHitDistance returns 46 on all ' + faces + ' faces of 8 obstacles';
});

test('AT-66', 'Oblique and corner hits stop at the true contact point, not a box', () => {
  const evidence = [];
  for (const item of ANGLE_CASES) {
    const stop = stopCase(runner(), item);
    if (item[5]) assert(Math.hypot(stop[0] - item[5][0], stop[1] - item[5][1]) > 1, item[0] + ' matched box result');
    evidence.push(item[0] + ' (' + stop.map(v => v.toFixed(4)).join(',') + ')');
  }
  return evidence.join('; ') + '; rounded corners differ from box stops';
});

test('AT-67', 'Centre and grazing passages through the north corridor and south gap', () => {
  const routes = [
    ['north centre', [[1000, 150]], null],
    ['south centre', [[1000, 1700]], null],
    ['north x=795', [[795, 800], [795, 150]], 15],
    ['south x=865', [[865, 1200], [865, 1700]], 15],
    ['south x=1135', [[1135, 1200], [1135, 1700]], 15],
    ['north x=794', [[794, 800], [794, 150]], 14],
    ['south x=864', [[864, 1200], [864, 1700]], 14],
    ['south x=1136', [[1136, 1200], [1136, 1700]], 14]
  ];
  for (const [label, legs, clearance] of routes) {
    const run = runner();
    prepare(run, legs);
    assert(run.smallest >= RADIUS - EPS);
    if (clearance) near(run.smallest, clearance, 1e-9, label + ' clearance: ');
  }
  return '8 routes arrive exactly: centres of both gaps, grazes at 15px and exactly 14px';
});

test('AT-68', 'Clicks inside obstacles are ignored; a click in the 14px band stops at the surface', () => {
  const run = runner(), {sim} = run;
  prepare(run, [[600, 940]]);
  for (let i = 0; i < 120; i++) run.frame(); // Let the camera settle before clicking.
  let ignored = 0;
  function ignoredClick(x, y) {
    const before = snap(sim); run.click(x, y);
    assert.deepEqual(snap(sim), before, 'Click inside obstacle changed state at ' + x + ',' + y);
    ignored++;
  }
  ignoredClick(440, 940); ignoredClick(480, 940); // pillar-sw centre and its edge, at rest
  run.frame(); assert.equal(markers(sim).length, 0);
  run.click(600, 1100); run.frame(); run.frame();
  ignoredClick(440, 940); // while walking
  assert.deepEqual(run.settle(), [600, 1100]);
  prepare(run, [[600, 800], [600, 450]]);
  for (let i = 0; i < 120; i++) run.frame();
  ignoredClick(740, 475); // corridor-left centre, at rest
  run.click(600, 650); run.frame(); run.frame();
  ignoredClick(740, 475); // while walking
  assert.deepEqual(run.settle(), [600, 650]);
  prepare(run, [[600, 940]]);
  for (let i = 0; i < 120; i++) run.frame();
  run.click(490, 940); // open floor 10px from pillar-sw
  assert.deepEqual(sim.state().destination, {x: 490, y: 940});
  run.frame(); assert.equal(markers(sim).length, 1);
  assert.deepEqual(run.settle(), [494, 940]);
  assert.equal(markers(sim).length, 0);
  return ignored + ' clicks inside pillar-sw/corridor-left ignored at rest and while walking; band click stopped at (494,940), marker cleared';
});

test('AT-69', 'After contact: back off and walk parallel; repeated clicks into the wall do not move', () => {
  const run = runner(), {sim} = run;
  prepare(run, [[600, 800], [600, 450]]);
  assert.deepEqual(run.go(900, 450), [686, 450]);
  assert.deepEqual(run.go(600, 450), [600, 450]);
  assert.deepEqual(run.go(900, 450), [686, 450]);
  assert.deepEqual(run.go(686, 300), [686, 300]);
  near(run.smallest, RADIUS, 1e-9, 'parallel clearance: ');
  for (let i = 0; i < 120; i++) run.frame();
  for (let attempt = 0; attempt < 3; attempt++) {
    run.click(900, 300);
    const {player, destination, trip} = snap(sim);
    assert.deepEqual([player.x, player.y], [686, 300]);
    assert.equal(destination, null); assert.equal(trip, null);
    assert.equal(player.currentSpeed, 0); assert.equal(player.facingAngle, 0);
    for (let i = 0; i < 20; i++) {
      run.frame();
      assert.deepEqual(run.pos(), [686, 300]); assert.equal(sim.state().destination, null);
    }
  }
  return 'Backed off to (600,450), walked parallel at exactly 14px to (686,300); 3 clicks into the wall turned to 0 rad without moving';
});

// Contact with the left face (x=1206) of corridor-right on the retarget line.
function retargetCase(run) {
  run.set(1000, 150); run.untilTime(1000);
  const p = sim0(run).player;
  near(p.x, 1000, 1e-8); near(p.y, 802, 1e-8); near(p.currentSpeed, 220, 1e-8);
  const target = {x: 1400, y: 1598 / 3};
  run.set(target.x, target.y);
  near(sim0(run).player.currentSpeed, 220, 1e-8, 'speed after retarget: ');
  const length = Math.hypot(target.x - p.x, target.y - p.y);
  const ux = (target.x - p.x) / length, uy = (target.y - p.y) / length;
  const s = (1206 - p.x) / ux, expected = [1206, p.y + uy * s];
  let lastSpeed = 0;
  for (let i = 0; i < 2000 && run.sim.state().destination; i++) {
    lastSpeed = sim0(run).player.currentSpeed; run.frame();
  }
  const stop = run.pos();
  near(stop[0], expected[0]); near(stop[1], expected[1]);
  assert.equal(sim0(run).player.currentSpeed, 0);
  return {stop, expected, lastSpeed};
}
function sim0(run) { return snap(run.sim); }

test('AT-70', 'Retarget at full speed into a wall stops at contact', () => {
  const {stop, expected, lastSpeed} = retargetCase(runner());
  near(lastSpeed, 220, 1e-8, 'speed on the frame before contact: ');
  near(expected[1], 663.2933333333334, 1e-9);
  return 'Retarget at (1000,802) kept 220px/s; stopped at (' + stop.map(v => v.toFixed(4)).join(',') + ') with speed 0';
});

test('AT-71', 'Stop points match at 30/60/120/144 FPS, with long frames and end-time crossing', () => {
  const cases = [...SIDE_CASES, ...ANGLE_CASES];
  const stops = fps => [...cases.map(item => stopCase(runner({fps}), item)), retargetCase(runner({fps})).stop];
  const reference = stops(144);
  for (const fps of [30, 60, 120]) {
    stops(fps).forEach((stop, i) => { near(stop[0], reference[i][0]); near(stop[1], reference[i][1]); });
  }
  // 12-second frame gap (capped to 0.1s) in the middle of a trip into corridor-left.
  const paused = runner();
  prepare(paused, [[600, 800], [600, 450]]);
  paused.set(900, 450); paused.frameAt(paused.time + 100); paused.frameAt(paused.time + 12000);
  assert.deepEqual(paused.settle(), [686, 450]);
  // 100ms frames: the frame that reaches endTime must stop at the surface, not at (490,940).
  const crossing = runner({step: 100});
  prepare(crossing, [[600, 940]]);
  crossing.set(490, 940);
  for (let i = 0; i < 6; i++) crossing.frame();
  near(crossing.pos()[0], 495.5, 1e-9, 't=0.6 x: ');
  crossing.frame();
  assert.deepEqual(crossing.pos(), [494, 940]);
  assert.equal(crossing.sim.state().destination, null);
  return reference.length + ' stop points equal at 30/60/120/144 FPS (<=1e-9); 12s gap and endTime-crossing frame stop at the surface';
});

test('AT-72', 'No overlap on any frame under seeded random clicks', () => {
  let seed = 4242;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const configs = [{fps: 30}, {fps: 60}, {fps: 144}, {step: 100}, {step: 100, gaps: true}];
  const rects = Object.values(RECTS);
  let frames = 0, rejected = 0, stops = 0;
  for (const config of configs) {
    const run = runner(config), {sim} = run;
    for (let n = 0; n < 200; n++) {
      const camera = sim.evaluate('camera');
      let sx = random() * 960, sy = random() * 540;
      if (n % 5 === 0) { // aim at an obstacle interior when it is on screen
        const r = rects[Math.floor(random() * rects.length)];
        const tx = r.x + 1 + random() * (r.width - 2) - camera.x, ty = r.y + 1 + random() * (r.height - 2) - camera.y;
        if (tx >= 0 && tx < 960 && ty >= 0 && ty < 540) { sx = tx; sy = ty; }
      }
      const before = snap(sim);
      sim.click(sx, sy);
      if (inside(camera.x + sx, camera.y + sy)) {
        assert.deepEqual(snap(sim), before, 'Click inside obstacle changed state');
        rejected++;
      }
      const count = Math.floor(random() * 30);
      for (let i = 0; i < count; i++) {
        const wasMoving = sim.state().destination;
        if (config.gaps && random() < 0.05) run.frameAt(run.time + 12000); else run.frame();
        const now = sim.state();
        if (wasMoving && !now.destination && (now.player.x !== wasMoving.x || now.player.y !== wasMoving.y)) stops++;
      }
    }
    frames += run.frames;
  }
  assert(rejected > 0 && stops > 0);
  return frames + ' frames across 5 clock configs with no overlap; ' + rejected + ' inside clicks ignored; ' + stops + ' collision stops';
});

test('AT-73', 'Regression of the eight existing suites', () => {
  const expected = {
    'step1-tests.cjs': [10, 3], 'step2-tests.cjs': [23, 1], 'step3-tests.cjs': [8, 1],
    'camera-tests.cjs': [8, 1], 'destination-tests.cjs': [8, 1], 'edge-tests.cjs': [5, 0],
    'integration-tests.cjs': [8, 0], 'obstacle-tests.cjs': [8, 0]
  };
  let pass = 0, notRun = 0;
  for (const [file, [wantPass, wantNotRun]] of Object.entries(expected)) {
    const run = spawnSync(process.execPath, [path.join(__dirname, file)], {encoding: 'utf8', timeout: 300000});
    assert.equal(run.status, 0, file + ' exit code ' + run.status);
    let passed, skipped;
    if (file === 'edge-tests.cjs') {
      passed = (run.stdout.match(/^Pass:/gm) || []).length; skipped = 0;
      assert(!/Fail/.test(run.stdout));
    } else {
      const report = JSON.parse(run.stdout.slice(run.stdout.indexOf('{')));
      const statuses = report.results.map(r => r.status);
      assert.equal(statuses.filter(s => s === 'Fail').length, 0, file);
      passed = statuses.filter(s => s === 'Pass').length; skipped = statuses.filter(s => s === 'Not Run').length;
      const ids = Object.fromEntries(report.results.map(r => [r.id, r]));
      if (file === 'step1-tests.cjs') {
        assert.equal(ids['AT-08'].status, 'Pass'); assert.equal(ids['AT-08'].name, 'Step 4.2 scope');
        assert.equal(ids['QA-01'].status, 'Pass');
      }
      if (file === 'step2-tests.cjs') assert.equal(ids['S2-16'].status, 'Pass');
    }
    assert.deepEqual([passed, skipped], [wantPass, wantNotRun], file);
    pass += passed; notRun += skipped;
  }
  assert.deepEqual([pass, notRun], [78, 7]);
  return '8 suites exit 0: 78 Pass, 0 Fail, 7 Not Run; AT-08 Step 4.2 scope, QA-01 and S2-16 pass';
});

test('AT-74', 'Collision keeps drawing, camera, clamping and edge trims unchanged', () => {
  const palette = new Set(['#1b1820', '#45404a', '#29252e', '#ffdc72', '#99815a', '#514957', '#6b626f',
    '#918796', '#b7c5d1', '#344153', '#fff0bb']);
  const signature = calls => calls
    .filter(c => !(c.strokeColor === '#302b33' && ['moveTo', 'lineTo'].includes(c.method)))
    .filter(c => !(c.method === 'fillRect' && c.color === '#29252e'))
    .map(c => c.method + ':' + (['fillRect', 'fill'].includes(c.method) ? c.color : c.strokeColor));
  // Independent camera smoothing formula (GDD 19.2) to compare against the stop frame.
  function follow(current, startTarget, endTarget, dt, maximum) {
    const amount = 8 * dt, blend = -Math.expm1(-amount);
    const weight = amount < 0.0001 ? amount / 2 - amount * amount / 6 : 1 - blend / amount;
    const next = current + (startTarget - current) * blend + (endTarget - startTarget) * weight;
    if (Math.abs(endTarget - next) < 0.00001) return endTarget;
    return Math.max(0, Math.min(next, maximum));
  }
  const target = p => ({x: Math.max(0, Math.min(p.x - 480, 1040)), y: Math.max(0, Math.min(p.y - 270, 1460))});
  const run = runner(), {sim} = run;
  prepare(run, [[600, 800], [600, 450]]);
  run.set(900, 450);
  let stopFrame = null;
  for (let i = 0; i < 2000 && sim.state().destination; i++) {
    const before = snap(sim), t0 = run.time;
    run.frame();
    if (!sim.state().destination) {
      const after = snap(sim), dt = (run.time - t0) / 1000;
      const start = target(before.player), end = target(after.player);
      near(after.camera.x, follow(before.camera.x, start.x, end.x, dt, 1040), 1e-9, 'camera x: ');
      near(after.camera.y, follow(before.camera.y, start.y, end.y, dt, 1460), 1e-9, 'camera y: ');
      stopFrame = sim.calls.slice();
    }
  }
  assert(stopFrame, 'No stop frame');
  for (const c of stopFrame) {
    if (['fillRect', 'fill'].includes(c.method)) assert(palette.has(c.color), 'New fill colour ' + c.color);
    if (c.method === 'stroke') assert(['#302b33', '#e2bb65'].includes(c.strokeColor), 'New stroke ' + c.strokeColor);
  }
  const arcs = stopFrame.filter(c => c.method === 'arc');
  assert.equal(arcs.length, 1); assert.equal(arcs[0].args[2], 13);
  const firstObstacle = stopFrame.findIndex(c => c.color === '#514957');
  assert(stopFrame[0].color === '#1b1820' && firstObstacle > 0 && firstObstacle < stopFrame.indexOf(arcs[0]));
  run.frame();
  assert.deepEqual(signature(stopFrame), signature(sim.calls), 'Stop frame differs from the following idle frame');
  // World clamp happens before the collision test.
  const clamp = runner();
  prepare(clamp, [[740, 760]]);
  clamp.set(740, -100);
  assert.deepEqual(clamp.sim.state().destination, {x: 740, y: 14});
  assert.deepEqual(clamp.settle(), [740, 714]);
  // Gold edge trims still light at a corner reached through an open hub.
  const corner = runner();
  prepare(corner, [[1000, 150], [14, 14]]);
  for (let i = 0; i < 300; i++) corner.frame();
  assert.equal(corner.sim.calls.filter(c => c.method === 'fillRect' && c.color === '#ffdc72').length, 2);
  return 'Stop frame: known colours, one warrior arc, obstacles before warrior, same commands as the next idle frame; camera matches formula; (740,-100) clamps to (740,14) then stops at (740,714); corner trims lit';
});

const totals = Object.fromEntries(['Pass', 'Fail', 'Blocked', 'Not Run'].map(s => [s, results.filter(r => r.status === s).length]));
console.log(JSON.stringify({totals, results}, null, 2));
process.exitCode = totals.Fail ? 1 : 0;

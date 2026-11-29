// Run: cd browser-tests && npm test
// Automated browser checks BT-57–BT-66 from GDD section 23.6 (tables A/B and step lists).
// Playwright drives the installed Chrome (channel "chrome", headed) on index.html via file://.
// The game is never modified: tests only read and call existing globals
// (player, destination, trip, camera, canvas, context, setDestination) through page.evaluate,
// and use page.mouse.click where a real mouse is required.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');

const GAME_URL = pathToFileURL(path.resolve(__dirname, '..', 'index.html')).href;
const OUTPUT = path.join(__dirname, 'output');
const LEG_TIMEOUT = 15000;
const TOLERANCE = 0.01;
const RADIUS = 14;
const EPS = 1e-9;

// Independent copy of the obstacle layout (GDD 22.7), used for overlap and contact checks.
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
const gapTo = (r, x, y) => Math.hypot(Math.max(r.x - x, 0, x - r.x - r.width), Math.max(r.y - y, 0, y - r.y - r.height));
const minGap = (x, y) => Math.min(...Object.values(RECTS).map(r => gapTo(r, x, y)));

// GDD 23.6 table A (BT-57) and table B (BT-58): [code, obstacle, side, waypoints, click, expected stop].
const TABLE_A = [
  ['A1', 'corridor-left', 'top', [[1000, 150], [740, 150]], [740, 760], [740, 236]],
  ['A2', 'corridor-left', 'bottom', [[740, 760]], [740, 150], [740, 714]],
  ['A3', 'corridor-left', 'left', [[600, 800], [600, 450]], [900, 450], [686, 450]],
  ['A4', 'corridor-left', 'right', [[900, 450]], [600, 450], [794, 450]],
  ['A5', 'corridor-right', 'top', [[1000, 150], [1260, 150]], [1260, 760], [1260, 236]],
  ['A6', 'corridor-right', 'bottom', [[1260, 760]], [1260, 150], [1260, 714]],
  ['A7', 'corridor-right', 'left', [[1100, 450]], [1400, 450], [1206, 450]],
  ['A8', 'corridor-right', 'right', [[1400, 800], [1400, 450]], [1100, 450], [1314, 450]],
  ['A9', 'lower-left', 'top', [[625, 1200]], [625, 1500], [625, 1286]],
  ['A10', 'lower-left', 'bottom', [[1000, 1700], [625, 1500]], [625, 1200], [625, 1394]],
  ['A11', 'lower-left', 'left', [[300, 1100], [300, 1340]], [900, 1340], [386, 1340]],
  ['A12', 'lower-left', 'right', [[1000, 1340]], [300, 1340], [864, 1340]],
  ['A13', 'lower-right', 'top', [[1375, 1200]], [1375, 1500], [1375, 1286]],
  ['A14', 'lower-right', 'bottom', [[1000, 1700], [1375, 1500]], [1375, 1200], [1375, 1394]],
  ['A15', 'lower-right', 'left', [[1000, 1340]], [1700, 1340], [1136, 1340]],
  ['A16', 'lower-right', 'right', [[1700, 1100], [1700, 1340]], [1100, 1340], [1614, 1340]]
];
const TABLE_B = [
  ['B1', 'pillar-nw', 'top', [[600, 800], [600, 400], [440, 400]], [440, 700], [440, 486]],
  ['B2', 'pillar-nw', 'bottom', [[600, 800], [440, 800]], [440, 400], [440, 594]],
  ['B3', 'pillar-nw', 'left', [[600, 800], [300, 800], [300, 540]], [600, 540], [386, 540]],
  ['B4', 'pillar-nw', 'right', [[600, 800], [600, 540]], [300, 540], [494, 540]],
  ['B5', 'pillar-sw', 'top', [[600, 800], [440, 800]], [440, 1100], [440, 886]],
  ['B6', 'pillar-sw', 'bottom', [[440, 1100]], [440, 800], [440, 994]],
  ['B7', 'pillar-sw', 'left', [[300, 1100], [300, 940]], [600, 940], [386, 940]],
  ['B8', 'pillar-sw', 'right', [[600, 940]], [300, 940], [494, 940]],
  ['B9', 'pillar-ne', 'top', [[1400, 800], [1400, 400], [1560, 400]], [1560, 700], [1560, 486]],
  ['B10', 'pillar-ne', 'bottom', [[1400, 800], [1560, 800]], [1560, 400], [1560, 594]],
  ['B11', 'pillar-ne', 'left', [[1400, 800], [1400, 540]], [1700, 540], [1506, 540]],
  ['B12', 'pillar-ne', 'right', [[1400, 800], [1700, 800], [1700, 540]], [1400, 540], [1614, 540]],
  ['B13', 'pillar-se', 'top', [[1560, 800]], [1560, 1100], [1560, 886]],
  ['B14', 'pillar-se', 'bottom', [[1560, 1100]], [1560, 800], [1560, 994]],
  ['B15', 'pillar-se', 'left', [[1400, 940]], [1700, 940], [1506, 940]],
  ['B16', 'pillar-se', 'right', [[1700, 1050], [1700, 940]], [1400, 940], [1614, 940]]
];
const r2 = RADIUS * Math.SQRT1_2, r96 = Math.sqrt(96);
const TABLE_C = [ // BT-59
  ['C1', 'corridor-right', 'oblique', [[1100, 500]], [1400, 350], [1206, 447]],
  ['C2', 'pillar-sw', 'corner', [[600, 1100]], [350, 850], [480 + r2, 980 + r2]],
  ['C3', 'pillar-sw', 'graze', [[600, 990]], [300, 990], [480 + r96, 990]],
  ['C4', 'pillar-se', 'corner', [[1400, 1100]], [1650, 850], [1520 - r2, 980 + r2]],
  ['C5', 'pillar-se', 'graze', [[1400, 990]], [1700, 990], [1520 - r96, 990]]
];
const PASSAGES = [ // BT-60: [code, legs, expected clearance or null]
  ['P1', [[1000, 150]], null], ['P2', [[1000, 1700]], null],
  ['P3', [[795, 800], [795, 150]], 15], ['P4', [[794, 800], [794, 150]], 14],
  ['P5', [[865, 1200], [865, 1700]], 15], ['P6', [[864, 1200], [864, 1700]], 14],
  ['P7', [[1135, 1200], [1135, 1700]], 15], ['P8', [[1136, 1200], [1136, 1700]], 14],
  ['P9', [[1205, 800], [1205, 150]], 15], ['P10', [[1206, 800], [1206, 150]], 14]
];

// ---------- result rows ----------
const rows = [];
const issues = [];
function record(bt, sub, status, expected, actual, note = '') {
  rows.push({bt, sub, status, expected, actual, note});
  console.log(`[${status}] ${bt} ${sub} | expected ${expected} | actual ${actual}${note ? ' | ' + note : ''}`);
}
const fmt = (x, y) => `(${+x.toFixed(4)},${+y.toFixed(4)})`;
const fmtPoint = p => fmt(p[0], p[1]);
class Blocked extends Error {}
class StepFail extends Error {}

// ---------- page helpers ----------
// Runs inside the page: samples the player every animation frame (overlap, frame gaps, speed).
function installSampler(rects) {
  const b = window.__bt = {frames: 0, minGap: Infinity, overlaps: [], lastTs: null, maxFrameGap: 0, speeds: [], visibility: [], intervals: []};
  const gap = (r, x, y) => Math.hypot(Math.max(r.x - x, 0, x - r.x - r.width), Math.max(r.y - y, 0, y - r.y - r.height));
  document.addEventListener('visibilitychange', () => b.visibility.push([performance.now(), document.visibilityState]));
  function sample(ts) {
    if (b.lastTs !== null) {
      b.maxFrameGap = Math.max(b.maxFrameGap, ts - b.lastTs);
      b.intervals.push(ts - b.lastTs);
      if (b.intervals.length > 60) b.intervals.shift();
    }
    b.lastTs = ts;
    b.frames++;
    const x = player.x, y = player.y;
    for (const r of rects) {
      const g = gap(r, x, y);
      if (g < b.minGap) b.minGap = g;
      if (g < 14 - 1e-9 && b.overlaps.length < 20) b.overlaps.push([x, y, g]);
    }
    b.speeds.push([performance.now(), player.currentSpeed]);
    if (b.speeds.length > 2000) b.speeds.shift();
    requestAnimationFrame(sample);
  }
  requestAnimationFrame(sample);
}
// Chrome drops a page that is not the active tab, or whose window is in the background, to ~1 fps.
// With the game's 0.1 s delta cap that slows walking tenfold, so keep the game tab in front
// and label any timeout that happens while frames are throttled.
let throttled = false;
async function frameMedian(page) {
  const intervals = await page.evaluate(() => (window.__bt ? window.__bt.intervals.slice() : []));
  if (!intervals.length) return Infinity;
  intervals.sort((a, b) => a - b);
  return intervals[intervals.length >> 1];
}
async function waitFor(page, predicate, timeout, label) {
  try {
    await page.waitForFunction(predicate, null, {timeout, polling: 'raf'});
  } catch {
    const median = await frameMedian(page);
    if (median > 100) {
      throttled = true;
      throw new StepFail(`${label}; Chrome throttled rAF (median ${median.toFixed(0)} ms per frame), not a game result`);
    }
    throw new StepFail(label);
  }
}
async function fresh(page) {
  await page.bringToFront();
  await page.goto(GAME_URL);
  await page.waitForFunction(() => typeof player === 'object' && typeof setDestination === 'function' && typeof camera === 'object');
  await page.evaluate(installSampler, Object.values(RECTS));
}
const snapshot = page => page.evaluate(() => ({
  player: {...player}, camera: {...camera},
  destination: destination && {...destination}, trip: trip && {...trip}
}));
const sampler = page => page.evaluate(() => ({...window.__bt, speeds: undefined}));
const resetSampler = page => page.evaluate(() => { window.__bt.minGap = Infinity; window.__bt.overlaps = []; });
const setDest = (page, [x, y]) => page.evaluate(([x, y]) => setDestination({x, y}), [x, y]);
async function waitIdle(page, timeout = LEG_TIMEOUT, label = 'timeout >15s') {
  await waitFor(page, () => trip === null, timeout, label);
}
async function waitCamera(page) {
  await waitFor(page, () => camera.x === Math.max(0, Math.min(player.x - 480, 1040)) &&
    camera.y === Math.max(0, Math.min(player.y - 270, 1460)), 8000, 'camera did not settle within 8s');
}
async function assertNoOverlap(page, label) {
  const s = await sampler(page);
  if (s.overlaps.length) throw new StepFail(`${label}: overlap at ${s.overlaps.slice(0, 3).map(o => fmt(o[0], o[1]) + ' gap ' + o[2].toFixed(6)).join('; ')}`);
  return s;
}
// Walks the waypoints in order. A stop before a waypoint means the waypoint list is wrong: Blocked.
async function prepare(page, legs) {
  for (const [x, y] of legs) {
    await page.bringToFront();
    await setDest(page, [x, y]);
    await waitIdle(page, LEG_TIMEOUT, `timeout >15s on the way to waypoint ${fmt(x, y)}`);
    const {player} = await snapshot(page);
    if (Math.abs(player.x - x) > TOLERANCE || Math.abs(player.y - y) > TOLERANCE)
      throw new Blocked(`stopped at ${fmt(player.x, player.y)} before waypoint ${fmt(x, y)} (จุดแวะผิด)`);
    await assertNoOverlap(page, 'waypoint ' + fmt(x, y));
  }
}
// World point -> page coordinates, using camera and the canvas box including borders and CSS scaling.
async function mouseWorld(page, x, y) {
  const p = await page.evaluate(([x, y]) => {
    const rect = canvas.getBoundingClientRect(), style = getComputedStyle(canvas);
    const left = parseFloat(style.borderLeftWidth), right = parseFloat(style.borderRightWidth);
    const top = parseFloat(style.borderTopWidth), bottom = parseFloat(style.borderBottomWidth);
    const width = rect.width - left - right, height = rect.height - top - bottom;
    const sx = x - camera.x, sy = y - camera.y;
    return {sx, sy, px: rect.left + left + sx * width / 960, py: rect.top + top + sy * height / 540};
  }, [x, y]);
  if (!(p.sx >= 0 && p.sx < 960 && p.sy >= 0 && p.sy < 540))
    throw new Blocked(`click point ${fmt(x, y)} is off screen (canvas ${p.sx.toFixed(1)},${p.sy.toFixed(1)})`);
  await page.mouse.click(p.px, p.py);
  return p;
}
// After a collision stop: destination null, speed 0, unchanged after 1 s; screenshot.
async function verifyCollisionStop(page, shot) {
  const first = await snapshot(page);
  if (first.destination !== null) throw new StepFail('destination is not null after stop');
  if (first.player.currentSpeed !== 0) throw new StepFail('currentSpeed is ' + first.player.currentSpeed);
  await page.waitForTimeout(1000);
  const later = await snapshot(page);
  if (later.player.x !== first.player.x || later.player.y !== first.player.y)
    throw new StepFail(`moved after stop: ${fmt(first.player.x, first.player.y)} -> ${fmt(later.player.x, later.player.y)}`);
  await page.screenshot({path: path.join(OUTPUT, shot + '.png')});
  return first.player;
}
const near = (a, b) => Math.abs(a - b) <= TOLERANCE;
// Independent numeric contact point: march along the segment, then bisect to the 14px contact.
function firstContact(start, dest) {
  const dx = dest.x - start.x, dy = dest.y - start.y, length = Math.hypot(dx, dy);
  const ux = dx / length, uy = dy / length, g = s => minGap(start.x + ux * s, start.y + uy * s);
  let previous = 0;
  for (let s = 0.25; s <= length; s += 0.25) {
    if (g(s) < RADIUS) {
      let low = previous, high = s;
      for (let i = 0; i < 80; i++) { const mid = (low + high) / 2; if (g(mid) < RADIUS) high = mid; else low = mid; }
      return {x: start.x + ux * low, y: start.y + uy * low};
    }
    previous = s;
  }
  return {...dest};
}
async function step(bt, sub, expected, run) {
  try {
    const {status = 'Pass', actual, note = ''} = await run();
    record(bt, sub, status, expected, actual, note);
  } catch (error) {
    if (error instanceof Blocked) record(bt, sub, 'Blocked', expected, '-', error.message);
    else { record(bt, sub, 'Fail', expected, '-', error.message.split('\n')[0]); issues.push({bt, sub, error: error.message}); }
  }
}

// Runs a self-contained group once more if Chrome throttled frames (not a game result).
// Discarded rows are printed, and every rerun is listed in the report.
const retries = [];
async function group(page, label, run) {
  const start = rows.length, issueStart = issues.length;
  throttled = false;
  await run();
  if (!throttled) return;
  const dropped = rows.splice(start);
  issues.splice(issueStart);
  console.log(`[retry] ${label}: Chrome throttled frames, rerunning once with the game tab in front; discarded: ${dropped.map(r => r.sub + '=' + r.status).join(', ')}`);
  throttled = false;
  await page.bringToFront();
  await page.waitForTimeout(1000);
  await run();
  for (const r of rows.slice(start)) r.note = (r.note ? r.note + '; ' : '') + 'รันซ้ำ 1 ครั้งเพราะ Chrome ลดเฟรม';
  retries.push({label, discarded: dropped.map(r => ({sub: r.sub, status: r.status, note: r.note}))});
}

// ---------- BT-57 / BT-58 / BT-59: stop rows ----------
async function stopRow(page, bt, [code, id, side, legs, click, expected]) {
  await step(bt, `${code} ${id} ${side}`, fmtPoint(expected), async () => {
    await fresh(page);
    await prepare(page, legs);
    await resetSampler(page);
    await setDest(page, click);
    const accepted = (await snapshot(page)).destination;
    if (!accepted || accepted.x !== click[0] || accepted.y !== click[1]) throw new StepFail('open-floor click not accepted: ' + JSON.stringify(accepted));
    await page.bringToFront();
    await waitIdle(page, LEG_TIMEOUT, 'timeout >15s after click');
    const s = await assertNoOverlap(page, 'collision leg');
    const p = await verifyCollisionStop(page, `${bt}-${id}-${side}`);
    const gap = gapTo(RECTS[id], p.x, p.y);
    const actual = `${fmt(p.x, p.y)} gap ${gap.toFixed(6)} minGap ${s.minGap.toFixed(6)}`;
    if (!near(p.x, expected[0]) || !near(p.y, expected[1])) {
      issues.push({bt, sub: code, error: 'stop differs', shot: `${bt}-${id}-${side}.png`});
      return {status: 'Fail', actual, note: 'จุดหยุดต่างจากตาราง ดูภาพ ' + `${bt}-${id}-${side}.png`};
    }
    return {actual};
  });
}

// ---------- BT-60 passages ----------
async function passageRow(page, [code, legs, clearance]) {
  const target = legs[legs.length - 1];
  await step('BT-60', code + (clearance ? ` x=${target[0]} (ระยะ ${clearance})` : ' กลางช่อง'), fmtPoint(target) + (clearance ? ` minGap ${clearance}` : ''), async () => {
    await fresh(page);
    await prepare(page, legs.slice(0, -1));
    await resetSampler(page);
    await setDest(page, target);
    await page.bringToFront();
    await waitIdle(page);
    const s = await assertNoOverlap(page, 'passage');
    const {player} = await snapshot(page);
    const actual = `${fmt(player.x, player.y)} minGap ${s.minGap.toFixed(6)}`;
    if (!near(player.x, target[0]) || !near(player.y, target[1])) throw new StepFail('stopped early at ' + actual);
    if (clearance && Math.abs(s.minGap - clearance) > TOLERANCE) throw new StepFail('clearance ' + s.minGap);
    return {actual};
  });
}

// ---------- BT-61 clicks inside obstacles (real mouse) ----------
const sameTrip = (a, b) => (a === null && b === null) || (a && b && Object.keys(a).every(k => k === 'elapsed' || a[k] === b[k]));
async function ignoredClick(page, x, y, moving) {
  const before = await snapshot(page);
  const tBefore = await page.evaluate(() => performance.now());
  await mouseWorld(page, x, y);
  const tAfter = await page.evaluate(() => performance.now());
  const after = await snapshot(page);
  const problems = [];
  if (JSON.stringify(after.destination) !== JSON.stringify(before.destination)) problems.push('destination changed');
  if (!sameTrip(before.trip, after.trip)) problems.push('trip changed');
  if (after.player.facingAngle !== before.player.facingAngle) problems.push('facingAngle changed');
  if (!moving && (after.player.x !== before.player.x || after.player.y !== before.player.y)) problems.push('position changed');
  let speedNote = '';
  if (moving) {
    await page.waitForTimeout(100);
    const speeds = await page.evaluate(() => window.__bt.speeds);
    const prior = speeds.filter(s => s[0] < tBefore).pop(), next = speeds.find(s => s[0] > tAfter);
    if (!prior || !next) problems.push('no speed samples around click');
    else if (next[1] < prior[1] - 1e-6) problems.push(`speed dropped ${prior[1]} -> ${next[1]}`);
    else speedNote = ` speed ${prior[1].toFixed(2)}→${next[1].toFixed(2)}`;
  }
  if (problems.length) throw new StepFail(problems.join(', '));
  return `unchanged${speedNote}`;
}
async function bt61(page) {
  const bt = 'BT-61';
  let ok = true;
  try { await fresh(page); await prepare(page, [[600, 940]]); await waitCamera(page); }
  catch (e) { ok = false; record(bt, 'setup (600,940)', e instanceof Blocked ? 'Blocked' : 'Fail', '(600,940)', '-', e.message); }
  if (!ok) return;
  await step(bt, '2 คลิกกลาง pillar-sw (440,940) ขณะยืน', 'ไม่เปลี่ยน', async () => ({actual: await ignoredClick(page, 440, 940, false)}));
  await step(bt, '3 คลิกเส้นขอบ (480,940) ขณะยืน', 'ไม่เปลี่ยน', async () => ({actual: await ignoredClick(page, 480, 940, false)}));
  await step(bt, '4 คลิก (440,940) ระหว่างเดินไป (600,1100)', 'ไม่เปลี่ยน ความเร็วต่อเนื่อง ถึง (600,1100)', async () => {
    await mouseWorld(page, 600, 1100);
    const dest = (await snapshot(page)).destination;
    if (!dest) throw new StepFail('walk click not accepted');
    await page.waitForTimeout(200);
    const result = await ignoredClick(page, 440, 940, true);
    await waitIdle(page);
    const {player} = await snapshot(page);
    if (player.x !== dest.x || player.y !== dest.y) throw new StepFail('did not reach ' + fmt(dest.x, dest.y));
    return {actual: result + ' arrived ' + fmt(player.x, player.y)};
  });
  await step(bt, '5 คลิกกลาง corridor-left (740,475) ขณะยืน', 'ไม่เปลี่ยน', async () => {
    await prepare(page, [[600, 800], [600, 450]]); await waitCamera(page);
    return {actual: await ignoredClick(page, 740, 475, false)};
  });
  await step(bt, '6 คลิก (740,475) ระหว่างเดินไป (600,650)', 'ไม่เปลี่ยน ความเร็วต่อเนื่อง ถึง (600,650)', async () => {
    await mouseWorld(page, 600, 650);
    const dest = (await snapshot(page)).destination;
    if (!dest) throw new StepFail('walk click not accepted');
    await page.waitForTimeout(150);
    const result = await ignoredClick(page, 740, 475, true);
    await waitIdle(page);
    const {player} = await snapshot(page);
    if (player.x !== dest.x || player.y !== dest.y) throw new StepFail('did not reach ' + fmt(dest.x, dest.y));
    return {actual: result + ' arrived ' + fmt(player.x, player.y)};
  });
  await step(bt, '7 คลิกแถบ 14 (490,940)', '(494,940)', async () => {
    await prepare(page, [[600, 940]]); await waitCamera(page); await resetSampler(page);
    const start = (await snapshot(page)).player;
    await mouseWorld(page, 490, 940);
    const dest = (await snapshot(page)).destination;
    if (!dest || Math.abs(dest.x - 490) > 1 || Math.abs(dest.y - 940) > 1) throw new StepFail('band click not accepted: ' + JSON.stringify(dest));
    await waitIdle(page);
    await assertNoOverlap(page, 'band');
    const p = await verifyCollisionStop(page, 'BT-61-pillar-sw-band');
    const expected = firstContact(start, dest);
    const actual = `${fmt(p.x, p.y)} (mouse destination ${fmt(dest.x, dest.y)}, contact for that line ${fmt(expected.x, expected.y)})`;
    if (!near(p.x, expected.x) || !near(p.y, expected.y) || !near(p.x, 494)) throw new StepFail('stop ' + actual);
    return {actual};
  });
}

// ---------- BT-62 after contact ----------
async function bt62(page) {
  const bt = 'BT-62';
  try { await fresh(page); await prepare(page, [[600, 800], [600, 450]]); }
  catch (e) { record(bt, 'setup', e instanceof Blocked ? 'Blocked' : 'Fail', '(600,450)', '-', e.message); return; }
  const hit = (n) => step(bt, `${n} สั่ง (900,450) ชนด้านซ้าย corridor-left`, '(686,450)', async () => {
    await resetSampler(page); await setDest(page, [900, 450]); await waitIdle(page);
    await assertNoOverlap(page, 'hit');
    const p = await verifyCollisionStop(page, `BT-62-corridor-left-left-step${n}`);
    if (!near(p.x, 686) || !near(p.y, 450)) throw new StepFail('stop ' + fmt(p.x, p.y));
    return {actual: fmt(p.x, p.y)};
  });
  const walk = (n, label, target) => step(bt, `${n} ${label} ${fmtPoint(target)}`, fmtPoint(target), async () => {
    await resetSampler(page); await setDest(page, target); await waitIdle(page);
    const s = await assertNoOverlap(page, label);
    const {player} = await snapshot(page);
    if (!near(player.x, target[0]) || !near(player.y, target[1])) throw new StepFail('stopped at ' + fmt(player.x, player.y));
    return {actual: `${fmt(player.x, player.y)} minGap ${s.minGap.toFixed(6)}`};
  });
  await hit(1);
  await walk(2, 'ถอยไป', [600, 450]);
  await hit(3);
  await walk(4, 'เดินขนานไป', [686, 300]);
  for (const attempt of [1, 2, 3]) {
    await step(bt, `5 คลิกเข้าผนัง (900,300) ครั้งที่ ${attempt}${attempt === 3 ? ' (เมาส์จริง)' : ''}`, 'ไม่ขยับ destination null facingAngle≈0', async () => {
      if (attempt === 3) { await waitCamera(page); await mouseWorld(page, 900, 300); }
      else await setDest(page, [900, 300]);
      const s = await snapshot(page);
      const problems = [];
      if (s.player.x !== 686 || s.player.y !== 300) problems.push('moved to ' + fmt(s.player.x, s.player.y));
      if (s.destination !== null || s.trip !== null) problems.push('destination/trip not null');
      if (s.player.currentSpeed !== 0) problems.push('speed ' + s.player.currentSpeed);
      if (Math.abs(s.player.facingAngle) > (attempt === 3 ? 1e-3 : 1e-12)) problems.push('facingAngle ' + s.player.facingAngle);
      if (problems.length) throw new StepFail(problems.join(', '));
      await verifyCollisionStop(page, `BT-62-corridor-left-into-wall-${attempt}`);
      return {actual: `${fmt(s.player.x, s.player.y)} facingAngle ${s.player.facingAngle.toExponential(2)}`};
    });
  }
}

// ---------- BT-63 retarget at full speed (real mouse) ----------
async function bt63(page) {
  await step('BT-63', '1–3 คลิก (1320,586.53) ที่ความเร็ว 220', 'x≈1206, 650≤y≤680, speed 0', async () => {
    await fresh(page);
    await setDest(page, [1000, 150]);
    await waitFor(page, () => player.currentSpeed === 220 && player.y <= 802, 5000, 'speed 220 at y<=802 not reached in 5s');
    const tBefore = await page.evaluate(() => performance.now());
    const before = await snapshot(page);
    await mouseWorld(page, 1320, 586.53);
    const tAfter = await page.evaluate(() => performance.now());
    const dest = (await snapshot(page)).destination;
    if (!dest || dest.x < 1300) throw new StepFail('retarget click not accepted: ' + JSON.stringify(dest));
    await resetSampler(page);
    await waitIdle(page);
    await assertNoOverlap(page, 'retarget');
    const speeds = await page.evaluate(() => window.__bt.speeds);
    const next = speeds.find(s => s[0] > tAfter);
    if (!next || Math.abs(next[1] - 220) > 1e-6) throw new StepFail('speed after click ' + (next && next[1]));
    const p = await verifyCollisionStop(page, 'BT-63-corridor-right-left');
    const actual = `${fmt(p.x, p.y)} (click at player y ${before.player.y.toFixed(2)}, speed after click ${next[1]})`;
    if (!near(p.x, 1206) || p.y < 650 || p.y > 680) throw new StepFail('stop ' + actual);
    return {actual};
  });
}

// ---------- BT-64 tab switch during a trip into a wall (headed) ----------
async function bt64(page, context) {
  const bt = 'BT-64';
  let gap = 0;
  try {
    await fresh(page);
    await page.waitForTimeout(500);
    const baseline = await frameMedian(page);
    await setDest(page, [740, 150]);
    // Measure the largest frame gap only while the other tab is in front.
    await page.evaluate(() => { window.__bt.maxFrameGap = 0; });
    const other = await context.newPage();
    await other.bringToFront();
    await other.waitForTimeout(10000);
    await page.bringToFront();
    await other.close();
    const during = await sampler(page);
    gap = during.maxFrameGap;
    await waitIdle(page);
    const visibility = during.visibility.map(v => v[1]).join('→') || 'no change (Playwright focus emulation keeps the page "visible")';
    record(bt, '3 เฟรมยาว > 0.1 วินาที', gap > 100 ? 'Pass' : 'Blocked', '> 100 ms',
      `max gap ${gap.toFixed(1)} ms during switch; baseline median ${baseline.toFixed(1)} ms; visibility ${visibility}`,
      gap > 100 ? '' : 'ไม่เกิดเฟรมยาว จึงพิสูจน์ไม่ได้');
  } catch (e) { record(bt, 'setup/switch', 'Fail', '-', '-', e.message); return; }
  await step(bt, '4 หยุดที่ด้านขวา corridor-left', '(794,326.5385)', async () => {
    await assertNoOverlap(page, 'after tab switch');
    const p = await verifyCollisionStop(page, 'BT-64-corridor-left-right');
    if (!near(p.x, 794) || !near(p.y, 326.5385)) throw new StepFail('stop ' + fmt(p.x, p.y));
    return {actual: fmt(p.x, p.y), status: gap > 100 ? 'Pass' : 'Blocked', note: gap > 100 ? '' : 'ไม่มีเฟรมยาว'};
  });
  await step(bt, '5 สั่งใหม่ (1000,150)', '(1000,150)', async () => {
    await setDest(page, [1000, 150]); await waitIdle(page);
    const {player} = await snapshot(page);
    if (!near(player.x, 1000) || !near(player.y, 150)) throw new StepFail('stopped at ' + fmt(player.x, player.y));
    return {actual: fmt(player.x, player.y)};
  });
}

// ---------- BT-65 world edges and gold trims (canvas pixels) ----------
const BRIGHT = [255, 220, 114], MUTED = [153, 129, 90];
const PIXELS = {left: [10, 270], top: [480, 10], right: [948, 270], bottom: [480, 528]};
const readPixel = (page, [x, y]) => page.evaluate(([x, y]) => Array.from(context.getImageData(x, y, 1, 1).data.slice(0, 3)), [x, y]);
const sameColor = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 2);
async function bt65(page) {
  const corners = [
    ['1 มุม (14,14)', [[1000, 150], [14, 14]], ['left', 'top'], [200, 200]],
    ['2 มุม (1986,14)', [[1000, 150], [1986, 14]], ['right', 'top'], [1786, 200]],
    ['3 มุม (1986,1986)', [[1000, 1700], [1986, 1986]], ['right', 'bottom'], [1786, 1786]],
    ['4 มุม (14,1986)', [[1000, 1700], [14, 1986]], ['left', 'bottom'], [200, 1786]]
  ];
  for (const [label, legs, sides, away] of corners) {
    await step('BT-65', label + ' แตะ/ไม่แตะ', sides.map(s => `${s}${JSON.stringify(PIXELS[s])} สว่าง→หม่น`).join(' '), async () => {
      await fresh(page);
      await prepare(page, legs);
      await page.waitForTimeout(3000);
      const touched = await Promise.all(sides.map(s => readPixel(page, PIXELS[s])));
      await prepare(page, [away]); await waitCamera(page);
      const untouched = await Promise.all(sides.map(s => readPixel(page, PIXELS[s])));
      const actual = sides.map((s, i) => `${s} rgb(${touched[i]})→rgb(${untouched[i]})`).join(' ');
      if (!touched.every(c => sameColor(c, BRIGHT)) || !untouched.every(c => sameColor(c, MUTED))) {
        await page.screenshot({path: path.join(OUTPUT, `BT-65-${label.split(' ')[0]}-pixels.png`)});
        throw new StepFail(actual);
      }
      return {actual};
    });
  }
  await step('BT-65', '5 คลิกแถบหินขอบซ้าย (5,1786)', 'destination (14,1786) ถึงพอดี ขอบซ้ายสว่าง', async () => {
    await fresh(page);
    await prepare(page, [[1000, 1700], [200, 1786]]); await waitCamera(page);
    await mouseWorld(page, 5, 1786);
    const dest = (await snapshot(page)).destination;
    if (!dest || dest.x !== 14 || Math.abs(dest.y - 1786) > 1) throw new StepFail('destination ' + JSON.stringify(dest));
    await waitIdle(page); await waitCamera(page);
    const {player} = await snapshot(page);
    const color = await readPixel(page, PIXELS.left);
    const actual = `destination ${fmt(dest.x, dest.y)} arrived ${fmt(player.x, player.y)} left rgb(${color})`;
    if (player.x !== dest.x || player.y !== dest.y || !sameColor(color, BRIGHT)) throw new StepFail(actual);
    return {actual};
  });
}

// ---------- main ----------
(async () => {
  fs.mkdirSync(OUTPUT, {recursive: true});
  for (const file of fs.readdirSync(OUTPUT)) if (file.endsWith('.png')) fs.unlinkSync(path.join(OUTPUT, file));
  const errors = {console: [], page: [], request: []};
  let browser;
  try {
    browser = await chromium.launch({channel: 'chrome', headless: false, args: ['--window-size=1280,800']});
  } catch (error) {
    console.error('Could not launch installed Chrome (channel "chrome"): ' + error.message);
    process.exitCode = 1; return;
  }
  const context = await browser.newContext({viewport: {width: 1280, height: 800}});
  const watch = p => {
    p.on('console', m => { if (m.type() === 'error') errors.console.push(m.text()); });
    p.on('pageerror', e => errors.page.push(e.message));
    p.on('requestfailed', r => errors.request.push(r.url() + ' ' + (r.failure() && r.failure().errorText)));
  };
  context.on('page', watch);
  const page = await context.newPage();
  const started = new Date();
  try {
    await fresh(page);
    const layout = await page.evaluate(() => {
      const r = canvas.getBoundingClientRect();
      return {internal: [canvas.width, canvas.height], css: [r.width, r.height], window: [innerWidth, innerHeight]};
    });
    console.log('Canvas internal', layout.internal.join('x'), 'CSS box', layout.css.join('x'), 'viewport', layout.window.join('x'));
    for (const row of TABLE_A) await group(page, 'BT-57 ' + row[0], () => stopRow(page, 'BT-57', row));
    for (const row of TABLE_B) await group(page, 'BT-58 ' + row[0], () => stopRow(page, 'BT-58', row));
    for (const row of TABLE_C) await group(page, 'BT-59 ' + row[0], () => stopRow(page, 'BT-59', row));
    for (const row of PASSAGES) await group(page, 'BT-60 ' + row[0], () => passageRow(page, row));
    await group(page, 'BT-61', () => bt61(page));
    await group(page, 'BT-62', () => bt62(page));
    await group(page, 'BT-63', () => bt63(page));
    await bt64(page, context); // throttles on purpose; never rerun
    await group(page, 'BT-65', () => bt65(page));
    // Reload once more with listeners active (BT-66 "รีโหลด").
    await fresh(page); await page.waitForTimeout(500);
  } finally {
    record('BT-66', 'console error', errors.console.length ? 'Fail' : 'Pass', '0', String(errors.console.length), errors.console.slice(0, 3).join(' / '));
    record('BT-66', 'pageerror', errors.page.length ? 'Fail' : 'Pass', '0', String(errors.page.length), errors.page.slice(0, 3).join(' / '));
    record('BT-66', 'request ที่ล้มเหลว', errors.request.length ? 'Fail' : 'Pass', '0', String(errors.request.length), errors.request.slice(0, 3).join(' / '));
    record('BT-66', 'สั่น เอฟเฟกต์ตอนชน กล้องกระตุก', 'ต้องให้คนดู', 'ไม่มี', '-', 'ต้องใช้คนดู คงสถานะรอผู้ใช้');
    const env = {
      date: started.toISOString(), chrome: browser.version(),
      playwright: require('playwright/package.json').version, node: process.version,
      os: `${os.type()} ${os.release()} ${typeof os.version === 'function' ? os.version() : ''}`.trim(),
      url: GAME_URL, viewport: '1280x800', headless: false
    };
    await browser.close();
    const statuses = ['Pass', 'Fail', 'Blocked', 'ต้องให้คนดู'];
    const totals = Object.fromEntries(statuses.map(s => [s, rows.filter(r => r.status === s).length]));
    const byBt = {};
    for (const r of rows) (byBt[r.bt] ||= Object.fromEntries(statuses.map(s => [s, 0])))[r.status]++;
    const line = cells => '| ' + cells.join(' | ') + ' |';
    const table = [line(['BT', 'ข้อย่อย', 'ผล', 'ค่าที่คาด', 'ค่าที่ได้', 'หมายเหตุ']), line(['---', '---', '---', '---', '---', '---']),
      ...rows.map(r => line([r.bt, r.sub, r.status, r.expected, r.actual, r.note]))].join('\n');
    const summary = [line(['BT', ...statuses]), line(['---', ...statuses.map(() => '---:')]),
      ...Object.entries(byBt).map(([bt, c]) => line([bt, ...statuses.map(s => c[s])])),
      line(['รวม', ...statuses.map(s => totals[s])])].join('\n');
    console.log('\n' + table + '\n\n' + summary);
    console.log('\nEnvironment: ' + JSON.stringify(env));
    fs.writeFileSync(path.join(OUTPUT, 'results.json'), JSON.stringify({env, totals, byBt, rows, issues, retries}, null, 2));
    console.log('Reruns after Chrome throttling: ' + (retries.length ? retries.map(r => r.label).join(', ') : 'none'));
    fs.writeFileSync(path.join(OUTPUT, 'results.md'), `# BT-57–BT-66 Playwright\n\n${JSON.stringify(env)}\n\n${table}\n\n${summary}\n`);
    process.exitCode = totals.Fail ? 1 : 0;
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

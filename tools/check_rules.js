/*
 * check_rules.js
 * Purpose: run the simulation without a browser and look for anything a driver
 *          would call illegal or impossible.
 * Usage:   node tools/check_rules.js [intersection id] [first interval] [last interval]
 *
 * First slides a car along every path to confirm it stays in its lane and off the
 * curb. Then plays each interval and checks for overlapping bodies, cars entering
 * on red, stopped cars that move, cars stopped on a crosswalk, cars touching
 * walkers, hard braking, and whether each counted vehicle appeared.
 */
const fs = require('fs'), path = require('path'), vm = require('vm');
const dir = path.join(__dirname, '..', 'js');
// Data lives in the data folder, same files the browser fetches:
// data/processed/<id>/{config,parsed}.json + intersections.json registry.
// Workspace layout: tools/ is in claude-build/, data/ is its sibling.
// Repo layout: tools/ and data/ are both at the repo root.
const dataCandidates = [
  path.join(__dirname, '..', '..', 'data', 'processed'),
  path.join(__dirname, '..', 'data', 'processed')
];
const dataDir = dataCandidates.find(d => fs.existsSync(path.join(d, 'intersections.json')));
if (!dataDir) throw new Error('data/processed/intersections.json not found (looked in: ' + dataCandidates.join(', ') + ')');
const registry = JSON.parse(fs.readFileSync(path.join(dataDir, 'intersections.json'), 'utf8'));
const files = {};
for (const id of registry.intersections) {
  files[id] = {
    config: JSON.parse(fs.readFileSync(path.join(dataDir, id, 'config.json'), 'utf8')),
    parsed: JSON.parse(fs.readFileSync(path.join(dataDir, id, 'parsed.json'), 'utf8'))
  };
}
const source = ['config', 'data', 'geometry', 'sim'].map(f => fs.readFileSync(path.join(dir, f + '.js'), 'utf8')).join('\n')
  + '\n;INTERSECTIONS.push(...DataLoader.buildIntersections(' + JSON.stringify({ registry, files }) + '));'
  + '\n;globalThis.X = { CONFIG, INTERSECTIONS, Geometry, Simulation };';
const box = vm.createContext({ console });
vm.runInContext(source, box);
const { CONFIG, INTERSECTIONS, Geometry, Simulation } = box.X;

const args = process.argv.slice(2);
const place = INTERSECTIONS.find(p => p.id === args[0]) || INTERSECTIONS[0];
if (args[0] === place.id) args.shift();
const first = Number(args[0] || 0), last = Number(args[1] || place.intervals.length - 1);
console.log(place.name);
const L = CONFIG.car.length, W = CONFIG.car.width;

function corners(o, length = L) {
  const c = Math.cos(o.heading), s = Math.sin(o.heading);
  return [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, b]) => [o.x + a * length / 2 * c - b * W / 2 * s, o.y + a * length / 2 * s + b * W / 2 * c]);
}
function overlap(a, b) {                                       // separating-axis test
  for (const h of [a.heading, a.heading + Math.PI / 2, b.heading, b.heading + Math.PI / 2]) {
    const ux = Math.cos(h), uy = Math.sin(h);
    const pa = a.k.map(p => p[0] * ux + p[1] * uy), pb = b.k.map(p => p[0] * ux + p[1] * uy);
    if (Math.max(...pa) <= Math.min(...pb) || Math.max(...pb) <= Math.min(...pa)) return false;
  }
  return true;
}

// --- Do the paths themselves keep a car in its lane? ---------------------------
// Slide a car along every path. On a leg, each corner must stay inside its own
// lane; in the box, inside the curbs. Reports the tightest clearance found.
function checkLanes() {
  const layout = Geometry.buildLayout(place, CONFIG), half = CONFIG.road.laneWidth / 2, rc = CONFIG.road.curbRadius;
  const V = layout.roads.vertical, H = layout.roads.horizontal;
  let worst = Infinity, where = '', curb = Infinity, curbWhere = '', turnRate = 0;
  for (const p of layout.paths) {
    let last = null;
    for (let s = L; s < p.length; s += 0.25) {
      const pose = Geometry.carPose(p, s, CONFIG);
      if (last !== null) turnRate = Math.max(turnRate, Math.abs(Math.atan2(Math.sin(pose.heading - last), Math.cos(pose.heading - last))) / 0.25);
      last = pose.heading;
      for (const [x, y] of corners(pose)) {
        if (p.slip) {
          // Distance to the quarter-circle centreline or either tangent.
          const { cx, cy, radius } = layout.slip;
          const distance = x < cx ? cy - y : y > cy ? x - cx : Math.hypot(x - cx, cy - y);
          const room = half - Math.abs(distance - radius);
          if (room < curb) { curb = room; curbWhere = p.id; }
          continue;
        }
        for (const [key, lane, leaving] of [[p.approach, p.entryLane, false], [p.exitApproach, p.exitLane, true]]) {
          const A = Geometry.APPROACHES[key], road = layout.roads[A.road];
          const along = x * A.u[0] + y * A.u[1], off = x * A.r[0] + y * A.r[1];
          if ((leaving ? along : -along) < road.stop) continue;
          const sec = road.directions[key];
          const room = half - Math.abs(off - (leaving ? Geometry.exitLaneOffset(sec, lane, Math.abs(along)) : Geometry.laneOffset(sec, lane, Math.abs(along))));
          if (room < worst) { worst = room; where = p.id; }
        }
        // Curb corner: the road lies outside a circle of radius rc centred on the
        // corner lot. Anything beyond both curb lines and past that square is off the road.
        const ax = Math.abs(x) - Geometry.legHalfNear(layout, y < 0 ? 'N' : 'S'), ay = Math.abs(y) - Geometry.legHalfNear(layout, x > 0 ? 'E' : 'W');
        if (ax > 0 && ay > 0) {
          const room = ax < rc && ay < rc ? Math.hypot(rc - ax, rc - ay) - rc : -1;
          if (room < curb) { curb = room; curbWhere = p.id; }
        }
      }
    }
  }
  console.log('Lane check: tightest lane clearance ' + worst.toFixed(2) + ' m (' + where + '), tightest curb clearance '
    + curb.toFixed(2) + ' m (' + curbWhere + '), sharpest steering ' + (1 / turnRate).toFixed(1) + ' m radius');
  return worst > 0 && curb > 0;
}

let bad = checkLanes() ? 0 : 1;
const totals = { headways: [], lateral: 0 };
console.log('interval  veh  spawned  maxQ  held  overlap red  creep  onXwalk hitPed  minAcc hard overrun  delay(s) by movement');
for (let i = first; i <= last; i++) {
  const sim = Simulation.create(place, CONFIG, { interval: i });
  const err = { overlap: 0, red: 0, creep: 0, xwalk: 0, ped: 0 };
  const notes = [];
  const slipWalkers = new Set(), yielding = new Set(), independent = new Set();
  let maxQueue = 0, maxHeld = 0, minAcc = 0;
  const delay = {}, seen = new Map(), entered = {};
  const steps = Math.round(CONFIG.sim.intervalSeconds / CONFIG.sim.dt) - 5;
  for (let n = 0; n < steps; n++) {
    const before = new Map(sim.vehicles.map(v => [v.id, { s: v.s, stopped: v.stopped }]));
    sim.step();
    if (sim.layout.slip) {
      const walking = sim.pedestrians.filter(p => p.state === p.slipStage && p.leg_i === 1);
      for (const p of walking) if (p.d > 0) slipWalkers.add(p.id);
      for (const v of sim.vehicles) {
        if (!v.path.slip) continue;
        const distance = v.path.zebraS - v.s;
        if (walking.length && v.stopped && distance > 0 && distance < 7) yielding.add(v.id);
        if (distance < 0 && distance > -1 && sim.signalState('EB.T') === 'red') independent.add(v.id);
        if (distance < 1.5 && distance > -v.length - 1.5 && walking.some(p => p.d > 0)) {
          err.ped++;
          if (!seen.has('slip' + v.id)) { seen.set('slip' + v.id, 1); notes.push('slip crossing conflict t=' + sim.time.toFixed(1)); }
        }
      }
    }
    const poses = n % 6 === 0 ? sim.vehicles.filter(v => v.s > 60 && v.s < 260).map(v => {
      const p = Geometry.vehiclePose(v, v.s, CONFIG); p.v = v; p.k = corners(p, v.length); return p;
    }) : [];
    const queues = {};
    for (const v of sim.vehicles) {
      minAcc = Math.min(minAcc, v.a);
      if (v.path.movement !== 'T') {                             // sideways force in the turn
        const k = v.path.curvature[Math.min(v.path.curvature.length - 1, Geometry.sampleIndex(v.s - v.length / 2))];
        totals.lateral = Math.max(totals.lateral, v.v * v.v * k);
      }
      if (v.change) {
        const { to, progress } = v.change;
        if (to.key !== v.path.key || to.movement !== 'T' || to.busOnly || v.path.busOnly ||
            Math.abs(to.entryLane - v.path.entryLane) !== 1 || v.path.stopS - v.s < 18 ||
            progress < 0 || progress > 1) throw new Error('Invalid lane change');
      }
      if (v.path.busOnly && v.type !== 'bus') throw new Error('Non-bus in reserved lane');
      const b = before.get(v.id);
      if (b && b.stopped && v.stopped && v.s !== b.s) err.creep++;
      if (b && b.s < v.path.stopS && v.s >= v.path.stopS) {
        const st = sim.signalState(v.path.key);
        const rightOnRed = v.path.movement === 'R' && st === 'red' && v.stoppedAtLine;
        if (st === 'red' && !rightOnRed) { err.red++; notes.push('red ' + v.path.id + ' t=' + sim.time.toFixed(1)); }
        (entered[v.path.id] = entered[v.path.id] || []).push(sim.clock);
        if (v.counted) {
          const free = v.path.stopS / v.path.speedLimit[0];
          (delay[v.path.key] = delay[v.path.key] || []).push(sim.clock - v.bornAt - free);
        }
      }
      if (v.v < 0.5 && v.s < v.path.stopS) { const k = v.path.approach + v.path.entryLane; queues[k] = (queues[k] || 0) + 1; }
      if (v.stopped) for (const z of v.path.crossings) if (v.s > z.s0 + 0.3 && v.s - v.length < z.s1 - 0.3) {
        err.xwalk++; if (!seen.has('x' + v.id)) { seen.set('x' + v.id, 1); notes.push('stopped on crosswalk ' + v.path.id + ' t=' + sim.time.toFixed(1)); }
      }
    }
    for (const k in queues) maxQueue = Math.max(maxQueue, queues[k]);
    maxHeld = Math.max(maxHeld, sim.held);
    for (let a = 0; a < poses.length; a++) {
      for (let b = a + 1; b < poses.length; b++) {
        const A = poses[a], B = poses[b];
        if (Math.abs(A.x - B.x) > 10 || Math.abs(A.y - B.y) > 10) continue;
        if (overlap(A, B)) {
          err.overlap++;
          const key = 'o' + A.v.id + '-' + B.v.id;
          if (!seen.has(key)) { seen.set(key, 1); notes.push('overlap ' + A.v.path.id + ' / ' + B.v.path.id + ' t=' + sim.time.toFixed(1) + ' v=' + A.v.v.toFixed(1) + ',' + B.v.v.toFixed(1)); }
        }
      }
      for (const p of sim.pedestrians) {
        if (p.state !== 'cross' && !(p.state === p.slipStage && p.leg_i === 1)) continue;
        const q = sim.pedestrianPosition(p), A = poses[a];
        const dx = q.x - A.x, dy = q.y - A.y, c = Math.cos(A.heading), s = Math.sin(A.heading);
        if (Math.abs(dx * c + dy * s) < A.v.length / 2 + 0.3 && Math.abs(-dx * s + dy * c) < W / 2 + 0.3) {
          err.ped++;
          const key = 'p' + A.v.id + '-' + p.id;
          if (!seen.has(key)) { seen.set(key, 1); notes.push('walker hit ' + A.v.path.id + ' leg ' + p.leg + ' t=' + sim.time.toFixed(1) + ' v=' + A.v.v.toFixed(1)); }
        }
      }
    }
  }
  const row = place.intervals[i];
  if (Object.values(entered).reduce((n, times) => n + times.length, 0) !== sim.metrics.passed ||
      !Number.isFinite(sim.metrics.delay)) throw new Error('Invalid live statistics');
  for (const cell of sim.heat) {
    const values = Array.from(cell.speeds).filter(x => x >= 0);
    if (values.length !== cell.occupied || Math.abs(values.reduce((a, b) => a + b, 0) - cell.loss) > 1e-5)
      throw new Error('Heatmap sample totals drifted');
  }
  const want = row.counts.reduce((n, c) => n + c[0] + c[1] + c[2], 0);
  const got = Object.values(sim.spawned).reduce((a, b) => a + b, 0) + sim.held;
  for (const id in entered) for (let k = 1; k < entered[id].length; k++) totals.headways.push([id, entered[id][k] - entered[id][k - 1]]);
  const mean = k => delay[k] ? Math.round(delay[k].reduce((a, b) => a + b, 0) / delay[k].length) : '-';
  const failed = err.overlap + err.red + err.creep + err.ped + err.xwalk + sim.events.overrun + (got !== want ? 1 : 0);
  bad += failed ? 1 : 0;
  console.log(row.start, row.period.padEnd(6), String(want).padStart(4), String(got).padStart(5), String(maxQueue).padStart(6), String(maxHeld).padStart(5),
    String(err.overlap).padStart(7), String(err.red).padStart(4), String(err.creep).padStart(5), String(err.xwalk).padStart(7), String(err.ped).padStart(6),
    minAcc.toFixed(1).padStart(8), String(sim.events.hardBrake).padStart(4), String(sim.events.overrun).padStart(5), '  ',
    ['NB', 'SB', 'EB', 'WB'].map(a => a + ' L' + mean(a + '.L') + ' T' + mean(a + '.T') + ' R' + mean(a + '.R')).join('  '));
  console.log('Completed lane changes', sim.events.laneChanges);
  if (sim.layout.slip) console.log('Slip lane: walkers', slipWalkers.size, 'drivers stopped for walkers', yielding.size, 'passed while EB through red', independent.size);
  notes.slice(0, 6).forEach(x => console.log('      ', x));
}
const sat = totals.headways.filter(h => /T/.test(h[0]) && h[1] < 3).map(h => h[1]).sort((a, b) => a - b);
console.log('median discharge headway, through lanes (gaps under 3 s):', sat[sat.length >> 1].toFixed(2), 's');
console.log('strongest cornering:', totals.lateral.toFixed(2), 'm/s2');
console.log(bad ? bad + ' interval(s) with problems' : 'All checks passed');
process.exitCode = bad ? 1 : 0;

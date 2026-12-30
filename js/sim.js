/*
 * sim.js
 * Purpose: signal controller, arrivals, drivers and pedestrians. No drawing.
 * Exports (global): Simulation
 *   Simulation.create(intersection, config, options) -> sim
 *     options: { seed, interval }
 *   sim.step()               advance by CONFIG.sim.dt
 *   sim.loadInterval(i)      jump to a 15-minute interval with traffic already flowing
 *   sim.vehicles, sim.pedestrians, sim.intervalIndex, sim.time (s into the interval)
 *   sim.signalInfo()         current phase, stage, seconds left
 *   sim.signalState(key)     'green' | 'yield' | 'amber' | 'red' for e.g. 'NB.L'
 *   sim.walkState(leg)       'walk' | 'flash' | 'dont'
 *
 * Nothing here is global state, so two simulations can run side by side.
 */
const Simulation = (function () {
  'use strict';

  // --- Seeded random numbers (same seed, same traffic) -------------------------
  function makeRandom(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // --- Signal controller ----------------------------------------------------------
  // Fixed-time. Each phase runs green -> amber -> all-red, then the next phase.
  function createSignal(plan, cfg, layout) {
    const tail = cfg.signal.amber + cfg.signal.allRed;
    const phases = plan.phases, starts = [];
    let cycle = 0;
    for (const p of phases) { starts.push(cycle); cycle += p.green + tail; }
    const startIndex = Math.max(0, phases.findIndex(p => p.id === plan.startPhase));

    // Flashing don't-walk is long enough to finish crossing from the curb.
    const clearance = {};
    for (const leg in layout.crosswalks) clearance[leg] = layout.crosswalks[leg].half * 2 / cfg.pedestrian.clearanceSpeed;

    function at(clock) {
      const t = (((clock + starts[startIndex]) % cycle) + cycle) % cycle;
      let i = phases.length - 1;
      while (starts[i] > t) i--;
      const e = t - starts[i], g = phases[i].green, a = cfg.signal.amber;
      if (e < g) return { index: i, phase: phases[i], stage: 'green', elapsed: e, remaining: g - e, t };
      if (e < g + a) return { index: i, phase: phases[i], stage: 'amber', elapsed: e, remaining: g + a - e, t };
      return { index: i, phase: phases[i], stage: 'allred', elapsed: e, remaining: g + tail - e, t };
    }
    function state(now, key) {
      const go = now.phase.go.includes(key), yields = now.phase.yield.includes(key);
      if (!go && !yields) return 'red';
      if (now.stage === 'green') return go ? 'green' : 'yield';
      return now.stage === 'amber' ? 'amber' : 'red';
    }
    function timeToGreen(now, key) {
      const s = state(now, key);
      if (s === 'green' || s === 'yield') return 0;
      let wait = Infinity;
      phases.forEach((p, i) => {
        if (!p.go.includes(key) && !p.yield.includes(key)) return;
        wait = Math.min(wait, ((starts[i] - now.t) % cycle + cycle) % cycle);
      });
      return wait;
    }
    function walk(now, leg) {
      if (!now.phase.walk.includes(leg)) return 'dont';
      if (now.elapsed < cfg.signal.walk) return 'walk';
      return now.elapsed < cfg.signal.walk + clearance[leg] ? 'flash' : 'dont';
    }
    return { cycle, phases, starts, at, state, timeToGreen, walk };
  }

  // Seconds to cover d metres from speed v, speeding up towards vmax.
  function travelTime(d, v, vmax) {
    if (d <= 0) return 0;
    if (v >= vmax) return d / ((v + vmax) / 2);
    const a = 1.9, dv = (vmax * vmax - v * v) / (2 * a);
    if (d <= dv) return (Math.sqrt(v * v + 2 * a * d) - v) / a;
    return (vmax - v) / a + (d - dv) / vmax;
  }

  function create(intersection, cfg, options) {
    options = options || {};
    const layout = Geometry.buildLayout(intersection, cfg);
    const DS = Geometry.DS, D = cfg.driver, R = cfg.rules;
    const bodyReach = cfg.car.width + 0.25;                    // centreline distance at which bodies touch
    const signal = createSignal(intersection.signalPlan, cfg, layout);
    let dt = cfg.sim.dt;                                       // the hidden run-in uses a coarser step
    const seed = options.seed === undefined ? cfg.sim.seed : options.seed;
    let random = makeRandom(seed);
    let nextLaneCheck = 0;
    let nextId = 1, now = signal.at(0);

    // --- Per-path decision points ("gates") -------------------------------------
    // Gate 1 is the stop line. A permissive left has a second gate: the waiting
    // point inside the box. A closed gate acts like a parked car; an open one is
    // ignored. Once a driver is too close to stop comfortably, they are committed.
    const permissive = new Set();
    signal.phases.forEach(p => p.yield.forEach(k => permissive.add(k)));
    for (const p of layout.paths) {
      p.gates = [{ type: 'stop', s: p.stopS }];
      // Wait in the box only if the tail clears the crosswalk; in a smaller box,
      // hold at the stop line until the whole turn is clear.
      // Either way there is a second look before crossing the oncoming lane.
      p.waitRoom = p.waitS && p.crossings.length ? p.waitS - p.crossings[0].s1 : 0;
      if (permissive.has(p.key) && p.waitS) p.gates.push({ type: 'wait', s: p.waitS });
      p.turnSpeed = p.movement === 'T' ? layout.roads[Geometry.APPROACHES[p.approach].road].speed : Math.min.apply(null, p.speedLimit);
      // For every other path: the stretch of it on which a body would be in our way.
      p.shared = layout.paths.map(q => {
        const table = layout.projection[p.index][q.index];
        if (!table) return null;
        let lo = -1, hi = -1;
        for (let i = 0; i < table.D.length; i++) if (table.D[i] <= bodyReach) { if (lo < 0) lo = i; hi = i; }
        return lo < 0 ? null : { lo: lo * DS, hi: hi * DS };
      });
    }

    const sim = {
      layout, signal, intersection,
      vehicles: [], pedestrians: [],
      intervalIndex: 0, time: 0, clock: 0,
      spawned: {}, held: 0, events: { overrun: 0, hardBrake: 0, laneChanges: 0 }
    };
    let arrivals = [], arrivalAt = 0, walkers = [], walkerAt = 0;
    const byApproach = { NB: [], SB: [], EB: [], WB: [] }, inBox = [];
    let waitingToEnter = {};                                   // "NB0" -> [movement order], off-screen queue

    // --- Arrivals -------------------------------------------------------------------
    // The count gives 15-minute totals only. Each counted vehicle gets one random
    // arrival time within its interval, so totals are exact and the spacing is ours.
    // U-turns (column 4) are not drawn: see README.
    const MOVES = [['R', 0], ['T', 1], ['L', 2]];
    // Sample separately so class assignment never consumes arrival randomness.
    // For classified peak hours shuffle each movement once, then slice the
    // same deck at the cumulative 15-minute volume boundaries.
    function classes(index, a, col, count, warmup) {
      const mix = intersection.vehicleMix, row = intersection.intervals[index];
      if (!mix) return Array(count).fill(1);
      const key = intersection.approachKeys[a] + '.' + MOVES[col][0];
      const hour = row.start.slice(0, 2);
      const exact = !warmup && mix[hour]?.[key];
      const weights = exact || mix.daily?.[key] || mix.totals;
      const total = weights.reduce((s, n) => s + n, 0);
      const rng = makeRandom(seed + 12347 * (a * 3 + col + 1) + (exact ? Number(hour) : index * 37) + (warmup ? 557 : 0));
      if (exact) {
        const deck = weights.flatMap((n, k) => Array(n).fill(k));
        for (let i = deck.length - 1; i > 0; i--) {
          const j = Math.floor(rng() * (i + 1));
          [deck[i], deck[j]] = [deck[j], deck[i]];
        }
        let offset = 0;
        for (let i = index - 1; i >= 0 && intersection.intervals[i].start.startsWith(hour); i--)
          offset += intersection.intervals[i].counts[a][col];
        if (offset + count > deck.length) throw new Error('Class totals do not cover ' + hour + ' ' + key);
        return deck.slice(offset, offset + count);
      }
      return Array.from({length: count}, () => {
        let draw = rng() * total;
        const k = weights.findIndex(n => (draw -= n) < 0);
        return k < 0 ? 1 : k;
      });
    }
    function schedule(index, from, to) {
      const row = intersection.intervals[index];
      const share = (to - from) / cfg.sim.intervalSeconds, cars = [], people = [];
      const howMany = n => { const x = n * share; return Math.floor(x) + (random() < x % 1 ? 1 : 0); };
      row.counts.forEach((c, a) => {
        const key = intersection.approachKeys[a];
        for (const [m, col] of MOVES) {
          const count = howMany(c[col]);
          const types = classes(index, a, col, count, from < 0);
          for (let i = 0; i < count; i++) cars.push({ kind: types[i], t: from + random() * (to - from), approach: key, movement: m });
        }
        const leg = Geometry.APPROACHES[key].leg;
        for (let i = howMany(c[4]); i > 0; i--) people.push({ t: from + random() * (to - from), leg, dir: random() < 0.5 ? 1 : -1 });
      });
      const byTime = (x, y) => x.t - y.t;
      return { cars: cars.sort(byTime), people: people.sort(byTime) };
    }

    function choosePath(approach, movement, kind) {
      let options = layout.pathsByKey[approach + '.' + movement];
      if (!options) return null;
      if (options.some(p => p.busOnly)) options = options.filter(p => p.busOnly === (cfg.fleet[kind].type === 'bus'));
      if (options.length === 1) return options[0];
      // At the entry drivers can distinguish a long queue, but a difference
      // of a couple of vehicles is hard to judge from 150 metres away.
      const load = p => sim.vehicles.filter(v => v.path.approach === approach && v.path.upstreamLane === p.upstreamLane && v.s < p.stopS).length
        + (waitingToEnter[approach + p.upstreamLane] || []).length;
      const loads = options.map(load), best = Math.min.apply(null, loads);
      const ties = options.filter((_, i) => loads[i] <= best + (movement === 'T' ? 2 : 0));
      return ties[Math.floor(random() * ties.length)];
    }

    // Enter only when there is room to follow safely; otherwise wait off screen.
    function tryEnter(laneKey) {
      const queue = waitingToEnter[laneKey];
      if (!queue || !queue.length) return;
      const item = queue[0], path = item.path, profile = cfg.fleet[item.kind];
      const length = profile.length;
      let rear = Infinity, lead = null;
      for (const v of sim.vehicles) {
        if (v.path.approach === path.approach && v.path.upstreamLane === path.upstreamLane && v.s - v.length < rear) { rear = v.s - v.length; lead = v; }
      }
      const factor = 1 + (random() * 2 - 1) * D.speedVariation;
      const cruise = profile.type === 'bicycle' ? 5.4 : Infinity;
      let v0 = Math.min(cruise, path.speedLimit[0] * factor);
      if (lead) {
        const gap = rear - length;
        if (gap < D.stoppedGap + 1) return;
        // Arrive already driving sensibly: no faster than would need gentle braking.
        while (v0 > 1 && follow(v0, v0 + 0.01, gap, lead.v) < -1) v0 -= 0.25;
      }
      queue.shift();
      const veh = {
        id: nextId++, path, s: length, prevS: length, length, type: profile.type, v: v0, a: 0,
        gate: 0, stopped: false, stoppedFor: 0, moveTimer: 0, stoppedAtLine: false,
        cruise, arrival: item.arrival, factor,
        accel: D.maxAccel * profile.accel * factor,
        headway: D.timeHeadway * profile.gap / factor,
        gap: D.stoppedGap / factor,
        decel: D.comfortDecel * (2 - factor),
        reaction: D.reactionMin + random() * (D.reactionMax - D.reactionMin),
        body: Math.floor(random() * cfg.colours.bodies.length),
        braking: false, counted: item.counted, bornAt: sim.clock
      };
      sim.vehicles.push(veh);
      if (item.counted) sim.spawned[path.key] = (sim.spawned[path.key] || 0) + 1;
    }

    // --- Pedestrian geometry ------------------------------------------------------------
    // q runs along the crosswalk (negative to positive), c is the distance out
    // from the centre of the box.
    function curbAt(cw, c) {
      const rc = cfg.road.curbRadius, road = layout.roads[Geometry.LEGS[cw.leg].road];
      const dy = road.boxEdge + rc - c;
      return dy <= 0 ? cw.half : cw.half + rc - Math.sqrt(Math.max(0, rc * rc - dy * dy));
    }
    const toWorld = (cw, q, c) => cw.axis === 'x' ? { x: q, y: cw.out[1] * c } : { x: cw.out[0] * c, y: q };

    function addWalker(item) {
      const cw = layout.crosswalks[item.leg], P = cfg.pedestrian;
      const road = layout.roads[Geometry.LEGS[item.leg].road];
      const lane = random() < 0.5 ? 0.3 : 1.0;                 // keep right, two abreast
      const c = cw.mid + lane * (item.dir > 0 ? 1 : -1);
      const curb = curbAt(cw, c);
      const row = sim.pedestrians.filter(p => p.leg === item.leg && p.dir === item.dir && p.c === c && p.state !== 'cross' && p.state !== 'leave').length;
      const outer = side => random() < 0.5
        ? [{ q: side * (cw.half + 1.3), c: cw.outer + 1.6 }, { q: side * (cw.half + 1.3), c: cw.outer + 1.6 + P.approachLength }]
        : [{ q: side * (cw.half + cfg.road.curbRadius + 0.4), c: road.boxEdge + 1.4 }, { q: side * (cw.half + cfg.road.curbRadius + P.approachLength), c: road.boxEdge + 1.4 }];
      const start = { q: -item.dir * (curb + 0.75 + row * 0.95), c };
      const end = { q: item.dir * (curb + 0.75), c };
      const inbound = outer(-item.dir).reverse().concat([start]), outbound = [end].concat(outer(item.dir));
      // Both south-west sidewalk connections pass through the refuge.
      // Keep one walker (and one count) across both stages of the trip.
      const islandSide = item.leg === 'W' ? 1 : item.leg === 'S' ? -1 : 0;
      const viaSlip = layout.slip && islandSide;
      if (viaSlip) {
        const point = offset => {
          const x = layout.slip.x - offset * Math.SQRT1_2;
          const y = layout.slip.y + offset * Math.SQRT1_2;
          return item.leg === 'W' ? {q: y, c: -x} : {q: x, c: y};
        };
        const route = [point(-3.3), point(3.3), point(5)];
        if (item.dir === islandSide) outbound.splice(1, 2, ...route);
        else inbound.splice(0, 2, ...route.reverse());
      }
      sim.pedestrians.push({
        slipStage: viaSlip ? (item.dir === islandSide ? 'leave' : 'arrive') : null,
        id: nextId++, leg: item.leg, dir: item.dir, c, curb, state: 'arrive', pause: 0.15 + random() * 0.8,
        speed: P.speedMin + random() * (P.speedMax - P.speedMin),
        inbound, outbound, leg_i: 0, d: 0, q: inbound[0].q, cNow: inbound[0].c, alpha: 0, counted: item.counted
      });
    }

    // --- Who is on, or about to be on, a crosswalk -----------------------------------------
    // Time window in which a walker is inside the strip a car would sweep.
    function walkerWindow(p, crossing) {
      const margin = cfg.car.width / 2 + 0.55;
      const lo = crossing.q0 - margin, hi = crossing.q1 + margin;
      const inD = p.dir > 0 ? lo - p.q : p.q - hi, outD = p.dir > 0 ? hi - p.q : p.q - lo;
      if (outD <= 0) return null;                              // already past
      return [Math.max(0, inD) / p.speed, outD / p.speed];
    }
    const mayWalk = p => p.state === 'cross' || (p.state === 'wait' && signal.walk(now, p.leg) === 'walk');

    // Seconds lost before a stopped car is really moving. A driver waiting in the
    // box is already poised to go, so reacts faster than one in a queue.
    const reactionOf = v => v.gate === 1 && v.path.gates.length > 1 ? Math.min(0.3, v.reaction) : v.reaction;
    const startLag = v => v.v < 0.5 ? Math.max(0, reactionOf(v) - v.moveTimer) + 0.35 : 0;

    function crosswalksClear(v) {
      const vmax = Math.max(2, v.path.turnSpeed * 0.95);
      const start = startLag(v);
      for (const z of v.path.crossings) {
        if (z.s1 + v.length < v.s) continue;
        const t1 = start + travelTime(z.s0 - v.s, v.v, vmax), t2 = start + travelTime(z.s1 + v.length - v.s, v.v, vmax);
        for (const p of sim.pedestrians) {
          if (p.leg !== z.leg || !mayWalk(p)) continue;
          const w = walkerWindow(p, z);
          if (w && w[0] < t2 + R.pedestrianBuffer && w[1] + 0.2 > t1) return false;
        }
      }
      return true;
    }

    // --- Gap acceptance -----------------------------------------------------------------------
    // Will this other vehicle use the junction soon? Someone who has passed (or
    // can no longer stop at) the line will; someone facing amber or red will stop.
    function delayBeforeGoing(o) {
      if (o.gate > 0) return 0;
      const state = signal.state(now, o.path.key);
      if (state === 'green' || state === 'yield') return 0;
      return state === 'amber' ? Infinity : signal.timeToGreen(now, o.path.key);
    }

    // In a shared left/through lane, a car stopped behind a waiting left-turner is
    // not about to arrive. Without this, two opposing lefts wait on each other's queue.
    function stuckBehindLeft(o) {
      if (o.v > 0.3) return false;
      return byApproach[o.path.approach].some(x => x.s > o.s && x.path.movement === 'L' && x.path.entryLane === o.path.entryLane
        && x.v < 0.5 && x.gate < x.path.gates.length);
    }

    // Permissive left: cross only if every opposing through or right-turning
    // vehicle arrives after we have cleared, with a second to spare.
    function leftGapOpen(v) {
      const opposite = Geometry.APPROACHES[v.path.approach].opposite;
      const start = startLag(v);
      for (const o of sim.vehicles) {
        if (o.path.approach !== opposite || o.path.movement === 'L') continue;
        let z = layout.zones[v.path.index][o.path.index];
        if (!z) {
          if (o.path.movement !== 'R') continue;
          // Opposing right-turners end up in the other receiving lane, but they
          // still have priority, so wait until they have finished turning.
          const mine = v.path.crossings[v.path.crossings.length - 1], theirs = o.path.crossings[o.path.crossings.length - 1];
          z = { p0: v.path.waitS + 3, p1: mine.s1, q0: o.path.stopS + 2, q1: theirs.s0 };
        }
        if (o.s - o.length > z.q1) continue;
        let delay = delayBeforeGoing(o);
        if (delay === Infinity) continue;
        if (stuckBehindLeft(o)) delay += 2.5;                  // they can move only after that car has gone
        const vo = Math.max(2, o.path.turnSpeed);
        // Merge zones (opposing right-turner into the same receiving lane)
        // run the whole downstream leg; only the first stretch, where the
        // two paths actually converge, is the conflict. Without the cap a
        // single-lane exit makes the required gap ~24 s and opposing
        // shared-lane lefts deadlock (Windsor x Almon, 23 Dec 2026).
        const p1 = z.merge ? Math.min(z.p1, z.p0 + 12) : z.p1;
        const q1 = z.merge ? Math.min(z.q1, z.q0 + 12) : z.q1;
        const myIn = start + travelTime(z.p0 - v.s, v.v, v.path.turnSpeed);
        const myOut = start + travelTime(p1 + v.length - v.s, v.v, v.path.turnSpeed);
        // Assume the oncoming driver is on the quick side of normal.
        const theirIn = delay + travelTime(z.q0 - o.s, o.v, Math.max(o.v, vo * 1.05));
        const theirOut = delay + travelTime(q1 + o.length - o.s, o.v, vo);
        if (theirIn > myOut + R.leftGapBuffer || theirOut + 0.3 < myIn) continue;
        return false;
      }
      return true;
    }

    // Right on red: after a full stop, merge only into a real gap.
    function rightOnRedOpen(v) {
      for (const o of sim.vehicles) {
        if (o.path.approach === v.path.approach) continue;
        const z = layout.zones[v.path.index][o.path.index];
        if (!z) continue;
        const rear = o.s - o.length;
        if (z.merge ? rear > z.q0 + 3 && o.v > 3 : rear > z.q1) continue;
        const theirIn = delayBeforeGoing(o) + travelTime(z.q0 - o.s, o.v, Math.max(2, o.path.turnSpeed));
        if (theirIn < R.rightOnRedGap) return false;
      }
      return true;
    }

    // Only one permissive left may wait inside the box; the next holds at the line.
    function boxSlotFree(v) {
      for (const o of sim.vehicles) {
        if (o !== v && o.path === v.path && o.s > v.s && o.gate === 1) return false;
      }
      return true;
    }

    // Never enter unless there is somewhere to leave to.
    function exitHasRoom(v) {
      const p = v.path, last = p.crossings[p.crossings.length - 1];
      for (const o of sim.vehicles) {
        if (o === v || o.v > 1 || o.s < o.path.stopS) continue;
        const rear = projectedRear(p, o);
        if (rear !== null && rear.s > last.s0 && rear.s < last.s1 + v.length + v.gap + 1) return false;
      }
      return true;
    }

    // --- Is this gate open for this driver right now? --------------------------------------------
    function gateOpen(v, gate) {
      if (v.path.slip) {
        return !sim.pedestrians.some(p => p.state === p.slipStage && p.leg_i === 1);
      }
      const state = signal.state(now, v.path.key);
      if (gate.type === 'wait') return leftGapOpen(v) && crosswalksClear(v);
      if (state === 'yield') {
        return boxSlotFree(v) && exitHasRoom(v) && (v.path.waitRoom > v.length || (leftGapOpen(v) && crosswalksClear(v)));
      }
      if (state === 'green') return crosswalksClear(v) && exitHasRoom(v);
      if (state === 'amber') return false;                     // not committed yet, so stop
      return R.rightOnRed && v.path.movement === 'R' && v.stoppedAtLine && crosswalksClear(v) && rightOnRedOpen(v);
    }

    // --- Seeing what is ahead ------------------------------------------------------------------------
    // Where vehicle o's nearest body point sits on path p, if it is on it at all.
    const BODY_POINTS = 5;
    function projectedRear(p, o, other = o.path) {
      if (other === p) return { s: o.s - o.length, front: o.s, cos: 1 };
      const range = p.shared[other.index];
      if (!range || o.s < range.lo || o.s - o.length > range.hi) return null;
      const t = layout.projection[p.index][other.index];
      let best = Infinity, cos = 1, front = -Infinity;
      for (let k = 0; k < BODY_POINTS; k++) {
        const i = Math.round((o.s - k * o.length / (BODY_POINTS - 1)) / DS);
        if (i < 0 || i >= t.D.length || t.D[i] > bodyReach) continue;
        if (k === 0) front = t.S[i];
        if (t.S[i] < best) { best = t.S[i]; cos = t.C[i]; }
      }
      if (best === Infinity) return null;
      return { s: best - Math.sqrt(Math.max(0, 1 - cos * cos)) * cfg.car.width / 2, front, cos };
    }

    // Only adjacent general through lanes separated by a dashed line.
    // These parallel approaches share the same upstream distance coordinate.
    const alternatives = new Map();
    for (const p of layout.paths) {
      if (p.movement !== 'T' || p.busOnly) continue;
      const options = layout.pathsByKey[p.key].filter(q => !q.busOnly &&
        Math.abs(q.entryLane - p.entryLane) === 1 && q.stopS === p.stopS);
      if (options.length) alternatives.set(p, options);
    }

    function considerChange(v) {
      const options = alternatives.get(v.path);
      if (!options || v.changed || v.change || v.v < 3 || v.gate || v.type === 'bicycle') return;
      const distance = Math.max(22, v.v * 3);
      if (v.s < 18 || v.path.stopS - v.s < distance + 18) return;
      const traffic = byApproach[v.path.approach];
      const leader = traffic.find(o => o.s > v.s && o.s < v.s + 55 && projectedRear(v.path, o));
      if (!leader || leader.v > v.v - 1.5 || leader.s - leader.length - v.s < v.v * 1.3 + 4) return;
      for (const to of options) {
        // Traffic is sorted rear to front. Compare the nearest neighbours,
        // including turners whose path still shares this lane upstream.
        let before, after;
        if (traffic.some(o => o.change && Math.abs(o.s - v.s) < 85)) continue;
        for (const o of traffic) {
          if (o === v || !projectedRear(to, o)) continue;
          if (o.s < v.s) before = o;
          else { after = o; break; }
        }
        const safeGap = (front, follower) => front.s - front.length - follower.s >
          follower.gap + follower.v * 1.6 + Math.max(0, follower.v - front.v) * 3 + 3;
        if (before && !safeGap(v, before)) continue;
        if (after && (!safeGap(after, v) || after.s - after.length < leader.s - leader.length + 6)) continue;
        v.change = { to, distance, start: v.s, progress: 0 };
        return;
      }
    }

    // Improved IDM: free-road acceleration, reduced as the gap closes.
    function follow(v, v0, gap, vLead, driver) {
      const a = driver?.accel ?? D.maxAccel, b = driver?.decel ?? D.comfortDecel;
      const share = v / v0, free = v <= v0 ? a * (1 - share * share * share * share) : -Math.min(b, (v - v0) / 0.6);
      if (gap === Infinity) return free;
      const want = (driver?.gap ?? D.stoppedGap) + Math.max(0, v * (driver?.headway ?? D.timeHeadway) + v * (v - vLead) / (2 * Math.sqrt(a * b)));
      const z = want / Math.max(0.1, gap);
      if (z < 0.1) return free;
      if (v <= v0) return z >= 1 ? a * (1 - z * z) : free * (1 - Math.pow(z, 2 * a / Math.max(0.05, free)));
      return z >= 1 ? free + a * (1 - z * z) : free;
    }

    // Brake to rest with the bumper `dist` metres from here. The car-following
    // law over-brakes for a fixed line that appears late (an amber), so cap it
    // just above the steady deceleration that is actually needed.
    function stopAt(v, v0, dist) {
      const needed = v.v * v.v / (2 * Math.max(0.15, dist));
      return Math.max(follow(v.v, v0, dist + v.gap, 0, v), -1.15 * needed - 0.15);
    }

    function wantedAcceleration(v) {
      const p = v.path, n = p.speedLimit.length;
      // Look a little ahead, so braking for a turn is done by the time it starts,
      // but do not speed up until the car itself is out of it.
      const here = Math.min(n - 1, Math.round(v.s / DS)), ahead = Math.min(n - 1, Math.round((v.s + v.v * 0.7) / DS));
      const limit = Math.min(v.cruise, p.speedLimit[here], p.speedLimit[ahead]);
      const v0 = Math.max(1, limit * (limit > 8 ? v.factor : 1 + (v.factor - 1) * 0.4));
      let acc = follow(v.v, v0, Infinity, 0, v);

      // Any vehicle whose body is on our path ahead of us. Same-approach traffic
      // is sorted nearest first, so the first one found in our lane is the leader.
      const mine = byApproach[p.approach];
      let leaderS = Infinity;
      for (let k = v.rank + 1; k < mine.length; k++) {
        const o = mine[k];
        if (o.s - o.length - v.s > 90) break;
        // A changing driver follows both leaders. Drivers behind leave
        // room in both lanes until the rear has moved over.
        const followLane = lane => {
          const r = projectedRear(lane, o) || (o.change && projectedRear(lane, o, o.change.to));
          if (!r || (r.front < v.s && r.front !== -Infinity)) return;
          leaderS = Math.min(leaderS, r.s);
          acc = Math.min(acc, follow(v.v, v0, r.s - v.s, Math.max(0, o.v * r.cos), v));
        };
        followLane(p);
        if (v.change) followLane(v.change.to);
        if (o.path === p && !v.change) break;
      }
      // Other approaches matter only once they are past their stop line.
      if (v.s > p.stopS - 70) {
        for (const o of inBox) {
          if (o.path.approach === p.approach) continue;
          const r = projectedRear(p, o);
          if (!r || r.s < v.s - 1 || r.s - v.s > 90) continue;
          if (r.front < v.s && r.front !== -Infinity) continue; // their nose is behind ours
          if (r.cos < 0.8 && o.v > 2) {                         // crossing us: gone before we get there?
            const clears = (p.shared[o.path.index].hi + o.length - o.s) / o.v;
            if (clears + 0.25 < travelTime(r.s - v.s, v.v, v0) + startLag(v)) continue;
          }
          acc = Math.min(acc, follow(v.v, v0, r.s - v.s, Math.max(0, o.v * r.cos), v));
        }
      }

      // Held up after deciding to go, but not yet past the line? Look again.
      if (v.v < 0.3 && v.gate > 0 && v.s < p.gates[v.gate - 1].s + 0.4) v.gate--;

      // The next decision point.
      while (v.gate < p.gates.length) {
        const g = p.gates[v.gate], dist = g.s - v.s;
        // Beyond braking range, or someone ahead of us will reach it first.
        if (dist > 85 || (leaderS < g.s && dist > 45)) break;
        const open = gateOpen(v, g);
        if (open && dist < v.v * v.v / (2 * R.commitDecel) + 0.35 && v.v > 0) { v.gate++; continue; }
        if (dist < -0.3) { v.gate++; sim.events.overrun++; continue; }
        if (!open) acc = Math.min(acc, stopAt(v, v0, dist - D.stopLineOffset));
        break;
      }

      // Last resort: a walker is in, or about to step into, our strip.
      for (const z of p.crossings) {
        if (z.s0 < v.s || z.s0 - v.s > 25) continue;
        for (const w of sim.pedestrians) {
          if (w.leg !== z.leg || w.state !== 'cross') continue;
          const win = walkerWindow(w, z), t = (z.s0 - v.s) / Math.max(1, v.v);
          if (win && win[0] < t + 0.3 && win[1] > t && v.gate >= p.gates.length) {
            acc = Math.min(acc, stopAt(v, v0, z.s0 - v.s - 0.5));
          }
        }
      }
      return acc;
    }

    // --- One vehicle, one time step --------------------------------------------------------------------
    function moveVehicle(v, wanted) {
      v.prevS = v.s;
      if (v.stopped) {
        v.stoppedFor += dt;
        // A right on red needs a full stop AT THE LINE, not just somewhere in the queue.
        if (v.stoppedFor >= R.rightOnRedStopTime && v.path.stopS - v.s < 1.6) v.stoppedAtLine = true;
        // Driver reaction: a queue discharges as a wave, not all at once.
        v.moveTimer = wanted > 0.25 ? v.moveTimer + dt : 0;
        if (v.moveTimer < reactionOf(v)) { v.v = 0; v.a = 0; v.braking = true; return; }
        v.stopped = false; v.moveTimer = 0;
      }
      let target = Math.min(v.accel, wanted);
      if (target < -D.emergencyDecel) target = -D.emergencyDecel;
      // Limit jerk, so nobody lurches. Real emergencies may brake faster.
      const down = target < -D.hardestNormalDecel ? D.jerkDown * 3 : D.jerkDown;
      v.a = target > v.a ? Math.min(target, v.a + D.jerkUp * dt) : Math.max(target, v.a - down * dt);
      if (v.a < -D.hardestNormalDecel - 0.5) sim.events.hardBrake++;
      const before = v.v;
      v.v = Math.max(0, v.v + v.a * dt);
      v.s += (before + v.v) / 2 * dt;
      if (v.v < D.standstillSpeed && wanted <= 0.06) {         // deadband: fully stopped, no creeping
        v.v = 0; v.a = 0; v.stopped = true; v.stoppedFor = 0; v.moveTimer = 0;
      }
      v.braking = v.braking ? (v.a < -0.25 || v.stopped) : (v.a < -0.7 || v.stopped);
    }

    // --- Pedestrians ----------------------------------------------------------------------------------------
    function committedCarConflict(p) {
      for (const v of sim.vehicles) {
        if (v.gate < v.path.gates.length) continue;
        for (const z of v.path.crossings) {
          if (z.leg !== p.leg || v.s - v.length > z.s1 || z.s0 - v.s > 40) continue;
          const w = walkerWindow(p, z);
          if (!w) continue;
          const vmax = Math.max(2, v.path.turnSpeed);
          const t1 = travelTime(z.s0 - v.s, v.v, vmax), t2 = travelTime(z.s1 + v.length - v.s, v.v, vmax);
          if (w[0] < t2 + 0.4 && w[1] > t1 - 0.8) return true;
        }
      }
      return false;
    }

    function walkAlong(p, points) {                            // returns true at the end
      let left = p.speed * dt;
      while (left > 0 && p.leg_i < points.length - 1) {
        // A driver already committed to the crossing clears it first.
        if (p.state === p.slipStage && p.leg_i === 1 && p.d === 0 &&
            sim.vehicles.some(v => v.path.slip && v.gate > 0 && v.s - v.length < v.path.zebraS + 2)) return false;
        const a = points[p.leg_i], b = points[p.leg_i + 1], len = Math.hypot(b.q - a.q, b.c - a.c) || 1e-6;
        const take = Math.min(left, len - p.d);
        p.d += take; left -= take;
        p.q = a.q + (b.q - a.q) * p.d / len; p.cNow = a.c + (b.c - a.c) * p.d / len;
        if (p.d >= len - 1e-6) { p.leg_i++; p.d = 0; }
      }
      return p.leg_i >= points.length - 1;
    }

    function movePedestrian(p) {
      p.prevQ = p.q; p.prevC = p.cNow;
      if (p.state === 'arrive') {
        p.alpha = Math.min(1, p.alpha + dt / 1.2);
        if (walkAlong(p, p.inbound)) p.state = 'wait';
      } else if (p.state === 'wait') {
        // Start on the walk signal only, and only if no turning car is committed.
        if (signal.walk(now, p.leg) === 'walk') {
          p.pause -= dt;
          // Those nearest the curb step off first.
          const blocked = sim.pedestrians.some(o => o !== p && o.leg === p.leg && o.dir === p.dir && o.c === p.c
            && (o.state === 'wait' || o.state === 'cross') && (o.q - p.q) * p.dir > 0 && (o.q - p.q) * p.dir < (o.state === 'wait' ? 5 : 0.95));
          if (p.pause <= 0 && !blocked && !committedCarConflict(p)) p.state = 'cross';
        }
      } else if (p.state === 'cross') {
        let speed = p.speed;
        for (const o of sim.pedestrians) {                     // do not walk through someone slower
          if (o !== p && o.leg === p.leg && o.dir === p.dir && o.c === p.c && o.state === 'cross') {
            const ahead = (o.q - p.q) * p.dir;
            if (ahead > 0 && ahead < 1.0) speed = Math.min(speed, o.speed);
          }
        }
        p.q += p.dir * speed * dt;
        if (p.q * p.dir >= p.curb + 0.75) { p.state = 'leave'; p.leg_i = 0; p.d = 0; }
      } else {
        const done = walkAlong(p, p.outbound);
        const end = p.outbound[p.outbound.length - 1];
        p.alpha = Math.min(1, Math.hypot(end.q - p.q, end.c - p.cNow) / 2);
        if (done) p.gone = true;
      }
    }

    // Five-metre approach cells shared by movements in the same physical
    // lane. Sample twice per simulated second, even while the overlay is off.
    const cellSize = 5, samples = 60;
    const cells = new Map();
    for (const path of layout.paths) {
      path.cells = [];
      for (let s = 0; s < path.stopS; s += cellSize) {
        const end = Math.min(path.stopS, s + cellSize);
        const mid = Geometry.pointAt(path, (s + end) / 2);
        const key = path.approach + ':' + Math.round(mid.x) + ':' + Math.round(mid.y);
        if (!cells.has(key)) cells.set(key, {
          start: Geometry.pointAt(path, s), end: Geometry.pointAt(path, end),
          speeds: new Float32Array(samples), occupied: 0, loss: 0
        });
        path.cells.push(cells.get(key));
      }
    }
    sim.heat = [...cells.values()];
    let sampleAt, slot;
    function clearHeat() {
      slot = 0;
      sampleAt = sim.clock;
      for (const cell of sim.heat) {
        cell.speeds.fill(-1);
        cell.occupied = cell.loss = 0;
      }
    }
    function sampleHeat() {
      if (sim.clock < sampleAt) return;
      sampleAt += .5;
      for (const cell of sim.heat) {
        const previous = cell.speeds[slot];
        if (previous >= 0) { cell.occupied--; cell.loss -= previous; }
        cell.speeds[slot] = -1;
      }
      for (const v of sim.vehicles) {
        const path = v.change?.progress >= .5 ? v.change.to : v.path;
        const loss = 1 - Math.min(1, v.v / Math.min(v.cruise, path.speedLimit[0]));
        const last = Math.min(path.cells.length - 1, Math.floor(v.s / cellSize));
        for (let i = Math.max(0, Math.floor((v.s - v.length) / cellSize)); i <= last; i++) {
          const cell = path.cells[i], previous = cell.speeds[slot];
          if (previous >= loss) continue;
          if (previous < 0) cell.occupied++;
          cell.speeds[slot] = loss;
          cell.loss += cell.speeds[slot] - Math.max(0, previous);
        }
      }
      slot = (slot + 1) % samples;
    }

    // --- Step ----------------------------------------------------------------------------------------------------
    sim.step = function () {
      sim.time += dt; sim.clock += dt;
      now = signal.at(sim.clock);

      while (arrivalAt < arrivals.length && arrivals[arrivalAt].t <= sim.time) {
        const item = arrivals[arrivalAt++], path = choosePath(item.approach, item.movement, item.kind);
        if (path) {
          const lane = path.approach + path.upstreamLane;
          (waitingToEnter[lane] = waitingToEnter[lane] || []).push({ path, kind: item.kind, arrival: sim.clock, counted: item.counted !== false });
        }
      }
      while (walkerAt < walkers.length && walkers[walkerAt].t <= sim.time) addWalker(walkers[walkerAt++]);
      for (const lane in waitingToEnter) tryEnter(lane);

      // Everyone decides from the same snapshot, then everyone moves.
      for (const key in byApproach) byApproach[key].length = 0;
      inBox.length = 0;
      for (const v of sim.vehicles) {
        byApproach[v.path.approach].push(v);
        if (v.s > v.path.stopS - 1) inBox.push(v);
      }
      for (const key in byApproach) byApproach[key].sort((x, y) => x.s - y.s).forEach((v, i) => { v.rank = i; });
      if (alternatives.size && sim.clock >= nextLaneCheck) {
        nextLaneCheck = sim.clock + .5;
        for (const v of sim.vehicles) considerChange(v);
      }
      const wanted = sim.vehicles.map(wantedAcceleration);
      sim.vehicles.forEach((v, i) => {
        moveVehicle(v, wanted[i]);
        if (v.change) {
          const change = v.change;
          change.progress = Math.min(1, (v.s - change.start) / change.distance);
          if (change.progress === 1) {
            v.path = change.to;
            v.change = null;
            v.changed = true;
            sim.events.laneChanges++;
          }
        }
        if (sim.time >= 0 && v.prevS < v.path.stopS && v.s >= v.path.stopS) {
          const m = sim.metrics;
          m.passed++;
          m.byApproach[v.path.approach]++;
          const free = (v.path.stopS - v.length) / Math.min(v.cruise, v.path.speedLimit[0] * v.factor);
          m.delay += Math.max(0, sim.clock - v.arrival - free);
        }
      });
      sampleHeat();
      sim.pedestrians.forEach(movePedestrian);
      sim.vehicles = sim.vehicles.filter(v => v.s < v.path.length);
      sim.pedestrians = sim.pedestrians.filter(p => !p.gone);
      sim.held = Object.values(waitingToEnter).reduce((n, q) => n + q.length, 0);

      if (sim.time >= cfg.sim.intervalSeconds) nextInterval();
    };

    // --- Moving through the day -------------------------------------------------------------------------------------
    function resetMetrics() {
      sim.metrics = { passed: 0, delay: 0, byApproach: { NB: 0, SB: 0, EB: 0, WB: 0 } };
    }
    function nextInterval() {
      resetMetrics();
      const n = intersection.intervals.length, i = (sim.intervalIndex + 1) % n;
      const contiguous = i > 0 && intersection.intervals[i].period === intersection.intervals[sim.intervalIndex].period;
      if (!contiguous) { sim.loadInterval(i); return; }        // the hours between periods were not counted
      const late = arrivals.slice(arrivalAt);
      sim.intervalIndex = i; sim.time -= cfg.sim.intervalSeconds; sim.spawned = {};
      const plan = schedule(i, 0, cfg.sim.intervalSeconds);
      arrivals = late.map(x => Object.assign(x, { t: 0 })).concat(plan.cars); arrivalAt = 0;
      walkers = plan.people; walkerAt = 0;
    }

    sim.loadInterval = function (index) {
      const last = intersection.intervals.length - 1;
      index = Math.max(0, Math.min(last, Math.round(Number(index)) || 0));
      random = makeRandom(seed + index * 7919);
      sim.vehicles = []; sim.pedestrians = []; waitingToEnter = {};
      nextId = 1;
      resetMetrics();
      sim.intervalIndex = index; sim.spawned = {}; sim.events = { overrun: 0, hardBrake: 0, laneChanges: 0 };
      // Hidden run-in at the same arrival rates, so the interval opens with
      // queues and moving traffic. Those cars are extra to the count.
      const warm = cfg.sim.warmupSeconds;
      const before = schedule(index, -warm, 0), during = schedule(index, 0, cfg.sim.intervalSeconds);
      before.cars.forEach(c => { c.counted = false; });
      arrivals = before.cars.concat(during.cars); arrivalAt = 0;
      walkers = before.people.concat(during.people); walkerAt = 0;
      sim.time = -warm; sim.clock = -warm; nextLaneCheck = -warm;
      clearHeat();
      dt = cfg.sim.warmupDt;
      while (sim.time < -dt / 2) sim.step();
      dt = cfg.sim.dt;
      sim.time = 0; sim.clock = 0; sim.events.laneChanges = 0; resetMetrics();
    };

    // --- Read-only views for the page and the drawing code ---------------------------------------------------------------
    sim.signalInfo = () => ({ id: now.phase.id, name: now.phase.name, index: now.index, stage: now.stage,
      remaining: now.remaining, cycle: signal.cycle, t: now.t });
    sim.signalState = key => layout.slip && key === 'EB.R' ? 'yield' : signal.state(now, key);
    sim.walkState = leg => signal.walk(now, leg);
    sim.pedestrianPosition = (p, blend) => {
      const cw = layout.crosswalks[p.leg], k = blend === undefined ? 1 : blend;
      const q = p.prevQ === undefined ? p.q : p.prevQ + (p.q - p.prevQ) * k;
      const c = p.prevC === undefined ? p.cNow : p.prevC + (p.cNow - p.prevC) * k;
      return toWorld(cw, q, c);
    };
    sim.curbAt = curbAt;

    sim.loadInterval(options.interval || 0);
    return sim;
  }

  return { create };
})();

/*
 * geometry.js
 * Purpose: turn an INTERSECTIONS entry into measurements and vehicle paths.
 *          Pure functions: no drawing, no simulation state.
 * Exports (global): Geometry
 *   Geometry.buildLayout(intersection, config) -> layout
 *   Geometry.pointAt(path, s)                  -> { x, y, heading }
 *   Geometry.carPose(path, s, config)          -> { x, y, heading } of body centre
 *   Geometry.project(layout, p, q, s)          -> where a point of path q sits on path p
 *
 * Local axes: x along EB, y along SB, origin at the centre of the box.
 * Traffic keeps right. A vehicle's position `s` is its FRONT BUMPER, measured
 * along its own path from the off-screen entry point.
 */
const Geometry = (function () {
  'use strict';

  const DS = 0.25;                       // spacing of stored path samples (m)

  // Each approach: which leg it comes from, its travel direction (u) and the
  // direction of its right-hand side (r).
  const APPROACHES = {
    NB: { leg: 'S', road: 'vertical',   u: [0, -1], r: [1, 0],  opposite: 'SB', left: 'WB', right: 'EB' },
    SB: { leg: 'N', road: 'vertical',   u: [0, 1],  r: [-1, 0], opposite: 'NB', left: 'EB', right: 'WB' },
    EB: { leg: 'W', road: 'horizontal', u: [1, 0],  r: [0, 1],  opposite: 'WB', left: 'NB', right: 'SB' },
    WB: { leg: 'E', road: 'horizontal', u: [-1, 0], r: [0, -1], opposite: 'EB', left: 'SB', right: 'NB' }
  };
  const LEGS = {
    N: { road: 'vertical',   out: [0, -1], entering: 'SB', leaving: 'NB' },
    S: { road: 'vertical',   out: [0, 1],  entering: 'NB', leaving: 'SB' },
    E: { road: 'horizontal', out: [1, 0],  entering: 'WB', leaving: 'EB' },
    W: { road: 'horizontal', out: [-1, 0], entering: 'EB', leaving: 'WB' }
  };

  const smooth = t => { t = Math.max(0, Math.min(1, t)); return t * t * t * (t * (6 * t - 15) + 10); };
  const mix = (a, b, t) => a + (b - a) * t;

  // --- Cross-section of one road --------------------------------------------
  // Lane offsets are distances from the road's centre to a lane centre, on the
  // driver's right. "near" = at the stop line, "far" = upstream of the flare.
  function buildSection(spec, tokens, cfg) {
    const lw = cfg.road.laneWidth;
    // Non-bay approach lanes, inner to curb. Despite the name this includes
    // right-only ("R") and bus-only ("BUS") lanes: they take road width and
    // get markings. Only buses may use a BUS through path.
    const throughTokens = tokens.filter(t => t !== 'L');
    const n = throughTokens.length;
    // Lanes that continue through the box: general through lanes plus the
    // bus lane. A right-only lane does not continue; it merges into the
    // outermost receiving lane.
    const throughCount = throughTokens.filter(t => t.includes('T') || t === 'BUS').length;
    // Receiving lanes may differ from through-capable approach lanes (e.g.
    // Connaught at Bayers: L, L, TR approach, 2 exit lanes). Exit lanes are
    // aligned with the through-capable lanes so through traffic (and the
    // bus lane) keeps its line across the box; any extra receiving lane
    // appears on the median side, where left turns land. E.g. Bayers
    // L, T, BUS, R with 2 exit lanes: exits line up with T and BUS, and
    // right-turners merge into the outer (bus-side) receiving lane.
    const exitLanes = spec.exitLanes;
    if (!(exitLanes >= 1)) throw new Error(spec.name + ': exitLanes must be at least 1');
    // Leading "L" tokens are left-only bays: one for a single left lane, two
    // for dual lefts (e.g. NB Connaught at Bayers). Both directions of the road
    // get the same bays; a direction with no left demand leaves them empty.
    let bayCount = 0;
    while (tokens[bayCount] === 'L') bayCount++;
    const hasBay = bayCount > 0;
    const medianWidth = spec.median ? spec.median.width : 0;
    // A divided road carves its left bay out of the median, so through lanes run
    // straight. An undivided road widens by half a lane each side to make room.
    // Each extra bay lane widens the whole cross-section by one lane, so the
    // dual-left paths stay parallel and never cross the receiving lanes.
    const baseNear = medianWidth ? medianWidth / 2 + lw / 2 : (hasBay ? lw : lw / 2);
    const firstNear = baseNear + Math.max(0, bayCount - 1) * lw;
    const firstFar = medianWidth ? firstNear : lw / 2 + Math.max(0, bayCount - 1) * lw;
    return {
      name: spec.name, shortName: spec.shortName || spec.name,
      speed: spec.speedKmh / 3.6,
      laneTokens: tokens.slice(),
      throughTokens, n, throughCount, exitLanes, hasBay, bayCount, medianWidth, laneWidth: lw,
      near: throughTokens.map((_, k) => firstNear + k * lw),
      far: throughTokens.map((_, k) => firstFar + k * lw),
      exitNear: Array.from({ length: exitLanes }, (_, k) => firstNear + (k - (exitLanes - throughCount)) * lw),
      exitFar: Array.from({ length: exitLanes }, (_, k) => firstFar + (k - (exitLanes - throughCount)) * lw),
      bayNear: firstNear - bayCount * lw,   // centre of the innermost bay lane
      bayOffsets: Array.from({ length: bayCount }, (_, i) => firstNear - (bayCount - i) * lw),
      halfNear: firstNear + (n - 0.5) * lw,
      halfFar: firstFar + (n - 0.5) * lw,
      exitHalfNear: firstNear + (throughCount - 0.5) * lw,
      exitHalfFar: firstFar + (throughCount - 0.5) * lw,
      bayLength: hasBay ? spec.leftBay.length : 0,
      taperLength: hasBay ? spec.leftBay.taper : 0
    };
  }


  // A road: one section per travel direction. approachLanes mirrors both
  // directions; approachLanesByDirection overrides per approach key
  // (e.g. Bayers EB L,T,BUS,R but WB only TR,BUS). Exit lanes are per
  // direction too (exitLanesByDirection), defaulting to exitLanes.
  function buildRoad(spec, cfg, dirKeys) {
    const directions = {};
    for (const key of dirKeys) {
      const tokens = (spec.approachLanesByDirection && spec.approachLanesByDirection[key]) || spec.approachLanes;
      const sec = buildSection(Object.assign({}, spec, {
        exitLanes: (spec.exitLanesByDirection && spec.exitLanesByDirection[key]) || spec.exitLanes
      }), tokens, cfg);
      directions[key] = sec;
    }
    // Undivided roads: a direction's receiving lanes pack against the
    // OPPOSING approach, not against its own. With mirrored approaches
    // this reproduces the offsets buildSection already chose, but with
    // asymmetric approaches (Almon at Windsor: NB L+TR, SB LT+R, one
    // exit lane each way) it stops a phantom half-lane gap opening
    // between the exit lane and the opposing approach lanes. Divided
    // roads keep through-lane alignment across the median instead.
    if (!spec.median && dirKeys.length === 2) {
      const lw = cfg.road.laneWidth;
      const innerEdge = (sec, far) => sec.hasBay && !far
        ? sec.bayNear - lw / 2
        : (far ? sec.far[0] : sec.near[0]) - lw / 2;
      for (const key of dirKeys) {
        const sec = directions[key];
        const opp = directions[dirKeys.find(k => k !== key)];
        sec.exitNear = Array.from({ length: sec.exitLanes },
          (_, k) => lw / 2 - innerEdge(opp, false) + k * lw);
        sec.exitFar = Array.from({ length: sec.exitLanes },
          (_, k) => lw / 2 - innerEdge(opp, true) + k * lw);
        sec.exitHalfNear = sec.exitNear[sec.exitLanes - 1] + lw / 2;
        sec.exitHalfFar = sec.exitFar[sec.exitLanes - 1] + lw / 2;
        // The receiving lanes shift back over the opposing bay's taper,
        // which may belong to the other direction's section.
        sec.exitFlare = opp.hasBay ? opp : null;
      }
    }
    const secs = Object.values(directions);
    const bikeLaneWidth = spec.bikeLaneWidth || 0;
    return {
      name: spec.name, shortName: spec.shortName || spec.name,
      speed: spec.speedKmh / 3.6, directions,
      medianWidth: spec.median ? spec.median.width : 0,
      laneWidth: cfg.road.laneWidth,
      bikeLaneWidth,
      halfNear: bikeLaneWidth + Math.max(...secs.map(x => Math.max(x.halfNear, x.exitHalfNear))),
      halfFar: bikeLaneWidth + Math.max(...secs.map(x => Math.max(x.halfFar, x.exitHalfFar)))
    };
  }

  // Distances from the centre of the box, along one road's legs.
  function finishRoad(road, crossing, cfg) {
    const r = cfg.road;
    road.boxEdge = crossing.halfNear;                          // curb line of the other road
    road.crosswalkIn = road.boxEdge + r.crosswalkSetback;
    road.crosswalkOut = road.crosswalkIn + r.crosswalkWidth;
    road.stop = road.crosswalkOut + r.stopLineSetback;
    for (const sec of Object.values(road.directions)) {
      sec.taperStart = road.stop + sec.bayLength;
      sec.taperEnd = sec.taperStart + sec.taperLength;
    }
  }

  // Flare progress at distance c from the centre: 0 beside the bay, 1 upstream.
  function flare(sec, c) {
    if (!sec.hasBay) return 0;
    return smooth((c - sec.taperStart) / (sec.taperEnd - sec.taperStart));
  }
  // Lane-centre offset at distance c from the centre.
  // lane = through-lane index, or 'L0'/'L1' for bay lanes (inner to outer).
  // Upstream of the taper the bay lanes run parallel, one lane left of the
  // through lanes they merge from, so dual-left paths never cross each other.
  function laneOffset(sec, lane, c) {
    const road = sec, f = flare(sec, c);
    if (typeof lane === 'string') {
      const i = Number(lane.slice(1)) || 0, lw = road.laneWidth;
      return mix(road.bayOffsets[i], road.far[0] - (road.bayCount - 1 - i) * lw, f);
    }
    return mix(road.near[lane], road.far[lane], f);
  }
  // Receiving-lane centre offset at distance c from the centre (exit side).
  function exitLaneOffset(sec, lane, c) {
    return mix(sec.exitNear[lane], sec.exitFar[lane], flare(sec.exitFlare || sec, c));
  }
  const sectionHalf = (sec, c) => mix(sec.halfNear, sec.halfFar, flare(sec, c));
  const exitHalf = (sec, c) => mix(sec.exitHalfNear, sec.exitHalfFar, flare(sec.exitFlare || sec, c));
  // Pavement half-width of one leg: entering section on one side,
  // leaving (receiving) section on the other; they may differ.
  function halfWidth(layout, leg, c) {
    const L = LEGS[leg], road = layout.roads[L.road];
    return road.bikeLaneWidth + Math.max(sectionHalf(road.directions[L.entering], c), exitHalf(road.directions[L.leaving], c));
  }
  const legHalfNear = (layout, leg) => halfWidth(layout, leg, 0);
  // Pavement width on ONE side of a leg: side +1 = approach side,
  // -1 = receiving side. Asymmetric approaches (Almon: SB LT+R in,
  // one NB lane out) must not mirror the wider side onto the other.
  function sideHalf(layout, leg, side, c) {
    const L = LEGS[leg], road = layout.roads[L.road];
    return road.bikeLaneWidth + (side > 0 ? sectionHalf(road.directions[L.entering], c)
                    : exitHalf(road.directions[L.leaving], c));
  }

  // --- Path builder -----------------------------------------------------------
  // Entry lane -> (straight | constant-radius arc) -> exit lane, then resampled
  // to even spacing so that s is true distance along the path.
  function buildPath(spec, layout, cfg) {
    const A = APPROACHES[spec.approach];
    const inRoad = layout.roads[A.road], inSec = inRoad.directions[spec.approach];
    const raw = [];
    const fine = 0.05;
    const put = (frame, along, off) => raw.push([
      frame.u[0] * along + frame.r[0] * off,
      frame.u[1] * along + frame.r[1] * off
    ]);
    const start = -(inRoad.stop + cfg.road.upstreamLength);
    let exitApproach = spec.approach;

    const slip = layout.slipRadius && spec.approach === 'EB' && spec.movement === 'R';
    if (spec.movement === 'T') {
      // Entry and receiving lane offsets usually line up, but asymmetric
      // approaches (Almon at Windsor: NB TR in at 3.6 m, one exit lane
      // out at 1.8 m) shift the lane sideways across the box. Blend the
      // shift over the box width instead of jumping at the centreline,
      // which would put a kink in the path and crawl-speed curvature.
      const boxHalf = inRoad.boxEdge;
      for (let a = start; a <= cfg.road.downstreamLength; a += fine) {
        const entry = laneOffset(inSec, spec.entryLane, Math.abs(a));
        const exit = exitLaneOffset(inSec, spec.exitLane, Math.abs(a));
        put(A, a, mix(entry, exit, smooth((a + boxHalf) / (2 * boxHalf))));
      }
    } else {
      const isLeft = spec.movement === 'L';
      exitApproach = isLeft ? A.left : A.right;
      const B = APPROACHES[exitApproach];
      const outRoad = layout.roads[B.road], outSec = outRoad.directions[exitApproach];
      const R = slip ? layout.slipRadius : isLeft ? cfg.road.leftTurnRadius : cfg.road.rightTurnRadius;
      const inOff = laneOffset(inSec, spec.entryLane, inRoad.stop);
      const outOff = exitLaneOffset(outSec, spec.exitLane, outRoad.stop);
      // The exit lane's centreline crosses ours at this distance along A.
      const corner = isLeft ? outOff : -outOff;
      const arcStart = corner - R;
      if (slip) {
        const cx = arcStart, cy = inOff + R;
        layout.slip = { cx, cy, radius: R, x: cx + R * Math.SQRT1_2, y: cy - R * Math.SQRT1_2 };
      }
      for (let a = start; a < arcStart; a += fine) put(A, a, laneOffset(inSec, spec.entryLane, Math.abs(a)));
      const side = isLeft ? -1 : 1;                            // turn centre: left or right of us
      const steps = Math.ceil(R * Math.PI / 2 / fine);
      for (let i = 0; i <= steps; i++) {
        const th = (i / steps) * Math.PI / 2;
        put(A, arcStart + R * Math.sin(th), inOff + side * R * (1 - Math.cos(th)));
      }
      // Leave the arc on the exit lane's centreline.
      const arcEnd = isLeft ? R - inOff : inOff + R;
      for (let b = arcEnd + fine; b <= cfg.road.downstreamLength; b += fine) {
        put(B, b, exitLaneOffset(outSec, spec.exitLane, b));
      }
    }

    // Even resampling.
    const xs = [raw[0][0]], ys = [raw[0][1]];
    let acc = 0, next = DS;
    for (let i = 1; i < raw.length; i++) {
      const dx = raw[i][0] - raw[i - 1][0], dy = raw[i][1] - raw[i - 1][1];
      const d = Math.hypot(dx, dy);
      if (d < 1e-9) continue;
      while (acc + d >= next) {
        const t = (next - acc) / d;
        xs.push(raw[i - 1][0] + dx * t);
        ys.push(raw[i - 1][1] + dy * t);
        next += DS;
      }
      acc += d;
    }
    const N = xs.length;
    const heading = new Float64Array(N), curvature = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const a = Math.max(0, i - 1), b = Math.min(N - 1, i + 1);
      heading[i] = Math.atan2(ys[b] - ys[a], xs[b] - xs[a]);
    }
    for (let i = 1; i < N - 1; i++) {
      let dh = heading[i + 1] - heading[i - 1];
      if (dh > Math.PI) dh -= 2 * Math.PI;
      if (dh < -Math.PI) dh += 2 * Math.PI;
      curvature[i] = Math.abs(dh) / (2 * DS);
    }

    const path = {
      index: layout.paths.length,
      id: spec.approach + '.' + spec.movement + (spec.movement === 'T' ? spec.entryLane : (typeof spec.entryLane === 'string' ? spec.entryLane.slice(1) : '')),
      approach: spec.approach, movement: spec.movement,
      key: spec.approach + '.' + spec.movement,
      entryLane: spec.entryLane, exitLane: spec.exitLane, exitApproach,
      // Bay lane i feeds from upstream lane i-(bayCount-1): the outer bay shares
      // through lane 0 upstream, inner bays have their own upstream lane.
      upstreamLane: typeof spec.entryLane === 'string' ? (Number(spec.entryLane.slice(1)) || 0) - (inSec.bayCount - 1) : spec.entryLane,
      xs: Float64Array.from(xs), ys: Float64Array.from(ys), heading, curvature,
      length: (N - 1) * DS
    };
    // Arc length at which the front bumper reaches the stop line.
    path.stopS = findS(path, (x, y) => -(x * A.u[0] + y * A.u[1]) <= inRoad.stop);
    if (slip) {
      path.slip = true;
      path.zebraS = findS(path, x => x >= layout.slip.x);
      path.stopS = path.zebraS - 3.5;
    }
    path.speedLimit = speedProfile(path, layout, cfg);
    path.crossings = slip ? [{ leg: 'slip', s0: path.zebraS - 1.5, s1: path.zebraS + 1.5 }] : crosswalkCrossings(path, layout);
    return path;
  }

  function findS(path, test) {
    for (let i = 0; i < path.xs.length; i++) if (test(path.xs[i], path.ys[i])) return i * DS;
    return path.length;
  }

  // --- Speed profile ----------------------------------------------------------
  // Fastest reasonable speed at each point: the posted road speed, capped in
  // curves by lateral acceleration, then smoothed backwards so that braking
  // for a turn happens BEFORE the turn.
  function speedProfile(path, layout, cfg) {
    const N = path.xs.length, out = new Float64Array(N);
    const vin = layout.roads[APPROACHES[path.approach].road].speed;
    const vout = layout.roads[APPROACHES[path.exitApproach].road].speed;
    const back = Math.round(5 / DS);                           // hold turn speed until the car is straight
    for (let i = 0; i < N; i++) {
      let k = 0;
      for (let j = Math.max(0, i - back); j <= i; j++) if (path.curvature[j] > k) k = path.curvature[j];
      const road = i * DS < path.stopS + 8 ? vin : vout;
      out[i] = Math.min(road, k > 1e-4 ? Math.sqrt(cfg.driver.lateralAccel / k) : Infinity);
    }
    const b = 1.5;
    for (let i = N - 2; i >= 0; i--) out[i] = Math.min(out[i], Math.sqrt(out[i + 1] * out[i + 1] + 2 * b * DS));
    return out;
  }

  // --- Crosswalks ---------------------------------------------------------------
  // For each crosswalk a path crosses: the stretch of path on it (s0..s1) and
  // the slice of the crosswalk it sweeps (q0..q1, measured along the crosswalk).
  function crosswalkCrossings(path, layout) {
    const found = [];
    for (const legId in LEGS) {
      const cw = layout.crosswalks[legId];
      let s0 = null, s1 = null, q0 = Infinity, q1 = -Infinity;
      for (let i = 0; i < path.xs.length; i++) {
        const x = path.xs[i], y = path.ys[i];
        const along = x * cw.out[0] + y * cw.out[1];
        const q = cw.axis === 'x' ? x : y;
        if (along >= cw.inner && along <= cw.outer && Math.abs(q) <= cw.half + 1) {
          if (s0 === null) s0 = i * DS;
          s1 = i * DS;
          q0 = Math.min(q0, q); q1 = Math.max(q1, q);
        }
      }
      if (s0 !== null) found.push({ leg: legId, s0, s1, q0, q1 });
    }
    return found.sort((a, b) => a.s0 - b.s0);
  }

  // --- Relations between paths ----------------------------------------------------
  // projection[p][q]: for every sample of path q, the nearest point on path p
  // (S), how far away it is (D) and the cosine of the angle between them (C).
  // The simulation uses this to see any vehicle that is physically in the way,
  // whatever movement it belongs to.
  function relatePaths(layout, reach) {
    const paths = layout.paths, cell = 4;
    const hash = paths.map(p => {
      const m = new Map();
      for (let i = 0; i < p.xs.length; i++) {
        const k = Math.floor(p.xs[i] / cell) + ',' + Math.floor(p.ys[i] / cell);
        if (!m.has(k)) m.set(k, []);
        m.get(k).push(i);
      }
      return m;
    });
    layout.projection = paths.map((p, pi) => paths.map((q, qi) => {
      if (pi === qi) return null;
      const n = q.xs.length;
      const S = new Float32Array(n), D = new Float32Array(n).fill(99), C = new Float32Array(n);
      let touches = false;
      for (let i = 0; i < n; i++) {
        const cx = Math.floor(q.xs[i] / cell), cy = Math.floor(q.ys[i] / cell);
        let best = 1e9, bi = -1;
        for (let ax = -1; ax <= 1; ax++) for (let ay = -1; ay <= 1; ay++) {
          const bucket = hash[pi].get((cx + ax) + ',' + (cy + ay));
          if (!bucket) continue;
          for (const j of bucket) {
            const dx = p.xs[j] - q.xs[i], dy = p.ys[j] - q.ys[i], d2 = dx * dx + dy * dy;
            if (d2 < best) { best = d2; bi = j; }
          }
        }
        if (bi >= 0) {
          S[i] = bi * DS; D[i] = Math.sqrt(best);
          C[i] = Math.cos(q.heading[i] - p.heading[bi]);
          if (D[i] < reach) touches = true;
        }
      }
      return touches ? { S, D, C } : null;
    }));

    // zones[p][q]: the stretch of p (p0..p1) and of q (q0..q1) where bodies
    // following the two centrelines would touch. Null if they never do.
    layout.zones = paths.map((p, pi) => paths.map((q, qi) => {
      if (pi === qi || p.approach === q.approach) return null;
      const a = layout.projection[qi][pi], b = layout.projection[pi][qi];
      if (!a || !b) return null;
      const span = t => {
        let lo = -1, hi = -1;
        for (let i = 0; i < t.D.length; i++) if (t.D[i] < reach) { if (lo < 0) lo = i; hi = i; }
        return lo < 0 ? null : [lo * DS, hi * DS];
      };
      const ps = span(a), qs = span(b);
      return ps && qs ? { p0: ps[0], p1: ps[1], q0: qs[0], q1: qs[1], merge: p.exitApproach === q.exitApproach } : null;
    }));
  }

  // --- Waiting point for permissive lefts --------------------------------------------
  // The furthest a left-turner may creep into the box while its bumper corner
  // stays clear of every opposing through lane.
  function findWaitPoint(path, layout) {
    const opp = APPROACHES[path.approach].opposite;
    let s = Infinity;
    for (const q of layout.paths) {
      if (q.approach !== opp || q.movement !== 'T') continue;
      const t = layout.projection[q.index][path.index];
      if (!t) continue;
      const from = Math.round(path.stopS / DS);
      for (let i = from; i < t.D.length; i++) if (t.D[i] < 2.75) { s = Math.min(s, i * DS); break; }
    }
    return s === Infinity ? null : s - DS;
  }

  // --- Layout -----------------------------------------------------------------------
  function buildLayout(intersection, cfg) {
    const layout = { id: intersection.id, roads: {}, crosswalks: {}, paths: [], pathsByKey: {}, ds: DS };
    // Local lane coordinates stay in metres. The two independent road
    // bearings define the east/south components of the north-up drawing.
    if (intersection.bearings) {
      const rad = Math.PI / 180;
      const east = intersection.bearings.EB * rad, south = (intersection.bearings.NB + 180) * rad;
      layout.axes = [Math.sin(east), -Math.cos(east), Math.sin(south), -Math.cos(south)];
    }
    layout.slipRadius = intersection.eastboundSlipRadius;
    layout.roads.vertical = buildRoad(intersection.roads.vertical, cfg, ['NB', 'SB']);
    layout.roads.horizontal = buildRoad(intersection.roads.horizontal, cfg, ['EB', 'WB']);
    if (layout.slipRadius) {
      // The slip adds its lane on the curb side. Keep the existing
      // through lane straight instead of shifting it into the median.
      const sb = layout.roads.vertical.directions.SB;
      sb.exitNear = sb.near.slice();
      sb.exitFar = sb.far.slice();
      sb.exitHalfNear = sb.halfNear;
      sb.exitHalfFar = sb.halfFar;
    }
    finishRoad(layout.roads.vertical, layout.roads.horizontal, cfg);
    finishRoad(layout.roads.horizontal, layout.roads.vertical, cfg);

    for (const id in LEGS) {
      const leg = LEGS[id], road = layout.roads[leg.road];
      layout.crosswalks[id] = {
        leg: id, out: leg.out, axis: leg.road === 'vertical' ? 'x' : 'y',
        inner: road.crosswalkIn, outer: road.crosswalkOut,
        mid: (road.crosswalkIn + road.crosswalkOut) / 2,
        half: legHalfNear(layout, id)
      };
    }

    if (layout.slipRadius) {
      // The departing right lane crosses its own zebra instead of W.
      layout.crosswalks.W.half -= cfg.road.laneWidth;
    }
    for (const key of intersection.approachKeys) {
      const A = APPROACHES[key], road = layout.roads[A.road].directions[key];
      const crossingRoad = layout.roads[A.road === 'vertical' ? 'horizontal' : 'vertical'];
      const crossingFor = dir => crossingRoad.directions[dir];
      const specs = [];
      // One path per bay lane: inner left to the inner receiving lane, outer
      // left to the next one out, so dual lefts turn side by side.
      for (let i = 0; i < road.bayCount; i++) {
        specs.push({ movement: 'L', entryLane: 'L' + i, exitLane: Math.min(i, crossingFor(A.left).exitLanes - 1) });
      }
      let throughRank = 0;   // this lane's order among through-capable lanes
      road.throughTokens.forEach((token, k) => {
        if (token === 'BUS') {
          specs.push({ movement: 'T', entryLane: k, exitLane: throughRank++, busOnly: true });
          return;
        }
        if (token.includes('L')) specs.push({ movement: 'L', entryLane: k, exitLane: 0 });
        if (token.includes('T')) specs.push({ movement: 'T', entryLane: k, exitLane: Math.max(0, Math.min(road.exitLanes - 1, throughRank + road.exitLanes - road.throughCount)) });
        if (token.includes('R')) specs.push({ movement: 'R', entryLane: k, exitLane: crossingFor(A.right).exitLanes - 1 });
        if (token.includes('T')) throughRank++;
      });
      for (const spec of specs) {
        // Southbound through traffic stays inside the slip lane.
        if (layout.slipRadius && key === 'SB' && spec.movement === 'T') spec.exitLane = 0;
        const path = buildPath(Object.assign({ approach: key }, spec), layout, cfg);
        path.busOnly = !!spec.busOnly;
        layout.paths.push(path);
        (layout.pathsByKey[path.key] = layout.pathsByKey[path.key] || []).push(path);
      }
    }
    relatePaths(layout, cfg.car.width + 0.3);
    for (const p of layout.paths) p.waitS = p.movement === 'L' ? findWaitPoint(p, layout) : null;
    return layout;
  }

  // --- Lookups ------------------------------------------------------------------------
  function pointAt(path, s) {
    const f = Math.max(0, Math.min(path.length - 1e-6, s)) / DS;
    const i = Math.floor(f), t = f - i;
    const over = s - Math.max(0, Math.min(path.length, s));    // straight on past either end
    const h = path.heading[i];
    return {
      x: mix(path.xs[i], path.xs[i + 1], t) + Math.cos(h) * over,
      y: mix(path.ys[i], path.ys[i + 1], t) + Math.sin(h) * over,
      heading: h
    };
  }

  // A real car is guided by its axles, not by its centre. Placing both axles on
  // the path gives a heading that turns smoothly and never crab-walks.
  function carPose(path, s, cfg, length = cfg.car.length) {
    const c = cfg.car;
    const overhang = Math.min(c.frontOverhang, length * .2);
    const front = pointAt(path, s - overhang);
    const rear = pointAt(path, s - overhang - length * c.wheelbase / c.length);
    const heading = Math.atan2(front.y - rear.y, front.x - rear.x);
    const toCentre = length / 2 - overhang;           // front axle -> body centre
    return { x: front.x - Math.cos(heading) * toCentre, y: front.y - Math.sin(heading) * toCentre, heading };
  }

  // Both the renderer and collision checks use the same eased lateral path.
  function vehiclePose(v, s, cfg) {
    const pose = carPose(v.path, s, cfg, v.length);
    if (!v.change) return pose;
    const { to, progress: t, distance } = v.change;
    const other = carPose(to, s, cfg, v.length);
    const f = t * t * (3 - 2 * t), slope = 6 * t * (1 - t) / distance;
    const dx = other.x - pose.x, dy = other.y - pose.y;
    return {
      x: pose.x + dx * f, y: pose.y + dy * f,
      heading: Math.atan2(Math.sin(pose.heading) + dy * slope, Math.cos(pose.heading) + dx * slope)
    };
  }

  const sampleIndex = s => Math.max(0, Math.round(s / DS));

  return { APPROACHES, LEGS, DS, buildLayout, pointAt, carPose, vehiclePose, laneOffset, exitLaneOffset, halfWidth, legHalfNear, sideHalf, flare, sampleIndex };
})();

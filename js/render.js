/*
 * render.js
 * Purpose: all canvas drawing. Reads the simulation, never changes it.
 * Exports (global): Renderer
 *   Renderer.create(canvas, sim, config) -> { resize(), draw(blend), setSimulation(sim) }
 *
 * Drawing happens in metres: one transform maps the world window in
 * CONFIG.view onto the canvas. Everything that never moves (road, markings,
 * arrows) is drawn once into a background canvas and reused every frame.
 */
const Renderer = (function () {
  'use strict';

  const G = Geometry;

  function create(canvas, firstSim, cfg) {
    const ctx = canvas.getContext('2d');
    const background = document.createElement('canvas');
    const C = cfg.colours;
    let sim = firstSim, scale = 1, dpr = 1, width = 0, height = 0;

    // --- Size and scale ----------------------------------------------------------
    function resize() {
      const cssWidth = canvas.clientWidth || canvas.parentElement.clientWidth || 900;
      const compact = cssWidth < cfg.view.compactBelowPx;
      const hw = compact ? cfg.view.compactHalfWidth : cfg.view.halfWidth;
      const hh = compact ? cfg.view.compactHalfHeight : cfg.view.halfHeight;
      dpr = Math.min(3, window.devicePixelRatio || 1);
      width = Math.round(cssWidth * dpr);
      height = Math.round(cssWidth * hh / hw * dpr);
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      canvas.style.aspectRatio = hw + ' / ' + hh;
      scale = width / (2 * hw);
      background.width = width; background.height = height;
      paintBackground(background.getContext('2d'), hw, hh, compact);
    }
    const world = c => c.setTransform(scale, 0, 0, scale, width / 2, height / 2);

    // --- Road outline ---------------------------------------------------------------
    // One closed shape for the whole junction. `grow` pushes the edge outward,
    // so the same outline draws the road (0) and the sidewalk behind it.
    function outline(c, grow) {
      const V = sim.layout.roads.vertical, H = sim.layout.roads.horizontal, far = 140;
      const rc = cfg.road.curbRadius, r = Math.max(0.1, rc - grow);
      // Approach side of a leg: east on S, west on N, south on W, north on E.
      const vSide = (leg, sx) => (sx > 0) === (leg === 'S') ? 1 : -1;
      const hSide = (leg, sy) => (sy > 0) === (leg === 'W') ? 1 : -1;
      const vx = (leg, sx, d) => G.sideHalf(sim.layout, leg, vSide(leg, sx), d) + grow;
      const hy = (leg, sy, d) => G.sideHalf(sim.layout, leg, hSide(leg, sy), d) + grow;
      const steps = [];
      for (let d = far; d > 0; d -= 1) steps.push(d);
      // Trace one quadrant from the vertical leg round to the horizontal leg.
      const quadrant = (sx, sy, inward) => {
        const vLeg = sy < 0 ? 'N' : 'S', hLeg = sx > 0 ? 'E' : 'W';
        const cx = G.sideHalf(sim.layout, vLeg, vSide(vLeg, sx), 0) + rc;
        const cy = G.sideHalf(sim.layout, hLeg, hSide(hLeg, sy), 0) + rc, pts = [];
        steps.filter(d => d > cy).forEach(d => pts.push([sx * vx(vLeg, sx, d), sy * d]));
        for (let i = 0; i <= 14; i++) {
          const a = i / 14 * Math.PI / 2;
          pts.push([sx * (cx - r * Math.cos(a)), sy * (cy - r * Math.sin(a))]);
        }
        steps.slice().reverse().filter(d => d > cx).forEach(d => pts.push([sx * d, sy * hy(hLeg, sy, d)]));
        return inward ? pts : pts.reverse();
      };
      const all = [].concat(quadrant(1, -1, true), quadrant(1, 1, false), quadrant(-1, 1, true), quadrant(-1, -1, false));
      c.beginPath();
      all.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]));
      c.closePath();
    }

    // --- Background -------------------------------------------------------------------
    function paintBackground(c, hw, hh, compact) {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.fillStyle = C.ground;
      c.fillRect(0, 0, width, height);
      world(c);
      c.lineJoin = 'round';

      // 10 m drawing grid: the schematic's own ruler.
      c.strokeStyle = 'rgba(120,160,200,.07)';
      c.lineWidth = 1 / scale * dpr;
      c.beginPath();
      for (let x = -Math.floor(hw / 10) * 10; x <= hw; x += 10) { c.moveTo(x, -hh); c.lineTo(x, hh); }
      for (let y = -Math.floor(hh / 10) * 10; y <= hh; y += 10) { c.moveTo(-hw, y); c.lineTo(hw, y); }
      c.stroke();

      outline(c, cfg.road.sidewalkWidth); c.fillStyle = C.sidewalk; c.fill();
      outline(c, 0.18); c.fillStyle = C.curb; c.fill();
      outline(c, 0); c.fillStyle = C.road; c.fill();

      c.save();
      outline(c, 0); c.clip();
      for (const leg in G.LEGS) paintLeg(c, leg);
      c.restore();
      paintSignalCases(c);
      paintLabels(c, hw, hh, compact);
    }

    // Local frame of a leg: `d` metres out from the centre of the box, `o` metres
    // to the right of an approaching driver.
    function frame(leg) {
      const A = G.APPROACHES[G.LEGS[leg].entering];
      return (d, o) => [-A.u[0] * d + A.r[0] * o, -A.u[1] * d + A.r[1] * o];
    }
    function strokeAlong(c, at, offset, d0, d1) {
      c.beginPath();
      for (let d = d0; d <= d1; d += 1) { const p = at(d, offset(d)); d === d0 ? c.moveTo(p[0], p[1]) : c.lineTo(p[0], p[1]); }
      c.stroke();
    }

    function paintLeg(c, leg) {
      const roadAll = sim.layout.roads[G.LEGS[leg].road], at = frame(leg), lw = cfg.road.laneWidth, far = 130;
      const road = roadAll.directions[G.LEGS[leg].entering];       // approach section
      const leaving = roadAll.directions[G.LEGS[leg].leaving];     // receiving section
      const lane = k => d => G.laneOffset(road, k, d);

      // Edge lines
      c.lineWidth = 0.12; c.strokeStyle = C.markingSoft; c.setLineDash([]);
      for (const side of [1, -1]) strokeAlong(c, at, d => side * (G.sideHalf(sim.layout, leg, side, d) - 0.35), roadAll.stop, far);

      // Lane lines between same-direction lanes
      c.lineWidth = 0.15; c.strokeStyle = C.marking;
      // Approach side: lines between through lanes. Exit side: lines between
      // receiving lanes, whose count may differ (Connaught: 1 through lane
      // in, 2 receiving lanes out).
      for (let k = 0; k < road.n - 1; k++) {
        // Solid lines beside a separate right-turn lane (channelized in
        // reality, e.g. EB Bayers) and on both sides of a bus lane;
        // dashed between ordinary lanes.
        const solid = road.throughTokens[k + 1] === 'R' || road.throughTokens[k] === 'BUS' || road.throughTokens[k + 1] === 'BUS';
        c.setLineDash(solid ? [] : [3, 4.5]);
        strokeAlong(c, at, d => lane(k)(d) + lw / 2, roadAll.stop, far);
      }
      for (let k = 0; k < leaving.exitLanes - 1; k++) {
        c.setLineDash([3, 4.5]);
        strokeAlong(c, at, d => -(G.exitLaneOffset(leaving, k, d) + lw / 2), roadAll.stop, far);
      }
      // Solid line beside the left-turn bay(s); dashed line between dual lefts
      if (road.hasBay) {
        c.setLineDash([]);
        strokeAlong(c, at, d => lane(0)(d) - lw / 2, roadAll.stop, road.taperStart);
        for (let i = 0; i < road.bayCount - 1; i++) {
          c.setLineDash([3, 4.5]);
          strokeAlong(c, at, d => road.bayOffsets[i] + lw / 2, roadAll.stop, road.taperStart);
        }
      }
      c.setLineDash([]);

      if (roadAll.medianWidth) paintMedian(c, roadAll, road, at);
      else {
        // Double yellow: beside the bay it sits left of the bay, upstream it is central.
        const centre = d => road.hasBay ? -(lw / 2) * (1 - G.flare(road, d)) : 0;
        c.strokeStyle = C.centreline; c.lineWidth = 0.13;
        for (const e of [-0.17, 0.17]) strokeAlong(c, at, d => centre(d) + e, roadAll.stop, far);
      }

      // Stop line, approach side only
      const inner = road.hasBay ? road.bayNear - lw / 2 : road.near[0] - lw / 2;
      quad(c, at, roadAll.stop - 0.42, roadAll.stop, inner + 0.25, road.halfNear - 0.25, C.marking);
      paintZebra(c, leg, C.zebra);

      // Lane-use arrows (diamond marking in a bus lane instead)
      const spots = road.bayLength > 35 ? [6.5, 27] : [6.5];
      for (const back of spots) {
        road.bayOffsets.forEach(o => paintArrow(c, at, roadAll.stop + back, o, 'L'));
        road.throughTokens.forEach((t, k) => {
          if (t === 'BUS') paintDiamond(c, at, roadAll.stop + back, road.near[k]);
          else paintArrow(c, at, roadAll.stop + back, road.near[k], t);
        });
      }
    }

    function quad(c, at, d0, d1, o0, o1, fill) {
      const p = [at(d0, o0), at(d0, o1), at(d1, o1), at(d1, o0)];
      c.fillStyle = fill;
      c.beginPath();
      p.forEach((q, i) => i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1]));
      c.closePath(); c.fill();
    }

    function paintZebra(c, leg, fill) {
      const cw = sim.layout.crosswalks[leg], at = frame(leg);
      const bar = 0.5, pitch = 1.1, n = Math.floor((cw.half * 2 + 2) / pitch / 2);
      for (let i = -n; i <= n; i++) quad(c, at, cw.inner, cw.outer, i * pitch - bar / 2, i * pitch + bar / 2, fill);
    }

    // Raised median: full width upstream, narrowing to a separator beside the
    // bay, with a rounded nose set back behind the stop line.
    function paintMedian(c, roadAll, road, at) {
      const lw = cfg.road.laneWidth, half = roadAll.medianWidth / 2, far = 130;
      const nose = roadAll.stop + cfg.road.medianNoseSetback;
      const left = -half + 0.2;                                // exit side
      const right = d => (road.hasBay ? road.bayNear - lw / 2 + (half - (road.bayNear - lw / 2)) * G.flare(road, d) : half) - 0.2;
      const mid = (left + right(nose)) / 2, r = (right(nose) - left) / 2;
      const pts = [];
      for (let i = 0; i <= 12; i++) {
        const a = Math.PI * i / 12;
        pts.push(at(nose + r - r * Math.sin(a), mid - r * Math.cos(a)));
      }
      for (let d = Math.ceil(nose + r); d <= far; d += 1) pts.push(at(d, right(d)));
      pts.push(at(far, left));
      c.beginPath();
      pts.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]));
      c.closePath();
      c.fillStyle = C.median; c.fill();
      c.strokeStyle = C.medianCurb; c.lineWidth = 0.22; c.stroke();
    }

    // --- Lane-use arrows ----------------------------------------------------------------
    // Drawn from shafts and triangles in metres. Everything stays within 1.25 m
    // of the lane centre, so a 3.6 m lane keeps a clear margin on both sides.
    function paintArrow(c, at, d, o, token) {
      const P = (fwd, right) => at(d - fwd, o + right);        // forward = towards the box
      const shaft = 0.28;
      const line = pts => {
        c.beginPath();
        pts.forEach((p, i) => { const q = P(p[0], p[1]); i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1]); });
        c.lineWidth = shaft; c.lineCap = 'butt'; c.lineJoin = 'round'; c.stroke();
      };
      const head = (a, b, e) => {
        c.beginPath();
        [a, b, e].forEach((p, i) => { const q = P(p[0], p[1]); i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1]); });
        c.closePath(); c.fill();
      };
      c.strokeStyle = c.fillStyle = 'rgba(238,246,255,.78)';
      const turn = (side, y) => {                              // side: -1 left, +1 right
        const bend = [];
        for (let i = 0; i <= 8; i++) { const a = i / 8 * Math.PI / 2; bend.push([y - 0.6 + 0.6 * Math.sin(a), side * 0.6 * (1 - Math.cos(a))]); }
        line(bend.concat([[y, side * 0.66]]));
        head([y + 0.52, side * 0.62], [y - 0.52, side * 0.62], [y, side * 1.22]);
      };
      const straight = top => { line([[-2.2, 0], [top - 0.95, 0]]); head([top - 1, -0.5], [top - 1, 0.5], [top, 0]); };
      const hasT = token.includes('T'), hasL = token.includes('L'), hasR = token.includes('R');
      if (hasT) straight(2.5); else line([[-2.2, 0], [1.02, 0]]);
      if (hasL) turn(-1, hasT ? 0.35 : 1.6);
      if (hasR) turn(1, hasT ? 0.35 : 1.6);
      c.lineJoin = 'round';
    }

    // Bus-lane diamond pavement marking: elongated outline, 3.8 m long and
    // 1.7 m wide, so it sits well inside a 3.6 m lane and reads at a glance.
    function paintDiamond(c, at, d, o) {
      const pts = [[d - 1.9, o], [d, o + 0.85], [d + 1.9, o], [d, o - 0.85]];
      c.strokeStyle = 'rgba(238,246,255,.85)';
      c.lineWidth = 0.28; c.lineJoin = 'round';
      c.beginPath();
      pts.forEach((p, i) => { const q = at(p[0], p[1]); i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1]); });
      c.closePath(); c.stroke();
    }

    // --- Labels: road names, north arrow, scale bar -----------------------------------------
    function paintLabels(c, hw, hh, compact) {
      const V = sim.layout.roads.vertical, H = sim.layout.roads.horizontal;
      const px = n => n * dpr / scale;                         // CSS pixels -> metres
      const size = compact ? 11 : 13;
      c.font = '600 ' + px(size) + 'px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
      c.textBaseline = 'middle';
      // Pills hug the canvas edge, outside the road and clear of the signal heads.
      const pill = (text, across, turned) => {
        const w = c.measureText(text).width + px(20), h = px(size + 13), inset = w / 2 + px(14);
        c.save();
        if (turned) c.translate(across, -hh + inset); else c.translate(hw - inset, across);
        if (turned) c.rotate(-Math.PI / 2);
        c.fillStyle = '#10283e'; c.strokeStyle = 'rgba(150,185,220,.35)'; c.lineWidth = px(1);
        c.beginPath(); c.roundRect(-w / 2, -h / 2, w, h, h / 2); c.fill(); c.stroke();
        c.fillStyle = '#dbe8f5'; c.textAlign = 'center';
        c.fillText(text, 0, px(0.5));
        c.restore();
      };
      const side = cfg.road.sidewalkWidth, gap = px((size + 13) / 2 + 7);
      pill(compact ? V.shortName : V.name, V.halfNear + side + gap, true);
      pill(compact ? H.shortName : H.name, H.halfNear + side + gap, false);

      // North arrow and scale bar, bottom left
      const x0 = -hw + px(16), y0 = hh - px(18), bar = compact ? 10 : 20;
      c.strokeStyle = 'rgba(219,232,245,.7)'; c.fillStyle = 'rgba(219,232,245,.8)'; c.lineWidth = px(1.5);
      c.beginPath();
      c.moveTo(x0, y0 - px(4)); c.lineTo(x0, y0); c.lineTo(x0 + bar, y0); c.lineTo(x0 + bar, y0 - px(4));
      c.stroke();
      c.font = '500 ' + px(11) + 'px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
      c.textAlign = 'left';
      c.fillText(bar + ' m', x0 + bar + px(7), y0 - px(2));
      const nx = x0 + px(6), ny = y0 - px(28);
      c.beginPath(); c.moveTo(nx, ny - px(13)); c.lineTo(nx + px(5), ny); c.lineTo(nx, ny - px(3)); c.lineTo(nx - px(5), ny); c.closePath(); c.fill();
      c.fillText('N', nx + px(10), ny - px(6));
    }

    // --- Signals -----------------------------------------------------------------------------
    // One head per approach, on the far right-hand corner as the driver sees it.
    const LENS = 0.82, STEP = 1.95;
    function headPosition(key) {
      const A = G.APPROACHES[key], road = sim.layout.roads[A.road];
      const cross = sim.layout.roads[A.road === 'vertical' ? 'horizontal' : 'vertical'];
      const along = cross.halfNear + cfg.road.curbRadius + 3.4, off = G.legHalfNear(sim.layout, A.leg) + cfg.road.curbRadius + 3.4;
      return { x: A.u[0] * along + A.r[0] * off, y: A.u[1] * along + A.r[1] * off };
    }
    const hasLeftHead = key => sim.signal.phases.some(p => p.go.includes(key + '.L'));

    function paintSignalCases(c) {
      const px = n => n * dpr / scale;
      for (const key of sim.intersection.approachKeys) {
        const p = headPosition(key), wide = hasLeftHead(key) ? STEP : 0;
        c.fillStyle = C.signalCase; c.strokeStyle = 'rgba(150,185,220,.4)'; c.lineWidth = 0.12;
        c.beginPath(); c.roundRect(p.x - 1.12 - wide / 2, p.y - STEP - 1.12, 2.24 + wide, STEP * 2 + 2.24, 0.6); c.fill(); c.stroke();
        c.font = '600 ' + px(10.5) + 'px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
        c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = 'rgba(219,232,245,.85)';
        c.fillText(key, p.x, p.y + (p.y < 0 ? -1 : 1) * (STEP + 1.12 + px(9)));
      }
    }

    function lens(x, y, colour, lit, arrow) {
      ctx.fillStyle = lit ? colour : C.signalOff;
      if (lit) { ctx.globalAlpha = 0.25; ctx.beginPath(); ctx.arc(x, y, LENS * 1.9, 0, 7); ctx.fill(); ctx.globalAlpha = 1; }
      if (!arrow) { ctx.beginPath(); ctx.arc(x, y, LENS, 0, 7); ctx.fill(); return; }
      ctx.fillStyle = lit ? '#04130d' : '#14263a';
      ctx.beginPath(); ctx.arc(x, y, LENS, 0, 7); ctx.fill();
      ctx.fillStyle = ctx.strokeStyle = lit ? colour : C.signalOff;
      ctx.lineWidth = 0.3;
      ctx.beginPath(); ctx.moveTo(x + 0.55, y); ctx.lineTo(x - 0.1, y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x - 0.62, y); ctx.lineTo(x + 0.02, y - 0.46); ctx.lineTo(x + 0.02, y + 0.46); ctx.closePath(); ctx.fill();
    }

    function drawSignals() {
      for (const key of sim.intersection.approachKeys) {
        const p = headPosition(key), left = hasLeftHead(key), x = p.x + (left ? STEP / 2 : 0);
        const s = sim.signalState(key + '.T');
        lens(x, p.y - STEP, C.signalRed, s === 'red');
        lens(x, p.y, C.signalAmber, s === 'amber');
        lens(x, p.y + STEP, C.signalGreen, s === 'green');
        if (left) {
          const l = sim.signalState(key + '.L'), lx = p.x - STEP / 2;
          lens(lx, p.y - STEP, C.signalRed, l === 'red');      // HRM shows a red ball, not a red arrow
          lens(lx, p.y, C.signalAmber, l === 'amber', true);
          lens(lx, p.y + STEP, C.signalGreen, l === 'green', true);
        }
      }
      // A coloured bar at each stop line repeats the state lane by lane.
      for (const leg in G.LEGS) {
        const key = G.LEGS[leg].entering, roadAll = sim.layout.roads[G.LEGS[leg].road], road = roadAll.directions[key], at = frame(leg);
        const bar = (offset, state) => {
          const colour = state === 'red' ? C.signalRed : state === 'amber' ? C.signalAmber : C.signalGreen;
          const w = cfg.road.laneWidth / 2 - 0.45, d0 = roadAll.stop - 0.98, d1 = roadAll.stop - 0.6;
          if (state === 'yield') {                             // permissive: broken bar
            for (const [a, b] of [[-w, -w * 0.4], [-w * 0.3, w * 0.3], [w * 0.4, w]]) quad(ctx, at, d0, d1, offset + a, offset + b, colour);
          } else quad(ctx, at, d0, d1, offset - w, offset + w, colour);
        };
        road.bayOffsets.forEach(o => bar(o, sim.signalState(key + '.L')));
        // Right-only lane bar repeats the right-turn state, not through.
        // A bus lane bar repeats the through state (it runs with through).
        road.throughTokens.forEach((t, k) => bar(road.near[k], sim.signalState(key + (t === 'R' ? '.R' : '.T'))));
      }
    }

    // --- Vehicles --------------------------------------------------------------------------------
    // Local axes: x forward, y to the driver's right, origin at the body centre.
    function drawCar(v, blend) {
      const s = v.prevS + (v.s - v.prevS) * blend;
      const p = G.carPose(v.path, s, cfg);
      const reach = Math.max(width, height) / 2 / scale + 6;
      if (Math.abs(p.x) > reach || Math.abs(p.y) > reach) return;
      const L = cfg.car.length / 2, W = cfg.car.width / 2;

      ctx.save();
      ctx.translate(p.x + 0.12, p.y + 0.22); ctx.rotate(p.heading);
      ctx.fillStyle = 'rgba(2,8,16,.38)';
      ctx.beginPath(); ctx.roundRect(-L, -W, 2 * L, 2 * W, 0.5); ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.translate(p.x, p.y); ctx.rotate(p.heading);

      // Tyres sit just inside the overall width
      ctx.fillStyle = '#0a121b';
      for (const x of [L - cfg.car.frontOverhang, L - cfg.car.frontOverhang - cfg.car.wheelbase]) {
        ctx.fillRect(x - 0.34, -W, 0.68, 0.2); ctx.fillRect(x - 0.34, W - 0.2, 0.68, 0.2);
      }
      // Body
      ctx.fillStyle = C.bodies[v.body];
      ctx.beginPath(); ctx.roundRect(-L, -W + 0.06, 2 * L, 2 * W - 0.12, [0.38, 0.62, 0.62, 0.38]); ctx.fill();
      // Glasshouse, then the roof on top of it
      ctx.fillStyle = C.glass;
      ctx.beginPath();
      ctx.moveTo(1.02, -0.56); ctx.quadraticCurveTo(1.22, 0, 1.02, 0.56);
      ctx.lineTo(0.45, 0.72); ctx.lineTo(-1.3, 0.72); ctx.lineTo(-1.72, 0.56); ctx.lineTo(-1.72, -0.56); ctx.lineTo(-1.3, -0.72); ctx.lineTo(0.45, -0.72);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = C.bodies[v.body];
      ctx.beginPath(); ctx.roundRect(-1.24, -0.6, 1.62, 1.2, 0.2); ctx.fill();
      // Movement stripe along the roof
      ctx.fillStyle = v.path.movement === 'L' ? C.left : v.path.movement === 'R' ? C.right : C.through;
      ctx.beginPath(); ctx.roundRect(-1.24, -0.33, 1.62, 0.66, 0.12); ctx.fill();

      // Lights
      ctx.fillStyle = C.headlight;
      ctx.fillRect(L - 0.26, -W + 0.2, 0.2, 0.36); ctx.fillRect(L - 0.26, W - 0.56, 0.2, 0.36);
      if (v.braking) {
        ctx.fillStyle = 'rgba(255,60,60,.28)';
        for (const y of [-W + 0.36, W - 0.36]) { ctx.beginPath(); ctx.arc(-L + 0.05, y, 0.62, 0, 7); ctx.fill(); }
      }
      ctx.fillStyle = v.braking ? C.brakeOn : C.brakeOff;
      ctx.fillRect(-L + 0.02, -W + 0.14, 0.24, 0.46); ctx.fillRect(-L + 0.02, W - 0.6, 0.24, 0.46);

      const m = v.path.movement;
      if (m !== 'T' && s > v.path.stopS - 45 && s < v.path.stopS + 26 && (sim.clock * 1.5 + v.reaction) % 1 < 0.55) {
        const y = m === 'L' ? -W + 0.1 : W - 0.1;
        ctx.fillStyle = 'rgba(255,176,32,.35)';
        for (const x of [L - 0.35, -L + 0.4]) { ctx.beginPath(); ctx.arc(x, y, 0.55, 0, 7); ctx.fill(); }
        ctx.fillStyle = C.indicator;
        ctx.fillRect(L - 0.58, y - 0.14, 0.46, 0.28); ctx.fillRect(-L + 0.16, y - 0.14, 0.46, 0.28);
      }
      ctx.restore();
    }

    function drawPedestrians(blend) {
      const r = cfg.pedestrian.radius;
      for (const p of sim.pedestrians) {
        const q = sim.pedestrianPosition(p, blend);
        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = 'rgba(2,8,16,.45)';
        ctx.beginPath(); ctx.arc(q.x + 0.1, q.y + 0.16, r + 0.08, 0, 7); ctx.fill();
        ctx.fillStyle = C.pedestrian;
        ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, 7); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    // --- Frame ----------------------------------------------------------------------------------------
    function draw(blend) {
      if (!width) resize();
      if (blend === undefined) blend = 1;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(background, 0, 0);
      world(ctx);
      // A crosswalk brightens while people may be on it.
      for (const leg in G.LEGS) {
        if (sim.walkState(leg) === 'dont') continue;
        ctx.save(); outline(ctx, 0); ctx.clip(); paintZebra(ctx, leg, 'rgba(238,246,255,.55)'); ctx.restore();
      }
      drawSignals();
      if (!canvas.hasAttribute("data-hide-cars")) for (const v of sim.vehicles) drawCar(v, blend);
      if (!canvas.hasAttribute("data-hide-people")) drawPedestrians(blend);
    }

    return { resize, draw, setSimulation(next) { sim = next; resize(); } };
  }

  return { create };
})();

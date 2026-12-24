/*
 * compare.js
 * Purpose: AM vs PM comparison — the peak 15 minutes of each period animated
 * side by side (two independent simulations, same seed, started together),
 * plus approach-volume bars for the full AM and PM periods.
 * Exports (global): ComparePanel.init(place)
 */
const ComparePanel = (() => {
  'use strict';
  const fmt = n => n.toLocaleString('en-CA');
  const veh = c => c[0] + c[1] + c[2] + c[3];
  const intervalVehicles = iv => iv.counts.reduce((n, c) => n + veh(c), 0);

  function peakInterval(place, period) {
    let best = -1, bestV = -1;
    place.intervals.forEach((iv, i) => {
      if (iv.period !== period) return;
      const v = intervalVehicles(iv);
      if (v > bestV) { bestV = v; best = i; }
    });
    return best;
  }

  function init(place) {
    const section = document.getElementById('compare');
    const toggle = document.getElementById('compare-toggle');
    if (!section || !toggle) return;
    const amIdx = peakInterval(place, 'AM');
    const pmIdx = peakInterval(place, 'PM');
    if (amIdx < 0 || pmIdx < 0) { toggle.hidden = true; return; }

    let sims = null, renderers = null, playing = false, bank = 0, lastFrame = 0, raf = 0;

    function label(id, period, idx) {
      const iv = place.intervals[idx];
      document.getElementById(id).textContent =
        period + ' peak · ' + iv.start + ' · ' + fmt(intervalVehicles(iv)) + ' vehicles in 15 min';
    }
    label('compare-am-label', 'AM', amIdx);
    label('compare-pm-label', 'PM', pmIdx);

    // Approach bars: full-period totals, AM vs PM.
    const totals = period => place.approaches.map((_, a) =>
      place.intervals.filter(iv => iv.period === period)
        .reduce((n, iv) => n + veh(iv.counts[a]), 0));
    const am = totals('AM'), pm = totals('PM');
    const max = Math.max(...am, ...pm, 1);
    const sum = xs => xs.reduce((a, b) => a + b, 0);
    document.getElementById('compare-summary').textContent =
      'Full periods: AM ' + fmt(sum(am)) + ' vehicles vs PM ' + fmt(sum(pm)) + ' vehicles. ' +
      'Bars show each approach’s share of its period; watch which approach dominates in the morning and which takes over in the evening.';
    document.getElementById('compare-bars').innerHTML = place.approaches.map((name, a) =>
      '<div class="compare-bar-row"><span class="compare-bar-name">' + name + '</span>' +
      '<span class="compare-bar-track"><span class="compare-bar am" style="width:' + (100 * am[a] / max).toFixed(1) + '%"></span></span>' +
      '<span class="compare-bar-value">AM ' + fmt(am[a]) + '</span>' +
      '<span class="compare-bar-track"><span class="compare-bar pm" style="width:' + (100 * pm[a] / max).toFixed(1) + '%"></span></span>' +
      '<span class="compare-bar-value">PM ' + fmt(pm[a]) + '</span></div>').join('');

    function build() {
      sims = [amIdx, pmIdx].map(idx => Simulation.create(place, CONFIG, { seed: CONFIG.sim.seed, interval: idx }));
      renderers = [
        Renderer.create(document.getElementById('compare-am'), sims[0], CONFIG),
        Renderer.create(document.getElementById('compare-pm'), sims[1], CONFIG)
      ];
      renderers.forEach(r => { r.resize(); r.draw(1); });
    }
    function frame(ms) {
      if (!playing) return;
      raf = requestAnimationFrame(frame);
      const elapsed = lastFrame ? Math.min(CONFIG.sim.maxFrameSeconds, (ms - lastFrame) / 1000) : 0;
      lastFrame = ms;
      bank += elapsed * 2; // 2x so the comparison reads quickly
      const dt = CONFIG.sim.dt, budget = performance.now() + 40;
      while (bank >= dt) {
        sims.forEach(s => s.step());
        bank -= dt;
        if (performance.now() > budget) bank = 0;
      }
      renderers.forEach(r => r.draw(bank / dt));
    }
    function setPlaying(on) {
      playing = on; bank = 0; lastFrame = 0;
      document.getElementById('compare-play').textContent = on ? 'Pause comparison' : 'Play comparison';
      cancelAnimationFrame(raf);
      if (on) raf = requestAnimationFrame(frame);
    }
    toggle.addEventListener('click', () => {
      const open = section.hidden;
      section.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      toggle.textContent = open ? 'Hide AM / PM comparison' : 'Compare AM / PM';
      if (open) {
        if (!sims) build(); else renderers.forEach(r => { r.resize(); r.draw(1); });
        section.scrollIntoView({ behavior: 'smooth', block: 'start' });
        setPlaying(true);
      } else setPlaying(false);
    });
    document.getElementById('compare-play').addEventListener('click', () => setPlaying(!playing));
    document.getElementById('compare-restart').addEventListener('click', () => {
      build(); setPlaying(true);
    });
    let pending = 0;
    window.addEventListener('resize', () => {
      if (section.hidden || !renderers) return;
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(() => renderers.forEach(r => { r.resize(); r.draw(1); }));
    });
    if (new URLSearchParams(location.search).get('compare') === '1') toggle.click();
  }
  return { init };
})();

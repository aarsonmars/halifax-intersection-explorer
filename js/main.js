/*
 * main.js
 * Purpose: connects the page to the simulation: controls, readouts, clock, loop.
 * Exports (global): none. For debugging and screenshots, window.explorer
 *   exposes { sim, renderer, advance(seconds) }.
 *
 * Address-bar options:
 *   (none)               map main page: pick an intersection (js/map.js)
 *   ?intersection=<id>   open that intersection's animation directly
 *                        (?id=<id> from earlier links still works)
 *   ?interval=16   interval to open (0-23); interval/at also open the
 *                  animation view directly, for repeatable screenshots
 *   &at=35         seconds into the interval to jump to
 *   &paused=1      start paused
 *   &seed=7        a different random arrival pattern
 */
function initExplorer() {
  'use strict';

  const query = new URLSearchParams(location.search);
  const number = (name, fallback) => {
    const v = parseFloat(query.get(name));
    return Number.isFinite(v) ? v : fallback;
  };
  const el = id => document.getElementById(id);

  const wanted = INTERSECTIONS.find(p => p.id === (query.get('intersection') || query.get('id')));
  const place = wanted || INTERSECTIONS[0];
  // Map is the main page; an intersection link or screenshot params
  // (interval/at) go straight to the animation view.
  const showMap = !wanted && !query.has('interval') && !query.has('at');
  el('map-view').hidden = !showMap;
  el('intersection-view').hidden = showMap;
  if (!showMap) document.title = place.name + ' | Halifax Intersection Operations Explorer';
  const intervals = place.intervals, lastInterval = intervals.length - 1;
  const clampInterval = i => Math.max(0, Math.min(lastInterval, Math.round(Number(i)) || 0));
  const firstOf = period => Math.max(0, intervals.findIndex(i => i.period === period));
  const periods = [...new Set(intervals.map(i => i.period))];

  const sim = Simulation.create(place, CONFIG, {
    seed: number('seed', CONFIG.sim.seed),
    interval: clampInterval(number('interval', firstOf('PM')))
  });
  const renderer = Renderer.create(el('scene'), sim, CONFIG);

  const stillness = window.matchMedia('(prefers-reduced-motion: reduce)');
  let playing = !(stillness.matches || query.get('paused'));
  let speed = 1, bank = 0, lastFrame = 0;

  // --- Formatting ------------------------------------------------------------------
  const toSeconds = hhmm => { const [h, m] = hhmm.split(':').map(Number); return h * 3600 + m * 60; };
  const two = n => String(n).padStart(2, '0');
  const hhmm = s => two(Math.floor(s / 3600)) + ':' + two(Math.floor(s / 60) % 60);
  const span = i => { const s = toSeconds(intervals[i].start); return hhmm(s) + '–' + hhmm(s + CONFIG.sim.intervalSeconds); };
  const vehicles = i => intervals[i].counts.reduce((n, c) => n + c[0] + c[1] + c[2] + c[3], 0);
  const walkers = i => intervals[i].counts.reduce((n, c) => n + c[4], 0);
  const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };

  // --- Static text ------------------------------------------------------------------
  function writeNotes() {
    const all = intervals.reduce((n, _, i) => n + vehicles(i), 0), people = intervals.reduce((n, _, i) => n + walkers(i), 0);
    const uTurns = intervals.reduce((n, i) => n + i.counts.reduce((m, c) => m + c[3], 0), 0);
    el('title').textContent = place.name;
    el('count-date').textContent = place.countDate;
    el('note-counted').innerHTML = place.sourceName + ' '
      + '<a href="https://files.halifax.ca/open-data/documents/traffic_studies/' + place.sourceFile
      + '" target="_blank" rel="noopener">' + place.sourceFile + ' (original count PDF)</a>, ' + place.countDate + ': '
      + all.toLocaleString('en-CA') + ' vehicles and ' + people + ' crosswalk users over six hours, in 15-minute totals by movement. '
      + 'One car is drawn for each vehicle counted and one dot for each crosswalk user. The clock runs in real time at 1×.';
    el('note-simulated').textContent = 'This is not a replay: the count has no record of individual vehicles. Arrival times within each interval, '
      + 'lanes, speeds, gaps and walking directions are modelled, and every vehicle is drawn as a car. '
      + 'The ' + uTurns + ' U-turns counted are not drawn. The lane layout is schematic, not surveyed.';
    el('note-signals').textContent = 'Timing is illustrative, not the city’s: a fixed ' + sim.signal.cycle + '-second cycle. '
      + (place.signalPlan.note || '');
  }

  // --- Signal panel --------------------------------------------------------------------
  const STAGES = { green: 'Green', amber: 'Amber', allred: 'All red' };
  const notes = Object.fromEntries(sim.signal.phases.map(p => [p.id, p.note]));
  let marker, segments = [];
  function buildCycle() {
    const tail = CONFIG.signal.amber + CONFIG.signal.allRed;
    segments = sim.signal.phases.map(p => {
      const s = document.createElement('span');
      s.style.flex = (p.green + tail) + ' 1 0';
      el('cycle').appendChild(s);
      return s;
    });
    marker = document.createElement('i');
    el('cycle').appendChild(marker);
  }

  // --- Readouts -----------------------------------------------------------------------------
  let shownInterval = -1, shownPhase = '';
  function refresh() {
    const i = sim.intervalIndex, info = sim.signalInfo();
    if (i !== shownInterval) {
      shownInterval = i;
      setText(el('period-label'), intervals[i].period + ' interval');
      setText(el('interval-label'), span(i));
      setText(el('vehicle-count'), String(vehicles(i)));
      setText(el('walker-count'), String(walkers(i)));
      el('interval').value = i;
      el('interval').setAttribute('aria-valuetext', intervals[i].period + ', ' + span(i) + ', ' + vehicles(i) + ' vehicles');
      el('scene').setAttribute('aria-label', 'Top-down animation of traffic at ' + place.name + ', ' + span(i) + ', ' + vehicles(i) + ' vehicles counted');
      document.querySelectorAll('#periods button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.period === intervals[i].period)));
    }
    const t = toSeconds(intervals[i].start) + Math.min(CONFIG.sim.intervalSeconds - 1, Math.floor(Math.max(0, sim.time)));
    setText(el('clock'), hhmm(t) + ':' + two(t % 60));
    setText(el('phase-stage'), STAGES[info.stage] + ',');
    setText(el('phase-countdown'), Math.ceil(info.remaining - 1e-6) + ' s left');
    if (info.id + info.stage !== shownPhase) {
      shownPhase = info.id + info.stage;
      setText(el('phase-name'), info.name);
      setText(el('phase-note'), notes[info.id] || '');
      el('phase-dot').dataset.stage = info.stage;
      segments.forEach((s, k) => s.classList.toggle('current', k === info.index));
    }
    marker.style.left = (info.t / info.cycle * 100).toFixed(2) + '%';
  }

  // --- Controls ----------------------------------------------------------------------------------
  const ICONS = { play: 'M8 5v14l11-7z', pause: 'M7 5h4v14H7zM13 5h4v14h-4z' };
  function setPlaying(on) {
    playing = on; bank = 0; lastFrame = 0;
    el('play-icon').setAttribute('d', on ? ICONS.pause : ICONS.play);
    el('play-text').textContent = on ? 'Pause' : 'Play';
    el('play').setAttribute('aria-label', on ? 'Pause' : 'Play');
  }
  function goTo(i) {
    sim.loadInterval(clampInterval(i));
    bank = 0;
    refresh(); renderer.draw(1);
  }
  function buildControls() {
    for (const period of periods) {
      const first = firstOf(period), last = intervals.map(i => i.period).lastIndexOf(period);
      const b = document.createElement('button');
      b.type = 'button'; b.dataset.period = period;
      b.append(period);
      const hours = document.createElement('small');
      hours.textContent = span(first).split('–')[0] + '–' + span(last).split('–')[1];
      b.append(hours);
      b.addEventListener('click', () => goTo(first));
      el('periods').appendChild(b);
    }
    for (const s of [0.5, 1, 2, 4]) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = s + '×';
      b.setAttribute('aria-pressed', String(s === speed));
      b.addEventListener('click', () => {
        speed = s;
        [...el('speeds').children].forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      });
      el('speeds').appendChild(b);
    }
    const slider = el('interval');
    slider.max = lastInterval;
    // While dragging, only the labels would lag; load when the value changes.
    slider.addEventListener('input', () => { if (clampInterval(slider.value) !== sim.intervalIndex) goTo(slider.value); });
    el('play').addEventListener('click', () => setPlaying(!playing));
    stillness.addEventListener('change', e => { if (e.matches) setPlaying(false); });
  }

  // --- Loop: fixed time steps, drawn at whatever rate the screen runs ----------------------------------
  function frame(ms) {
    requestAnimationFrame(frame);
    if (showMap || !playing || document.hidden) { lastFrame = 0; return; }
    const elapsed = lastFrame ? Math.min(CONFIG.sim.maxFrameSeconds, (ms - lastFrame) / 1000) : 0;
    lastFrame = ms;
    bank += elapsed * speed;
    const dt = CONFIG.sim.dt, budget = performance.now() + 40; // never let a slow machine spiral
    while (bank >= dt) {
      sim.step(); bank -= dt;
      if (performance.now() > budget) bank = 0;
    }
    refresh();
    renderer.draw(bank / dt);
  }
  function advance(seconds) {
    for (let n = Math.round(seconds / CONFIG.sim.dt); n > 0; n--) sim.step();
    refresh(); renderer.draw(1);
  }

  
  // Intersection switcher: one link per INTERSECTIONS entry.
  const nav = el('switcher');
  if (nav) {
    const back = document.createElement('a');
    back.href = location.pathname;
    back.textContent = '\u2190 Map';
    back.className = 'back-to-map';
    nav.appendChild(back);
  }
  if (nav) {
    const select = document.createElement('select');
    select.className = 'intersection-select';
    select.setAttribute('aria-label', 'Choose intersection');
    INTERSECTIONS.forEach(p => {
      const option = document.createElement('option');
      option.value = p.id;
      option.textContent = p.name;
      option.selected = p.id === place.id;
      select.appendChild(option);
    });
    select.addEventListener('change', () => { location.search = '?intersection=' + select.value; });
    nav.appendChild(select);
  }

  writeNotes(); buildCycle(); buildControls(); setPlaying(playing);
  if (typeof StatsPanel !== 'undefined') StatsPanel.init(place);
  if (!showMap && typeof ComparePanel !== 'undefined') ComparePanel.init(place);
  if (showMap && typeof MapPicker !== 'undefined') MapPicker.init();
  if (!showMap) renderer.resize();
  advance(Math.max(0, Math.min(CONFIG.sim.intervalSeconds - 1, number('at', 0))));
  let pending = 0;
  window.addEventListener('resize', () => {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(() => { renderer.resize(); renderer.draw(1); });
  });
  requestAnimationFrame(frame);
  window.explorer = { sim, renderer, advance, view: showMap ? 'map' : 'intersection', place };
}

// Data comes from the data folder at runtime (js/data.js). If it cannot be
// fetched — most often because index.html was opened as file://, where
// browsers block fetch — say so plainly with the fix, not a blank page.
DataLoader.load().then(initExplorer).catch(err => {
  const box = document.getElementById('data-error');
  document.getElementById('map-view').hidden = true;
  document.getElementById('intersection-view').hidden = true;
  box.hidden = false;
  box.querySelector('.data-error-detail').textContent = err.message;
  window.explorer = { view: 'error', error: err.message };
});

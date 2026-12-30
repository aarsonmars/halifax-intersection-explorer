/*
 * data.js
 * Purpose: load intersection data from the data folder at runtime.
 * Exports (global): INTERSECTIONS (populated by DataLoader.load()),
 *                   DataLoader = { load, buildIntersections, transformIntervals }
 *
 * Source of truth (edit these, then refresh the page):
 *   data/processed/intersections.json        registry, in map order
 *   data/processed/<id>/config.json          name, lat/lng, roads and lane
 *                                            layout, signal plan, labels,
 *                                            presentation windows, notes
 *   data/processed/<id>/parsed.json          counted 15-minute movements
 *                                            (parser output; do not hand-edit
 *                                            unless correcting the count)
 *
 * Adding an intersection = new data/processed/<id>/ folder with config.json
 * + parsed.json, plus one id line in intersections.json. No code change.
 *
 * Lane tokens in config.json approachLanes (inner/median side to curb):
 *   "L" left-only (repeat for dual lefts), "T", "R" right-only,
 *   "LT" / "TR" / "LTR" shared, "BUS" bus-only lane (diamond marking,
 *   through buses only). Lanes mirror both directions unless
 *   approachLanesByDirection overrides one approach (NB/SB/EB/WB);
 *   exitLanes are receiving lanes and may differ per direction via
 *   exitLanesByDirection. median is { width } or null; leftBay is
 *   { length, taper }.
 *
 * In-memory shape built here (what sim/render/stats/map consume):
 *   intervals[].counts[approach] = [right, through, left, u_turn,
 *   crosswalk users] per 15 minutes, in `approaches` order. Only the
 *   config's presentation windows are shown (e.g. Bayers keeps all 96
 *   intervals in parsed.json; the model shows AM/Midday/PM windows).
 *   signalPlan.phases run in order, each followed by amber and all-red
 *   (CONFIG.signal); go = protected movements, yield = permissive lefts,
 *   walk = legs whose crosswalk runs (N/E/S/W).
 *
 * preview.html carries an inlined snapshot (window.__INTERSECTION_DATA__)
 * written by tools/build_preview.js, so the single file works standalone;
 * everywhere else the files above are fetched. Fetching needs http(s):
 * opening index.html as file:// will fail and main.js shows how to run a
 * local server instead of a blank page.
 */
const INTERSECTIONS = [];

const DataLoader = (function () {
  'use strict';

  // Repo layout (GitHub Pages / server rooted at repo): index.html and
  // data/ are siblings -> "data/processed/". Workspace layout: app is in
  // claude-build/, data/ is its sibling -> "../data/processed/".
  const BASES = ['data/processed/', '../data/processed/', './data/processed/'];

  const stripComments = value => {
    if (Array.isArray(value)) return value.map(stripComments);
    if (value && typeof value === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(value)) {
        if (!k.startsWith('_comment')) out[k] = stripComments(v);
      }
      return out;
    }
    return value;
  };

  // parsed.json interval -> model interval, keeping only the config's
  // presentation windows and relabelling the period from the window.
  function transformIntervals(config, parsed) {
    const windows = (config.presentation && config.presentation.windows) || null;
    const out = [];
    for (const iv of parsed.intervals || []) {
      const start = iv.start_time;
      let period = iv.period;
      if (windows) {
        const w = windows.find(w => start >= w.start && start < w.end);
        if (!w) continue;
        period = w.period;
      }
      out.push({
        start,
        period,
        counts: iv.approaches.map(a => [a.right, a.through, a.left, a.u_turn, a.peds_column])
      });
    }
    return out;
  }

  // snapshot = { registry: { intersections: [id, ...] },
  //              files: { <id>: { config, parsed } } }
  function buildIntersections(snapshot) {
    const ids = snapshot.registry.intersections;
    if (!Array.isArray(ids) || !ids.length) throw new Error('intersections.json lists no intersections');
    return ids.map(id => {
      const entry = snapshot.files[id];
      if (!entry) throw new Error('No data loaded for intersection "' + id + '"');
      const place = stripComments(entry.config);
      if (place.id !== id) throw new Error('config.json id "' + place.id + '" does not match folder/registry id "' + id + '"');
      place.intervals = transformIntervals(place, entry.parsed);
      if (!place.intervals.length) throw new Error('No intervals in presentation windows for "' + id + '" — check config.json presentation windows against parsed.json start times');
      for (const iv of place.intervals) {
        if (iv.counts.length !== place.approaches.length) {
          throw new Error(id + ' ' + iv.start + ': ' + iv.counts.length + ' approach counts vs ' + place.approaches.length + ' approaches in config.json');
        }
        for (const c of iv.counts) {
          if (c.some(n => !Number.isFinite(n) || n < 0)) throw new Error(id + ' ' + iv.start + ': bad count ' + JSON.stringify(c) + ' in parsed.json');
        }
      }
      return place;
    });
  }

  async function fetchJson(url) {
    const res = await fetch(url, { cache: 'no-store' }); // edits show on refresh
    if (!res.ok) throw new Error(url + ' -> HTTP ' + res.status);
    return res.json();
  }

  async function loadFrom(base) {
    const registry = await fetchJson(base + 'intersections.json');
    const files = {};
    await Promise.all(registry.intersections.map(async id => {
      const [config, parsed] = await Promise.all([
        fetchJson(base + id + '/config.json'),
        fetchJson(base + id + '/parsed.json')
      ]);
      files[id] = { config, parsed };
    }));
    return { registry, files };
  }

  async function load() {
    let snapshot = (typeof globalThis !== 'undefined' && globalThis.__INTERSECTION_DATA__) || null;
    if (!snapshot) {
      const errors = [];
      for (const base of BASES) {
        try { snapshot = await loadFrom(base); break; }
        catch (err) { errors.push(base + ' (' + err.message + ')'); }
      }
      if (!snapshot) {
        throw new Error('Could not load intersection data from the data folder. Tried: ' + errors.join('; '));
      }
    }
    const built = buildIntersections(snapshot);
    INTERSECTIONS.length = 0;
    INTERSECTIONS.push(...built);
    return INTERSECTIONS;
  }

  return { load, buildIntersections, transformIntervals, BASES };
})();

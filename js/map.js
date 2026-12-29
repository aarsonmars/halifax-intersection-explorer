/*
 * map.js
 * Purpose: the main page — a real street map of Halifax with the designed
 *          intersections highlighted. Picking one opens its animation view
 *          (?intersection=<id>). If Leaflet or the map tiles cannot load
 *          (e.g. no internet), a fallback list of the same intersections is
 *          shown instead, so the page still works offline.
 * Exports (global): MapPicker = { init() }
 * Basemap: Esri World Dark Gray Canvas tiles (attribution in
 *          the map corner). The map needs internet; the animation does not.
 */
const MapPicker = (function () {
  'use strict';

  const totalVehicles = place => place.intervals.reduce(
    (n, i) => n + i.counts.reduce((m, c) => m + c[0] + c[1] + c[2] + c[3], 0), 0);
  const hrefFor = place => '?intersection=' + place.id;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function buildFallback() {
    const box = document.getElementById('map-fallback');
    if (!box || box.children.length) return;
    const note = document.createElement('p');
    note.className = 'map-fallback-note';
    note.textContent = 'The map could not load (it needs an internet connection). Pick an intersection:';
    box.appendChild(note);
    for (const place of INTERSECTIONS) {
      const a = document.createElement('a');
      a.className = 'map-card';
      a.href = hrefFor(place);
      a.innerHTML = '<strong>' + esc(place.name) + '</strong>'
        + '<span>Counted ' + esc(place.countDate) + ' · '
        + totalVehicles(place).toLocaleString('en-CA') + ' vehicles in the counted periods</span>';
      box.appendChild(a);
    }
    box.hidden = false;
  }

  function init() {
    const mapEl = document.getElementById('picker-map');
    if (!mapEl) return;
    if (typeof L === 'undefined') { buildFallback(); return; }

    const map = L.map(mapEl, { scrollWheelZoom: true, attributionControl: true });
    map.attributionControl.setPrefix(false);

    let tilesLoaded = 0;
    // Esri World Dark Gray Canvas: dark basemap, no API key. (CARTO's
    // basemaps now return "API key required" tiles, checked 23 Dec 2026.)
    const esri = 'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/';
    const tiles = L.tileLayer(esri + 'World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 16,
      attribution: 'Tiles &copy; Esri &mdash; Source: Esri, HERE, Garmin, '
        + '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, '
        + 'and the GIS User Community'
    });
    tiles.on('tileload', () => { tilesLoaded++; });
    tiles.addTo(map);
    L.tileLayer(esri + 'World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 16, pane: 'shadowPane'
    }).addTo(map);
    // Tiles blocked/offline: keep the markers, but also offer the list.
    setTimeout(() => { if (!tilesLoaded) buildFallback(); }, 5000);

    const bounds = [];
    for (const place of INTERSECTIONS) {
      if (typeof place.lat !== 'number' || typeof place.lng !== 'number') continue;
      const icon = L.divIcon({
        className: 'picker-marker-wrap',
        html: '<span class="picker-marker"><span class="picker-marker-dot"></span></span>',
        iconSize: [34, 34],
        iconAnchor: [17, 17]
      });
      const marker = L.marker([place.lat, place.lng], { icon, keyboard: true, title: place.name });
      marker.bindPopup(
        '<div class="picker-popup"><strong>' + esc(place.name) + '</strong>'
        + '<span>Counted ' + esc(place.countDate) + '</span>'
        + '<span>' + totalVehicles(place).toLocaleString('en-CA') + ' vehicles in the counted periods</span>'
        + '<a class="picker-open" href="' + hrefFor(place) + '">View intersection</a></div>',
        { closeButton: true, offset: [0, -14] }
      );
      marker.on('mouseover', () => marker.openPopup());
      marker.on('mouseout', () => marker.closePopup());
      marker.on('click', () => { location.href = hrefFor(place); });
      marker.addTo(map);
      bounds.push([place.lat, place.lng]);
    }
    map.setView([44.648, -63.605], 12); // framed so the Halifax Peninsula is visible
    // The on-map hint explains the bubbles hold individual count
    // locations; once the visitor zooms (or clicks a bubble, which
    // zooms), they have found them, so fade it out for good.
    const hint = document.getElementById('map-hint');
    const dismissHint = () => { if (hint) hint.classList.add('is-hidden'); };
    map.once('zoomstart', dismissHint);
    loadAllCounts(map, dismissHint);
  }

  // All 2,576 HRM turning-movement counts, clustered into numbered
  // bubbles that split apart as you zoom in. The three animated
  // intersections stay big on top. Click a dot for its count file.
  function loadAllCounts(map, dismissHint) {
    const bases = ['data/processed/hrm-index/tmc-index.json',
                   '../data/processed/hrm-index/tmc-index.json'];
    const tryFetch = i => i >= bases.length ? Promise.reject()
      : fetch(bases[i]).then(r => r.ok ? r.json() : tryFetch(i + 1)).catch(() => tryFetch(i + 1));
    tryFetch(0).then(all => {
      const layer = L.layerGroup().addTo(map);
      const renderer = L.canvas({ padding: 0.5 });
      const countEl = document.getElementById('tmc-count');
      let current = all;
      function dot(c) {
        L.circleMarker([c.lat, c.lng], {
          renderer, radius: 4, weight: 1, color: '#7fd8cf',
          fillColor: '#2dd4bf', fillOpacity: 0.6, opacity: 0.85
        }).bindPopup(
          '<div class="picker-popup"><strong>' + esc(c.n) + '</strong>'
          + '<span>Turning-movement count' + (c.d ? ' \u00b7 ' + esc(c.d) : '') + '</span>'
          + (c.u ? '<a class="picker-open" href="' + esc(c.u) + '" target="_blank" rel="noopener">Open count file</a>' : '')
          + '</div>', { offset: [0, -4] }).addTo(layer);
      }
      function draw() {
        layer.clearLayers();
        const zoom = map.getZoom();
        if (zoom >= 15 || current.length <= 60) { current.forEach(dot); }
        else {
          const cell = 360 / Math.pow(2, zoom) * 0.9; // grid cell in degrees
          const groups = new Map();
          for (const c of current) {
            const key = Math.floor(c.lat / cell) + ':' + Math.floor(c.lng / cell);
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(c);
          }
          for (const g of groups.values()) {
            if (g.length === 1) { dot(g[0]); continue; }
            const lat = g.reduce((a, c) => a + c.lat, 0) / g.length;
            const lng = g.reduce((a, c) => a + c.lng, 0) / g.length;
            const size = g.length > 200 ? 38 : g.length > 50 ? 32 : 26;
            L.marker([lat, lng], {
              icon: L.divIcon({
                className: 'tmc-cluster-wrap',
                html: '<span class="tmc-cluster" style="width:' + size + 'px;height:' + size + 'px">'
                      + g.length.toLocaleString('en-CA') + '</span>',
                iconSize: [size, size], iconAnchor: [size / 2, size / 2]
              }),
              keyboard: true, title: g.length + ' counts — click to zoom in'
            }).on('click', () => { dismissHint(); map.setView([lat, lng], Math.min(zoom + 2, 16)); }).addTo(layer);
          }
        }
        if (countEl) countEl.textContent = current.length.toLocaleString('en-CA') + ' counts shown';
      }
      draw();
      map.on('zoomend', draw);
      const input = document.getElementById('tmc-search');
      if (input) input.addEventListener('input', () => {
        const q = input.value.trim().toLowerCase();
        current = q ? all.filter(c => c.n.toLowerCase().includes(q) || String(c.y).includes(q)) : all;
        draw();
      });
    }).catch(() => {});
  }

  return { init };
})();

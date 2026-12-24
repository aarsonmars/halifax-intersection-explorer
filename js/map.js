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
    loadAllCounts(map);
  }

  // All 2,576 HRM turning-movement counts as small dots; the three
  // animated intersections stay big on top. Click a dot for its count file.
  function loadAllCounts(map) {
    const bases = ['data/processed/hrm-index/tmc-index.json',
                   '../data/processed/hrm-index/tmc-index.json'];
    const tryFetch = i => i >= bases.length ? Promise.reject()
      : fetch(bases[i]).then(r => r.ok ? r.json() : tryFetch(i + 1)).catch(() => tryFetch(i + 1));
    tryFetch(0).then(all => {
      const layer = L.layerGroup().addTo(map);
      const renderer = L.canvas({ padding: 0.5 });
      const countEl = document.getElementById('tmc-count');
      function draw(list) {
        layer.clearLayers();
        for (const c of list) {
          L.circleMarker([c.lat, c.lng], {
            renderer, radius: 3, weight: 1, color: '#7fd8cf',
            fillColor: '#2dd4bf', fillOpacity: 0.55, opacity: 0.8
          }).bindPopup(
            '<div class="picker-popup"><strong>' + esc(c.n) + '</strong>'
            + '<span>Turning-movement count' + (c.d ? ' · ' + esc(c.d) : '') + '</span>'
            + (c.u ? '<a class="picker-open" href="' + esc(c.u) + '" target="_blank" rel="noopener">Open count file</a>' : '')
            + '</div>', { offset: [0, -4] }).addTo(layer);
        }
        if (countEl) countEl.textContent = list.length.toLocaleString('en-CA') + ' counts shown';
      }
      draw(all);
      const input = document.getElementById('tmc-search');
      if (input) input.addEventListener('input', () => {
        const q = input.value.trim().toLowerCase();
        draw(q ? all.filter(c => c.n.toLowerCase().includes(q) || String(c.y).includes(q)) : all);
      });
    }).catch(() => {});
  }

  return { init };
})();

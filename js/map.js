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

    const map = L.map(mapEl, { scrollWheelZoom: true, attributionControl: true, maxZoom: 19 });
    map.attributionControl.setPrefix(false);

    let tilesLoaded = 0;
    // Esri World Dark Gray Canvas: dark basemap, no API key. (CARTO's
    // basemaps now return "API key required" tiles, checked 23 Dec 2026.)
    const esri = 'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/';
    const tiles = L.tileLayer(esri + 'World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 19,
      maxNativeZoom: 16,
      attribution: 'Tiles &copy; Esri &mdash; Source: Esri, HERE, Garmin, '
        + '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, '
        + 'and the GIS User Community'
    });
    tiles.on('tileload', () => { tilesLoaded++; });
    tiles.addTo(map);
    L.tileLayer(esri + 'World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 19,
      maxNativeZoom: 16,
      pane: 'shadowPane',
      opacity: 0.82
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
      marker.bindTooltip(esc(place.name), {
        permanent: true, direction: 'top', offset: [0, -20], className: 'picker-label'
      });
      marker.bindPopup(
        '<div class="picker-popup"><strong>' + esc(place.name) + '</strong>'
        + '<span>Counted ' + esc(place.countDate) + '</span>'
        + '<span>' + totalVehicles(place).toLocaleString('en-CA') + ' vehicles in the counted periods</span>'
        + '<a class="picker-open" href="' + hrefFor(place) + '">View intersection</a></div>',
        { closeButton: true, offset: [0, -14] }
      );
      marker.on('mouseover', () => marker.openPopup());
      marker.on('click', () => { location.href = hrefFor(place); });
      marker.addTo(map);
      bounds.push([place.lat, place.lng]);
    }
    if (bounds.length) {
      map.fitBounds(bounds, { padding: [42, 42] });
      map.setZoom(Math.min(map.getZoom() + 1, 19));
    } else map.setView([44.65, -63.62], 14);
  }

  return { init };
})();

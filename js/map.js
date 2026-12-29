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

  const get = id => document.getElementById(id);
  const markers = new Map();

  function buildCards() {
    get('animated-total').textContent = INTERSECTIONS.length;
    for (const place of INTERSECTIONS) {
      const peak = [...new Set(place.intervals.map(i => i.period))]
        .map(period => StatsPanel.peakHour(place, period)).filter(Boolean)
        .sort((a,b) => b.total - a.total)[0];
      const card = document.createElement('a');
      card.className = 'map-card';
      card.href = hrefFor(place);
      card.innerHTML = '<strong>' + esc(place.name) + '</strong><span>' + esc(place.countDate) + '</span>'
        + (peak ? '<span>Peak hour from ' + peak.start + ' · ' + peak.total.toLocaleString('en-CA') + ' vehicles</span>' : '')
        + '<b>▶ &nbsp; Watch animation</b>';
      for (const event of ['mouseenter','mouseleave','focus','blur']) {
        card.addEventListener(event, () => markers.get(place)?.getElement()?.classList
          .toggle('highlight', card.matches(':hover, :focus')));
      }
      get('cards').append(card);
    }
  }

  function init() {
    buildCards();
    if (matchMedia('(max-width: 540px)').matches) get('featured').open = false;
    const mapEl = get('picker-map');
    if (typeof L === 'undefined') {
      mapEl.hidden = true;
      get('map-status').textContent = 'Map unavailable. Choose an animation or search for a count file.';
      loadAllCounts(null);
      return;
    }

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
    setTimeout(() => { if (!tilesLoaded) get('map-status').textContent = 'Street tiles unavailable. Search for a count or choose an animation.'; }, 5000);


    for (const place of INTERSECTIONS) {
      if (typeof place.lat !== 'number' || typeof place.lng !== 'number') continue;
      const icon = L.divIcon({
        className: 'picker-marker-wrap',
        html: '<span class="picker-marker"><span class="picker-marker-dot"></span></span>',
        iconSize: [34, 34],
        iconAnchor: [17, 17]
      });
      const marker = L.marker([place.lat, place.lng], { icon, keyboard: true, zIndexOffset: 1000, title: place.name });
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
      markers.set(place, marker);
    }
    resetView(map);
    new ResizeObserver(() => map.invalidateSize()).observe(mapEl);
    loadAllCounts(map);
  }

  function resetView(map) {
    map?.closePopup();
    if (map && markers.size) map.fitBounds([...markers.values()].map(m => m.getLatLng()), {padding:[36,36], maxZoom:13});
  }

  function loadAllCounts(map) {
    const bases = ['data/processed/hrm-index/tmc-index.json',
                   '../data/processed/hrm-index/tmc-index.json'];
    const tryFetch = i => i >= bases.length ? Promise.reject()
      : fetch(bases[i]).then(r => r.ok ? r.json() : tryFetch(i + 1)).catch(() => tryFetch(i + 1));
    tryFetch(0).then(all => {
      const layer = map && L.layerGroup().addTo(map);
      const renderer = map && L.canvas({ padding: 0.5 });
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
        countEl.textContent = current.length.toLocaleString('en-CA') + ' traffic counts';
        if (!map) return;
        layer.clearLayers();
        if (!get('archive').checked) return;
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
            }).on('click', () => { map.setView([lat, lng], Math.min(zoom + 2, 16)); }).addTo(layer);
          }
        }
      }
      map?.on('zoomend', draw);
      setupSearch(map, all, rows => { current = rows; draw(); });
    }).catch(() => {
      get('tmc-count').textContent = 'Count archive unavailable';
      for (const id of ['tmc-search','year','archive']) get(id).disabled = true;
      get('reset-map').onclick = () => resetView(map);
    });
  }

  function setupSearch(map, all, update) {
    const input = get('tmc-search'), year = get('year'), results = get('matches'), archive = get('archive');
    for (const y of [...new Set(all.map(c => c.y))].filter(Boolean).sort().reverse()) year.add(new Option(y,y));
    function filter() {
      const terms = input.value.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
      const matches = c => terms.every(t => (c.n + ' ' + c.y).toLowerCase().includes(t)) && (!year.value || String(c.y).includes(year.value));
      const rows = all.filter(matches);
      for (const [place,marker] of markers) {
        if (matches({n:place.name,y:place.countDate})) marker.addTo(map);
        else marker.remove();
      }
      update(rows);
      results.replaceChildren();
      results.hidden = !terms.length && !year.value;
      if (results.hidden) return;
      const options = INTERSECTIONS.map(p => ({n:p.name,y:p.countDate,place:p})).filter(matches);
      if (archive.checked) {
        const seen = new Set();
        for (const row of rows) {
          const key = row.u || row;
          if (!seen.has(key)) options.push(row);
          seen.add(key);
          if (options.length >= 8) break;
        }
      }
      if (!options.length) results.textContent = 'No matches. Try a different street or year.';
      for (const c of options.slice(0,8)) {
        const item = document.createElement(c.place || !map ? 'a' : 'button');
        item.textContent = c.n + ' · ' + (c.place ? 'Watch animation' : (c.d || c.y) + ' · ' + (c.u || '').split('/').pop());
        if (c.place || !map) item.href = c.place ? hrefFor(c.place) : c.u;
        else item.onclick = () => {
          results.hidden = true;
          map.setView([c.lat,c.lng],16,{animate:false});
          L.popup().setLatLng([c.lat,c.lng]).setContent('<div class="picker-popup"><strong>' + esc(c.n) +
            '</strong>' + esc(c.d || c.y) + '<a class="picker-open" target="_blank" rel="noopener" href="' + esc(c.u) + '">Open count file</a></div>').openOn(map);
          get('picker-map').focus({preventScroll:true});
        };
        results.append(item);
      }
    }
    input.oninput = input.onfocus = filter;
    year.onchange = () => {
      filter();
      if (map && !input.value.trim()) results.hidden = true;
    };
    archive.onchange = () => { filter(); results.hidden = true; map?.closePopup(); };
    get('reset-map').onclick = () => {
      input.value = year.value = '';
      archive.checked = true;
      filter();
      resetView(map);
    };
    document.addEventListener('click', e => { if (!e.target.closest('.map-tools')) results.hidden = true; });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') results.hidden = true;
      if (e.target === input && !results.hidden) {
        if (e.key === 'Enter') results.firstElementChild?.click();
        if (e.key === 'ArrowDown') results.firstElementChild?.focus();
      }
    });
    filter();
  }

  return { init };
})();

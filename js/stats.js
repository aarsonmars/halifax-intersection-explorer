/*
 * stats.js
 * Purpose: engineering numbers under the animation, calculated only from
 * the count data (INTERSECTIONS), never from animated vehicles.
 * Exports (global): StatsPanel
 */
const StatsPanel = (() => {
  const MOVEMENTS = ['Right', 'Through', 'Left', 'U-turn'];
  const fmt = n => n.toLocaleString('en-CA');
  const veh = c => c[0] + c[1] + c[2] + c[3];
  const intervalVehicles = iv => iv.counts.reduce((n, c) => n + veh(c), 0);

  function peakHour(place, period) {
    const idx = place.intervals.map((iv, i) => iv.period === period ? i : -1).filter(i => i >= 0);
    let best = null;
    for (let k = 0; k + 4 <= idx.length; k++) {
      const slice = idx.slice(k, k + 4);
      const total = slice.reduce((n, i) => n + intervalVehicles(place.intervals[i]), 0);
      const peak15 = Math.max(...slice.map(i => intervalVehicles(place.intervals[i])));
      if (!best || total > best.total) best = { start: place.intervals[slice[0]].start, total, phf: total / (4 * peak15) };
    }
    return best;
  }

  function render(place, intervalIndex) {
    const iv = place.intervals[intervalIndex];
    if (!iv) return;
    const rows = place.approaches.map((name, a) => {
      const c = iv.counts[a];
      return `<tr><th scope="row">${name}</th><td>${fmt(c[0])}</td><td>${fmt(c[1])}</td>` +
        `<td>${fmt(c[2])}</td><td>${fmt(c[3])}</td><td class="total">${fmt(veh(c))}</td><td>${fmt(c[4])}</td></tr>`;
    }).join('');
    const totals = [0, 1, 2, 3, 4].map(m => iv.counts.reduce((n, c) => n + c[m], 0));
    let dom = { v: -1 };
    iv.counts.forEach((c, a) => [0, 1, 2].forEach(m => {
      if (c[m] > dom.v) dom = { v: c[m], label: `${place.approaches[a]} ${MOVEMENTS[m].toLowerCase()}` };
    }));
    const totalVeh = intervalVehicles(iv);
    const periods = [...new Set(place.intervals.map(i => i.period))];
    const periodRows = periods.map(p => {
      const ivs = place.intervals.filter(i => i.period === p);
      const total = ivs.reduce((n, i) => n + intervalVehicles(i), 0);
      const people = ivs.reduce((n, i) => n + i.counts.reduce((m, c) => m + c[4], 0), 0);
      const pk = peakHour(place, p);
      return `<tr><th scope="row">${p}</th><td>${fmt(total)}</td><td>${fmt(people)}</td>` +
        `<td>${pk ? pk.start : '—'}</td><td>${pk ? fmt(pk.total) : '—'}</td><td>${pk ? pk.phf.toFixed(2) : '—'}</td></tr>`;
    }).join('');

    document.getElementById('stats-interval').textContent =
      `${iv.period} ${iv.start} — ${fmt(totalVeh)} vehicles, ${fmt(totals[4])} people on crosswalks`;
    document.getElementById('stats-dominant').textContent =
      `Dominant movement: ${dom.label}, ${fmt(dom.v)} vehicles (${Math.round(100 * dom.v / totalVeh)}% of the interval). ` +
      `Left turns are ${Math.round(100 * totals[2] / totalVeh)}%, right turns are ${Math.round(100 * totals[0] / totalVeh)}% and through traffic ${Math.round(100 * totals[1] / totalVeh)}% of all vehicles.`;
    document.getElementById('stats-table-body').innerHTML = rows +
      `<tr class="grand"><th scope="row">All approaches</th><td>${fmt(totals[0])}</td><td>${fmt(totals[1])}</td>` +
      `<td>${fmt(totals[2])}</td><td>${fmt(totals[3])}</td><td class="total">${fmt(totalVeh)}</td><td>${fmt(totals[4])}</td></tr>`;
    document.getElementById('stats-period-body').innerHTML = periodRows;
  }

  function init(place) {
    const slider = document.getElementById('interval');
    let shown = -1;
    const update = () => {
      const i = Math.max(0, Math.min(place.intervals.length - 1, Number(slider.value) || 0));
      if (i !== shown) { shown = i; render(place, i); }
    };
    slider.addEventListener('input', update);
    setInterval(update, 400); // follow auto-advance between intervals
    update();
  }
  return { init, render, peakHour };
})();

# Halifax Intersection Operations Explorer

**Live:** https://sagarbhandari.name.np/halifax-intersection-explorer/

An interactive explorer that animates real Halifax Regional Municipality
(HRM) turning-movement counts, car by car, at three signalized
intersections — with the engineering details underneath.

## Intersections

| Intersection | Count date | Vehicles in counted periods |
|---|---|---:|
| Main Avenue × Dunbrack Street | 18 Dec 2024 | 12,867 |
| Bayers Road × Connaught Avenue | 22 Oct 2024 | 19,488 (48,464 over the full 24 h count) |
| Windsor Street × Almon Street | 25 Feb 2026 | 8,077 |

Counts cover AM (07:00–09:00), Midday (11:00–13:00), and PM
(16:00–18:00) in 15-minute intervals. Bayers/Connaught was a 24-hour
count; the same three windows are shown.

## What it does

- **Map picker** — a real street map of Halifax with the three
  intersections marked; hover for count date and volume, click to open.
- **Animation** — one animated car per counted vehicle and one dot per
  counted crosswalk user, in real time at 1× (0.5×/2×/4× available).
  Cars follow lanes, queue at stop lines, accept gaps for permissive
  lefts, stop for right-on-red, and yield to people on crosswalks.
- **Controls** — AM/Midday/PM periods, a 15-minute interval slider,
  pause/play, playback speed, and a dropdown to switch intersections.
- **AM vs PM comparison** — split-screen animation of each period's peak
  15 minutes, with period totals and approach-volume bars, so the
  directional flip between morning and evening is visible.
- **Stats panel** — movement table for the selected interval, dominant
  movement, left-turn and through shares, period totals, peak hour and
  peak-hour factor (PHF). All numbers are calculated from the count
  data, never from the animated vehicles.
- **Methodology section** on the main page explaining what is real and
  what is modelled.

## How it works — and its limits

The counts are real; the movement is modelled. HRM publishes 15-minute
movement totals, not individual vehicles, so this is not a replay:
arrival times within each interval, lane choices, speeds, gaps, and
walking directions are simulated with car-following (Intelligent Driver
Model) and gap-acceptance rules, and every vehicle is drawn as a car.

Signal timing is **illustrative**. HRM does not publish timing plans
with these counts, so each phase plan is designed so the counted
volumes can clear. Queues and delays in the animation are therefore
illustrative, not findings about the real intersections. Lane layouts
were verified approach by approach against maps and satellite imagery;
the schematic draws each junction square, so skew and channelization
are simplified.

## Data

Source: HRM Traffic Studies open data (11,190 studies indexed;
2,576 turning-movement counts). The three count PDFs were parsed and
validated against approach totals, hourly subtotals, grand totals, and
peak-hour factors.

Contains information licenced under the
[Open Government Licence—Halifax](https://data-hrm.hub.arcgis.com/pages/open-data-licence).
Counts are single-day snapshots. This project is not endorsed by
Halifax Regional Municipality.

## Run it locally

The page loads its data from the `data/` folder at runtime, so it needs
a small local server (browsers block `fetch` from `file://`):

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

`preview.html` is a standalone single-file snapshot that works without
a server.

## Project structure

- `index.html`, `css/`, `js/` — the web app (map, simulation, rendering,
  stats, AM/PM comparison). Leaflet for the map; no build step.
- `data/` — one folder per intersection: raw count PDF, parsed counts,
  validation, and an editable `config.json` (lanes, signal plan, notes).
  Edit the config or counts and refresh — no code change needed.
  See `data/README.md` and `docs/ADDING_AN_INTERSECTION.md`.
- `src/`, `tests/` — Python pipeline that indexes the HRM studies and
  parses/validates the Miovision count PDFs.
- `tools/` — `check_rules.js` (simulation rule checker: overlap, red
  entries, crosswalk stops, lane-keeping) and `build_preview.js`.
- `docs/` — methodology, candidate-intersection audit, and the guide to
  adding an intersection.

## Tech

JavaScript (vanilla, Canvas 2D), Leaflet, Python (pandas) for the data
pipeline. Hosted on GitHub Pages, served under
[sagarbhandari.name.np](https://sagarbhandari.name.np) via Netlify.

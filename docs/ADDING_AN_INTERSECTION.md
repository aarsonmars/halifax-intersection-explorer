# Adding an intersection

Complete recipe for adding intersection #4 (or #40) to the Halifax
Intersection Operations Explorer, without needing the original chat.
Follow it in order. The three worked examples at the end are the
intersections already built; when in doubt, copy the closest one.

The short version: pick a count from the HRM index → download its PDF →
parse and validate → verify the lane layout from imagery → write
`data/processed/<id>/config.json` and add the id to
`data/processed/intersections.json` → rule-check → screenshot-check →
rebuild preview → push. **The model pulls its data from the data folder
at runtime** (`js/data.js` is only the loader): to fix a lane type or a
count, edit `data/processed/<id>/config.json` (lanes, signal plan, map
point, labels) or `parsed.json` (counts) and refresh the page. The map
picker, switcher buttons, and stats panel pick the new intersection up
automatically. No code changes should be needed.

Running it: fetching needs http(s). From the repo/project root run
`python3 -m http.server 8000`, then open `http://localhost:8000/`
(repo layout: `index.html` and `data/` are siblings) or
`http://localhost:8000/claude-build/` (workspace layout: app in
`claude-build/`, `data/` beside it — the loader tries
`data/processed/`, `../data/processed/`, `./data/processed/`).
Opening `index.html` as `file://` cannot fetch and shows an explanatory
error page. `preview.html` is the standalone exception: the builder
inlines a data snapshot, so rebuild it after data edits.

## Ground rules (honesty)

- The count is a **single-day snapshot**. Always show the count date.
- HRM data has no individual timestamps, trajectories, lane geometry,
  signal timing, queues, or vehicle-class split. The animation is
  **illustrative, proportional to the 15-minute counts**: 1 animated car
  = 1 counted vehicle, real time at 1x, arrivals spread within the
  interval. Signal timing, lane allocation within shared lanes, turning
  paths, and pedestrian direction are assumptions.
- Never present modelled queues/delays as findings about the real
  intersection.
- Never invent a vehicle-class split (no animated buses/trucks, no bus
  volumes) — the Miovision reports classify all vehicles together.
- Licence: Open Government Licence—Halifax v1.0. Publishing/adapting
  (including commercial) is allowed with the attribution statement
  "Contains information licenced under the Open Government
  Licence—Halifax" plus a licence link where possible
  (https://data-hrm.hub.arcgis.com/pages/open-data-licence). The site
  footer already carries this; do not remove it. No HRM endorsement may
  be suggested.

## 1. Pick a count from the index

The cleaned index is `data/processed/hrm-index/index.csv` (or
`index.parquet`): 11,190 HRM Traffic Studies records, 2014–present,
downloaded from the ArcGIS layer
`https://services2.arcgis.com/11XBiaBYA9Ep0yNJ/ArcGIS/rest/services/HRM_Traffic_Studies/FeatureServer/0`
(raw snapshot in `data/raw/hrm-index/`). If it is missing or stale,
rebuild it from the project root:

```bash
# use the project venv (system python may lack pdfplumber):
.venv/bin/python -m pip install -r requirements.txt   # requests, pandas, pdfplumber, pyarrow
.venv/bin/python - <<'PY'
from pathlib import Path
from src.hrm_index import fetch_geojson, clean_index, write_index_outputs
geojson = fetch_geojson()          # paginated, 2,000 records/query, outSR=4326
index = clean_index(geojson)
write_index_outputs(geojson, index, Path("data/raw"), Path("data/processed"))
print(len(index))
PY
```

Useful index fields: `STUDY_TYPE`, `FILE_NAME`, `HYPERLINK` /
`hyperlink_clean` / `hyperlink_usable`, `STREETNAME1`–`STREETNAME5` and
their `*_normalized` versions, `street_set_key`, `intersection_label`,
`survey_start_date` / `survey_end_date`, `year_clean`, `EQUIP_TYPE`,
`TIME_AM` / `TIME_PM` / `TIME_OP` / `TIME_DAY`, `longitude`, `latitude`,
`file_extension`, `data_quality_flags`.

Selection criteria:

- `STUDY_TYPE` is a turning-movement count (TMC). Of 11,190 records,
  2,576 are TMCs; 2,555 of those link to PDFs, 21 to Excel.
- **Prefer a recent Miovision PDF** (`EQUIP_TYPE` = Miovision,
  `file_extension` = pdf). The parser is proven on the Miovision
  four-approach template. Older/manual counts are leaner and may lack
  pedestrians, bicycles, and U-turns — do not assume the parser handles
  them; test and validate, or pick another count.
- Four-leg, signalized intersection. Three-/five-leg junctions and
  driveway legs are not supported by the current geometry.
- Match intersections by normalized street-set containment across
  `STREETNAME1`–`5`: street order can reverse, and third/fourth legs or
  driveways appear. There is no stable intersection ID, and duplicate
  index records exist (Main/Dunbrack: 6 TMC records, 4 unique
  files/dates). Deduplicate by `FILE_NAME` + survey date, and eyeball
  the matched rows — a nearby segment study can mention both streets
  without being this intersection.
- Sanity-check dates: some index survey dates are inconsistent or
  future-dated. Trust the date printed inside the PDF over the index.
- Check `data_quality_flags` and `hyperlink_usable` before choosing.
- Note the record's `latitude`/`longitude` — they become `lat`/`lng` in
  `config.json` for the map marker. Points jitter between repeat studies;
  use the chosen count's record.

## 2. Download the PDF

File URL pattern (also in `hyperlink_clean`):

```text
https://files.halifax.ca/open-data/documents/traffic_studies/<FILE_NAME>
```

Save it under a new folder named with the intersection's kebab-case id
(the same id you will use in `config.json` and `intersections.json`), keeping the study id as the
filename:

```bash
mkdir -p data/raw/<id> data/processed/<id>
curl -o data/raw/<id>/<FILE_NAME> \
  https://files.halifax.ca/open-data/documents/traffic_studies/<FILE_NAME>
file data/raw/<id>/<FILE_NAME>   # must say PDF; an HTML error page parses as garbage
```

Do not bulk-download TMC PDFs. One intersection at a time.

## 3. Parse and validate

`src/miovision_tmc.py` has no CLI; call it as a library from the project
root:

```bash
.venv/bin/python - <<'PY'
import json
from pathlib import Path
import pandas as pd
from src.miovision_tmc import parse_miovision_tmc, tidy_interval_rows, validate_parsed

pdf = Path("data/raw/<id>/<FILE_NAME>")
parsed = parse_miovision_tmc(pdf)
validation = validate_parsed(parsed)
out = Path("data/processed/<id>")
(out / "parsed.json").write_text(json.dumps(parsed, indent=2))
(out / "validation.json").write_text(json.dumps(validation, indent=2))
tidy = pd.DataFrame(tidy_interval_rows(parsed))
tidy.to_csv(out / "counts_15min.csv", index=False)
tidy.to_parquet(out / "counts_15min.parquet", index=False)
print(validation["count_date"], validation["total_vehicles_reported"],
      validation["peds_column_total"], "all checks:", validation["all_checks_passed"])
for c in validation["checks"]:
    print(c["passed"], c["check"], "-", c["detail"])
PY
```

What the parser expects: the Miovision four-approach template, each
approach `Right | Thru | Left | U-Turn | Peds | Approach Total`, then
`Intersection Total` — 25 numeric values per row, or it fails loudly.
It extracts count name, site code, count date, approaches in PDF column
order, 15-minute intervals, hourly subtotals, grand total,
classification summary, and peak-hour tables with reported PHF.

Reading the result:

- **Approach order is PDF column order** and is preserved in
  `parsed["approaches"]`. It is not necessarily SB/WB/NB/EB — check it
  (all three current counts happen to be SB, WB, NB, EB). `config.json`
  `approaches`/`approachKeys` must match this order exactly, or every
  movement lands on the wrong leg.
- Approach/Intersection totals **exclude** the Peds column. The Peds
  column = pedestrians + bicycles on crosswalk; bicycles are derived as
  Peds minus the Pedestrians classification row.
- Periods are labelled by start time: before 10:00 = AM, before 15:00 =
  Midday, else PM. A standard count gives AM 07:00–09:00, Midday
  11:00–13:00, PM 16:00–18:00 = 24 intervals. A 24-hour count (like
  Bayers/Connaught) gives 96 intervals; the site shows the three
  windows above (24 intervals) — set those as `presentation.windows`
  in `config.json`; keep all 96 in `parsed.json` and the loader selects
  the windows at runtime.
- Uncounted hours are gaps. Never fabricate flow for them.

Validation checks (all against totals printed in the report):

1. `interval_approach_totals` — R+T+L+U equals Approach Total everywhere.
2. `interval_intersection_totals` — approach totals sum to Intersection Total.
3. `hourly_subtotals` — hourly rows equal their four intervals.
4. `grand_total` — grand total equals the sum of all intervals.
5. `classification_all_vehicles` — All Vehicles row matches Grand Total.
6. `pedestrians_plus_bicycles_on_crosswalk` — derived split sums to Peds.
7. `peak_hour_totals` — peak-hour totals equal their four intervals.
8. `peak_hour_factors` — reported PHF = hourly / (4 x peak 15-min), 3 dp.

What failures mean:

- Checks 1–4 or 7 failing = extraction is wrong (misaligned columns,
  wrong template, missed rows). Do not proceed; inspect the PDF pages
  and parser assumptions first.
- Check 5 failing alone can be a template-layout difference, not bad
  counts: Bayers/Connaught's 24-hour report fails it while checks 1–4
  and 6 pass. Verify by hand against the PDF before accepting.
- Check 8 failing by 0.001 is known rounding noise (Bayers 0.562 vs
  0.563; Windsor 0.812 vs 0.813). Anything larger is a real problem.
- Parser raising "expected 25 numeric values" or "Expected 4 approach
  directions" = different template (manual count, extra leg, driveway).
  Pick a Miovision count instead of forcing it.

Record the outcome in `validation.json` either way; if a non-core check
fails and you accept it, say why in the `config.json` `notes`.

## 4. Verify the lane layout

This is where our three intersections needed the most corrections.
**Do not mirror one approach onto the opposite one by default** — real
approaches are often asymmetric (Bayers EB has a bus lane and separate
right lane; WB has neither and no left turn. Connaught NB has dual
lefts; SB has no left turn at all. Almon NB is L+TR, SB is LT+R).

For **each of the four approaches separately**, determine:

- Approach lanes at the stop line, inner (median side) to curb, as
  tokens: `L` left-only (repeat for dual lefts: `['L','L','TR']`),
  `T`, `R` right-only, `TR`, `LT`, `LTR`, `BUS` (bus-only: drawn with
  diamond marking, no vehicle paths, general traffic never uses it).
- Exit (receiving) lanes — may differ from approach lanes. Receiving
  lanes align with through-capable lanes so through traffic keeps its
  line; a right-only lane merges into the outermost receiving lane; an
  extra receiving lane sits by the median.
- Median: `{ width: metres }` for a raised median, `null` for a painted
  centreline.
- Left-turn bay `{ length, taper }` in metres (0/0 if no bay).
- Speed limit `speedKmh`.

Evidence, in order of trust: (1) someone who knows the junction
(Sagar's corrections beat our imagery reading every time); (2) Google
Maps / satellite imagery — count queued columns at the stop line, read
pavement arrows, look for channelizing islands, diamond bus markings,
bike lanes/boxes, median openings; (3) OpenStreetMap `lanes`,
`turn:lanes`, `oneway`, `maxspeed`, `cycleway` tags; (4) the count
itself as a cross-check — a movement with ~0–5 vehicles/day almost
certainly has no lane and may be prohibited (SB Connaught lefts 2/day,
WB Bayers lefts 5/day), and a heavy movement needs capacity (NB
Connaught left 227/15 min needs dual lanes; SB Almon right 656 over the
count has its own lane).

**Recount the total approach lanes after every correction.** Our worst
lane error was adding a second left lane to Connaught NB without
removing the extra through lane — four lanes modelled, three in
reality. When you change one lane, re-derive the whole approach:
total lanes, then the token for each.

Also decide and document: bike lanes (currently not drawn; no cyclists
animated because the count has no bicycle split — crosswalk bicycles
stay in the crosswalk column), channelized right-turn islands (model
as a separate `R` lane; the island itself is not drawn), skew (the
schematic draws every junction square; note the real skew in a
comment), and any no-right-on-red signing or advanced-green operation
(right-on-red is ON by default in `js/config.js` — legal in Nova Scotia
unless signed; check if you can, and note it if unverified).

Write the evidence into `notes` / `_comment` fields in `config.json`, like the
existing three. Future editors need to know what was verified, what was
inferred, and what is assumed (bay lengths, median widths, corner radii
are usually assumed).

## 5. Design the signal plan (illustrative)

Signal timing is **not** in the data. The plan must be plausible and
must serve the counted volumes, and the page must say timing is
illustrative (`signalPlan.note`).

- Movements are named `<approachKey>.<movement>`: `NB.L`, `SB.T`,
  `EB.R`, etc. Each phase has `go` (protected/unopposed), `yield`
  (permissive lefts — gap acceptance, one car may wait in the box and
  clear on amber), `walk` (legs N/E/S/W whose crosswalk runs), `green`
  seconds, and a plain-language `note` shown in the signal panel.
  Amber (3 s), all-red (2 s), and walk timing come from `js/config.js`.
- Light lefts: permissive (`yield`) in the through phase, like
  Windsor/Almon. Heavy lefts against heavy opposing through traffic
  cannot turn permissively — protect them.
- **Adjacent lefts must never run together.** Lefts from adjacent
  approaches cross each other inside the box and deadlock head-on
  (this happened at Bayers/Connaught). Use lead-left phasing: each
  heavy left leads with its own through traffic while the opposing
  approach is held, then the opposing through runs. Opposing lefts
  together (NB.L + SB.L) are fine.
- Capacity check against the peak 15 minutes: a lane discharges roughly
  1 vehicle per 2 s of green. For the busiest movement, required green
  share ≈ (vehicles/15 min x 2 s) / 900 s, split across its lanes.
  Size greens so the peak interval mostly clears; if the checker shows
  large `held` counts or multi-cycle delays on through movements, the
  plan (or the lane model) is wrong — fix that before blaming drivers.
  Permissive-left delay outliers are expected and acceptable.
- Keep the cycle sane (about 80–120 s at these volumes). Set
  `startPhase` to a through phase so an interval opens with traffic
  moving.

## 6. Write `config.json` and register the intersection

Create `data/processed/<id>/config.json` — everything about the
intersection except the counts, which stay in `parsed.json` beside it.
Copy the closest existing `config.json` and edit it; the `_comment`
fields in each file explain the lane tokens. Shape:

```json
{
  "_comment": "EDIT ME: …",
  "_comment_lane_tokens": "L=left only (repeat for dual lefts), T, R, LT/TR/LTR shared, BUS=bus-only …",
  "id": "<id>",
  "lat": 44.000000, "lng": -63.000000,
  "name": "Street A × Street B",
  "roads": {
    "vertical": {
      "name": "Street A", "shortName": "Street A", "speedKmh": 50,
      "approachLanes": ["L", "T", "TR"],
      "approachLanesByDirection": { "SB": ["T", "R"] },
      "exitLanes": 2,
      "median": { "width": 4.8 },
      "leftBay": { "length": 40, "taper": 22 }
    },
    "horizontal": { "…": "same shape for the E-W road; median may be null" }
  },
  "countDate": "1 January 2026",
  "sourceFile": "<FILE_NAME>",
  "sourceName": "Halifax Regional Municipality open data, Miovision turning-movement count",
  "signalPlan": {
    "note": "Timing is illustrative. …",
    "startPhase": "<phase-id>",
    "phases": [
      { "id": "a-through", "name": "Street A", "green": 30,
        "go": ["NB.T", "NB.R", "SB.T", "SB.R"], "yield": ["NB.L", "SB.L"],
        "walk": ["E", "W"], "note": "Plain-language line for the signal panel." }
    ]
  },
  "approaches": ["Southbound Street A", "Westbound Street B",
                 "Northbound Street A", "Eastbound Street B"],
  "approachKeys": ["SB", "WB", "NB", "EB"],
  "presentation": {
    "windows": [
      { "period": "AM", "start": "07:00", "end": "09:00" },
      { "period": "Midday", "start": "11:00", "end": "13:00" },
      { "period": "PM", "start": "16:00", "end": "18:00" }
    ]
  },
  "notes": { "vertical": "lane evidence…", "horizontal": "…", "signal": "…" }
}
```

`approaches`/`approachKeys` must be in PDF column order (check
`parsed["approaches"]`). `presentation.windows` selects which
`parsed.json` intervals the model shows (start inclusive, end
exclusive) and labels their period — this is how Bayers shows 24 of its
96 intervals. Counts are never typed into config or code: the loader
(`js/data.js`) transforms `parsed.json` intervals into
`[right, through, left, u_turn, peds_column]` rows at runtime.

Then add the id to the registry, in map order:

```json
// data/processed/intersections.json
{ "intersections": ["main-dunbrack", "bayers-connaught", "windsor-almon", "<id>"] }
```

That is the whole integration. To fix something later — a lane type, a
green time, a count — edit the file in `data/processed/<id>/` and
refresh; rebuild `preview.html` if you share that.

Notes: U-turns count in displayed totals but are not drawn where the
turning radius is tighter than a car can turn. Cars already on the road
when an interval opens come from a hidden 170-second run-in, and in
busy intervals some cars queue off-screen into the next interval — both
are expected, not bugs.

## 7. Rule-check

From `claude-build/`:

```bash
node tools/check_rules.js <id> 16 17    # PM peak intervals first
node tools/check_rules.js <id>          # then the full day
```

Interval indices are 0-based in `intervals` order (16 = 16:00,
17 = 16:15 in the standard layout). The checker slides a car along
every path (lane/curb clearance must be positive) and plays each
interval checking: body overlap, entering on red, stopped-car creep,
stopping on a crosswalk, touching a walker, hard braking/overrun, and
that every counted vehicle spawned (`spawned + held = veh`).

Pass criteria: lane and curb clearance > 0, and
`overlap / red / creep / onXwalk / hitPed / overrun` all zero in every
interval, ending with "All checks passed". Re-run the other
intersections too if you touched shared code.

Reading `held`: vehicles still queued off-screen at the end of the
15 minutes. Small numbers at peak are realistic (Main/Dunbrack 2/10,
Windsor/Almon 2/3 at 16:00/16:15). Large or growing held on through
movements (Bayers/Connaught 25/30 is our busiest, driven by the
heaviest counted volumes) means greens are undersized or a lane is
missing/mirrored wrongly. Delay outliers on permissive lefts alone are
not a failure.

## 8. Screenshot-check

Serve the project root (`python3 -m http.server 8000`) and open
`http://localhost:8000/claude-build/` in a browser — the model fetches
`data/` at runtime, so `file://` will not work (it shows an explanatory
error page). The map also needs internet for tiles. Repeatable URLs:

```text
index.html?intersection=<id>&interval=16&at=45&paused=1
index.html?intersection=<id>&interval=16&at=45&paused=1&seed=7
```

(`interval`/`at` open the animation directly; no params = map picker;
`?intersection=<id>` deep-links.) Screenshot the map page and the new
intersection at PM peak, then **actually look, zoomed in**, before
claiming it works: marker at the true location with a readable label;
correct lane count and arrows fully inside lanes on every approach;
bus-lane diamonds if present; no cars on lane lines, median, or each
other; turns on smooth arcs; through cars keeping their lane; queues
behind stop lines, not on crosswalks. Check the stats panel against
`parsed.json` (movement table, period totals, peak hour/PHF are
computed from the loaded counts, never from animated cars).

## 9. Rebuild preview, sync, document

```bash
cd claude-build && node tools/build_preview.js   # regenerates preview.html; never edit it directly
```

Then: update `data/README.md` (new folders), append a dated note to the
project `README.md` (count, lane model + evidence, signal plan, checker
results), and push the changed files to the GitHub repo
(`aarsonmars/halifax-intersection-explorer`, branch `main`) — typically
`preview.html`, `data/processed/intersections.json`, the new
`data/processed/<id>/` text files (`config.json`, `parsed.json`,
`validation.json`), `data/README.md`, and docs. Code files
(`index.html`, `js/…`) only if they changed — adding an intersection
should not change them.
Sagar pulls in VS Code (`E:\PRJCTS\halifax-intersection-explorer`).
Raw PDFs and the full index cannot go through the text push route;
they travel in the data zip / working folder (see `data/README.md`).

## Pitfalls from our three intersections

- **Mirrored lanes**: copying EB Bayers `['L','T','BUS','R']` to WB
  (really `['T','TR']`, no left, no bus lane) and NB Connaught dual
  lefts to SB (really `['T','R']`, no left) starved approaches and
  produced phantom queues (SB held 110 → 25 after the fix). Model each
  approach on its own evidence.
- **Adding a lane without recounting**: Connaught NB became four lanes
  instead of three. Recount totals after every lane change.
- **Adjacent-left deadlock**: NB + EB lefts running together met
  head-on in the box. Lead-left phasing fixed it; never schedule
  adjacent lefts in the same phase.
- **Shared-lane left deadlock** (Windsor/Almon): opposing permissive
  lefts in shared lanes need the merge-zone conflict length capped
  (12 m in `leftGapOpen`); if a new shared-lane junction gridlocks,
  look there before touching timing.
- **Exit-lane packing**: receiving lanes pack against the opposing
  approach; a phantom half-lane gap beside an exit lane means the
  asymmetric geometry is off, and through paths must blend entry→exit
  lane-offset shifts across the box or cars crawl/stranding occurs.
  These are engine behaviours already handled — if they reappear, the
  lane model is probably inconsistent (e.g. exit lanes vs through-capable
  lanes), not a reason to hack the engine per intersection.
- **Bus lane**: draw it (`BUS` token, diamond marking), keep general
  traffic out, animate no buses, invent no bus volumes.
- **No-left approaches**: if the count shows ~0 lefts and imagery shows
  no left lane, omit `L` from that approach and from signal phases;
  the few counted lefts simply have no path emphasis — do not invent a
  bay for them. (Check how the entry handles it: SB Connaught/WB Bayers
  lefts are absent from `go`/`yield`.)
- **Direction words**: "Connaught northbound has no left turn" meant
  the approach *from* the north (southbound). Always confirm whether a
  direction names the travel direction or the leg it comes from before
  changing lanes — NB Connaught left is the biggest movement at that
  junction and must not be deleted by a wording mix-up.
- **Skewed/rotated grids**: Bayers/Connaught is skewed, Windsor/Almon
  is rotated ~45°. The schematic draws square and cardinal labels are
  approximate; say so in `config.json` notes.
- **Claiming visual fixes without looking**: screenshot, zoom, verify,
  then report. This rule exists because it was broken repeatedly.

## Worked examples (current three)

### Main Avenue × Dunbrack Street — `main-dunbrack`
- Count `24TM858.pdf`, Miovision, 18 Dec 2024. AM/Midday/PM, 24
  intervals, 12,867 vehicles, 690 pedestrians + 3 bicycles on crosswalk.
  Approaches (PDF order): SB Dunbrack, WB Main, NB Dunbrack, EB Main.
- Lanes: Dunbrack (vertical, 50 km/h, median 4.8 m) `['L','T','TR']`,
  exit 2. Main (horizontal, 40 km/h, no median) `['L','TR']`, exit 1.
- Signal: 87 s cycle — Dunbrack left arrow 8 s (protected, per HRM's
  28 Feb 2026 change, after the count), Dunbrack through 24 s, Main
  40 s with permissive lefts. Checker held 2/10 at 16:00/16:15.
- Map point: 44.652727, -63.649771.

### Bayers Road × Connaught Avenue — `bayers-connaught`
- Count `24TM690.pdf`, Miovision 24-hour, 22 Oct 2024. 48,464
  vehicles/day, 935 pedestrians + 77 bicycles; site shows AM/Midday/PM
  windows (19,488 vehicles). Approaches: SB Connaught, WB Bayers, NB
  Connaught, EB Bayers. Validation: core checks pass; classification
  check fails on 24-hour layout, PHF off by 0.001 — both accepted and
  documented.
- Lanes: Connaught (vertical, 50 km/h, median 4.8 m) NB `['L','L','TR']`
  dual lefts, SB override `['T','R']` (no left), exit 2. Bayers
  (horizontal, 50 km/h, median 4.8 m) EB `['L','T','BUS','R']`
  (channelized right + bus lane), WB override `['T','TR']` (no left, no
  bus lane), exit 2.
- Signal: 120 s lead-left plan — NB lead 34 s, Connaught through 24 s,
  EB lead 20 s, Bayers through 22 s. Checker held 25/30 at
  16:00/16:15, zero violations.
- Map point: 44.652244, -63.614979.

### Windsor Street × Almon Street — `windsor-almon`
- Count `26TM185.pdf`, Miovision, 25 Feb 2026. AM/Midday/PM, 24
  intervals, 8,077 vehicles, 610 pedestrians + 9 bicycles. Approaches:
  SB Almon, WB Windsor, NB Almon, EB Windsor. PHF off by 0.001 only.
- Lanes: Almon (vertical, 40 km/h assumed, no median) NB `['L','TR']`,
  SB override `['LT','R']`, exit 1. Windsor (horizontal, 50 km/h, no
  median) `['LTR']` each way, exit 1. Bike lanes exist, not drawn.
- Signal: two phases, permissive lefts — Windsor 50 s, Almon 38 s.
  Checker held 2/3 at 16:00/16:15 (was 33/30 under the original
  single-lane Almon model — lane model mattered more than timing).
- Map point: 44.654263, -63.602719.

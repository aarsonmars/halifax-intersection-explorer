# Data

Source: HRM Traffic Studies turning-movement counts, Halifax Regional Municipality.
Contains information licenced under the [Open Government Licence—Halifax](https://data-hrm.hub.arcgis.com/pages/open-data-licence).
This project is not endorsed by Halifax Regional Municipality. Counts are
single-day snapshots; the animation and signal timing built from them are
illustrative.

One folder per intersection. **The model pulls its data from this
folder at runtime**: `processed/intersections.json` is the registry (map
order), and each `processed/<id>/` holds `config.json` (name, map point,
lane layout, signal plan, presentation windows — edit this to fix a lane
type) and `parsed.json` (the counts). Edit a file and refresh the page;
serve from the project/repo root (`python3 -m http.server 8000`, then
`http://localhost:8000/` in repo layout or
`http://localhost:8000/claude-build/` in workspace layout) because
browsers block fetching under `file://`. Adding an intersection means
adding one folder under `raw/`, one under `processed/`, and one id line
in `intersections.json` (see `docs/ADDING_AN_INTERSECTION.md`).

```text
data/
  raw/
    main-dunbrack/24TM858.pdf        Main Avenue x Dunbrack Street, counted 18 Dec 2024
    bayers-connaught/24TM690.pdf     Bayers Road x Connaught Avenue, counted 22 Oct 2024 (24-hour count)
    windsor-almon/26TM185.pdf        Windsor Street x Almon Street, counted 25 Feb 2026
    hrm-index/
      hrm_traffic_studies.geojson          full HRM Traffic Studies layer snapshot (11,190 studies)
      hrm_traffic_studies_metadata.json    download time, record/type/extension counts
  processed/
    intersections.json     registry of intersection ids, in map order
    main-dunbrack/
      config.json          EDITABLE model config: lanes, signal plan, map point, windows
      parsed.json          parser output for 24TM858.pdf (study id in "source_file")
      validation.json      validation checks against the report's printed totals
      counts_15min.csv     tidy 15-minute counts (interval x approach x movement)
      counts_15min.parquet same, parquet
    bayers-connaught/
      config.json          editable model config (see above)
      parsed.json          parser output for 24TM690.pdf (all 96 intervals of the 24-hour count)
      validation.json
    windsor-almon/
      config.json          editable model config (see above)
      parsed.json          parser output for 26TM185.pdf
      validation.json
    hrm-index/
      index.csv            cleaned study index (source fields + longitude/latitude,
      index.parquet        ISO dates, normalized streets, hyperlink/quality fields)
    candidates/
      candidate_pilots.csv / .json   pilot-intersection comparison from the index audit
      candidate_tmc_history.csv      TMC history for the three pilot intersections
```

The HRM study id (e.g. `24TM858`) is kept as the raw PDF filename and in
each `parsed.json` / `validation.json` as `source_file`, so every processed
file traces back to its source report.

## In the GitHub repo vs only in the working folder

Text data (registry, config/parsed/validation JSON, tidy CSV, candidate files, this README)
is pushed to the GitHub repo under the same paths. These stay only in the
working folder / data zip because the push route cannot carry them:

- Raw count PDFs (binary): `raw/main-dunbrack/24TM858.pdf`,
  `raw/bayers-connaught/24TM690.pdf`, `raw/windsor-almon/26TM185.pdf`.
  Originals: `https://files.halifax.ca/open-data/documents/traffic_studies/<FILE_NAME>`
- Full HRM index snapshot and cleaned index (GeoJSON/CSV/parquet, too large
  for the push route). Source layer:
  `https://services2.arcgis.com/11XBiaBYA9Ep0yNJ/ArcGIS/rest/services/HRM_Traffic_Studies/FeatureServer/0`
  Rebuild with `src/hrm_index.py` (see `docs/ADDING_AN_INTERSECTION.md`).

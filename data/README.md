# Data

Source: HRM Traffic Studies turning-movement counts, Halifax Regional Municipality.
Contains information licenced under the Open Government Licence—Halifax.
https://data-hrm.hub.arcgis.com/pages/open-data-licence

## In this repo
- `processed/24TM858_parsed.json` + validation — Main Avenue / Dunbrack Street, counted 18 Dec 2024
- `processed/24TM690_parsed.json` + validation — Bayers Road / Connaught Avenue, counted 22 Oct 2024
- `processed/26TM185_parsed.json` + validation — Windsor Street / Almon Street, counted 25 Feb 2026
- `processed/24TM858_15min_counts_tidy.csv` — tidy 15-minute counts, Main/Dunbrack
- `processed/candidate_*` — pilot intersection comparison from the HRM index audit
- `raw/hrm_traffic_studies_metadata.json` — index download metadata

## Not in this repo (kept in the working folder)
- Raw count PDFs (binary): 24TM858.pdf, 24TM690.pdf, 26TM185.pdf
  Originals: https://files.halifax.ca/open-data/documents/traffic_studies/<FILE_NAME>
- Full HRM Traffic Studies index (11,190 studies; CSV/GeoJSON too large for this push route)
  Source layer: https://services2.arcgis.com/11XBiaBYA9Ep0yNJ/ArcGIS/rest/services/HRM_Traffic_Studies/FeatureServer/0

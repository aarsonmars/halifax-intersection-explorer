# Methodology and data-quality notes

## Source index

The HRM Traffic Studies ArcGIS layer was downloaded as GeoJSON with
`outSR=4326`, ordered by `OBJECTID`, in pages of 2,000 records. The raw
snapshot is preserved in `data/raw/hrm-index/hrm_traffic_studies.geojson`; download
metadata and aggregate counts are in
`data/raw/hrm-index/hrm_traffic_studies_metadata.json`.

The layer contains study metadata and hyperlinks. It does not contain
turning movements, hourly volumes, lane geometry, signal timing, queues, or
vehicle trajectories.

## Cleaning

Source fields are preserved. Added fields include:

- `longitude`, `latitude`
- ISO `survey_start_date`, `survey_end_date`, `record_added_date`,
  `record_modified_date`
- `year_clean` from `YEAR`, falling back to survey-start year
- normalized `streetname1_normalized`–`streetname5_normalized`
- sorted `street_set_key` for intersection matching
- `hyperlink_clean`, `hyperlink_usable`, `file_extension`
- semicolon-separated `data_quality_flags`

Street normalization uppercases names, removes punctuation, and expands
common suffixes such as `AVE` → `AVENUE`, `RD` → `ROAD`, and `ST` → `STREET`.
Candidate matching also accepts an exact suffix-less token such as
`DUNBRACK`, while avoiding false matches such as `WINDSOR TERRACE` for
Windsor Street.

Quality flags cover missing/unusable hyperlinks, missing or out-of-range
survey dates, year mismatch, end-before-start dates, missing street/equipment/
civic fields, and unusual file extensions.

## Candidate verification

Candidates were matched by normalized street-set containment across
`STREETNAME1`–`STREETNAME5`. This catches reversed street order and records
where a street appears as a third or later leg. It can still include nearby
segment studies whose street list mentions both candidate streets, so the
history file should be inspected before treating every matched record as the
exact same intersection geometry.

Duplicate historical index records were found: for example, Main Avenue /
Dunbrack Street has six TMC records but only four unique TMC files/dates, and
Windsor Street / Almon Street has eleven TMC records but nine unique
files/dates. Bayers Road / Connaught Avenue has five TMC records/files/dates
in the downloaded index.

Only `24TM858.pdf` was downloaded in this pilot. Pedestrian-data status for
Bayers/Connaught and Windsor/Almon is inferred from their newest records
being Miovision counts; it is not verified from their PDFs yet.

## Miovision PDF parser

The parser supports the four-approach Miovision template with columns:

`Right | Thru | Left | U-Turn | Peds | Approach Total`

for each approach, followed by `Intersection Total`. Approach street names
and directions are extracted from header word positions. Numeric rows must
contain exactly 25 values or parsing fails.

Extracted from `24TM858.pdf`:

- count name, site code, count date, page count
- four approaches and directions
- AM, midday, and PM count periods
- 24 fifteen-minute interval rows
- six hourly subtotal rows
- grand total
- classification summary where reliably extractable
- four peak-hour tables with totals and reported PHF

Tidy output has one row per interval × approach × movement, where movement is
`right`, `through`, `left`, `u_turn`, or `peds_column`.

## Validation

Validation checks:

1. Right + Through + Left + U-Turn equals Approach Total for every
   interval/approach.
2. Approach totals sum to Intersection Total for every interval.
3. Hourly subtotals equal the sum of their four intervals.
4. Grand total equals the sum of all intervals.
5. All Vehicles classification row matches Grand Total vehicle movements.
6. Pedestrians + bicycles on crosswalk equals the Peds-column total.
7. Peak-hour totals equal the sum of their four intervals.
8. Reported PHF equals hourly volume / (4 × peak 15-minute volume), rounded
   to three decimals.

All eight checks passed for `24TM858.pdf`. See
`docs/validation_24TM858.md`.

Important interpretation points:

- Approach Total and Intersection Total exclude the Peds column.
- The Peds column combines pedestrians and bicycles on crosswalk.
- Bicycles on crosswalk are derived as Peds column minus the Pedestrians
  classification row because the wrapped bicycle label is fragmented in text
  extraction.
- There is no car/truck/bus classification split in this report.
- Peak periods have uncounted gaps; do not fabricate flow for those hours.

## Limitations and next validation

The parser is proven on one recent Miovision report only. Before scaling,
test it on the other two candidate PDFs and then about 20 recent Miovision
reports, recording parse failures and template differences. Older/manual
reports, driveway legs, three-/five-leg intersections, and classification
reports need separate handling and validation.

HRM open-data licence terms must be checked before publishing derived data.

## Animation fundamentals (22 Dec 2026)

Scale: 1 px ≈ 0.15 m. Lane width 24 px ≈ 3.6 m; car 13×34 px ≈ 2.0×5.1 m, so a car sits inside its lane with clearance both sides — wider cars than lanes would make lane-keeping and turning paths impossible to draw correctly.
- Car-following: IDM-style — target speed reduced by gap to leader in same lane, full stop with no creep, queue discharge by acceleration limits.
- Signals: protected Dunbrack left phase, permissive Main lefts with gap acceptance (yield to opposing through/right and to pedestrians on destination crosswalk), amber dilemma-zone rule (proceed only if close to stop line), all-red clearance.
- Turning: constant-radius arcs tangent to entry/exit lanes (tight right ~6 m, wide left ~12 m), speed reduced in turns; through traffic keeps the same lane across the box.
- Demand: spawn rates proportional to observed 15-min Miovision counts (1 animated car ≈ 20 counted); illustrative, not a replay — no per-vehicle timestamps exist in HRM open data.
- Visual QA: screenshot rendered headlessly (Playwright/Chromium) and inspected before presenting, after Sagar's screenshot showed distorted pavement arrows and oversized corner blocks.

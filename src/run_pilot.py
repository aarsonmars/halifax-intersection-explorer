"""Run the first Halifax Intersection Operations Explorer pilot.

Downloads the HRM study index, verifies three candidate intersections,
downloads only 24TM858.pdf, parses it, validates it, and writes reports.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import pandas as pd
import requests

from src.hrm_index import candidate_summary, clean_index, fetch_geojson, write_index_outputs
from src.miovision_tmc import parse_miovision_tmc, tidy_interval_rows, validate_parsed

PROJECT_ROOT = Path(__file__).resolve().parents[1]
RAW_DIR = PROJECT_ROOT / "data" / "raw"
PROCESSED_DIR = PROJECT_ROOT / "data" / "processed"
DOCS_DIR = PROJECT_ROOT / "docs"
PILOT_FILE = "24TM858.pdf"


def download_pilot_pdf(index: pd.DataFrame, force: bool = False) -> Path:
    matches = index.loc[index["FILE_NAME"] == PILOT_FILE]
    if len(matches) != 1:
        raise RuntimeError(f"Expected one index record for {PILOT_FILE}, found {len(matches)}")
    url = matches.iloc[0]["hyperlink_clean"]
    destination = RAW_DIR / "main-dunbrack" / PILOT_FILE
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.exists() and not force:
        return destination
    response = requests.get(url, timeout=120)
    response.raise_for_status()
    if not response.content.startswith(b"%PDF"):
        raise RuntimeError(f"Downloaded {url} but response is not a PDF")
    destination.write_bytes(response.content)
    return destination


def write_candidate_report(summary: pd.DataFrame, history: pd.DataFrame) -> None:
    candidates_dir = PROCESSED_DIR / "candidates"
    candidates_dir.mkdir(parents=True, exist_ok=True)
    summary.to_csv(candidates_dir / "candidate_pilots.csv", index=False)
    history.to_csv(candidates_dir / "candidate_tmc_history.csv", index=False)
    (candidates_dir / "candidate_pilots.json").write_text(
        summary.to_json(orient="records", indent=2), encoding="utf-8"
    )

    lines = [
        "# Candidate pilot intersections",
        "",
        "Matching uses normalized street-set containment across STREETNAME1-5,",
        "so reversed street order and third/fourth-leg mentions are included.",
        "Only the Main Avenue / Dunbrack Street PDF was downloaded in this pilot;",
        "pedestrian status for the other candidates is therefore inferred from",
        "equipment/template only and is not verified from their PDFs.",
        "",
    ]
    for row in summary.itertuples(index=False):
        lines.extend(
            [
                f"## {row.candidate}",
                "",
                f"- Matched studies, all types: {row.matched_studies_all_types}",
                f"- Matched turning-movement count records: {row.matched_tmc_studies} "
                f"({row.unique_tmc_files} unique files, {row.unique_tmc_dates} unique dates)",
                f"- TMC years: {row.tmc_years or 'none'}",
                f"- Newest TMC: {row.newest_tmc_date or 'unknown'}; "
                f"equipment: {row.newest_tmc_equipment or 'missing'}; "
                f"file: {row.newest_tmc_file or 'missing'}",
                f"- Newest TMC link: {row.newest_tmc_hyperlink or 'missing'}",
                f"- Pedestrian data: {row.pedestrian_data_status}",
                "",
            ]
        )
    (DOCS_DIR / "candidate_pilots.md").write_text("\n".join(lines), encoding="utf-8")


def write_validation_report(validation: dict) -> None:
    (PROCESSED_DIR / "main-dunbrack" / "validation.json").write_text(
        json.dumps(validation, indent=2), encoding="utf-8"
    )
    lines = [
        "# 24TM858 parser validation",
        "",
        f"- Count date: {validation['count_date']}",
        f"- 15-minute intervals extracted: {validation['interval_count']}",
        f"- Approaches extracted: {validation['approach_count']}",
        f"- Tidy movement rows: {validation['tidy_movement_rows']}",
        f"- Total vehicles reported: {validation['total_vehicles_reported']:,}",
        f"- Peds column total: {validation['peds_column_total']:,}",
        f"- Pedestrians: {validation['pedestrians_total']:,}",
        "- Bicycles on crosswalk (derived as Peds column minus pedestrians): "
        f"{validation['bicycles_on_crosswalk_total_derived']:,}",
        f"- All checks passed: {validation['all_checks_passed']}",
        "",
        "| Check | Passed | Detail |",
        "|---|---:|---|",
    ]
    for check in validation["checks"]:
        detail = check["detail"].replace("|", "\\|")
        lines.append(f"| {check['check']} | {check['passed']} | {detail} |")
    lines.extend(
        [
            "",
            "Approach Total and Intersection Total exclude the Peds column.",
            "The Peds column combines pedestrians and bicycles on crosswalk.",
            "The report has no car/truck/bus classification split.",
            "",
        ]
    )
    (DOCS_DIR / "validation_24TM858.md").write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--skip-index-download",
        action="store_true",
        help="Reuse data/raw/hrm-index/hrm_traffic_studies.geojson if it already exists",
    )
    parser.add_argument(
        "--force-pdf-download",
        action="store_true",
        help="Re-download 24TM858.pdf even if it already exists",
    )
    args = parser.parse_args()

    RAW_DIR.mkdir(parents=True, exist_ok=True)
    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    DOCS_DIR.mkdir(parents=True, exist_ok=True)

    raw_geojson_path = RAW_DIR / "hrm-index" / "hrm_traffic_studies.geojson"
    downloaded_at = None
    if args.skip_index_download and raw_geojson_path.exists():
        geojson = json.loads(raw_geojson_path.read_text(encoding="utf-8"))
        metadata_path = RAW_DIR / "hrm-index" / "hrm_traffic_studies_metadata.json"
        if metadata_path.exists():
            downloaded_at = json.loads(metadata_path.read_text(encoding="utf-8")).get(
                "downloaded_at_utc"
            )
    else:
        geojson = fetch_geojson()

    index = clean_index(geojson)
    metadata = write_index_outputs(
        geojson, index, RAW_DIR, PROCESSED_DIR, downloaded_at_utc=downloaded_at
    )

    summary, history = candidate_summary(index)
    write_candidate_report(summary, history)

    pdf_path = download_pilot_pdf(index, force=args.force_pdf_download)
    parsed = parse_miovision_tmc(pdf_path)
    validation = validate_parsed(parsed)

    tidy = pd.DataFrame(tidy_interval_rows(parsed))
    main_dir = PROCESSED_DIR / "main-dunbrack"
    main_dir.mkdir(parents=True, exist_ok=True)
    tidy.to_csv(main_dir / "counts_15min.csv", index=False)
    tidy.to_parquet(main_dir / "counts_15min.parquet", index=False)
    (main_dir / "parsed.json").write_text(
        json.dumps(parsed, indent=2), encoding="utf-8"
    )
    write_validation_report(validation)

    print(json.dumps({"index": metadata, "validation": validation}, indent=2))
    print("\nCandidate summary:")
    print(summary.to_string(index=False))


if __name__ == "__main__":
    main()

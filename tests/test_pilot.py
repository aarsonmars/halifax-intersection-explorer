from pathlib import Path

import pandas as pd
import pytest

from src.hrm_index import candidate_summary, normalize_street
from src.miovision_tmc import parse_miovision_tmc, tidy_interval_rows, validate_parsed

PROJECT_ROOT = Path(__file__).resolve().parents[1]
PDF_PATH = PROJECT_ROOT / "data" / "raw" / "main-dunbrack" / "24TM858.pdf"
INDEX_PATH = PROJECT_ROOT / "data" / "processed" / "hrm-index" / "index.parquet"


def test_normalize_street_expands_suffixes():
    assert normalize_street("Main Ave") == "MAIN AVENUE"
    assert normalize_street("BAYERS RD.") == "BAYERS ROAD"
    assert normalize_street(None) is None


def test_candidate_matching_catches_reversed_street_order():
    df = pd.DataFrame(
        [
            {
                "OBJECTID": 1,
                "TRFSDYID": "T1",
                "REQ_NUM": "R1",
                "STUDY_TYPE": "TMC",
                "survey_start_date": "2024-12-18",
                "survey_end_date": None,
                "year_clean": 2024,
                "EQUIP_TYPE": "MIOVISION",
                "FILE_NAME": "24TM858.pdf",
                "hyperlink_clean": "https://example.test/24TM858.pdf",
                "file_extension": "pdf",
                "STREETNAME1": "DUNBRACK ST",
                "STREETNAME2": "MAIN AVE",
                "STREETNAME3": None,
                "longitude": -63.65,
                "latitude": 44.65,
                "data_quality_flags": "",
                "street_set_key": "DUNBRACK STREET | MAIN AVENUE",
            }
        ]
    )
    summary, history = candidate_summary(df)
    main = summary.loc[summary["candidate"].str.startswith("Main Avenue")].iloc[0]
    assert main["matched_tmc_studies"] == 1
    assert len(history) == 1


@pytest.mark.skipif(not PDF_PATH.exists(), reason="Pilot PDF not downloaded")
def test_miovision_parser_extracts_and_validates_report():
    parsed = parse_miovision_tmc(PDF_PATH)
    validation = validate_parsed(parsed)

    assert parsed["count_date"] == "2024-12-18"
    assert parsed["count_name"] == "24RQ858"
    assert [a["direction"] for a in parsed["approaches"]] == [
        "Southbound",
        "Westbound",
        "Northbound",
        "Eastbound",
    ]
    assert len(parsed["intervals"]) == 24
    assert len(parsed["hourly_totals_reported"]) == 6
    assert len(parsed["peak_hours"]) == 4
    assert len(tidy_interval_rows(parsed)) == 24 * 4 * 5
    assert validation["total_vehicles_reported"] == 12867
    assert validation["peds_column_total"] == 693
    assert validation["pedestrians_total"] == 690
    assert validation["bicycles_on_crosswalk_total_derived"] == 3
    assert validation["all_checks_passed"], validation["checks"]


@pytest.mark.skipif(not INDEX_PATH.exists(), reason="Processed index not built")
def test_processed_index_has_expected_scale_and_candidates():
    index = pd.read_parquet(INDEX_PATH)
    assert len(index) == 11190
    assert (index["STUDY_TYPE"] == "TMC").sum() == 2576
    assert index["OBJECTID"].is_unique
    summary, _ = candidate_summary(index)
    assert set(summary["candidate"]) == {
        "Main Avenue / Dunbrack Street",
        "Bayers Road / Connaught Avenue",
        "Windsor Street / Almon Street",
    }
    assert (summary["matched_tmc_studies"] > 0).all()

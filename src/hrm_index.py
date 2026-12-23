"""Download and clean the HRM Traffic Studies ArcGIS point layer.

The source layer is an index of traffic studies. It contains study metadata
and links to study files, but no turning-movement or hourly count table.
"""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd
import requests

LAYER_URL = (
    "https://services2.arcgis.com/11XBiaBYA9Ep0yNJ/ArcGIS/rest/services/"
    "HRM_Traffic_Studies/FeatureServer/0"
)
QUERY_URL = f"{LAYER_URL}/query"
PAGE_SIZE = 2_000

STREET_SUFFIXES = {
    "AVE": "AVENUE",
    "BLVD": "BOULEVARD",
    "CRES": "CRESCENT",
    "CRT": "COURT",
    "DR": "DRIVE",
    "HWY": "HIGHWAY",
    "LN": "LANE",
    "PKWY": "PARKWAY",
    "PL": "PLACE",
    "RD": "ROAD",
    "ST": "STREET",
    "TER": "TERRACE",
    "TRL": "TRAIL",
}

CANDIDATES = {
    "Main Avenue / Dunbrack Street": ("MAIN AVENUE", "DUNBRACK STREET"),
    "Bayers Road / Connaught Avenue": ("BAYERS ROAD", "CONNAUGHT AVENUE"),
    "Windsor Street / Almon Street": ("WINDSOR STREET", "ALMON STREET"),
}


def normalize_street(value: Any) -> str | None:
    """Normalize a street name for matching while preserving word order."""
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return None
    text = re.sub(r"[^A-Z0-9 ]+", " ", str(value).upper())
    tokens = [STREET_SUFFIXES.get(token, token) for token in text.split()]
    return " ".join(tokens) or None


def fetch_geojson(session: requests.Session | None = None) -> dict[str, Any]:
    """Fetch every feature with deterministic OBJECTID pagination."""
    session = session or requests.Session()
    count_response = session.get(
        QUERY_URL,
        params={"where": "1=1", "returnCountOnly": "true", "f": "json"},
        timeout=60,
    )
    count_response.raise_for_status()
    expected = int(count_response.json()["count"])

    features: list[dict[str, Any]] = []
    offset = 0
    while offset < expected:
        response = session.get(
            QUERY_URL,
            params={
                "where": "1=1",
                "outFields": "*",
                "returnGeometry": "true",
                "outSR": 4326,
                "orderByFields": "OBJECTID ASC",
                "resultOffset": offset,
                "resultRecordCount": PAGE_SIZE,
                "f": "geojson",
            },
            timeout=120,
        )
        response.raise_for_status()
        page = response.json()
        page_features = page.get("features", [])
        if not page_features:
            raise RuntimeError(f"ArcGIS returned no features at offset {offset}")
        features.extend(page_features)
        offset += len(page_features)

    if len(features) != expected:
        raise RuntimeError(f"Expected {expected} features, downloaded {len(features)}")

    return {
        "type": "FeatureCollection",
        "crs": {"type": "name", "properties": {"name": "EPSG:4326"}},
        "features": features,
    }


def _epoch_ms_to_date(series: pd.Series) -> pd.Series:
    """Convert ArcGIS epoch-millisecond values to ISO dates (UTC)."""
    numeric = pd.to_numeric(series, errors="coerce")
    # Guard against corrupt values that overflow pandas timestamps.
    numeric = numeric.where(numeric.between(-2_208_988_800_000, 4_102_444_800_000))
    return pd.to_datetime(numeric, unit="ms", utc=True, errors="coerce").dt.strftime(
        "%Y-%m-%d"
    )


def clean_index(geojson: dict[str, Any]) -> pd.DataFrame:
    """Flatten GeoJSON and add cleaned fields without dropping source fields."""
    rows: list[dict[str, Any]] = []
    for feature in geojson["features"]:
        row = dict(feature.get("properties") or {})
        coordinates = (feature.get("geometry") or {}).get("coordinates") or [None, None]
        row["longitude"] = coordinates[0] if len(coordinates) > 0 else None
        row["latitude"] = coordinates[1] if len(coordinates) > 1 else None
        rows.append(row)

    df = pd.DataFrame(rows).sort_values("OBJECTID").reset_index(drop=True)

    for source, target in [
        ("SURVEYDATE1", "survey_start_date"),
        ("SURVEYDATE2", "survey_end_date"),
        ("ADDDATE", "record_added_date"),
        ("MODDATE", "record_modified_date"),
    ]:
        df[target] = _epoch_ms_to_date(df[source]) if source in df else None

    survey_year = pd.to_datetime(df["survey_start_date"], errors="coerce").dt.year
    df["year_clean"] = pd.to_numeric(df.get("YEAR"), errors="coerce").fillna(survey_year)
    df["year_clean"] = df["year_clean"].astype("Int64")

    street_columns = [f"STREETNAME{i}" for i in range(1, 6)]
    normalized_columns = []
    for column in street_columns:
        normalized = f"{column.lower()}_normalized"
        df[normalized] = df[column].map(normalize_street) if column in df else None
        normalized_columns.append(normalized)

    def street_set(row: pd.Series) -> str:
        values = {
            row[column]
            for column in normalized_columns
            if isinstance(row[column], str) and row[column] not in {"END", "DEAD END"}
        }
        return " | ".join(sorted(values))

    df["street_set_key"] = df.apply(street_set, axis=1)
    df["intersection_label"] = df.apply(
        lambda row: " / ".join(
            str(row[column]).title()
            for column in street_columns[:3]
            if isinstance(row[column], str) and row[column].strip()
        ),
        axis=1,
    )

    link = df.get("HYPERLINK", pd.Series([None] * len(df))).fillna("").astype(str).str.strip()
    file_name = df.get("FILE_NAME", pd.Series([None] * len(df))).fillna("").astype(str)
    df["hyperlink_clean"] = link.replace("", None)
    df["hyperlink_usable"] = link.str.startswith(("https://", "http://"))
    extension_source = link.where(link != "", file_name)
    df["file_extension"] = (
        extension_source.str.extract(r"\.([A-Za-z0-9]+)(?:\?.*)?$", expand=False)
        .str.lower()
    )

    start = pd.to_datetime(df["survey_start_date"], errors="coerce")
    end = pd.to_datetime(df["survey_end_date"], errors="coerce")

    def quality_flags(row: pd.Series) -> str:
        flags: list[str] = []
        row_start = start.loc[row.name]
        row_end = end.loc[row.name]
        if not row["hyperlink_usable"]:
            flags.append("missing_or_unusable_hyperlink")
        if pd.isna(row_start):
            flags.append("missing_survey_start_date")
        else:
            if row_start.year < 2014:
                flags.append("survey_start_before_2014")
            if row_start.year > 2026:
                flags.append("survey_start_after_2026")
            if pd.notna(row.get("YEAR")) and int(row["YEAR"]) != row_start.year:
                flags.append("year_mismatch_survey_start")
        if pd.isna(row.get("YEAR")):
            flags.append("missing_year")
        if pd.notna(row_start) and pd.notna(row_end) and row_end < row_start:
            flags.append("survey_end_before_start")
        if not isinstance(row.get("STREETNAME2"), str) or not row["STREETNAME2"].strip():
            flags.append("missing_streetname2")
        if not isinstance(row.get("EQUIP_TYPE"), str) or not row["EQUIP_TYPE"].strip():
            flags.append("missing_equipment_type")
        if not isinstance(row.get("FULL_CIVIC"), str) or not row["FULL_CIVIC"].strip():
            flags.append("missing_civic_address")
        if row.get("file_extension") not in {
            "pdf",
            "xlsx",
            "xls",
            "xlsm",
            "csv",
            "zip",
        } and row["hyperlink_usable"]:
            flags.append("unusual_file_extension")
        return ";".join(flags)

    df["data_quality_flags"] = df.apply(quality_flags, axis=1)
    return df


def candidate_summary(df: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Summarize pilot candidates using normalized street-set containment.

    Containment (rather than ordered-pair equality) catches reversed street
    order and records where a candidate street appears as STREETNAME3-5.
    """
    summaries: list[dict[str, Any]] = []
    histories: list[pd.DataFrame] = []

    for label, streets in CANDIDATES.items():
        def matches(key: str, streets: tuple[str, str] = streets) -> bool:
            values = key.split(" | ") if key else []
            # Accept a suffix-less exact street token (for example
            # "DUNBRACK") but not a different suffix such as
            # "WINDSOR TERRACE" when matching "WINDSOR STREET".
            return all(
                street in values or street.rsplit(" ", 1)[0] in values
                for street in streets
            )

        mask = df["street_set_key"].map(matches)
        matched = df.loc[mask].copy()
        tmc = matched.loc[matched["STUDY_TYPE"] == "TMC"].copy()
        tmc = tmc.sort_values(
            ["survey_start_date", "year_clean", "OBJECTID"], na_position="first"
        )
        if not tmc.empty:
            history = tmc[
                [
                    "OBJECTID",
                    "TRFSDYID",
                    "REQ_NUM",
                    "survey_start_date",
                    "survey_end_date",
                    "year_clean",
                    "EQUIP_TYPE",
                    "FILE_NAME",
                    "hyperlink_clean",
                    "file_extension",
                    "STREETNAME1",
                    "STREETNAME2",
                    "STREETNAME3",
                    "longitude",
                    "latitude",
                    "data_quality_flags",
                ]
            ].copy()
            history.insert(0, "candidate", label)
            histories.append(history)

        newest = tmc.iloc[-1] if not tmc.empty else None
        equipment = newest["EQUIP_TYPE"] if newest is not None else None
        if label.startswith("Main Avenue"):
            pedestrian_status = "verified_in_24TM858_pdf"
        elif equipment == "MIOVISION":
            pedestrian_status = "likely_miovision_template_not_downloaded"
        elif equipment == "MANUAL":
            pedestrian_status = "unlikely_manual_template_not_downloaded"
        else:
            pedestrian_status = "unknown_equipment_not_downloaded"

        summaries.append(
            {
                "candidate": label,
                "matched_studies_all_types": int(len(matched)),
                "matched_tmc_studies": int(len(tmc)),
                "unique_tmc_files": int(tmc["FILE_NAME"].nunique(dropna=True)),
                "unique_tmc_dates": int(tmc["survey_start_date"].nunique(dropna=True)),
                "tmc_years": ",".join(
                    str(int(year))
                    for year in sorted(tmc["year_clean"].dropna().unique())
                ),
                "newest_tmc_date": newest["survey_start_date"] if newest is not None else None,
                "newest_tmc_year": (
                    int(newest["year_clean"])
                    if newest is not None and pd.notna(newest["year_clean"])
                    else None
                ),
                "newest_tmc_equipment": equipment,
                "newest_tmc_file": newest["FILE_NAME"] if newest is not None else None,
                "newest_tmc_hyperlink": (
                    newest["hyperlink_clean"] if newest is not None else None
                ),
                "newest_tmc_objectid": (
                    int(newest["OBJECTID"]) if newest is not None else None
                ),
                "pedestrian_data_status": pedestrian_status,
            }
        )

    history_df = (
        pd.concat(histories, ignore_index=True)
        if histories
        else pd.DataFrame(columns=["candidate"])
    )
    return pd.DataFrame(summaries), history_df


def write_index_outputs(
    geojson: dict[str, Any],
    df: pd.DataFrame,
    raw_dir: Path,
    processed_dir: Path,
    downloaded_at_utc: str | None = None,
) -> dict[str, Any]:
    raw_dir.mkdir(parents=True, exist_ok=True)
    processed_dir.mkdir(parents=True, exist_ok=True)

    raw_index_dir = raw_dir / "hrm-index"
    raw_index_dir.mkdir(parents=True, exist_ok=True)
    raw_path = raw_index_dir / "hrm_traffic_studies.geojson"
    raw_path.write_text(json.dumps(geojson, separators=(",", ":")), encoding="utf-8")

    metadata = {
        "source_layer": LAYER_URL,
        "downloaded_at_utc": downloaded_at_utc
        or datetime.now(timezone.utc).isoformat(),
        "record_count": int(len(df)),
        "crs": "EPSG:4326",
        "pagination": f"OBJECTID ASC, {PAGE_SIZE} records per query",
        "study_type_counts": {
            str(key): int(value)
            for key, value in df["STUDY_TYPE"].value_counts(dropna=False).items()
        },
        "file_extension_counts": {
            str(key): int(value)
            for key, value in df["file_extension"].value_counts(dropna=False).items()
        },
        "usable_hyperlinks": int(df["hyperlink_usable"].sum()),
    }
    (raw_index_dir / "hrm_traffic_studies_metadata.json").write_text(
        json.dumps(metadata, indent=2), encoding="utf-8"
    )

    processed_index_dir = processed_dir / "hrm-index"
    processed_index_dir.mkdir(parents=True, exist_ok=True)
    df.to_csv(processed_index_dir / "index.csv", index=False)
    df.to_parquet(processed_index_dir / "index.parquet", index=False)
    return metadata

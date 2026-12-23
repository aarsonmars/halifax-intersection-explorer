"""Parser for Miovision turning-movement count PDFs.

Supported pilot template: four approaches, each with Right / Thru / Left /
U-Turn / Peds / Approach Total, followed by Intersection Total. The parser
fails loudly if a numeric row does not contain the expected 25 values.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Any

import pdfplumber

MOVEMENTS = ["right", "through", "left", "u_turn", "peds_column"]
DIRECTIONS = {"Northbound", "Southbound", "Eastbound", "Westbound"}
TIME_RE = re.compile(r"^\s*(\d{1,2}:\d{2}\s*[AP]M)\s+(.+)$", re.IGNORECASE)
INT_RE = re.compile(r"-?\d+")


@dataclass(frozen=True)
class Approach:
    street: str
    direction: str

    @property
    def label(self) -> str:
        return f"{self.street} {self.direction}"


def _ints(text: str) -> list[int]:
    return [int(value) for value in INT_RE.findall(text)]


def _parse_time(value: str) -> time:
    return datetime.strptime(value.replace(" ", "").upper(), "%I:%M%p").time()


def _period_label(start: time) -> str:
    if start < time(10, 0):
        return "AM"
    if start < time(15, 0):
        return "Midday"
    return "PM"


def _extract_approaches(page: pdfplumber.page.Page) -> list[Approach]:
    words = page.extract_words()
    direction_words = [word for word in words if word["text"] in DIRECTIONS]
    direction_words = sorted(direction_words, key=lambda word: word["x0"])[:4]
    if len(direction_words) != 4:
        raise ValueError(f"Expected 4 approach directions, found {len(direction_words)}")

    direction_top = direction_words[0]["top"]
    street_words = [
        word
        for word in words
        if abs(word["top"] - (direction_top - 10)) < 4 and word["x0"] > 90
    ]
    centers = [(word["x0"] + word["x1"]) / 2 for word in direction_words]
    boundaries = [
        (centers[i] + centers[i + 1]) / 2 for i in range(len(centers) - 1)
    ]

    approaches: list[Approach] = []
    for index, direction in enumerate(direction_words):
        left = boundaries[index - 1] if index else 0
        right = boundaries[index] if index < len(boundaries) else page.width
        street = " ".join(
            word["text"]
            for word in sorted(street_words, key=lambda item: item["x0"])
            if left <= (word["x0"] + word["x1"]) / 2 < right
        )
        if not street:
            raise ValueError(f"Could not extract street for {direction['text']}")
        approaches.append(Approach(street=street, direction=direction["text"]))
    return approaches


def _row_values(label: str, values: list[int]) -> dict[str, Any]:
    if len(values) != 25:
        raise ValueError(f"{label}: expected 25 numeric values, found {len(values)}: {values}")
    approaches = []
    for index in range(4):
        chunk = values[index * 6 : (index + 1) * 6]
        approaches.append(
            {
                "right": chunk[0],
                "through": chunk[1],
                "left": chunk[2],
                "u_turn": chunk[3],
                "peds_column": chunk[4],
                "approach_total_reported": chunk[5],
            }
        )
    return {"approaches": approaches, "intersection_total_reported": values[24]}


def parse_miovision_tmc(pdf_path: Path) -> dict[str, Any]:
    """Parse the pilot Miovision TMC PDF into JSON-serializable structures."""
    with pdfplumber.open(pdf_path) as pdf:
        page_texts = [page.extract_text(layout=True) or "" for page in pdf.pages]
        approaches = _extract_approaches(pdf.pages[0])
        page_count = len(pdf.pages)

    full_text = "\n".join(page_texts)
    count_name = re.search(r"Count Name:\s*(.+?)(?:\s+Site Code:|\s*$)", full_text, re.M)
    site_code = re.search(r"Site Code:\s*(.+)", full_text)
    start_date_match = re.search(r"Start Date:\s*(\d{1,2}[/-]\d{1,2}[/-]\d{4})", full_text)
    if not (count_name and site_code and start_date_match):
        raise ValueError("Could not extract count name, site code, or start date")
    count_date = datetime.strptime(start_date_match.group(1).replace("-", "/"), "%m/%d/%Y").date()

    lines = [line.rstrip() for text in page_texts for line in text.splitlines()]
    intervals: list[dict[str, Any]] = []
    hourly_totals: list[dict[str, Any]] = []
    grand_total: dict[str, Any] | None = None

    # The main Turning Movement Data table precedes the peak-hour tables.
    # Stop collecting interval rows once its Grand Total has been seen.
    for line in lines:
        stripped = line.strip()
        if grand_total is not None:
            break
        time_match = TIME_RE.match(line)
        if time_match:
            values = _ints(time_match.group(2))
            if len(values) != 25:
                continue
            start = _parse_time(time_match.group(1))
            row = _row_values(stripped, values)
            row.update(
                {
                    "start_time": start.strftime("%H:%M"),
                    "end_time": (
                        datetime.combine(date.min, start) + timedelta(minutes=15)
                    ).strftime("%H:%M"),
                    "period": _period_label(start),
                }
            )
            intervals.append(row)
        elif stripped.startswith("Hourly Total"):
            hourly_totals.append(_row_values(stripped, _ints(stripped)))
        elif stripped.startswith("Grand Total"):
            grand_total = _row_values(stripped, _ints(stripped))

    if not intervals or grand_total is None:
        raise ValueError("Could not extract interval rows and Grand Total")

    # Classification rows. Dashes occupy the Peds positions in the vehicle
    # row and most positions in the pedestrian row, so parse token positions
    # rather than only integers.
    def classification_row(prefix: str) -> list[int | None] | None:
        for line in lines:
            if line.strip().lower().startswith(prefix.lower()):
                tokens = line.strip().split()
                numeric_tokens = [
                    token for token in tokens if re.fullmatch(r"-?\d+|-", token)
                ]
                if len(numeric_tokens) == 25:
                    return [
                        None if token == "-" else int(token)
                        for token in numeric_tokens
                    ]
        return None

    all_vehicles_tokens = classification_row("All Vehicles (no")
    if all_vehicles_tokens is None:
        # In this template the wrapped "All Vehicles (no classification)"
        # label is fragmented by text extraction, but its numeric row is
        # the first 25-token row after Total % with dashes in Peds columns.
        seen_total_percent = False
        for line in lines:
            stripped = line.strip()
            if stripped.startswith("Total %"):
                seen_total_percent = True
                continue
            if not seen_total_percent:
                continue
            tokens = [
                token
                for token in stripped.split()
                if re.fullmatch(r"-?\d+|-", token)
            ]
            if len(tokens) == 25 and all(
                tokens[index * 6 + 4] == "-" for index in range(4)
            ):
                all_vehicles_tokens = [
                    None if token == "-" else int(token) for token in tokens
                ]
                break
    pedestrians_tokens = classification_row("Pedestrians")
    classification: dict[str, Any] = {}
    if all_vehicles_tokens:
        classification["all_vehicles_no_classification"] = _row_values(
            "All Vehicles",
            [0 if value is None else value for value in all_vehicles_tokens],
        )
    if pedestrians_tokens:
        classification["pedestrians_by_approach"] = [
            pedestrians_tokens[index * 6 + 4] for index in range(4)
        ]
        classification["pedestrians_total"] = sum(
            value or 0 for value in classification["pedestrians_by_approach"]
        )
        # The Peds column combines pedestrians and bicycles on crosswalk.
        classification["bicycles_on_crosswalk_by_approach_derived"] = [
            grand_total["approaches"][index]["peds_column"]
            - (classification["pedestrians_by_approach"][index] or 0)
            for index in range(4)
        ]
        classification["bicycles_on_crosswalk_total_derived"] = sum(
            classification["bicycles_on_crosswalk_by_approach_derived"]
        )

    peak_hours: list[dict[str, Any]] = []
    current_peak: dict[str, Any] | None = None
    for line in lines:
        heading = re.search(
            r"Turning Movement Peak Hour Data \((\d{1,2}:\d{2}\s*[AP]M)\)", line
        )
        if heading:
            current_peak = {
                "peak_hour_start": _parse_time(heading.group(1)).strftime("%H:%M"),
                "intervals": [],
                "total": None,
                "phf_reported": None,
            }
            peak_hours.append(current_peak)
            continue
        if current_peak is None:
            continue
        stripped = line.strip()
        time_match = TIME_RE.match(line)
        if time_match and len(_ints(time_match.group(2))) == 25:
            current_peak["intervals"].append(
                {
                    "start_time": _parse_time(time_match.group(1)).strftime("%H:%M"),
                    **_row_values(stripped, _ints(time_match.group(2))),
                }
            )
        elif stripped.startswith("Total") and len(_ints(stripped)) == 25:
            current_peak["total"] = _row_values(stripped, _ints(stripped))
        elif stripped.startswith("PHF"):
            tokens = stripped.split()[1:]
            if len(tokens) != 25:
                raise ValueError(f"PHF row has {len(tokens)} values, expected 25")
            current_peak["phf_reported"] = [
                None if token == "-" else float(token) for token in tokens
            ]
            current_peak = None

    periods: list[dict[str, str]] = []
    for period in ["AM", "Midday", "PM"]:
        period_rows = [row for row in intervals if row["period"] == period]
        if period_rows:
            periods.append(
                {
                    "period": period,
                    "start_time": period_rows[0]["start_time"],
                    "end_time": period_rows[-1]["end_time"],
                    "interval_count": len(period_rows),
                }
            )

    return {
        "source_file": pdf_path.name,
        "count_name": count_name.group(1),
        "site_code": site_code.group(1).strip(),
        "count_date": count_date.isoformat(),
        "page_count": page_count,
        "approaches": [
            {"street": approach.street, "direction": approach.direction}
            for approach in approaches
        ],
        "periods": periods,
        "intervals": intervals,
        "hourly_totals_reported": hourly_totals,
        "grand_total_reported": grand_total,
        "classification": classification,
        "peak_hours": peak_hours,
        "notes": [
            "Approach Total and Intersection Total count vehicles only; the Peds column is excluded.",
            "The Peds column combines pedestrians and bicycles on crosswalk.",
            "No vehicle-class split is present: the report classifies all vehicles together.",
        ],
    }


def tidy_interval_rows(parsed: dict[str, Any]) -> list[dict[str, Any]]:
    """One row per interval x approach x movement, plus reported totals."""
    rows: list[dict[str, Any]] = []
    for interval in parsed["intervals"]:
        for approach_index, approach in enumerate(parsed["approaches"]):
            values = interval["approaches"][approach_index]
            for movement in MOVEMENTS:
                rows.append(
                    {
                        "count_date": parsed["count_date"],
                        "period": interval["period"],
                        "start_time": interval["start_time"],
                        "end_time": interval["end_time"],
                        "approach_street": approach["street"],
                        "approach_direction": approach["direction"],
                        "movement": movement,
                        "count": values[movement],
                        "approach_total_reported": values[
                            "approach_total_reported"
                        ],
                        "intersection_total_reported": interval[
                            "intersection_total_reported"
                        ],
                    }
                )
    return rows


def validate_parsed(parsed: dict[str, Any]) -> dict[str, Any]:
    """Validate extracted values against totals printed in the report."""
    checks: list[dict[str, Any]] = []

    def check(name: str, passed: bool, detail: str) -> None:
        checks.append({"check": name, "passed": bool(passed), "detail": detail})

    def vehicle_sum(approach: dict[str, int]) -> int:
        return sum(approach[movement] for movement in MOVEMENTS[:4])

    interval_approach_ok = all(
        vehicle_sum(approach) == approach["approach_total_reported"]
        for interval in parsed["intervals"]
        for approach in interval["approaches"]
    )
    check(
        "interval_approach_totals",
        interval_approach_ok,
        "Right+Through+Left+U-Turn equals Approach Total for every interval/approach (Peds excluded).",
    )

    interval_intersection_ok = all(
        sum(a["approach_total_reported"] for a in interval["approaches"])
        == interval["intersection_total_reported"]
        for interval in parsed["intervals"]
    )
    check(
        "interval_intersection_totals",
        interval_intersection_ok,
        "Approach totals sum to Intersection Total for every interval.",
    )

    hourly_ok = True
    hourly_detail = []
    for hour_index, hourly in enumerate(parsed["hourly_totals_reported"]):
        chunk = parsed["intervals"][hour_index * 4 : (hour_index + 1) * 4]
        for approach_index in range(4):
            for movement in MOVEMENTS + ["approach_total_reported"]:
                calculated = sum(
                    row["approaches"][approach_index][movement] for row in chunk
                )
                reported = hourly["approaches"][approach_index][movement]
                if calculated != reported:
                    hourly_ok = False
                    hourly_detail.append(
                        f"hour {hour_index + 1} approach {approach_index + 1} {movement}: {calculated} != {reported}"
                    )
        calculated_intersection = sum(
            row["intersection_total_reported"] for row in chunk
        )
        if calculated_intersection != hourly["intersection_total_reported"]:
            hourly_ok = False
            hourly_detail.append(
                f"hour {hour_index + 1} intersection: {calculated_intersection} != {hourly['intersection_total_reported']}"
            )
    check(
        "hourly_subtotals",
        hourly_ok,
        "; ".join(hourly_detail) or "All hourly subtotals match their four 15-minute intervals.",
    )

    grand = parsed["grand_total_reported"]
    grand_ok = True
    for approach_index in range(4):
        for movement in MOVEMENTS + ["approach_total_reported"]:
            calculated = sum(
                row["approaches"][approach_index][movement]
                for row in parsed["intervals"]
            )
            if calculated != grand["approaches"][approach_index][movement]:
                grand_ok = False
    calculated_grand_intersection = sum(
        row["intersection_total_reported"] for row in parsed["intervals"]
    )
    grand_ok = grand_ok and calculated_grand_intersection == grand[
        "intersection_total_reported"
    ]
    check(
        "grand_total",
        grand_ok,
        f"Calculated intersection vehicles={calculated_grand_intersection}; reported={grand['intersection_total_reported']}.",
    )

    classification = parsed.get("classification", {})
    if "all_vehicles_no_classification" in classification:
        all_vehicles = classification["all_vehicles_no_classification"]
        classification_ok = all(
            all_vehicles["approaches"][i][movement]
            == grand["approaches"][i][movement]
            for i in range(4)
            for movement in MOVEMENTS[:4] + ["approach_total_reported"]
        ) and all_vehicles["intersection_total_reported"] == grand[
            "intersection_total_reported"
        ]
        check(
            "classification_all_vehicles",
            classification_ok,
            "All Vehicles (no classification) row matches Grand Total vehicle movements.",
        )

    if "pedestrians_total" in classification:
        peds_column_total = sum(a["peds_column"] for a in grand["approaches"])
        combined = classification["pedestrians_total"] + classification[
            "bicycles_on_crosswalk_total_derived"
        ]
        check(
            "pedestrians_plus_bicycles_on_crosswalk",
            combined == peds_column_total,
            f"Pedestrians={classification['pedestrians_total']}; bicycles on crosswalk (derived)={classification['bicycles_on_crosswalk_total_derived']}; Peds column={peds_column_total}.",
        )

    peak_ok = True
    phf_ok = True
    peak_details = []
    for peak in parsed["peak_hours"]:
        if len(peak["intervals"]) != 4 or peak["total"] is None:
            peak_ok = False
            peak_details.append(f"{peak['peak_hour_start']}: incomplete peak table")
            continue
        # Flatten each row to the report's 25-column order for PHF checks.
        def flatten(row: dict[str, Any]) -> list[int]:
            values: list[int] = []
            for approach in row["approaches"]:
                values.extend(approach[movement] for movement in MOVEMENTS)
                values.append(approach["approach_total_reported"])
            values.append(row["intersection_total_reported"])
            return values

        interval_values = [flatten(row) for row in peak["intervals"]]
        total_values = flatten(peak["total"])
        if [sum(column) for column in zip(*interval_values)] != total_values:
            peak_ok = False
            peak_details.append(f"{peak['peak_hour_start']}: peak total mismatch")
        if peak["phf_reported"] is not None:
            for column_index, reported_phf in enumerate(peak["phf_reported"]):
                if reported_phf is None:
                    continue
                maximum = max(row[column_index] for row in interval_values)
                calculated_phf = (
                    0.0
                    if maximum == 0
                    else total_values[column_index] / (4 * maximum)
                )
                if round(calculated_phf, 3) != reported_phf:
                    phf_ok = False
                    peak_details.append(
                        f"{peak['peak_hour_start']} column {column_index + 1}: PHF {calculated_phf:.3f} != {reported_phf:.3f}"
                    )
    check(
        "peak_hour_totals",
        peak_ok,
        "; ".join(peak_details) or "All peak-hour totals match their four intervals.",
    )
    check(
        "peak_hour_factors",
        phf_ok,
        "PHF recalculated as hourly volume / (4 x peak 15-minute volume) matches reported values to 3 decimals."
        if phf_ok
        else "; ".join(peak_details),
    )

    return {
        "source_file": parsed["source_file"],
        "count_date": parsed["count_date"],
        "interval_count": len(parsed["intervals"]),
        "approach_count": len(parsed["approaches"]),
        "tidy_movement_rows": len(parsed["intervals"]) * len(parsed["approaches"]) * len(MOVEMENTS),
        "total_vehicles_reported": grand["intersection_total_reported"],
        "peds_column_total": sum(a["peds_column"] for a in grand["approaches"]),
        "pedestrians_total": classification.get("pedestrians_total"),
        "bicycles_on_crosswalk_total_derived": classification.get(
            "bicycles_on_crosswalk_total_derived"
        ),
        "checks": checks,
        "all_checks_passed": all(item["passed"] for item in checks),
    }

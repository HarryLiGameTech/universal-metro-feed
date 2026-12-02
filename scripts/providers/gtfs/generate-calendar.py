"""Extract a Clockface-matched GTFS service calendar from an official snapshot."""

import csv
import hashlib
import json
import sys
import zipfile
from pathlib import Path


def rows(archive, name):
    with archive.open(name) as source:
        import io

        yield from csv.DictReader(io.TextIOWrapper(source, encoding="utf-8-sig", newline=""))


arguments = sys.argv[1:]
usage = "Usage: generate-calendar.py <bart|cta> <GTFS.zip> <run-id> OR path-rail <GTFS.zip>"
if len(arguments) not in {2, 3}:
    raise SystemExit(usage)
provider_id, zip_name = arguments[:2]
if provider_id not in {"bart", "cta", "path-rail"}:
    raise SystemExit(usage)
if len(arguments) != (2 if provider_id == "path-rail" else 3):
    raise SystemExit(usage)
parse_run_id = arguments[2] if provider_id != "path-rail" else None
zip_path = Path(zip_name)
with zipfile.ZipFile(zip_path) as archive:
    calendar = [
        {
            "serviceId": row["service_id"],
            "startDate": row["start_date"],
            "endDate": row["end_date"],
            "days": [row[day] == "1" for day in
                     ("sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday")],
        }
        for row in rows(archive, "calendar.txt")
    ]
    exceptions = [
        {
            "serviceId": row["service_id"],
            "date": row["date"],
            "exceptionType": int(row["exception_type"]),
        }
        for row in rows(archive, "calendar_dates.txt")
    ]

output = Path("public/providers") / provider_id / "calendar.json"
output.parent.mkdir(parents=True, exist_ok=True)
payload = {"sourceContentHash": hashlib.sha256(zip_path.read_bytes()).hexdigest()}
if parse_run_id is not None:
    payload["sourceParseRunId"] = parse_run_id
payload.update(calendar=calendar, exceptions=exceptions)
contents = (json.dumps(payload, indent=2) if provider_id == "path-rail"
            else json.dumps(payload, separators=(",", ":")))
output.write_text(contents + "\n")
print(f"Generated {output} with {len(calendar)} services and {len(exceptions)} exceptions")

# Clockface timetable connection

The MTA static timetable panel reads `trainRuns` from Clockface's versioned station endpoint. The provider manifest is [public/providers/mta-subway.json](../public/providers/mta-subway.json). Its `schedule.baseUrl` and `schedule.runId` remain empty defaults; deployment-specific values are injected at build time.

For local development, copy [.env.example](../.env.example) to `.env.development.local` and configure completed runs. Existing developer settings have moved from `.env.development` to the ignored `.env.development.local`. Vite proxies `/clockface` to the existing Tailnet backend, so the browser requests its own origin and needs no Clockface CORS permission. Run `npm run dev` on a computer connected to the same Tailnet, or set the base URL to a public Clockface deployment that allows your local origin.

For GitHub Pages, open the frontend repository's **Settings → Secrets and variables → Actions → Variables** and create these repository variables:

| Variable | Value |
| --- | --- |
| `VITE_CLOCKFACE_BASE_URL` | The browser-accessible HTTPS API origin, optionally including its base path |
| `VITE_CLOCKFACE_RUN_ID` | A succeeded MTA `sourceParseRunId` |
| `VITE_PATH_CLOCKFACE_RUN_ID` | A succeeded PATH `sourceParseRunId` |

The deployment workflow supplies these values only to the production build and fails if any is missing. Changing them requires another Pages build. For a local production preview, put the same values in the ignored `.env.production.local`, run `npm run build -- --base=/universal-metro-feed/`, then `npx vite preview --base=/universal-metro-feed/`. A browser preview also needs its origin (normally `http://localhost:4173`) allowed in Clockface's `CORS_ORIGINS`; keep the GitHub Pages origin allowed as well.

Environment files are ignored except for `.env.example`. `VITE_*` values are bundled into browser JavaScript and are public; database passwords belong on Clockface. Clockface does not select a latest run automatically. The API must allow the website's origin through `CORS_ORIGINS`, unless both services share an origin. The requested MTA endpoint is:

```text
{baseUrl}/v1/runs/{runId}/stations/{stationId}/timetable?platformId={stationId}{direction}
```

For a single line, the request also includes `routeId`. For a shared-line selection, the frontend makes one request with `platformId` and filters the returned runs by the selected route IDs. It uses Clockface's `filterTags` and exact `TimeSpecSecond` values. Minute-only and unknown-second values are omitted because the current minute grid promises an exact departure time.

Clockface currently does not expose a service-date calendar endpoint. The panel still uses the website's generated `/timetables/calendar.json` to select weekday, Saturday and Sunday service, apply exceptions, and display trains after midnight. The local GTFS ZIP was byte-for-byte identical to the Clockface import (sha256 `acb12271…`, run `312ffff4…`) on 2026-11-24; check this again when changing `runId`. If they differ, update the frontend's GTFS source or provide the calendar through Clockface before publishing the new run. The generated timetable shards remain for MTA realtime schedule matching and trip paths, but the static timetable panel does not fetch them.

On 2026-12-02, every tracked file under `gtfs_subway/` was compared with the deployed Clockface MTA snapshot and was identical. The raw ZIP hash is `acb122715bd90aeacf61f4559722ccf0b7de9c63317200a6dd7480246488f1e6`, so deploying that snapshot needs no MTA GTFS or generated-calendar data changes. The PATH adapter validates the provider and raw ZIP hash against its published calendar; parsing the same bytes again can use a different run ID without editing the calendar. PATH was then refreshed from the official PATH URL to the 2026-11-19–2027-01-01 snapshot, with a matching regenerated calendar and deployment run ID. See [PATH](PATH.md) for the refresh procedure, coverage and the separate realtime proxy requirement.

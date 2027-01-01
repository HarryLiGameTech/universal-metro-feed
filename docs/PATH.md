# PATH live arrivals

The PATH provider reads the Port Authority's [RidePATH JSON feed](https://www.panynj.gov/bin/portauthority/ridepath.json). For each message, the adapter computes the predicted station arrival as `Date.parse(lastUpdated) / 1000 + Number(secondsToArrival)` in Unix seconds. It respects the timezone offset in `lastUpdated` and displays the result in New York local time. The feed's rounded `arrivalTimeMessage` is not used for this calculation.

The live source groups messages by `consideredStation` and direction (`ToNJ` or `ToNY`). The local station directory supplies display names for the 13 station codes; `target` and `headSign` supply each prediction's destination. The source does not provide a stable trip ID or platform. `PATH` is the service selector in the live board. The board retains prediction semantics while displaying the calculated time without a `~` prefix.

For nearby arrivals, [the station directory](../public/providers/path-rail/catalog.json) uses `stop_lat` and `stop_lon` from the `place_<station code>` rows in the [official PATH GTFS](https://www.panynj.gov/content/dam/path/gtfs/PATH_GTFS.zip) file `stops.txt`. The coordinate snapshot has ZIP SHA-256 `590669ff73a8cfcce8f2c0b471c63aceb6f2ec844dc133e896e1b9f12714606b`. It is independent of the calendar snapshot below.

## Static timetable

The static panel fetches `trainRuns` from Clockface's versioned PATH station timetable endpoint. Local development uses the existing `/clockface` Vite proxy and sets `VITE_PATH_CLOCKFACE_RUN_ID` in the ignored `.env.development.local`. Production sets `VITE_CLOCKFACE_BASE_URL` and `VITE_PATH_CLOCKFACE_RUN_ID` through GitHub Actions Variables; see [Clockface deployment](CLOCKFACE_FRONTEND.md).

Clockface's PATH import keeps numeric GTFS stop IDs separate. The [PATH timetable adapter](../src/providers/path/clockface-timetable.ts) maps each visible station and direction to the corresponding numeric stops, then filters the source `directionId` (`0` toward New York, `1` toward New Jersey). It excludes terminal arrivals at Journal Square and Hoboken from outgoing station timetables. Times and service tags come from Clockface; no timetable times are bundled with this website.

Clockface has no calendar API yet. The small [PATH calendar](../public/providers/path-rail/calendar.json) comes from the GTFS ZIP whose content hash is `fd608cf41165d92e8d77aefc26d29e26334e9db432dc39969246c28a15339ffa`. The adapter requires a successful run belonging to the backend's `path` provider and verifies its source version's hash against this calendar. A new run of the same GTFS bytes is accepted; a different snapshot or another provider's run is rejected. Run IDs stay in deployment configuration rather than the calendar. The shared minute-grid rule marks `+` when known source seconds are `30` or greater, including `:30`; it applies to all timetable providers.

The snapshot downloaded on 2026-12-02 from the [PATH website](https://www.panynj.gov/content/dam/path/gtfs/PATH_GTFS.zip) covers service dates from 2026-11-19 through 2027-01-01, including holiday schedules and cancellations. The previously configured National RTAP URL still serves the old snapshot ending on 2026-11-14. The current package has no `feed_info.txt`; service coverage comes from `calendar.txt` (inclusive end dates) and `calendar_dates.txt` exceptions. The existing date selection can choose an earlier applicable service day after coverage ends, so seeing a timetable does not establish that it is current.

To refresh the static timetable, import the official ZIP into Clockface, then generate this calendar from that exact ZIP:

```sh
python3 scripts/providers/gtfs/generate-calendar.py path-rail /absolute/path/PATH_GTFS.zip
```

Update `VITE_PATH_CLOCKFACE_RUN_ID` in GitHub Actions Variables and `.env.production.local`, run tests and the production build, and deploy the matching calendar and run ID together. PATH calendar generation omits run IDs; the content hash binds it to the imported snapshot. Keep the previous Clockface run available until the replacement has been verified.

The official live feed does not allow browser cross-origin requests. In local development, `.env.development.local` sets `VITE_PATH_ACCESS_URL=/path-feed`, and Vite proxies that same-origin path to the official JSON endpoint. Check `http://localhost:5173/path-feed` after starting the dev server. For GitHub Pages, a separate HTTPS proxy may serve the feed with CORS permission for the site's origin; set its complete public URL in the `VITE_PATH_ACCESS_URL` GitHub Actions Variable and rebuild. The frontend accepts that HTTPS URL or a local same-origin path. See the [proxy handoff contract](PATH_PROXY_SPEC.md) for the exact endpoint, response, CORS, caching, and acceptance checks. Connecting the Clockface static timetable does not configure PATH realtime arrivals.

# PATH realtime proxy contract

This document is the handoff contract for the separate proxy deployment. The website stays on GitHub Pages. The proxy may run on an AWS server at a different origin. It only supplies the PATH live feed; Clockface and static timetables are separate.

## Request flow

```text
Browser on https://harryligametech.github.io/universal-metro-feed/
  GET https://<public-proxy-host>/path-feed
Proxy server
  GET https://www.panynj.gov/bin/portauthority/ridepath.json
  return the upstream JSON to the browser
```

The public URL is an example of the route shape, not a prescribed hostname. The frontend uses the complete URL in the GitHub Actions variable `VITE_PATH_ACCESS_URL`. There are no station, route, direction, or API-key parameters: one official snapshot covers all PATH stations, and the frontend filters it after loading. The browser repeats the request every 15 seconds while the PATH board is active.

## Public endpoint

| Item | Contract |
| --- | --- |
| Method | `GET` |
| Path | `/path-feed` on the proxy host, or another fixed path supplied as the full URL |
| Upstream | Exactly `https://www.panynj.gov/bin/portauthority/ridepath.json` |
| Success | HTTP `200`, `Content-Type: application/json`, with the upstream JSON shape unchanged |
| CORS | `Access-Control-Allow-Origin: https://harryligametech.github.io` on success **and error** responses. The origin has no `/universal-metro-feed/` path. |
| Browser request headers | `Accept: application/json`; no authorization header, cookies, or API key |
| Failure | Return a non-2xx status (`502` for invalid/upstream failure, `504` for timeout is suitable). Do not turn a failure into `200` with empty `results`. |

The frontend expects `results[]`, each with `consideredStation` and `destinations[]`; each destination has `label` (`ToNY` or `ToNJ`) and `messages[]`. A message includes `secondsToArrival` as a decimal string and `lastUpdated` as a timestamp with an explicit timezone offset. `target`, `headSign`, and `arrivalTimeMessage` are also consumed when present. The frontend calculates the prediction as `Date.parse(lastUpdated) + secondsToArrival × 1000` and shows an error when the payload is malformed. The proxy should pass the official JSON through rather than recomputing predictions or altering fields.

The official response does not grant browser access from GitHub Pages via CORS. The proxy is a server-side fetch that supplies its own CORS header. An ordinary cross-origin `GET` with `Accept: application/json` does not require a preflight; handling `OPTIONS` is fine if the hosting stack sends one. If local production preview is needed, allow its origin explicitly (for example `http://localhost:4173`); do not add cookies or credentials.

## Operation

- Serve the public endpoint over valid HTTPS. An HTTP URL will be rejected by the frontend and blocked as mixed content from GitHub Pages.
- Forward only this fixed upstream endpoint. Do not accept arbitrary target URLs or forward browser-supplied authentication or query parameters.
- A short shared cache of about 5–15 seconds is appropriate for the site's 15-second refresh interval. Set an upstream timeout and avoid returning a stale snapshot indefinitely; the frontend uses source `lastUpdated` to show feed age.
- Keep `VITE_PATH_ACCESS_URL` public and free of secrets. If the proxy itself later needs a secret, hold it on the server only.

## Frontend configuration and acceptance

1. Deploy the proxy and verify that `GET https://<public-proxy-host>/path-feed` returns a valid official-shaped JSON response.
2. Verify CORS with `curl -i -H 'Origin: https://harryligametech.github.io' https://<public-proxy-host>/path-feed`. The response must include the exact `Access-Control-Allow-Origin` header above.
3. In this frontend repository, set the GitHub Actions **Variable** `VITE_PATH_ACCESS_URL` to that full HTTPS URL. Re-run the GitHub Pages deployment; Vite embeds the value at build time. Do not set this variable to `/path-feed` on GitHub Pages: Pages cannot execute that route.
4. Open the public PATH board. It should show live arrivals and a feed age, with a successful browser request to the proxy. Selecting another PATH station or direction should reuse the same JSON shape and filter locally. Test an upstream failure: the board must show a feed error rather than invented arrivals.

For local Vite development, keep `VITE_PATH_ACCESS_URL=/path-feed`; `vite.config.ts` forwards it to the same official upstream. The production HTTPS URL and local path use the same adapter.

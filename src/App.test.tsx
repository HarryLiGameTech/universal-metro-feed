// @vitest-environment jsdom
import { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import {
  FAVORITES_COOKIE, HOME_PREFERENCES_COOKIE, HOME_STATIONS_COOKIE, LAST_STATION_COOKIE,
  readFavorites, readHomePreferences, readHomeStations, readLastStation, saveHomePreferences, saveHomeStations, saveLastStation,
} from "./lib/station-preferences";
import type { ProviderCatalog, ProviderDescriptor, ProviderManifest } from "./providers/registry";
import type { ProviderRuntime } from "./providers/runtime";

let container: HTMLDivElement;
let root: Root;
let client: QueryClient;
const providers: ProviderDescriptor[] = ["mta-subway", "cta"].map((id) => ({ id, names: { en: id }, cities: [], manifest: `/${id}.json` }));

function cacheProvider(id: string, showRealtime = true) {
  const catalog: ProviderCatalog = {
    providerId: id, timezone: "America/New_York", routes: { A: { id: "A", name: "Alpha line", color: "#000", textColor: "#fff" } },
    stations: ["first", "default", "saved"].map((stationId) => ({
      id: stationId, name: `${id} ${stationId}`, latitude: null, longitude: null,
      routes: [{ routeId: "A", directions: ["N"] }],
    })),
  };
  const manifest: ProviderManifest = {
    schemaVersion: 1, id, timezone: catalog.timezone, defaultStationId: "default",
    topology: { kind: "gtfs-static", catalogUrl: "/catalog.json" }, schedule: { kind: "none" }, predictions: { kind: "none" },
  };
  const runtime: ProviderRuntime = {
    showRealtime, arrivalSource: "prediction", feedLabel: "Test feed", refreshIntervalMs: 60_000,
    loadArrivals: vi.fn().mockResolvedValue({ arrivals: [], fetchedAt: Date.now() / 1000, feedTimestamp: null }),
    loadTripPath: null,
    loadTimetable: vi.fn().mockResolvedValue({ dateKey: "20261002", dayType: "weekday", availableDays: ["weekday"], hours: [], scheduledTrainCount: 0 }),
  };
  client.setQueryData(["provider", id], { catalog, manifest, runtime });
  return { catalog, manifest, runtime };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  for (const name of [FAVORITES_COOKIE, HOME_STATIONS_COOKIE, HOME_PREFERENCES_COOKIE, LAST_STATION_COOKIE]) {
    document.cookie = `${name}=; Path=/; Max-Age=0`;
  }
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(["provider-registry"], { schemaVersion: 1, providers });
  cacheProvider("mta-subway");
  cacheProvider("cta");
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  container.remove();
  vi.unstubAllGlobals();
});

async function renderApp() {
  await act(async () => root.render(<StrictMode><QueryClientProvider client={client}><App /></QueryClientProvider></StrictMode>));
}
async function reloadApp() {
  await act(async () => root.unmount());
  root = createRoot(container);
  await renderApp();
}
async function click(selector: string) {
  const button = container.querySelector<HTMLButtonElement>(selector);
  expect(button, selector).not.toBeNull();
  await act(async () => button!.click());
}
async function search(query: string, prefix = "realtime") {
  const input = container.querySelector<HTMLInputElement>(`#${prefix}-station-search`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, query);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function changeProvider(id: string) {
  await act(async () => {
    const select = container.querySelector<HTMLSelectElement>("#provider-choice")!;
    select.value = id;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
const currentStations = () => [...container.querySelectorAll(".station-current strong")].map((element) => element.textContent);

const locate = 'button[aria-label="Find nearest station"]';
const nearbyResults = "#realtime-station-results";

function setupNearby() {
  const getPosition = vi.fn<Geolocation["getCurrentPosition"]>();
  vi.stubGlobal("navigator", { geolocation: { getCurrentPosition: getPosition } });
  const { catalog, manifest, runtime } = cacheProvider("mta-subway");
  const stop = (id: string, name: string, latitude: number, routeId: string) => ({
    id, name, latitude, longitude: -74, routes: [{ routeId, directions: ["N"] }],
  });
  client.setQueryData(["provider", "mta-subway"], {
    catalog: { ...catalog, stations: [
      stop("default", "Original", 40.2, "A"),
      stop("127", "Times Sq-42 St", 40.003, "1"),
      stop("next", "Next", 40.002, "B"),
      stop("725", "Times Sq-42 St", 40.001, "7"),
    ] },
    manifest: { ...manifest, nearbyStationLimit: 2 },
    runtime,
  });
  const resolve = async (latitude = 40) => {
    const success = getPosition.mock.lastCall![0];
    await act(async () => success({ coords: { latitude, longitude: -74 } } as GeolocationPosition));
  };
  return { getPosition, resolve, runtime };
}

describe("Home stations", () => {
  const goHome = ".station-go-home";
  const currentHome = ".station-current .station-home";
  const firstResultHome = "#realtime-station-results .station-home";

  it("shares Home across panels, preserves favorites and Last Viewed, and only navigates on shortcut click", async () => {
    await renderApp();
    expect(container.querySelector<HTMLButtonElement>(goHome)?.disabled).toBe(true);
    await search("saved");
    await click(firstResultHome);
    expect(currentStations()).toEqual(["mta-subway default", "mta-subway default"]);
    expect(readFavorites()).toEqual([]);
    expect(readLastStation()?.stationId).toBe("default");
    expect(readHomeStations()).toEqual({ "mta-subway": "saved" });
    await click("#realtime-station-results .station-favorite");
    await reloadApp();
    expect(currentStations()).toEqual(["mta-subway default", "mta-subway default"]);
    expect(container.querySelectorAll('.station-results .station-home[aria-pressed="true"]')).toHaveLength(2);
    await search("first");
    await click(goHome);
    expect(currentStations()).toEqual(["mta-subway saved", "mta-subway default"]);
    expect(readLastStation()?.stationId).toBe("saved");
    expect(container.querySelector<HTMLInputElement>("#realtime-station-search")?.value).toBe("");
    await click(".timetable-workspace .station-go-home");
    expect(currentStations()).toEqual(["mta-subway saved", "mta-subway saved"]);
    await click(currentHome);
    expect(readHomeStations()).toEqual({});
    expect(readFavorites()).toEqual([{ providerId: "mta-subway", stationId: "saved" }]);
    expect(container.querySelectorAll(".station-go-home:disabled")).toHaveLength(2);
  });

  it("replaces only the matching provider's Home and ignores removed entries", async () => {
    saveHomeStations({ "mta-subway": "gone", cta: "default" });
    await renderApp();
    expect(container.querySelector<HTMLButtonElement>(goHome)?.disabled).toBe(true);
    await click(currentHome);
    expect(readHomeStations()).toEqual({ "mta-subway": "default", cta: "default" });
    await changeProvider("cta");
    await search("saved");
    await click(firstResultHome);
    expect(readHomeStations()).toEqual({ "mta-subway": "default", cta: "saved" });
    await changeProvider("mta-subway");
    expect(container.querySelector(currentHome)?.getAttribute("aria-pressed")).toBe("true");
    await click(currentHome);
    expect(readHomeStations()).toEqual({ cta: "saved" });
  });

  it("distinguishes same-name entries in Nearby and cancels a pending location request on Home navigation", async () => {
    const { resolve, runtime } = setupNearby();
    await renderApp();
    await click(locate);
    await resolve();
    await click(firstResultHome);
    expect(readHomeStations()).toEqual({ "mta-subway": "725" });
    await click('#realtime-station-results [aria-label="Set Times Sq-42 St (1) as Home"]');
    expect(readHomeStations()).toEqual({ "mta-subway": "127" });
    expect(readLastStation()?.stationId).toBe("725");
    expect(container.querySelectorAll('#realtime-station-results .station-home[aria-pressed="true"]')).toHaveLength(1);
    await click(locate);
    await click(goHome);
    await resolve();
    expect(readLastStation()?.stationId).toBe("127");
    expect(runtime.loadArrivals).toHaveBeenLastCalledWith("127", ["1"], "N", expect.anything());
  });
});

describe("Home lines and direction", () => {
  const north = ".direction-row:first-child";
  const south = ".direction-row:last-child";
  const saved = '.direction-home[aria-pressed="true"]';

  function setupLines(sharedBothWays = true) {
    const { catalog, manifest, runtime } = cacheProvider("mta-subway");
    const stations = catalog.stations.map((station) => station.id !== "default" ? station : {
      ...station, routes: ["A", "B"].map((routeId) => ({
        routeId, directions: ["N", "S"],
        adjacentSegments: { N: ["a>b"], S: [sharedBothWays || routeId === "A" ? "b>a" : "b>c"] },
      })),
    });
    client.setQueryData(["provider", "mta-subway"], { catalog: { ...catalog, stations }, manifest, runtime });
    return runtime;
  }

  it("saves the indicated row without switching direction, and clears just the preference on a second click", async () => {
    const runtime = setupLines();
    await renderApp();
    expect(container.querySelector(".direction-home")).toBeNull();
    await click(".station-current .station-home");
    expect(container.querySelectorAll(".direction-home")).toHaveLength(4);
    await click(`${south} .direction-home`);
    expect(container.querySelectorAll(`${north} .direction-option[aria-pressed="true"]`)).toHaveLength(2);
    expect(container.querySelectorAll(saved)).toHaveLength(2);
    expect(readHomePreferences()["mta-subway"]).toEqual({ stationId: "default", routeIds: ["A"], direction: "S" });

    await click('[aria-label="Line B"]');
    expect(container.querySelectorAll(saved)).toHaveLength(1);
    await click(`${north} .direction-home`);
    expect(readHomePreferences()["mta-subway"]?.routeIds).toEqual(["B"]);
    expect(container.querySelector(`.timetable-workspace ${saved}`)).toBeNull();
    await click(`${south} .direction-option`);
    expect(readHomePreferences()["mta-subway"]?.direction).toBe("N");
    await click(".timetable-workspace .station-go-home");
    expect(runtime.loadTimetable).toHaveBeenLastCalledWith("default", ["B"], "N", expect.anything(), expect.anything());
    expect(runtime.loadArrivals).toHaveBeenLastCalledWith("default", ["B"], "S", expect.anything());
    await click(`${north} .direction-home`);
    expect(readHomePreferences()).toEqual({});
    expect(readHomeStations()).toEqual({ "mta-subway": "default" });
  });

  it("restores Any line on explicit Home navigation only and keeps live and timetable views independent", async () => {
    const runtime = setupLines();
    await renderApp();
    await click(".station-current .station-home");
    await click(".shared-line-option");
    await click(`${south} .direction-home`);
    await search("first");
    await click("#realtime-station-results .station-result-choice");
    await reloadApp();
    expect(currentStations()).toEqual(["mta-subway first", "mta-subway first"]);
    expect(container.querySelector(".direction-home")).toBeNull();
    await search("default");
    await click("#realtime-station-results .station-result-choice");
    expect(runtime.loadArrivals).toHaveBeenLastCalledWith("default", ["A"], "N", expect.anything());
    await click(".station-go-home");
    expect(runtime.loadArrivals).toHaveBeenLastCalledWith("default", ["A", "B"], "S", expect.anything());
    expect(currentStations()[1]).toBe("mta-subway first");
    await click(".timetable-workspace .station-go-home");
    expect(runtime.loadTimetable).toHaveBeenLastCalledWith("default", ["A", "B"], "S", expect.anything(), expect.anything());
    expect(container.querySelectorAll(saved)).toHaveLength(2);
  });

  it("rejects invalid shared directions and falls back after a catalog change", async () => {
    const runtime = setupLines(false);
    saveHomeStations({ "mta-subway": "default" });
    saveHomePreferences({ "mta-subway": { stationId: "default", routeIds: ["A", "B"], direction: "S" } });
    await renderApp();
    await click(".shared-line-option");
    expect(container.querySelector(`${south} .direction-home:disabled`)).not.toBeNull();
    expect(container.querySelector(saved)).toBeNull();
    await click(".station-go-home");
    expect(runtime.loadArrivals).toHaveBeenLastCalledWith("default", ["A"], "N", expect.anything());
  });

  it("clears only the affected provider's preference on replacing or removing Home", async () => {
    await renderApp();
    for (const provider of ["mta-subway", "cta"]) {
      await changeProvider(provider);
      await click(".station-current .station-home");
      await click(".direction-home");
    }
    expect(Object.keys(readHomePreferences())).toHaveLength(2);
    await click("#realtime-station-results .station-home");
    expect(Object.keys(readHomePreferences())).toEqual(["mta-subway"]);
    await changeProvider("mta-subway");
    await click(".station-current .station-home");
    expect(readHomePreferences()).toEqual({});
    expect(container.querySelector(".direction-home")).toBeNull();
  });
});

describe("nearby arrivals", () => {
  it("does not offer location on schedule-only boards", async () => {
    const provider = cacheProvider("mta-subway");
    client.setQueryData(["provider", "mta-subway"], {
      ...provider, runtime: { ...provider.runtime, arrivalSource: "schedule" },
    });
    await renderApp();
    expect(container.querySelector("#realtime-station-search")).not.toBeNull();
    expect(container.querySelector(locate)).toBeNull();
  });

  it("keeps manual selection available when the browser cannot provide a position", async () => {
    const { getPosition } = setupNearby();
    vi.stubGlobal("isSecureContext", false);
    await renderApp();
    await click(locate);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("HTTPS");
    expect(getPosition).not.toHaveBeenCalled();
    vi.stubGlobal("isSecureContext", true);
    vi.stubGlobal("navigator", {});
    await click(locate);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("unavailable");
    await search("next");
    await click(`${nearbyResults} .station-result-choice`);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(currentStations()).toEqual(["Next", "Original"]);
  });

  it("selects the nearest entry on the live board only, with a provider limit on names and selectable duplicate entries", async () => {
    const { getPosition, resolve, runtime } = setupNearby();
    await renderApp();
    vi.mocked(runtime.loadTimetable!).mockClear();
    expect(container.querySelectorAll(locate)).toHaveLength(1);
    expect(getPosition).not.toHaveBeenCalled();
    await search("orig");
    await click(locate);
    expect(getPosition).toHaveBeenCalledTimes(1);
    expect(container.querySelector<HTMLButtonElement>(locate)?.disabled).toBe(true);
    await resolve();

    expect(currentStations()).toEqual(["Times Sq-42 St", "Original"]);
    expect(runtime.loadArrivals).toHaveBeenLastCalledWith("725", ["7"], "N", expect.anything());
    expect(runtime.loadTimetable).not.toHaveBeenCalled();
    expect(container.querySelectorAll(`${nearbyResults} > li`)).toHaveLength(2);
    const choices = container.querySelectorAll<HTMLButtonElement>(`${nearbyResults} .station-result-choice`);
    expect(choices).toHaveLength(3);
    expect(choices[0]?.textContent).toContain("111 m");
    expect(choices[0]?.getAttribute("aria-current")).toBe("true");
    expect(choices[1]?.textContent).toContain("334 m");
    expect(choices[2]?.textContent).toContain("Next");
    await act(async () => choices[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect(document.activeElement).toBe(choices[1]);
    await act(async () => choices[1]!.click());
    expect(runtime.loadArrivals).toHaveBeenLastCalledWith("127", ["1"], "N", expect.anything());
    expect(readLastStation()).toEqual({ providerId: "mta-subway", stationId: "127" });
    await click('[aria-label="Close nearby stations"]');
    expect(container.querySelectorAll(`${nearbyResults} > li`)).toHaveLength(4);
    expect(currentStations()[1]).toBe("Original");
  });

  it("preserves search and station on denied permission, timeout or no nearby stations, and allows retry", async () => {
    const { getPosition, resolve } = setupNearby();
    await renderApp();
    await search("orig");
    for (const [code, text] of [[1, "denied"], [2, "unavailable"], [3, "timed out"]] as const) {
      await click(locate);
      await act(async () => getPosition.mock.lastCall![1]!({ code } as GeolocationPositionError));
      expect(container.querySelector('[role="alert"]')?.textContent).toContain(text);
    }
    await click(locate);
    await resolve(43);
    expect(container.textContent).toContain("No stations within 100 km");
    expect(container.querySelector<HTMLInputElement>("#realtime-station-search")?.value).toBe("orig");
    expect(currentStations()).toEqual(["Original", "Original"]);
    await click(locate);
    await resolve();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(currentStations()[0]).toBe("Times Sq-42 St");
  });

  it("ignores stale location callbacks after typing or changing provider and never requests location without coordinates", async () => {
    const { getPosition, resolve } = setupNearby();
    await renderApp();
    await click(locate);
    await search("next");
    await resolve();
    expect(currentStations()[0]).toBe("Original");
    expect(container.querySelectorAll(`${nearbyResults} > li`)).toHaveLength(1);
    await click(locate);
    await changeProvider("cta");
    await resolve();
    await click(locate);
    expect(getPosition).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("no station coordinates");
    expect(readLastStation()).toEqual({ providerId: "cta", stationId: "default" });
  });
});

describe("station selection and persistence", () => {
  it("starts at the default without cookies and restores the saved provider/station on reload", async () => {
    await renderApp();
    expect(currentStations()).toEqual(["mta-subway default", "mta-subway default"]);
    await changeProvider("cta");
    await search("saved");
    await click("#realtime-station-results .station-result-choice");
    expect(readLastStation()).toEqual({ providerId: "cta", stationId: "saved" });
    await reloadApp();
    expect(container.querySelector<HTMLSelectElement>("#provider-choice")!.value).toBe("cta");
    expect(currentStations()).toEqual(["cta saved", "cta saved"]);
  });

  it("falls back safely for a removed provider or station", async () => {
    saveLastStation({ providerId: "removed", stationId: "saved" });
    await renderApp();
    expect(currentStations()).toEqual(["mta-subway default", "mta-subway default"]);
    saveLastStation({ providerId: "cta", stationId: "removed" });
    await reloadApp();
    expect(currentStations()).toEqual(["cta default", "cta default"]);
  });

  it("remembers timetable selections, including providers without a live board", async () => {
    cacheProvider("cta", false);
    await renderApp();
    await search("saved", "timetable");
    await click("#timetable-station-results .station-result-choice");
    expect(readLastStation()).toEqual({ providerId: "mta-subway", stationId: "saved" });
    await reloadApp();
    expect(currentStations()).toEqual(["mta-subway saved", "mta-subway saved"]);
    await changeProvider("cta");
    await search("first", "timetable");
    await click("#timetable-station-results .station-result-choice");
    await reloadApp();
    expect(currentStations()).toEqual(["cta first"]);
  });

  it("filters on each keystroke without changing the viewed station and supports keyboard selection", async () => {
    await renderApp();
    await search("sav");
    expect(container.querySelectorAll("#realtime-station-results li")).toHaveLength(1);
    expect(currentStations()[0]).toBe("mta-subway default");
    const input = container.querySelector<HTMLInputElement>("#realtime-station-search")!;
    await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect(document.activeElement).toBe(container.querySelector("#realtime-station-results .station-result-choice"));
    await search("no match");
    expect(container.querySelectorAll("#realtime-station-results li")).toHaveLength(0);
    expect(container.textContent).toContain("No stations match your search.");
    await click('[aria-label="Clear station search"]');
    expect(container.querySelectorAll("#realtime-station-results li")).toHaveLength(3);
    await search("saved");
    await changeProvider("cta");
    expect(container.querySelector<HTMLInputElement>("#realtime-station-search")!.value).toBe("");
  });

  it("shares favorites between selectors, scopes them to providers, and persists addition/removal", async () => {
    await renderApp();
    await click('.station-current [aria-label="Add mta-subway default to favorites"]');
    expect(container.querySelectorAll('.station-current [aria-pressed="true"]')).toHaveLength(2);
    await changeProvider("cta");
    expect(container.querySelectorAll('.station-current [aria-pressed="true"]')).toHaveLength(0);
    await click('.station-current [aria-label="Add cta default to favorites"]');
    await reloadApp();
    expect(readFavorites()).toHaveLength(2);
    await click('.station-filters button:nth-child(2)');
    expect(container.querySelectorAll("#realtime-station-results li")).toHaveLength(1);
    await click('.station-current [aria-label="Remove cta default from favorites"]');
    expect(container.textContent).toContain("No favorites yet. Use a star to save a station.");
    await reloadApp();
    expect(readFavorites()).toEqual([{ providerId: "mta-subway", stationId: "default" }]);
  });
});

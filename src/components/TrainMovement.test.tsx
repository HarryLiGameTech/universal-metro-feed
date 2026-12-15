// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { exactTime } from "../domain/strict-time";
import { CatalogContext } from "../providers/catalog-context";
import type { ProviderRuntime } from "../providers/runtime";
import type { Arrival, Station } from "../types";
import { ArrivalBoard } from "./ArrivalBoard";

it("renders a fictional operator through refresh, countdown, departure and expiry", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  const client = new QueryClient();
  const container = document.createElement("div");
  const root = createRoot(container);
  const station: Station = { id: "pier", name: "Pier", latitude: null, longitude: null,
    routes: [{ routeId: "T", directions: ["out"] }] };
  const base: Arrival = {
    id: "train", tripId: "one", direction: "out", stopId: "pier", routeId: "T",
    eventKind: "arrival", eventTime: 990, destinationId: null, destinationName: "Harbour",
    delayLabel: "On time", delayStatus: "on-time", delaySeconds: null, scheduledTime: null,
  };
  const time = (epoch: number) => exactTime(epoch, "UTC");
  const runtime: ProviderRuntime = {
    arrivalSource: "prediction", feedLabel: "Pier Rail", refreshIntervalMs: 5_000,
    loadTripPath: null, loadTimetable: null,
    loadArrivals: async () => {
      const now = Math.floor(Date.now() / 1_000);
      const times = { observedAt: time(now), validUntil: time(1_025) };
      const arrivals: Arrival[] = [
        { ...base, id: "changing-" + now, movement: now >= 1_020 ? { ...times, state: "departed" }
          : { ...times, state: "at-station", stoppedAt: time(now), expectedDwellSeconds: now === 1_000 ? 30 : 60 } },
        { ...base, id: "2", tripId: "two", eventTime: 1_040, movement: { ...times, state: "arriving" } },
        { ...base, id: "3", tripId: "three", eventTime: 1_060,
          movement: { ...times, state: "in-transit-to", previousStopName: "Bay" } },
        { ...base, id: "4", tripId: "four", eventTime: 1_100, movement: { ...times, state: "in-transit-to" } },
      ];
      return { arrivals, feedTimestamp: now, fetchedAt: now };
    },
  };
  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const rows = () => [...container.querySelectorAll(".arrival-row")].map(node => node.textContent);
  try {
    await act(async () => root.render(
      <QueryClientProvider client={client}>
        <CatalogContext.Provider value={{ providerId: "pier-rail", timezone: "UTC", routes: {}, stations: [station] }}>
          <ArrivalBoard providerId="pier-rail" timezone="UTC" runtime={runtime} station={station} routeIds={["T"]} direction="out" />
        </CatalogContext.Provider>
      </QueryClientProvider>,
    ));
    await advance(10);
    expect(rows()[0]).toContain("In Station030Seconds");
    expect(rows()[0]).not.toMatch(/Next|Passed|Arrives/);
    expect(rows()[1]).toMatch(/Arriving.*Next/);
    expect(rows()[2]).toContain("Left Bay");
    expect(rows()[3]).toContain("Left Prev Stop");
    await advance(15_000);
    expect(rows()[0]).toContain("In Station015Seconds");
    await advance(1_000);
    expect(container.querySelector(".arrival-departing")?.textContent).toBe("Departing");
    await advance(4_000);
    expect(rows()).toHaveLength(3);
    expect(rows()[0]).toMatch(/Arriving.*Next/);
    await advance(5_000);
    expect(container.textContent).not.toMatch(/Arriving|Left |In Station|Departing/);
    expect(rows()[0]).toContain("Next");
  } finally {
    await act(async () => root.unmount());
    client.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

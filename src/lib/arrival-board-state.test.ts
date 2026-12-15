import { describe, expect, it } from "vitest";
import type { Arrival } from "../types";
import { arrivalIdentity, visibleArrivals } from "./arrival-board-state";
import { estimatedTime, exactTime } from "../domain/strict-time";
import { lockDwellTimes, presentMovement } from "./arrival-presentation";

function arrival(tripId: string, id: string, eventTime: number): Arrival {
  return {
    id, tripId, routeId: "1", stopId: "127N", direction: "N",
    destinationId: "101", destinationName: "Terminal", eventTime,
    eventKind: "arrival", scheduledTime: null, delaySeconds: null,
    delayStatus: "undetermined", delayLabel: "Untimed",
  };
}

describe("station observations", () => {
  const time = (value: number) => exactTime(value, "UTC");
  const times = { observedAt: time(990), validUntil: time(1_090) };
  const stop = { ...times, state: "at-station" as const, stoppedAt: time(990), expectedDwellSeconds: 30 };
  const train = { ...arrival("test", "a", 980), movement: stop };
  const snapshot = (row: Arrival) => ({ arrivals: [row], fetchedAt: 1_000, feedTimestamp: 1_000 });

  it("uses an inclusive origin threshold and limits prediction-only countdowns to two minutes", () => {
    const origin = (seconds: number): Arrival => ({ ...train, movement: {
      ...times, state: "origin-departure", expectedDepartureAt: time(1_000 + seconds),
    } });
    expect(presentMovement(origin(121), 1_000)).toEqual({ kind: "default" });
    expect(presentMovement(origin(120), 1_000)).toEqual({ kind: "countdown", seconds: 120, predictionOnly: true });
    expect(presentMovement(origin(46), 1_000).kind).toBe("countdown");
    expect(presentMovement(origin(45), 1_000).kind).toBe("departing");
    const policy = { departingSeconds: 50, byRoute: { "1": 15 } };
    expect(presentMovement({ ...origin(50), routeId: "other" }, 1_000, policy).kind).toBe("departing");
    expect(presentMovement(origin(16), 1_000, policy).kind).toBe("countdown");
    expect(presentMovement(origin(15), 1_000, policy).kind).toBe("departing");
    expect(presentMovement(train, 1_005, policy)).toEqual({ kind: "countdown", seconds: 15 });
  });

  it("uses a confirmed origin's revised ETD instead of locking the first prediction", () => {
    const prior = { ...train, movement: { ...stop, expectedDepartureAt: time(1_020) } };
    const revised = { ...train, movement: { ...stop, expectedDepartureAt: time(1_135) } };
    const result = lockDwellTimes(snapshot(prior), snapshot(revised));
    expect(presentMovement(result.arrivals[0]!, 1_000)).toEqual({ kind: "countdown", seconds: 135, predictionOnly: false });
  });

  it.each([
    { expectedDwellSeconds: 0 }, { expectedDwellSeconds: undefined }, { stoppedAt: undefined },
    { stoppedAt: estimatedTime(990, "UTC", "minute") }, { expectedDwellSeconds: -1 },
  ])("uses Departing when dwell is unavailable or unusable (%j)", fields => {
    expect(presentMovement({ ...train, movement: { ...stop, ...fields } }, 1_000)).toEqual({ kind: "departing" });
  });

  it("prioritizes a current stop, preserves approaches past ETA, and expires without a new feed", () => {
    const inbound: Arrival = { ...arrival("other", "b", 970), movement: { ...times, state: "arriving" } };
    expect(visibleArrivals([inbound, train], 1_000, null).map(r => r.movement?.kind)).toEqual(["countdown", "arriving"]);
    expect(visibleArrivals([inbound, train], 1_090, null)).toEqual([]);
    expect(visibleArrivals([inbound, train], 1_000, null, 4, true)).toEqual([]);
    expect(visibleArrivals([], 1_000, train)[0]?.movement).toBeUndefined();
  });

  it("never reuses an old dwell across visits, service days, expired states or unstable identities", () => {
    const current = { ...train, movement: { ...stop, stoppedAt: time(1_000) } };
    for (const other of [
      { identityStability: "snapshot-only" as const }, { serviceDate: "20261215" },
      { stopSequence: 30 }, { stopId: "127S" }, { movement: { ...stop, validUntil: time(999) } },
    ]) {
      expect(lockDwellTimes(snapshot({ ...train, ...other }), snapshot(current))).toEqual(snapshot(current));
    }
  });
});

describe("expanded arrival continuity", () => {
  it("distinguishes repeated visits to one station on a loop trip", () => {
    const first = { ...arrival("loop", "first", 1_200), stopSequence: 1 };
    const second = { ...first, id: "second", stopSequence: 29, eventTime: 4_000 };
    expect(arrivalIdentity(first)).not.toBe(arrivalIdentity(second));
    expect(arrivalIdentity(first)).toBe(arrivalIdentity({ ...first, id: "new-entity" }));
  });
  it("keeps separate record identities when the provider has no trip IDs", () => {
    const first = { ...arrival("unused", "row-a", 1_200), tripId: null };
    const second = { ...first, id: "row-b" };
    expect(arrivalIdentity(first)).not.toBe(arrivalIdentity(second));
  });
  it("matches a train across feed refreshes when its entity ID and ETA change", () => {
    const selected = arrival("trip-1", "entity-a", 1_200);
    const refreshed = arrival("trip-1", "entity-b", 1_230);
    expect(arrivalIdentity(selected)).toBe(arrivalIdentity(refreshed));
    expect(visibleArrivals([refreshed], 1_000, selected)).toEqual([
      { arrival: refreshed, retained: false, fromFeed: true },
    ]);
  });

  it("keeps an expanded train visible when it falls outside the first four", () => {
    const selected = arrival("trip-5", "entity-a", 1_500);
    const feed = [1, 2, 3, 4].map((number) => arrival(`trip-${number}`, `entity-${number}`, 1_000 + number * 20));
    const visible = visibleArrivals([...feed, arrival("trip-5", "entity-b", 1_510)], 1_000, selected);
    expect(visible).toHaveLength(5);
    expect(visible.at(-1)).toMatchObject({ arrival: { id: "entity-b" }, retained: true, fromFeed: true });
  });

  it("retains the selected path without implying a vanished train is still live", () => {
    const selected = arrival("trip-1", "entity-a", 1_200);
    expect(visibleArrivals([], 1_300, selected)).toEqual([
      { arrival: selected, retained: true, fromFeed: false },
    ]);
  });
});

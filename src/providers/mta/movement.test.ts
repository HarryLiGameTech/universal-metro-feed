import bindings from "gtfs-realtime-bindings";
import { describe, expect, it } from "vitest";
import { presentMovement } from "../../lib/arrival-presentation";
import { normalizeArrivals } from "./feed";
import manifest from "../../../public/providers/mta-subway.json";

const trip = { routeId: "1", tripId: "105350_1..S", startDate: "20261214" };
const names = new Map([["135", "Canal St"], ["134", "Houston St"]]);
const platform = { stopId: "136S", arrival: { time: 2_010 }, departure: { time: 2_040 } };
const vehicle = { trip, stopId: "136S", currentStopSequence: 31, timestamp: 1_995 };
const event = { tripId: trip.tripId, stopSequence: 31, previousStopId: "134S", arrival: null, departure: null };
const schedule = {
  shard: { services: { weekday: [event] } },
  calendar: { calendar: [{ serviceId: "weekday", startDate: "20261214", endDate: "20261214",
    days: [false, true, false, false, false, false, false] }], exceptions: [] },
};

function feed(position: object, stops: object[] = [platform], duplicate = false) {
  const proto = bindings.transit_realtime.FeedMessage;
  return proto.decode(proto.encode(proto.fromObject({
    header: { timestamp: 2_000, gtfsRealtimeVersion: "1.0" },
    entity: [
      { id: "update", tripUpdate: { trip, stopTimeUpdate: stops } },
      { id: "vehicle", vehicle: position },
      ...(duplicate ? [{ id: "second", vehicle: position }] : []),
    ],
  })).finish());
}

describe("MTA station-relative movements", () => {
  it.each([
    ["1", 15], ["2", 15], ["3", 15], ["7", 75], ["7X", 75], ["E", 75], ["4", 30],
  ] as const)("applies the %s origin cutoff at %i seconds even without a position", (routeId, cutoff) => {
    const stopId = routeId === "E" ? "G05S" : "301S";
    const departure = { time: 2_000 + cutoff + 1 };
    const update = { trip: { ...trip, routeId }, stopTimeUpdate: [
      { stopId, departure, arrival: routeId === "E" ? departure : undefined },
    ] };
    const message = bindings.transit_realtime.FeedMessage.fromObject({
      header: { timestamp: 2_000 }, entity: [{ id: "origin", tripUpdate: update }],
    });
    const timetable = { ...schedule, shard: { services: { weekday: [{ ...event, stopSequence: 1, previousStopId: undefined }] } } };
    const row = normalizeArrivals(message, stopId.slice(0, -1), routeId, "S", routeId === "E" ? timetable : null).arrivals[0]!;
    expect(row.eventKind).toBe("departure");
    expect(presentMovement(row, 2_000, manifest.originDeparture))
      .toEqual({ kind: "countdown", seconds: cutoff + 1, predictionOnly: true });
    expect(presentMovement(row, 2_001, manifest.originDeparture).kind).toBe("departing");
    expect(presentMovement(row, 2_090, manifest.originDeparture).kind).toBe("default");
  });

  it("counts down to an origin ETD even when a stopped train has no arrival time", () => {
    const message = feed({ ...vehicle, currentStatus: "STOPPED_AT", currentStopSequence: 1 },
      [{ stopId: "136S", departure: { time: 2_135 } }]);
    const train = normalizeArrivals(message, "136", "1", "S").arrivals[0]!;
    expect(presentMovement(train, 2_000, manifest.originDeparture))
      .toEqual({ kind: "countdown", seconds: 135, predictionOnly: false });
  });

  it("does not turn an intermediate transit time into an origin departure", () => {
    const message = feed({}, [{ ...platform, departure: platform.arrival }]);
    expect(normalizeArrivals(message, "136", "1", "S", schedule).arrivals[0]?.movement).toBeUndefined();
  });

  it("uses the observed previous stop before static topology and supports the implicit transit status", () => {
    const history = new Map();
    const previous = feed({ ...vehicle, stopId: "135S", currentStopSequence: 30,
      currentStatus: "STOPPED_AT", timestamp: 1_965 }, [{ stopId: "135S" }, platform]);
    expect(normalizeArrivals(previous, "136", "1", "S", schedule, names, history).arrivals[0]?.movement).toBeUndefined();
    const now = normalizeArrivals(feed(vehicle), "136", "1", "S", schedule, names, history);
    expect(now.arrivals[0]?.movement).toMatchObject({ state: "in-transit-to", previousStopName: "Canal St" });
  });

  it("uses only an unambiguous trip and stop sequence for the static fallback", () => {
    const current = feed({ ...vehicle, currentStatus: "IN_TRANSIT_TO" });
    expect(normalizeArrivals(current, "136", "1", "S", schedule, names).arrivals[0]?.movement)
      .toMatchObject({ state: "in-transit-to", previousStopName: "Houston St" });
    const ambiguous = { ...schedule, shard: { services: { weekday: [event, { ...event, previousStopId: "135S" }] } } };
    expect(normalizeArrivals(current, "136", "1", "S", ambiguous, names).arrivals[0]?.movement)
      .toMatchObject({ state: "in-transit-to", previousStopName: undefined });
  });

  it("recognizes incoming and anchors dwell on the last movement, not the ETA", () => {
    const incoming = feed({ ...vehicle, currentStatus: "INCOMING_AT" });
    expect(normalizeArrivals(incoming, "136", "1", "S").arrivals[0]?.movement?.state).toBe("arriving");
    const stopped = feed({ ...vehicle, currentStatus: "STOPPED_AT" });
    const train = normalizeArrivals(stopped, "136", "1", "S").arrivals[0]!;
    expect(train).toMatchObject({ serviceDate: trip.startDate, movement: {
      state: "at-station", stoppedAt: { kind: "estimate", epochSeconds: 1_995 }, expectedDwellSeconds: 30,
    } });
    expect(presentMovement(train, 2_000)).toEqual({ kind: "countdown", seconds: 25 });
    expect(presentMovement(train, 2_085)).toEqual({ kind: "default" });
  });

  it.each([
    { arrival: { delay: 5 }, departure: { time: 2_040 } },
    { arrival: { time: 2_010 }, departure: { time: 2_010 } },
    { arrival: { time: 2_010 } }, {},
  ])("keeps a confirmed stop as Departing without usable dwell (%j)", fields => {
    const stopped = feed({ ...vehicle, currentStatus: "STOPPED_AT" }, [{ stopId: "136S", ...fields }]);
    const train = normalizeArrivals(stopped, "136", "1", "S").arrivals[0]!;
    expect(presentMovement(train, 2_000)).toEqual({ kind: "departing" });
  });

  it.each([
    { currentStopSequence: undefined }, { currentStopSequence: 1 }, { stopId: "136N" },
    { timestamp: 1_900 }, { timestamp: 2_001 }, { timestamp: undefined },
    { trip: { ...trip, startDate: "20261215" } }, { trip: { ...trip, routeId: "2" } },
  ])("suppresses unreliable movement without losing ETA (%j)", fields => {
    const row = normalizeArrivals(feed({ ...vehicle, ...fields }), "136", "1", "S").arrivals[0]!;
    expect(row.eventTime).toBe(2_010);
    expect(row.movement).toBeUndefined();
  });

  it("ignores duplicate positions, conflicting sequences and skipped calls", () => {
    for (const message of [feed(vehicle, [platform], true), feed(vehicle, [{ ...platform, stopSequence: 30 }])]) {
      expect(normalizeArrivals(message, "136", "1", "S").arrivals[0]?.movement).toBeUndefined();
    }
    const skipped = feed(vehicle, [{ ...platform, scheduleRelationship: "SKIPPED" }]);
    expect(normalizeArrivals(skipped, "136", "1", "S").arrivals).toEqual([]);
  });
});

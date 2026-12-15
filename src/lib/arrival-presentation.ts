import type { StrictTime } from "../domain/strict-time";
import type { OriginDeparturePolicy, TrainMovement } from "../domain/train-movement";
import type { Arrival, ArrivalSnapshot } from "../types";

export type MovementPresentation =
  | { kind: "default" }
  | { kind: "left"; previousStopName?: string }
  | { kind: "arriving" }
  | { kind: "countdown"; seconds: number; predictionOnly?: boolean }
  | { kind: "departing" }
  | { kind: "departed" };

function instant(time?: StrictTime) {
  if (time?.kind !== "exact" && !(time?.kind === "estimate" && time.resolution === "second")) return null;
  return Number.isFinite(time.epochSeconds) ? time.epochSeconds : null;
}

function activeMovement(arrival: Arrival, now: number): TrainMovement | undefined {
  const m = arrival.movement;
  if (!m || arrival.timeSource === "schedule") return;
  const observed = instant(m.observedAt);
  const expires = instant(m.validUntil);
  if (observed != null && observed <= now && expires != null && now < expires) return m;
}

export function presentMovement(arrival: Arrival, now: number, policy?: OriginDeparturePolicy): MovementPresentation {
  const m = activeMovement(arrival, now);
  if (!m) return { kind: "default" };
  if (m.state === "origin-departure" || (m.state === "at-station" && m.expectedDepartureAt)) {
    const departure = instant(m.expectedDepartureAt);
    if (departure == null) return { kind: "default" };
    const seconds = Math.ceil(departure - now);
    const route = arrival.routeId;
    const override = route && policy?.byRoute && Object.hasOwn(policy.byRoute, route) ? policy.byRoute[route] : undefined;
    const threshold = override ?? policy?.departingSeconds ?? 45;
    if (seconds <= threshold) return { kind: "departing" };
    const predictionOnly = m.state === "origin-departure";
    if (seconds > (predictionOnly ? 120 : 999)) return { kind: "default" };
    return { kind: "countdown", seconds, predictionOnly };
  }
  switch (m.state) {
    case "in-transit-to": return { kind: "left", previousStopName: m.previousStopName?.trim() };
    case "arriving": return { kind: "arriving" };
    case "departed": return { kind: "departed" };
    case "at-station": {
      const start = instant(m.stoppedAt);
      const dwell = m.expectedDwellSeconds;
      if (start == null || dwell == null || !Number.isSafeInteger(dwell) || dwell <= 0 || start > now) {
        return { kind: "departing" };
      }
      const seconds = Math.ceil(start + dwell - now);
      return seconds < 15 ? { kind: "departing" } : { kind: "countdown", seconds };
    }
  }
}

function visitKey(arrival: Arrival) {
  const { routeId, direction, serviceDate, tripId, id, stopId, stopSequence } = arrival;
  return JSON.stringify([routeId, direction, serviceDate, tripId ?? id, stopId, stopSequence]);
}

/** The query key already scopes snapshots to one provider and board selection.
 * Carry only the first dwell inputs forward. Freshness always belongs to the new observation. */
export function lockDwellTimes(previous: ArrivalSnapshot | undefined, next: ArrivalSnapshot): ArrivalSnapshot {
  if (!previous) return next;
  const stops = new Map<string, Extract<TrainMovement, { state: "at-station" }>>();
  for (const arrival of previous.arrivals) {
    if (arrival.identityStability === "snapshot-only") continue;
    const m = activeMovement(arrival, next.fetchedAt);
    if (m?.state === "at-station") stops.set(visitKey(arrival), m);
  }
  if (!stops.size) return next;
  const arrivals = next.arrivals.map(arrival => {
    if (arrival.identityStability === "snapshot-only") return arrival;
    const m = activeMovement(arrival, next.fetchedAt);
    if (m?.state !== "at-station") return arrival;
    const first = stops.get(visitKey(arrival));
    if (!first) return arrival;
    return { ...arrival, movement: {
      ...m, stoppedAt: first.stoppedAt, expectedDwellSeconds: first.expectedDwellSeconds,
    } };
  });
  return { ...next, arrivals };
}

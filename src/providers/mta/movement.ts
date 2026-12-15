import bindings, { type transit_realtime } from "gtfs-realtime-bindings";
import { estimatedTime, exactTime } from "../../domain/strict-time";
import type { TrainMovement } from "../../domain/train-movement";
import { activeServiceIds, matchesStaticTripId, shiftDateKey, type TimetableSource } from "../../lib/timetable";
import { MTA_TIMEZONE, mtaPredictedTime } from "./time-policy";

const realtime = bindings.transit_realtime;
const status = realtime.VehiclePosition.VehicleStopStatus;
const maxAgeSeconds = 90;
// A confirmed previous visit may precede the current position by several minutes.
const historySeconds = 600;

function tripKey(trip?: transit_realtime.ITripDescriptor | null) {
  if (!trip?.routeId || !trip.tripId || !trip.startDate) return null;
  return JSON.stringify([trip.routeId, trip.startDate, trip.tripId]);
}

function scheduledCalls(source: TimetableSource | null | undefined, trip: transit_realtime.ITripDescriptor) {
  if (!source || !trip.startDate || !trip.tripId) return [];
  const matches = [];
  for (const day of [trip.startDate, shiftDateKey(trip.startDate, -1)]) {
    for (const service of activeServiceIds(source.calendar, day)) {
      for (const event of source.shard.services[service] ?? []) {
        if (event.tripId && matchesStaticTripId(event.tripId, trip.tripId)) matches.push(event);
      }
    }
  }
  return matches;
}

/** A station's physical neighbour may not be a stop for this train. */
function scheduledPredecessor(source: TimetableSource | null | undefined, trip: transit_realtime.ITripDescriptor, sequence: number) {
  const matches = scheduledCalls(source, trip).filter(call => call.stopSequence === sequence);
  const previous = new Set(matches.map(call => call.previousStopId));
  return previous.size === 1 ? [...previous][0] : undefined;
}

export type MtaStopHistory = Map<string, { stopId: string; sequence: number; timestamp: number }>;

/** Join only unambiguous positions in the same full feed. A missing status means
 * IN_TRANSIT_TO only when the producer actually supplied a stop sequence. */
export function indexMtaMovements(
  feed: transit_realtime.FeedMessage,
  names: ReadonlyMap<string, string>,
  timetable?: TimetableSource | null,
  history?: MtaStopHistory,
) {
  const timestamp = Number(feed.header.timestamp);
  const platformCalls = Object.values(timetable?.shard.services ?? {}).flat();
  const originOnly = platformCalls.length > 0 && platformCalls.every(call => call.stopSequence === 1);
  const vehicles = new Map<string, transit_realtime.IVehiclePosition | null>();
  const trips = new Set<string>();
  const duplicates = new Set<string>();
  for (const entity of feed.entity) {
    if (entity.isDeleted) continue;
    const trip = tripKey(entity.tripUpdate?.trip);
    if (trip) {
      if (trips.has(trip)) duplicates.add(trip);
      trips.add(trip);
    }
    const key = tripKey(entity.vehicle?.trip);
    if (key && entity.vehicle) vehicles.set(key, vehicles.has(key) ? null : entity.vehicle);
  }
  history?.forEach((stop, key) => {
    if (timestamp - stop.timestamp > historySeconds) history.delete(key);
  });

  return (update: transit_realtime.ITripUpdate, selected: transit_realtime.TripUpdate.IStopTimeUpdate,
    eta: number | null, etd: number | null): TrainMovement | undefined => {
    const key = tripKey(update.trip);
    if (!key || duplicates.has(key)) return;
    const vehicle = vehicles.get(key);
    const first = update.stopTimeUpdate?.[0];
    const sequence = vehicle?.currentStopSequence;
    const observed = Number(vehicle?.timestamp);
    // The first remaining update can be any stop. NYCT normally publishes only
    // ETD at the origin, but e.g. the E can publish identical ETA and ETD.
    let origin: Extract<TrainMovement, { state: "origin-departure" }> | undefined;
    if (first === selected && etd != null && Number.isSafeInteger(timestamp) && timestamp > 0 &&
        (!first.stopSequence || first.stopSequence === 1) && (!sequence || sequence === 1)) {
      const explicitOrigin = first.stopSequence === 1 ||
        (sequence === 1 && vehicle?.stopId === first.stopId && vehicle?.currentStatus === status.STOPPED_AT);
      const calls = !explicitOrigin && !originOnly && eta != null ? scheduledCalls(timetable, update.trip) : [];
      if (explicitOrigin || originOnly || eta == null || (calls.length > 0 && calls.every(call => call.stopSequence === 1))) {
        origin = {
          state: "origin-departure", expectedDepartureAt: mtaPredictedTime(etd),
          observedAt: exactTime(timestamp, MTA_TIMEZONE),
          // Repeated snapshots must not keep an overdue prediction on screen indefinitely.
          validUntil: exactTime(Math.min(timestamp, etd) + maxAgeSeconds, MTA_TIMEZONE),
        };
      }
    }
    if (!vehicle?.stopId || !first || first.stopId !== vehicle.stopId || !sequence ||
        (Object.hasOwn(first, "stopSequence") && first.stopSequence !== sequence) ||
        first.scheduleRelationship === realtime.TripUpdate.StopTimeUpdate.ScheduleRelationship.SKIPPED ||
        first.scheduleRelationship === realtime.TripUpdate.StopTimeUpdate.ScheduleRelationship.NO_DATA ||
        !Number.isSafeInteger(timestamp) || !Number.isSafeInteger(observed) || observed <= 0 ||
        observed > timestamp || timestamp - observed >= maxAgeSeconds) return origin;

    const last = history?.get(key);
    if (vehicle.currentStatus === status.STOPPED_AT && (!last || last.timestamp <= observed)) {
      history?.set(key, { stopId: vehicle.stopId, sequence, timestamp: observed });
    }
    if (first !== selected) return;
    const base = {
      observedAt: exactTime(observed, MTA_TIMEZONE),
      validUntil: exactTime(observed + maxAgeSeconds, MTA_TIMEZONE),
    };
    if (vehicle.currentStatus === status.STOPPED_AT) {
      return {
        ...base, state: "at-station",
        expectedDepartureAt: origin?.expectedDepartureAt,
        // Last movement is only a proxy for arrival, never an exact door event.
        stoppedAt: estimatedTime(observed, MTA_TIMEZONE, "second"),
        expectedDwellSeconds: eta != null && etd != null && etd >= eta ? etd - eta : undefined,
      };
    }
    if (origin || eta == null || sequence <= 1) return origin;
    if (vehicle.currentStatus === status.INCOMING_AT) return { ...base, state: "arriving" };
    if ((vehicle.currentStatus ?? status.IN_TRANSIT_TO) !== status.IN_TRANSIT_TO) return;
    const previous = last && last.sequence + 1 === sequence && last.timestamp < observed
      ? last.stopId : scheduledPredecessor(timetable, update.trip, sequence);
    const previousStopName = previous && previous !== vehicle.stopId ? names.get(previous.replace(/[NS]$/, "")) : undefined;
    return { ...base, state: "in-transit-to", previousStopName };
  };
}

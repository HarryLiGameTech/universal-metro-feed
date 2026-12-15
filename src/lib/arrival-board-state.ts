import type { Arrival } from "../types";
import type { OriginDeparturePolicy } from "../domain/train-movement";
import { presentMovement, type MovementPresentation } from "./arrival-presentation";

/** Prefer a source trip identity, otherwise use the explicitly scoped record ID. */
export function arrivalIdentity(arrival: Pick<Arrival, "routeId" | "direction" | "tripId" | "id" | "stopSequence">) {
  const trip = `${arrival.routeId}:${arrival.direction}:${arrival.tripId ?? arrival.id}`;
  // Loop services can visit the selected station twice on the same trip.
  return arrival.stopSequence == null ? trip : `${trip}:${arrival.stopSequence}`;
}

export interface VisibleArrival {
  arrival: Arrival;
  retained: boolean;
  fromFeed: boolean;
  movement?: MovementPresentation;
}

export function atStation({ movement }: VisibleArrival) {
  return movement?.kind === "departing" || movement?.kind === "countdown";
}

/** Keep an expanded train visible even if it leaves the top-four window. */
export function visibleArrivals(
  feedArrivals: readonly Arrival[],
  nowSeconds: number,
  expandedArrival: Arrival | null,
  limit = 4,
  scheduled = false,
  originDeparture?: OriginDeparturePolicy,
): VisibleArrival[] {
  const stopped: VisibleArrival[] = [];
  const upcoming: VisibleArrival[] = [];
  const expandedId = expandedArrival && arrivalIdentity(expandedArrival);
  let expanded: VisibleArrival | undefined;
  for (const arrival of feedArrivals) {
    // Once the window is full, later stops can still take priority over predictions.
    if (!expandedId && upcoming.length >= limit && !arrival.movement) continue;
    const movement = !scheduled && arrival.movement ? presentMovement(arrival, nowSeconds, originDeparture) : undefined;
    if (movement?.kind === "departed") continue;
    const row: VisibleArrival = { arrival, retained: false, fromFeed: true };
    if (movement && movement.kind !== "default") row.movement = movement;
    if (expandedId && arrivalIdentity(arrival) === expandedId) expanded = row;
    if (atStation(row)) stopped.push(row);
    else if (row.movement || arrival.eventTime >= nowSeconds - 5) upcoming.push(row);
  }
  const visible = [...stopped, ...upcoming].slice(0, limit);
  if (!expandedArrival || (expanded && visible.includes(expanded))) return visible;
  visible.push(expanded ? { ...expanded, retained: true } : { arrival: expandedArrival, retained: true, fromFeed: false });
  return visible;
}

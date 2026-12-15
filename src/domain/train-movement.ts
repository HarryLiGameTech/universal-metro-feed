import type { StrictTime } from "./strict-time";

export interface OriginDeparturePolicy {
  departingSeconds?: number;
  byRoute?: Record<string, number>;
}

/**
 * Relative to this arrival's stop. Only origin-departure can be based on a
 * prediction alone. Both validity timestamps must identify an instant to the second.
 * For stops, supply the estimated or observed arrival (not fetch time) and
 * the expected duration. The board locks these for one continuous visit.
 */
export type TrainMovement = {
  observedAt: StrictTime;
  validUntil: StrictTime;
} & (
  | { state: "in-transit-to"; previousStopName?: string }
  | { state: "arriving" }
  | { state: "origin-departure"; expectedDepartureAt: StrictTime }
  | {
      state: "at-station";
      stoppedAt?: StrictTime;
      expectedDwellSeconds?: number;
      /** Direct ETD at the origin. Unlike dwell inputs it can be revised on refresh. */
      expectedDepartureAt?: StrictTime;
    }
  | { state: "departed" }
);

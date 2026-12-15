import type { TripPathLoader } from "../domain/trip-path";
import type { ArrivalLoader, Direction, TimetableDayType, TimetableResult } from "../types";
import type { ProviderManifest } from "./registry";

export type TimetableLoader = (
  stationId: string,
  routeIds: readonly string[],
  direction: Direction,
  dayType: TimetableDayType,
  signal?: AbortSignal,
) => Promise<TimetableResult>;

export interface ProviderRuntime {
  /** Feed scope uses the same loader without a station/route/direction selection. */
  arrivalScope?: "platform" | "feed";
  /** Static-only providers omit the realtime selector and board. */
  showRealtime?: boolean;
  loadArrivals: ArrivalLoader;
  loadTripPath: TripPathLoader | null;
  loadTimetable: TimetableLoader | null;
  arrivalSource: "prediction" | "schedule";
  feedLabel: string;
  refreshIntervalMs: number;
  originDeparture?: ProviderManifest["originDeparture"];
  /** Keep prediction semantics while allowing a provider to omit the visual ~ prefix. */
  suppressApproximationMark?: boolean;
}

/** The registry selects one adapter; the UI only consumes the shared contracts. */
export async function runtimeForProvider(manifest: ProviderManifest): Promise<ProviderRuntime> {
  const runtime = await adapterRuntime(manifest);
  return manifest.originDeparture ? { ...runtime, originDeparture: manifest.originDeparture } : runtime;
}

async function adapterRuntime(manifest: ProviderManifest): Promise<ProviderRuntime> {
  if (manifest.id === "bart" || manifest.id === "cta") {
    const { gtfsRailRuntime } = await import("./rail/gtfs-runtime");
    return gtfsRailRuntime(manifest);
  }
  if (manifest.predictions.kind === "gtfs-realtime" && manifest.predictions.adapter === "toei") {
    const { createToeiRuntime } = await import("./toei/realtime-adapter");
    return createToeiRuntime(manifest);
  }
  if (manifest.predictions.kind === "gtfs-realtime" && manifest.predictions.adapter === "mta" &&
      manifest.schedule.kind === "clockface") {
    const { createMtaLoaders } = await import("./mta/runtime");
    const { clockfaceTimetableLoader } = await import("./mta/clockface-timetable");
    const clockfaceConfig = {
      ...manifest.schedule,
      baseUrl: import.meta.env.VITE_CLOCKFACE_BASE_URL || manifest.schedule.baseUrl,
      runId: import.meta.env.VITE_CLOCKFACE_RUN_ID || manifest.schedule.runId,
    };
    return {
      ...createMtaLoaders(),
      loadTimetable: clockfaceTimetableLoader(clockfaceConfig),
      arrivalSource: "prediction",
      feedLabel: "MTA feed",
      refreshIntervalMs: manifest.refreshIntervalMs ?? 5_000,
    };
  }
  if (manifest.schedule.kind === "proprietary-http" || manifest.predictions.kind === "proprietary-http") {
    const { proprietaryHttpRuntime } = await import("./http/adapters");
    return proprietaryHttpRuntime(manifest);
  }
  throw new Error(`No frontend adapter is available for ${manifest.id}.`);
}

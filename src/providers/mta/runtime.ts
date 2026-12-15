import { fetchComposedMtaArrivalsForRoutes } from "./composed-resolver";
import { fetchMtaTripPath } from "./trip-path-resolver";
import type { ArrivalLoader } from "../../types";
import type { MtaStopHistory } from "./movement";

export function createMtaLoaders() {
  const history: MtaStopHistory = new Map();
  const loadArrivals: ArrivalLoader = (station, routes, direction, signal) =>
    fetchComposedMtaArrivalsForRoutes(station, routes, direction, signal, history);
  return { loadArrivals, loadTripPath: fetchMtaTripPath };
}

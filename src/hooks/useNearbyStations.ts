import { useEffect, useRef, useState } from "react";
import { hasCoordinates, nearbyStations, NEARBY_RADIUS_KM, type NearbyGroup } from "../lib/nearby-stations";
import type { Station } from "../types";

type NearbyState =
  | { status: "idle" | "locating" }
  | { status: "error"; message: string }
  | { status: "ready"; groups: NearbyGroup[] };

export function useNearbyStations(stations: readonly Station[], limit: number | undefined, onNearest: (station: Station) => void) {
  const [state, setState] = useState<NearbyState>({ status: "idle" });
  // getCurrentPosition has no abort method. Ignore late callbacks after a new search or provider change.
  const request = useRef(0);
  useEffect(() => () => { request.current++; }, []);

  function clear() {
    if (state.status === "idle") return;
    request.current++;
    setState({ status: "idle" });
  }

  function locate() {
    if (limit === undefined || state.status === "locating") return;
    const id = ++request.current;
    function fail(message: string) {
      if (id === request.current) setState({ status: "error", message });
    }
    if (!stations.some(hasCoordinates)) return fail("This provider has no station coordinates.");
    if (window.isSecureContext === false) return fail("Open this page over HTTPS to use your location.");
    if (!navigator.geolocation) return fail("Location is unavailable in this browser.");

    setState({ status: "locating" });
    try {
      navigator.geolocation.getCurrentPosition(({ coords }) => {
        if (id !== request.current) return;
        if (!hasCoordinates(coords)) return fail("Location unavailable. Please try again.");
        const groups = nearbyStations(stations, coords, limit);
        const nearest = groups[0]?.entries[0];
        if (!nearest) return fail(`No stations within ${NEARBY_RADIUS_KM} km for this provider.`);
        setState({ status: "ready", groups });
        onNearest(nearest.station);
      }, (error) => {
        if (error.code === 1) fail("Location access denied. Allow location in your browser settings and try again.");
        else if (error.code === 3) fail("Location timed out. Please try again.");
        else fail("Location unavailable. Please try again.");
      }, { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 });
    } catch {
      fail("Location unavailable. Check your browser settings and try again.");
    }
  }

  return { state, locate, clear };
}

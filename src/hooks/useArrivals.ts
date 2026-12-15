import { useQuery } from "@tanstack/react-query";
import type { ArrivalLoader, ArrivalSnapshot, Direction } from "../types";
import { lockDwellTimes } from "../lib/arrival-presentation";

export const REFRESH_INTERVAL_MS = 5_000;

export function useArrivals(providerId: string, stationId: string, routeIds: readonly string[], direction: Direction, load: ArrivalLoader, refreshIntervalMs = REFRESH_INTERVAL_MS) {
  return useQuery({
    queryKey: ["arrivals", providerId, stationId, routeIds, direction],
    queryFn: async ({ signal, client, queryKey }) => {
      const snapshot = await load(stationId, routeIds, direction, signal);
      return lockDwellTimes(client.getQueryData<ArrivalSnapshot>(queryKey), snapshot);
    },
    refetchInterval: refreshIntervalMs,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: "always",
    staleTime: 0,
    retry: 2,
  });
}

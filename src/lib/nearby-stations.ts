import type { Station } from "../types";

export const DEFAULT_NEARBY_STATION_LIMIT = 6;
export const NEARBY_RADIUS_KM = 100;

export interface Coordinates {
  latitude: number;
  longitude: number;
}

export interface NearbyStation {
  station: Station;
  distanceMeters: number;
}

export interface NearbyGroup {
  name: string;
  entries: NearbyStation[];
}

export function hasCoordinates(point: Pick<Station, "latitude" | "longitude">): point is Coordinates {
  return point.latitude !== null && Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90
    && point.longitude !== null && Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180;
}

// Great-circle distance, using the station coordinates rather than a walking route.
function distanceMeters(a: Coordinates, b: Coordinates) {
  const rad = Math.PI / 180;
  const h = Math.sin((b.latitude - a.latitude) * rad / 2) ** 2
    + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin((b.longitude - a.longitude) * rad / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function nearbyStations(stations: readonly Station[], position: Coordinates, limit = DEFAULT_NEARBY_STATION_LIMIT): NearbyGroup[] {
  if (!hasCoordinates(position)) return [];
  const ranked: NearbyStation[] = [];
  for (const station of stations) {
    if (!hasCoordinates(station) || !station.routes[0]?.directions.length) continue;
    const distance = distanceMeters(position, station);
    if (distance <= NEARBY_RADIUS_KM * 1000) ranked.push({ station, distanceMeters: distance });
  }
  ranked.sort((a, b) => a.distanceMeters - b.distanceMeters);

  // Continue after the limit so even nonadjacent records for a chosen name remain selectable.
  const groups = new Map<string, NearbyGroup>();
  for (const entry of ranked) {
    const { name } = entry.station;
    const group = groups.get(name);
    if (group) group.entries.push(entry);
    else if (groups.size < limit) groups.set(name, { name, entries: [entry] });
  }
  return [...groups.values()];
}

export function formatDistance(meters: number) {
  return Math.round(meters) < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`;
}

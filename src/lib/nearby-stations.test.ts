import { describe, expect, it } from "vitest";
import type { Station } from "../types";
import { formatDistance, nearbyStations } from "./nearby-stations";

function station(id: string, name: string, latitude: number | null, longitude: number | null): Station {
  return { id, name, latitude, longitude, routes: [{ routeId: id, directions: ["N"] }] };
}

const origin = { latitude: 0, longitude: 0 };

describe("nearby stations", () => {
  it("counts each exact name once and keeps all of its entries in distance order, even beyond the cutoff", () => {
    const stations = [
      station("725", "Times Sq-42 St", 0, 0.02),
      station("A", "42 St", 0.001, 0),
      station("B", "42 st", 0.002, 0),
      station("127", "Times Sq-42 St", 0, 0.0001),
      station("C", "Other", 0.003, 0),
    ];
    const groups = nearbyStations(stations, origin, 3);
    expect(groups.map((group) => group.name)).toEqual(["Times Sq-42 St", "42 St", "42 st"]);
    expect(groups[0]?.entries.map((item) => item.station.id)).toEqual(["127", "725"]);
    expect(groups[0]?.entries[0]?.distanceMeters).toBeCloseTo(11.12, 2);
    expect(stations[0]?.id).toBe("725");
  });

  it("returns six names by default and preserves catalog order for distance ties", () => {
    const stations = Array.from({ length: 8 }, (_, i) => station(String(i), "Stop " + i, 0, 0));
    expect(nearbyStations(stations, origin).map((group) => group.name))
      .toEqual(stations.slice(0, 6).map((item) => item.name));
  });

  it("includes 100 km and excludes more distant entries before grouping, even for a matching name", () => {
    const edge = 100_000 / 6_371_000 * 180 / Math.PI;
    const groups = nearbyStations([
      station("out", "Terminal", edge + 0.000001, 0),
      station("edge", "Terminal", edge, 0),
      station("other", "Another", 1, 0),
    ], origin);
    expect(groups.flatMap((group) => group.entries.map(({ station }) => station.id))).toEqual(["edge"]);
    expect(nearbyStations([station("A", "Far", 10, 10)], origin)).toEqual([]);
  });

  it("measures across the antimeridian and compares distances before rounding for display", () => {
    const groups = nearbyStations([
      station("1", "West", 0, 179.9969995),
      station("2", "East", 0, -179.999),
    ], { latitude: 0, longitude: 179.999 });
    expect(groups.map((group) => group.name)).toEqual(["East", "West"]);
    expect(groups.map((group) => formatDistance(group.entries[0]!.distanceMeters))).toEqual(["222 m", "222 m"]);
    expect(groups[0]?.entries[0]?.distanceMeters).toBeCloseTo(222.39, 2);
  });

  it("accounts for longitude at higher latitudes and ignores unusable records", () => {
    const groups = nearbyStations([
      station("1", "North", 60.001, 0),
      station("2", "East", 60, 0.0015),
      station("3", "No location", null, null),
      station("4", "Off map", 91, 181),
      station("5", "Invalid", NaN, 0),
      { ...station("6", "No lines", 60, 0), routes: [] },
    ], { latitude: 60, longitude: 0 });
    expect(groups.map((group) => group.name)).toEqual(["East", "North"]);
    expect(nearbyStations([station("7", "A", 0, 0)], { latitude: 0, longitude: Infinity })).toEqual([]);
    expect(formatDistance(83.4)).toBe("83 m");
    expect(formatDistance(1250)).toBe("1.3 km");
  });
});

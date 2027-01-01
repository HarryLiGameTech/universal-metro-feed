import { describe, expect, it } from "vitest";
import registryFixture from "../../public/providers/index.json";
import manifestFixture from "../../public/providers/mta-subway.json";
import mbtaManifestFixture from "../../public/providers/mbta-subway.json";
import pathManifestFixture from "../../public/providers/path-rail.json";
import pathCatalogFixture from "../../public/providers/path-rail/catalog.json";
import nbrtManifestFixture from "../../public/providers/nbrt-subway.json";
import toeiManifestFixture from "../../public/providers/toei-subway.json";
import { hasCoordinates, nearbyStations } from "../lib/nearby-stations";
import { parseProviderCatalog, parseProviderManifest, parseProviderRegistry } from "./registry";
import { runtimeForProvider } from "./runtime";

describe("provider configuration", () => {
  it("allows an optional positive integer limit on nearby station names", () => {
    expect(parseProviderManifest(manifestFixture, "mta-subway").nearbyStationLimit).toBe(6);
    expect(parseProviderManifest(mbtaManifestFixture, "mbta-subway").nearbyStationLimit).toBeUndefined();
    for (const nearbyStationLimit of [0, -2, 1.5, "3", null, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => parseProviderManifest({ ...manifestFixture, nearbyStationLimit }, "mta-subway")).toThrow();
    }
  });

  it("passes origin cutoffs to any adapter and rejects invalid seconds", async () => {
    const originDeparture = { departingSeconds: 25, byRoute: { X: 35 } };
    const manifest = parseProviderManifest({ ...pathManifestFixture, originDeparture }, "path-rail");
    expect((await runtimeForProvider(manifest)).originDeparture).toEqual(originDeparture);
    for (const invalid of [{ departingSeconds: -1 }, { byRoute: { X: 1.5 } }, { byRoute: "15" }]) {
      expect(() => parseProviderManifest({ ...manifest, originDeparture: invalid }, "path-rail")).toThrow();
    }
  });
  it("registers Ningbo as a partial HTTP schedule with no predictions or line topology", () => {
    expect(parseProviderRegistry(registryFixture).providers.find((provider) => provider.id === "nbrt-subway")?.cities)
      .toMatchObject([{ id: "cn-zj-ningbo" }]);
    expect(parseProviderManifest(nbrtManifestFixture, "nbrt-subway")).toMatchObject({
      topology: { kind: "station-directory" },
      schedule: { kind: "proprietary-http", coverage: "partial" },
      predictions: { kind: "none" },
    });
  });

  it("rejects incomplete proprietary HTTP schedule configuration", () => {
    expect(() => parseProviderManifest({ ...nbrtManifestFixture, schedule: { kind: "proprietary-http" } }, "nbrt-subway"))
      .toThrow("Invalid provider manifest");
  });

  it("validates HTTP predictions independently and rejects the old provider-specific kind", () => {
    for (const predictions of [
      { kind: "proprietary-http", adapter: "mbta-v3" },
      { kind: "proprietary-http", adapter: "mbta-v3", urlTemplate: "http://api.example/predictions" },
      { kind: "mbta-v3", adapter: "mbta-v3" },
    ]) {
      expect(() => parseProviderManifest({ ...mbtaManifestFixture, predictions }, "mbta-subway")).toThrow("Invalid provider manifest");
    }
    expect(() => parseProviderManifest({ ...mbtaManifestFixture, schedule: { kind: "mbta-v3" } }, "mbta-subway"))
      .toThrow("Invalid provider manifest");
  });
  it("loads the MTA provider and keeps city as searchable metadata", () => {
    const registry = parseProviderRegistry(registryFixture);
    expect(registry.providers[0]).toMatchObject({
      id: "mta-subway",
      cities: [{ id: "us-ny-new-york" }],
    });
    const topology = parseProviderManifest(manifestFixture, "mta-subway").topology;
    expect(topology.kind === "none" ? null : topology.catalogUrl)
      .toBe("/providers/mta-subway/catalog.json");
  });

  it("routes MTA's static timetable through Clockface configuration", async () => {
    const manifest = parseProviderManifest(manifestFixture, "mta-subway");
    expect(manifest.schedule).toEqual({ kind: "clockface", baseUrl: "", runId: "" });
    const runtime = await runtimeForProvider(manifest);
    await expect(runtime.loadTimetable!("127", ["1"], "N", "weekday"))
      .rejects.toThrow("Clockface has not been configured");
    expect(() => parseProviderManifest({
      ...manifestFixture,
      schedule: { kind: "clockface", baseUrl: "http://example.com", runId: "invalid" },
    }, "mta-subway")).toThrow("Invalid provider manifest");
  });

  it("registers Boston independently and preserves its GTFS topology with an API fallback", () => {
    const registry = parseProviderRegistry(registryFixture);
    expect(registry.providers.find((provider) => provider.id === "mbta-subway")?.cities)
      .toMatchObject([{ id: "us-ma-boston" }]);
    const manifest = parseProviderManifest(mbtaManifestFixture, "mbta-subway");
    expect(manifest.topology.kind).toBe("gtfs-static");
    expect(manifest.schedule).toMatchObject({ kind: "proprietary-http", adapter: "mbta-v3", coverage: "full-day" });
    expect(manifest.predictions.kind).toBe("proprietary-http");
    expect(manifest.predictions.kind === "proprietary-http" ? manifest.predictions.adapter : null).toBe("mbta-v3");
  });

  it("registers PATH with the official feed and a direction-only station directory", () => {
    const registry = parseProviderRegistry(registryFixture);
    expect(registry.providers.find((provider) => provider.id === "path-rail")?.manifest)
      .toBe("/providers/path-rail.json");
    const manifest = parseProviderManifest(pathManifestFixture, "path-rail");
    expect(manifest).toMatchObject({
      topology: { kind: "station-directory" },
      schedule: { kind: "clockface", baseUrl: "", runId: "" },
      predictions: {
        kind: "proprietary-http",
        adapter: "path-ridepath",
        urlTemplate: "https://www.panynj.gov/bin/portauthority/ridepath.json",
      },
    });
    const catalog = parseProviderCatalog(pathCatalogFixture, "path-rail");
    expect(catalog.stations).toHaveLength(13);
    expect(catalog.stations.every(hasCoordinates)).toBe(true);
    expect(nearbyStations(catalog.stations, { latitude: 40.713, longitude: -74.012 })[0]?.name).toBe("World Trade Center");
    expect(catalog.stations.find((station) => station.id === "JSQ")?.routes[0]?.directions)
      .toEqual(["ToNJ", "ToNY"]);
  });

  it("accepts a fixed HTTPS PATH proxy URL and rejects credentials and insecure URLs", () => {
    const predictions = pathManifestFixture.predictions;
    expect(parseProviderManifest({
      ...pathManifestFixture,
      predictions: { ...predictions, accessUrl: "https://transit.example.org/path-feed" },
    }, "path-rail").predictions).toMatchObject({ accessUrl: "https://transit.example.org/path-feed" });
    for (const accessUrl of ["http://transit.example.org/path-feed", "https://user:secret@transit.example.org/path-feed", "https://transit.example.org/path-feed?token=secret"]) {
      expect(() => parseProviderManifest({
        ...pathManifestFixture,
        predictions: { ...predictions, accessUrl },
      }, "path-rail")).toThrow("Invalid provider manifest");
    }
  });

  it("pairs Toei's dynamic feeds with local references without enabling static schedules", () => {
    expect(parseProviderRegistry(registryFixture).providers.find((provider) => provider.id === "toei-subway"))
      .toMatchObject({
        names: { en: "Toei Subway · 都営地下鉄" },
        cities: [{ id: "jp-13-tokyo" }],
        manifest: "/providers/toei-subway.json",
      });
    const manifest = parseProviderManifest(toeiManifestFixture, "toei-subway");
    expect(manifest).toMatchObject({
      topology: {
        kind: "gtfs-static",
        catalogUrl: "/providers/toei-subway/catalog.json",
        tripMapUrl: "/providers/toei-subway/trip-map.json",
      },
      schedule: { kind: "none" },
      predictions: {
        kind: "gtfs-realtime",
        adapter: "toei",
        urlTemplate: "https://api-public.odpt.org/api/v4/gtfs/realtime/toei_odpt_train_trip_update",
      },
      observations: {
        kind: "gtfs-realtime",
        urlTemplate: "https://api-public.odpt.org/api/v4/gtfs/realtime/toei_odpt_train_vehicle",
      },
      alerts: {
        kind: "gtfs-realtime",
        urlTemplate: "https://api-public.odpt.org/api/v4/gtfs/realtime/toei_odpt_train_alert",
      },
    });
  });

  it("rejects insecure generic GTFS-Realtime endpoints", () => {
    expect(() => parseProviderManifest({
      ...toeiManifestFixture,
      predictions: { kind: "gtfs-realtime", urlTemplate: "http://example.test/trip-updates" },
    }, "toei-subway")).toThrow("Invalid provider manifest");
  });

  it("accepts one provider associated with multiple cities", () => {
    const registry = parseProviderRegistry({
      schemaVersion: 1,
      providers: [{
        id: "cross-city-line",
        names: { en: "Cross-city line" },
        manifest: "/providers/cross-city-line.json",
        cities: [
          { id: "city-a", names: { en: "City A" } },
          { id: "city-b", names: { en: "City B" } },
        ],
      }],
    });
    expect(registry.providers).toHaveLength(1);
    expect(registry.providers[0]?.cities).toHaveLength(2);
  });

  it("rejects duplicate provider IDs and mismatched manifests", () => {
    expect(() => parseProviderRegistry({
      schemaVersion: 1,
      providers: [registryFixture.providers[0], registryFixture.providers[0]],
    })).toThrow("Duplicate provider ID");
    expect(() => parseProviderManifest(manifestFixture, "mta-lirr")).toThrow("Invalid provider manifest");
  });

  it("rejects catalogs that do not match the selected provider", () => {
    expect(() => parseProviderCatalog({
      providerId: "mta-lirr",
      timezone: "America/New_York",
      routes: {},
      stations: [],
    }, "mta-subway")).toThrow("Invalid provider catalog");
  });
});

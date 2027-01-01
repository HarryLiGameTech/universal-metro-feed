import { describe, expect, it } from "vitest";
import type { Route, Station } from "../types";
import { searchStations } from "./station-search";

const stations: Station[] = [
  { id: "1", name: "Times Sq–42 St", latitude: null, longitude: null, routes: [{ routeId: "N", directions: ["N"] }] },
  { id: "2", name: "Châtelet", latitude: null, longitude: null, routes: [{ routeId: "R", directions: ["S"] }] },
  { id: "3", name: "新宿", latitude: null, longitude: null, routes: [{ routeId: "E", directions: ["1"] }] },
];
const routes: Record<string, Route> = {
  N: { id: "N", name: "Broadway Express", color: "", textColor: "" },
};

function station(id: string, name: string, routeId?: string): Station {
  return { id, name, latitude: null, longitude: null, routes: routeId ? [{ routeId, directions: ["N"] }] : [] };
}

describe("station search", () => {
  it("keeps 7 Av first while typing, preserving the order of same-name stations", () => {
    const catalog = [
      station("119", "103 St", "1"),
      station("725", "Times Sq–42 St", "7"),
      station("G09", "67 Av"),
      station("R14", "57 St-7 Av"),
      station("R43", "77 St"),
      station("D25", "7 Av"),
      station("D14", "7 Av"),
    ];
    const lines = {
      "1": { id: "1", name: "Broadway - 7 Avenue Local", color: "", textColor: "" },
      "7": { id: "7", name: "Flushing Local", color: "", textColor: "" },
    };
    const ids = (query: string) => searchStations(catalog, lines, query).map((item) => item.id);

    expect(ids("7")).toEqual(["D25", "D14", "R43", "R14", "G09", "119", "725"]);
    expect(ids("7 ")).toEqual(ids("7"));
    expect(ids("7 A")).toEqual(["D25", "D14", "R14", "G09", "119", "725"]);
    expect(ids("7 Av")).toEqual(["D25", "D14", "R14", "G09", "119"]);
    expect(ids("7a")).toEqual(["D25", "D14", "R14", "G09", "119"]);
    expect(ids("7av")).toEqual(ids("7 Av"));
    expect(ids(" ７-av ")).toEqual(ids("7 Av"));
    expect(ids("times flushing")).toEqual(["725"]);
    expect(ids("")).toEqual(["119", "725", "G09", "R14", "R43", "D25", "D14"]);
  });

  it("matches joined words across spaces and punctuation, including partially typed and separate terms", () => {
    const catalog = [
      station("A", "72 St"),
      station("B", "Times Sq–42 St"),
      station("C", "34 St-Penn Station"),
      station("D", "Kendall/MIT"),
      station("E", "东门口（天一广场）"),
    ];
    const ids = (query: string) => searchStations(catalog, routes, query).map((item) => item.id);

    expect(ids("７２st")).toEqual(["A"]);
    expect(ids("TimesSq42s")).toEqual(["B"]);
    expect(ids("times 42st")).toEqual(["B"]);
    expect(ids("34st penn")).toEqual(["C"]);
    expect(ids("kendallmit")).toEqual(["D"]);
    expect(ids("东门口天一")).toEqual(["E"]);
  });

  it("does not create a substring from the end of a station name and the start of its alias", () => {
    const catalog = [
      station("74", "清水浦（东方理工）", "2"),
      station("17", "东门口（天一广场）", "1"),
      station("158", "镇海大道（慈海）", "5"),
      station("187", "云飞路（康桥南）", "7"),
    ];
    for (const query of ["浦东", "水浦东方", "浦东 2", "口天", "道慈", "路康"]) {
      expect(searchStations(catalog, {}, query), query).toEqual([]);
    }
    for (const query of ["水浦", "东方理工", "方理", "清水浦东", "清水浦东方理工", "清水浦(东方理工)", "清水浦东方 2"]) {
      expect(searchStations(catalog, {}, query), query).toEqual([catalog[0]]);
    }
  });

  it("keeps joined searches starting at a word boundary with a parenthesized line name", () => {
    const catalog = [station("A", "Belmont (Red/Brown/Purple)"), station("B", "Oak Park (Blue)", "X")];
    expect(searchStations(catalog, {}, "montr")).toEqual([]);
    expect(searchStations(catalog, {}, "belmontred")).toEqual([catalog[0]]);
    expect(searchStations(catalog, {}, "redbrown")).toEqual([catalog[0]]);
    expect(searchStations(catalog, {}, "parkblue")).toEqual([catalog[1]]);
    expect(searchStations(catalog, {}, "parkblue X")).toEqual([catalog[1]]);
  });

  it("joins words within each search field without merging unrelated names, IDs or lines", () => {
    expect(searchStations(stations, routes, "broadwayexpress")).toEqual([stations[0]]);
    expect(searchStations(stations, routes, "timessq broadway")).toEqual([stations[0]]);
    expect(searchStations(stations, routes, "42st1")).toEqual([]);
    expect(searchStations(stations, routes, "1n")).toEqual([]);
    expect(searchStations(stations, routes, "nbroadway")).toEqual([]);
  });

  it("prioritizes the full station name when narrowing by line", () => {
    const catalog = [
      station("G09", "67 Av", "F"),
      station("G08", "Forest Hills-71 Av", "F"),
      station("F24", "7 Av", "F"),
      station("D25", "7 Av", "Q"),
    ];
    for (const query of ["7av f", "7 av f", "f 7av"]) {
      const results = searchStations(catalog, {}, query);
      expect(results[0]?.id).toBe("F24");
      expect(results.map((item) => item.id)).not.toContain("D25");
    }
    const lines = { F: { id: "F", name: "Queens Blvd Express", color: "", textColor: "" } };
    expect(searchStations(catalog, lines, "7av q")[0]?.id).toBe("D25");
  });

  it("ranks exact names and prefixes ahead of later words and route names", () => {
    const catalog = [
      station("line", "Times Sq", "N"),
      station("word", "74 St–Broadway"),
      station("prefix", "Broadway Junction"),
      station("exact", "Broadway"),
    ];
    expect(searchStations(catalog, routes, "BROADWAY").map((item) => item.id))
      .toEqual(["exact", "prefix", "word", "line"]);
  });

  it("prefers a non-Latin station name to the same text in a line name or another station", () => {
    const catalog = [station("1", "九段下", "S"), station("2", "東新宿"), station("3", "新宿西口"), station("4", "新宿")];
    const lines = { S: { id: "S", name: "新宿線", color: "", textColor: "" } };
    expect(searchStations(catalog, lines, "新宿").map((item) => item.id)).toEqual(["4", "3", "2", "1"]);
  });

  it("filters immediately for partial names, ignoring case, spaces, accents and punctuation", () => {
    expect(searchStations(stations, routes, "  tIMes   42 ")).toEqual([stations[0]]);
    expect(searchStations(stations, routes, "sq-42")).toEqual([stations[0]]);
    expect(searchStations(stations, routes, "chate")).toEqual([stations[1]]);
  });
  it("matches route names, station IDs and non-Latin names", () => {
    expect(searchStations(stations, routes, "broadway")).toEqual([stations[0]]);
    expect(searchStations(stations, routes, "3")).toEqual([stations[2]]);
    expect(searchStations(stations, routes, "新")).toEqual([stations[2]]);
  });
  it("shows all stations after clearing search and no results for unmatched text", () => {
    expect(searchStations(stations, routes, "  ")).toEqual(stations);
    expect(searchStations(stations, routes, "missing")).toEqual([]);
  });
});

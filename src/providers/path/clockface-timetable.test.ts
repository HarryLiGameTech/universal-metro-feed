import { afterEach, describe, expect, it, vi } from "vitest";
import calendar from "../../../public/providers/path-rail/calendar.json";
import { pathClockfaceTimetableLoader } from "./clockface-timetable";

const baseUrl = "https://clockface.example.test";
const runId = "11111111-1111-4111-8111-111111111111";
const versionId = "22222222-2222-4222-8222-222222222222";
const service = "26D-AllLines-Weekday-16";
const time = (hour: number, minute: number, second: number) =>
  ({ type: "TimeSpecSecond", hour, minute, second });
const run = (routeId: string, directionId: string, minute: number, second: number) => ({
  routeId, directionId, filterTags: [service], departureTime: time(8, minute, second),
});

function metadata(url: string, contentHash = calendar.sourceContentHash, runVersion = versionId) {
  if (url === `${baseUrl}/v1/providers/path`) return Response.json({
    providerId: "path", sources: [{ sourceId: "path-static-gtfs" }],
  });
  if (url === `${baseUrl}/v1/runs/${runId}`) return Response.json({
    sourceParseRunId: runId, sourceContentVersionId: runVersion, status: "succeeded",
  });
  if (url === `${baseUrl}/v1/sources/path-static-gtfs/versions?limit=500`) return Response.json([{
    sourceContentVersionId: versionId, contentHash,
  }]);
  return null;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Clockface PATH timetable", () => {
  it("combines numeric stops, selects the outward direction, and marks seconds at or after 30 with +", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-02T12:00:00Z"));
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const information = metadata(url);
      if (information) return information;
      if (url === "/providers/path-rail/calendar.json") return Response.json(calendar);
      if (url.endsWith("/stations/781722/timetable")) return Response.json([{ stop_id: "781722", trainRuns: [
        run("RED", "0", 1, 30), run("RED", "1", 5, 40),
      ] }]);
      if (url.endsWith("/stations/781723/timetable")) return Response.json([{ stop_id: "781723", trainRuns: [
        run("YEL", "0", 2, 31), run("ATW", "0", 3, 29),
      ] }]);
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await pathClockfaceTimetableLoader({ baseUrl, runId })("JSQ", ["PATH"], "ToNY", "weekday");
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      `${baseUrl}/v1/runs/${runId}/stations/781722/timetable`,
      `${baseUrl}/v1/runs/${runId}/stations/781723/timetable`,
      "/providers/path-rail/calendar.json",
      `${baseUrl}/v1/providers/path`,
      `${baseUrl}/v1/runs/${runId}`,
      `${baseUrl}/v1/sources/path-static-gtfs/versions?limit=500`,
    ]);
    expect(result).toMatchObject({
      dateKey: "20261202", dayType: "weekday", availableDays: ["weekday"], scheduledTrainCount: 3,
      hours: [{ hour: 8, events: [
        { exactTime: "08:01:30", hasHalfMinute: true, routeId: "RED" },
        { exactTime: "08:02:31", hasHalfMinute: true, routeId: "YEL" },
        { exactTime: "08:03:29", hasHalfMinute: false, routeId: "ATW" },
      ] }],
    });
  });

  it("omits trains terminating at Hoboken from its ToNJ departure timetable", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-02T12:00:00Z"));
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) =>
      metadata(String(input)) ?? (String(input) === "/providers/path-rail/calendar.json" ? Response.json(calendar) :
        Response.json([{ stop_id: "781744", trainRuns: [
          run("ATW", "1", 10, 42), run("GRE", "1", 11, 42), run("GRE", "0", 12, 42),
        ] }]))));

    const result = await pathClockfaceTimetableLoader({ baseUrl, runId })("HOB", ["PATH"], "ToNJ", "weekday");
    expect(result.scheduledTrainCount).toBe(1);
    expect(result.hours[0]?.events[0]).toMatchObject({ exactTime: "08:10:42", routeId: "ATW", hasHalfMinute: true });
  });

  it.each([
    ["2026-11-26", "26D-AllLines-Weekday-11"],
    ["2026-12-25", "26D-AllLines-Weekday-09"],
    ["2027-01-01", "26D-AllLines-Friday-01"],
  ])("uses the published holiday service on %s", async (date, holidayService) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`${date}T12:00:00Z`));
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) =>
      metadata(String(input)) ?? (String(input) === "/providers/path-rail/calendar.json" ? Response.json(calendar) :
        Response.json([{ stop_id: "781718", trainRuns: [
          run("RED", "0", 1, 30),
          { ...run("RED", "0", 5, 42), filterTags: [holidayService] },
        ] }]))));

    const result = await pathClockfaceTimetableLoader({ baseUrl, runId })("NWK", ["PATH"], "ToNY", "weekday");
    expect(result).toMatchObject({ dateKey: date.replaceAll("-", ""), scheduledTrainCount: 1 });
    expect(result.hours[0]?.events[0]?.exactTime).toBe("08:05:42");
  });

  it("rejects a different GTFS snapshot even when the calendar's service IDs could match", async () => {
    await expect(pathClockfaceTimetableLoader({ baseUrl: "", runId: "" })("JSQ", ["PATH"], "ToNY", "weekday"))
      .rejects.toThrow("has not been configured");
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) =>
      metadata(String(input), "0".repeat(64)) ?? (String(input) === "/providers/path-rail/calendar.json" ? Response.json(calendar) :
        Response.json([{ stop_id: "781718", trainRuns: [] }]))));
    await expect(pathClockfaceTimetableLoader({ baseUrl, runId })("NWK", ["PATH"], "ToNY", "weekday"))
      .rejects.toThrow("does not match");
  });

  it("rejects a run outside the PATH provider's source versions", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) =>
      metadata(String(input), calendar.sourceContentHash, "another-provider-version") ??
      (String(input) === "/providers/path-rail/calendar.json" ? Response.json(calendar) :
        Response.json([{ stop_id: "781718", trainRuns: [] }]))));
    await expect(pathClockfaceTimetableLoader({ baseUrl, runId })("NWK", ["PATH"], "ToNY", "weekday"))
      .rejects.toThrow("does not match");
  });
});

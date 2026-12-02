function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function json(url: string, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Clockface could not load ${url} (${response.status}).`);
  return response.json() as Promise<unknown>;
}

/** Bind a successful parse run to its provider and the calendar's exact GTFS snapshot. */
export async function validateClockfaceRun(baseUrl: string, runId: string, providerId: string, contentHash: string, signal?: AbortSignal) {
  const [provider, run] = await Promise.all([
    json(`${baseUrl}/v1/providers/${encodeURIComponent(providerId)}`, signal),
    json(`${baseUrl}/v1/runs/${encodeURIComponent(runId)}`, signal),
  ]);
  if (!record(provider) || provider.providerId !== providerId || !Array.isArray(provider.sources) ||
      !record(run) || run.sourceParseRunId !== runId || run.status !== "succeeded") {
    throw new Error(`Clockface ${providerId} provider or parse run does not match this timetable.`);
  }
  const sourceIds = provider.sources.filter(record).map((source) => source.sourceId).filter((id): id is string => typeof id === "string");
  const versionGroups = await Promise.all(sourceIds.map((sourceId) =>
    json(`${baseUrl}/v1/sources/${encodeURIComponent(sourceId)}/versions?limit=500`, signal)));
  if (!versionGroups.some((versions) => Array.isArray(versions) && versions.some((version) =>
    record(version) && version.sourceContentVersionId === run.sourceContentVersionId &&
    version.contentHash === contentHash))) {
    throw new Error(`Clockface ${providerId} run does not match the published GTFS calendar.`);
  }
}

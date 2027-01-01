import type { Route, Station } from "../types";

function normalize(value: string): string {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function searchableName(value: string) {
  // Ignore separators while matching, but keep word breaks to rank "57 St-7 Av" ahead of "67 Av" for "7av".
  const wordBreaks: number[] = [];
  let name = "";
  for (const word of normalize(value).split(" ")) {
    if (name) wordBreaks.push(name.length);
    name += word;
  }
  return { name, wordBreaks };
}

function searchableMetadata(station: Station, routes: Record<string, Route>) {
  // Keep fields separate so a station ID cannot run into a line number.
  const fields = [station.id, ...station.routes.flatMap(({ routeId }) =>
    [routeId, routes[routeId]?.label ?? "", routes[routeId]?.name ?? ""])];
  return fields.map((field) => normalize(field).replaceAll(" ", ""));
}

export function searchStations(stations: readonly Station[], routes: Record<string, Route>, query: string): readonly Station[] {
  const terms = normalize(query).split(" ");
  const phrase = terms.join("");
  if (!phrase) return stations;

  // Keep catalog order within each group, including stations with identical names.
  const exact: Station[] = [];
  const wholeWordPrefixes: Station[] = [];
  const prefixes: Station[] = [];
  const wordStarts: Station[] = [];
  const exactNamesWithMetadata: Station[] = [];
  const otherNames: Station[] = [];
  const metadataMatches: Station[] = [];

  for (const station of stations) {
    const { name, wordBreaks } = searchableName(station.name);
    if (name === phrase) exact.push(station);
    else if (name.startsWith(phrase)) {
      if (wordBreaks.includes(phrase.length)) wholeWordPrefixes.push(station);
      else prefixes.push(station);
    } else if (wordBreaks.some((offset) => name.startsWith(phrase, offset))) {
      wordStarts.push(station);
    } else {
      const extraTerms = terms.filter((term) => !name.includes(term));
      if (extraTerms.length === 0) {
        otherNames.push(station);
        continue;
      }

      const metadata = searchableMetadata(station, routes);
      if (!extraTerms.every((term) => metadata.some((field) => field.includes(term)))) continue;

      // Prefer "7av Q" on the Q line over a partial match in "Queens Blvd Express".
      const nameTerms = terms.filter((term) => name.includes(term));
      if (nameTerms.join("") === name && extraTerms.every((term) => metadata.includes(term))) {
        exactNamesWithMetadata.push(station);
      } else {
        metadataMatches.push(station);
      }
    }
  }
  return [
    ...exact, ...wholeWordPrefixes, ...prefixes, ...wordStarts,
    ...exactNamesWithMetadata, ...otherNames, ...metadataMatches,
  ];
}

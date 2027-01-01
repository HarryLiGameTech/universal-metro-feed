import type { Route, Station } from "../types";

function normalize(value: string): string {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function searchableName(value: string) {
  // Ignore separators while matching, but keep word breaks to rank "57 St-7 Av" ahead of "67 Av" for "7av".
  const wordBreaks: number[] = [];
  const sections: string[] = [];
  let name = "";
  for (const part of value.split(/[()（）]/u)) {
    const section = normalize(part);
    if (!section) continue;
    const start = name.length;
    for (const word of section.split(" ")) {
      wordBreaks.push(name.length);
      name += word;
    }
    sections.push(name.slice(start));
  }

  // Only a word prefix can cross parentheses, e.g. "清水浦东" in "清水浦（东方理工）".
  const startsAtWord = (term: string) => wordBreaks.some((offset) => name.startsWith(term, offset));
  const matchesTerm = (term: string) => sections.some((section) => section.includes(term))
    || (sections.length > 1 && startsAtWord(term));
  return { name, wordBreaks, startsAtWord, matchesTerm };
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
    const { name, wordBreaks, startsAtWord, matchesTerm } = searchableName(station.name);
    if (name === phrase) exact.push(station);
    else if (name.startsWith(phrase)) {
      if (wordBreaks.includes(phrase.length)) wholeWordPrefixes.push(station);
      else prefixes.push(station);
    } else if (startsAtWord(phrase)) {
      wordStarts.push(station);
    } else {
      const extraTerms = terms.filter((term) => !matchesTerm(term));
      if (extraTerms.length === 0) {
        otherNames.push(station);
        continue;
      }

      const metadata = searchableMetadata(station, routes);
      if (!extraTerms.every((term) => metadata.some((field) => field.includes(term)))) continue;

      // Prefer "7av Q" on the Q line over a partial match in "Queens Blvd Express".
      const nameTerms = terms.filter(matchesTerm);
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

import { useMemo, useRef, useState } from "react";
import { House, LoaderCircle, LocateFixed, Search, Star, X } from "lucide-react";
import { useCatalog } from "../providers/catalog-context";
import { useNearbyStations } from "../hooks/useNearbyStations";
import { useStationPreferences } from "../hooks/useStationPreferences";
import { formatDistance } from "../lib/nearby-stations";
import type { PlatformSelection } from "../lib/platform-selection";
import { resolveHomePreference } from "../lib/station-preferences";
import { searchStations } from "../lib/station-search";
import type { Station } from "../types";

export function StationPicker({ idPrefix, station, onStationChange, nearbyStationLimit }: {
  idPrefix: string;
  station: Station;
  onStationChange(stationId: string, selection?: PlatformSelection): void;
  nearbyStationLimit?: number;
}) {
  const { providerId, routes, stations } = useCatalog();
  const { favorites, toggleFavorite, homes, homePreferences, toggleHome, message } = useStationPreferences();
  const home = stations.find((item) => item.id === homes[providerId]);
  const [query, setQuery] = useState("");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const resultsList = useRef<HTMLUListElement>(null);
  const nearby = useNearbyStations(stations, nearbyStationLimit, (nearest) => {
    setQuery("");
    setFavoritesOnly(false);
    if (resultsList.current) resultsList.current.scrollTop = 0;
    if (nearest.id !== station.id) onStationChange(nearest.id);
  });
  const groups = nearby.state.status === "ready" ? nearby.state.groups : null;
  const locating = nearby.state.status === "locating";
  const favoriteIds = useMemo(() => new Set(favorites.filter((item) => item.providerId === providerId)
    .map((item) => item.stationId)), [favorites, providerId]);
  const favoriteCount = stations.filter((item) => favoriteIds.has(item.id)).length;
  const results = useMemo(() => searchStations(stations, routes, query)
    .filter((item) => !favoritesOnly || favoriteIds.has(item.id)), [stations, routes, query, favoritesOnly, favoriteIds]);

  function showStations(favorites: boolean) {
    nearby.clear();
    setFavoritesOnly(favorites);
    if (resultsList.current) resultsList.current.scrollTop = 0;
  }

  function goHome() {
    if (!home) return;
    showStations(false);
    setQuery("");
    onStationChange(home.id, resolveHomePreference(home, homePreferences[providerId]));
    // After clearing filters, reveal the entry without scrolling the entire page.
    requestAnimationFrame(() => {
      const list = resultsList.current;
      const selected = list?.querySelector('[aria-current="true"]');
      if (list && selected) {
        list.scrollTop += selected.getBoundingClientRect().top - list.getBoundingClientRect().top;
      }
    });
  }

  function lineLabels(item: Station) {
    return item.routes.map(({ routeId }) => routes[routeId]?.label ?? routeId).join(" · ");
  }

  function preferenceButtons(item: Station) {
    const isHome = home?.id === item.id;
    const saved = favoriteIds.has(item.id);
    return <>
      <button
        type="button"
        className="station-home"
        aria-label={`${isHome ? "Unset" : "Set"} ${item.name} (${lineLabels(item)}) as Home`}
        aria-pressed={isHome}
        title={isHome ? "Remove Home station" : "Set as Home station"}
        onClick={() => toggleHome({ providerId, stationId: item.id })}
      ><House aria-hidden="true" size={18} fill={isHome ? "currentColor" : "none"} /></button>
      <button
        type="button"
        className={saved ? "station-favorite is-favorite" : "station-favorite"}
        aria-label={`${saved ? "Remove" : "Add"} ${item.name} ${saved ? "from" : "to"} favorites`}
        aria-pressed={saved}
        title={saved ? "Remove favorite" : "Save favorite"}
        onClick={() => toggleFavorite({ providerId, stationId: item.id })}
      ><Star aria-hidden="true" size={18} fill={saved ? "currentColor" : "none"} /></button>
    </>;
  }

  function stationChoice(item: Station, distance?: number, showName = true) {
    return <div className={item.id === station.id ? "station-result is-selected" : "station-result"} key={item.id}>
      <button
        type="button"
        className="station-result-choice"
        aria-current={item.id === station.id ? "true" : undefined}
        onClick={() => {
          if (!groups) nearby.clear();
          onStationChange(item.id);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const choices = Array.from(resultsList.current?.querySelectorAll<HTMLButtonElement>(".station-result-choice") ?? []);
            const next = choices.indexOf(event.currentTarget) + (event.key === "ArrowDown" ? 1 : -1);
            if (next < 0) searchInput.current?.focus();
            else choices[next]?.focus();
          } else if (event.key === "Escape") {
            searchInput.current?.focus();
          }
        }}
      >
        <span className={showName ? undefined : "sr-only"}>{item.name}</span>
        <small>{lineLabels(item)}</small>
        {distance !== undefined && <span className="station-distance">{formatDistance(distance)}</span>}
      </button>
      {preferenceButtons(item)}
    </div>;
  }

  return <div className="field-group station-picker">
    <div className="station-current">
      <div><span className="station-caption">Viewing station</span><strong>{station.name}</strong></div>
      {preferenceButtons(station)}
    </div>
    <div className="station-filters" aria-label="Filter stations">
      <button type="button" aria-pressed={!groups && !favoritesOnly} onClick={() => showStations(false)}>All stations</button>
      <button type="button" aria-pressed={favoritesOnly} onClick={() => showStations(true)}>
        <Star aria-hidden="true" size={13} />Favorites ({favoriteCount})
      </button>
      <button type="button" className="station-go-home" disabled={!home} onClick={goHome}
        title={home ? `Go to ${home.name} (${lineLabels(home)})` : "Use the house next to a station to set Home"}>
        <House aria-hidden="true" size={13} />Home
      </button>
    </div>
    <label className="sr-only" htmlFor={`${idPrefix}-station-search`}>Search stations</label>
    <div className="station-search-shell">
      <Search aria-hidden="true" size={17} />
      <input
        ref={searchInput}
        id={`${idPrefix}-station-search`}
        type="search"
        placeholder={groups ? "Near you" : "Search stations or lines"}
        autoComplete="off"
        value={query}
        aria-controls={`${idPrefix}-station-results`}
        onChange={(event) => {
          nearby.clear();
          setQuery(event.target.value);
          if (resultsList.current) resultsList.current.scrollTop = 0;
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            resultsList.current?.querySelector<HTMLButtonElement>(".station-result-choice")?.focus();
          }
          if (event.key === "Escape") {
            nearby.clear();
            setQuery("");
          }
        }}
      />
      {(query || groups) && <button type="button" aria-label={groups ? "Close nearby stations" : "Clear station search"} onClick={() => {
        nearby.clear();
        setQuery("");
        searchInput.current?.focus();
      }}><X aria-hidden="true" size={16} /></button>}
      {nearbyStationLimit !== undefined && <button type="button" className="station-locate"
        aria-label="Find nearest station" title="Use my location to find nearby stations"
        aria-controls={`${idPrefix}-station-results`} aria-pressed={!!groups} disabled={locating}
        onClick={nearby.locate}>
        {locating ? <LoaderCircle className="spin" aria-hidden="true" size={18} /> : <LocateFixed aria-hidden="true" size={18} />}
      </button>}
    </div>
    {nearby.state.status === "error" && <p className="station-location-error" role="alert">{nearby.state.message}</p>}
    <ul ref={resultsList} id={`${idPrefix}-station-results`} className="station-results" aria-label={groups ? "Nearby stations" : "Station search results"}>
      {groups ? groups.map((group) => <li key={group.name} className="nearby-group">
        {group.entries.map(({ station: item, distanceMeters }, index) => stationChoice(item, distanceMeters, index === 0))}
      </li>) : results.map((item) => <li key={item.id}>{stationChoice(item)}</li>)}
    </ul>
    <p className="station-results-status" role="status">
      {locating ? "Finding your nearest station…"
        : groups ? `${groups.length} nearby ${groups.length === 1 ? "station" : "stations"} · Straight-line distance`
        : results.length > 0 ? `${results.length} ${results.length === 1 ? "station" : "stations"}`
        : favoritesOnly && favoriteCount === 0 ? "No favorites yet. Use a star to save a station."
        : "No stations match your search."}
    </p>
    {message && <p className="station-preferences-message" role="status">{message}</p>}
  </div>;
}

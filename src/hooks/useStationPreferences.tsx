import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import {
  readFavorites, readHomePreferences, readHomeStations, readLastStation, sameStation,
  saveFavorites, saveHomePreferences, saveHomeStations, saveLastStation,
  type HomePreference, type HomePreferences, type HomeStations, type StationReference,
} from "../lib/station-preferences";

interface StationPreferences {
  lastStation: StationReference | null;
  favorites: readonly StationReference[];
  homes: Readonly<HomeStations>;
  homePreferences: Readonly<HomePreferences>;
  message: string;
  rememberStation(station: StationReference): void;
  toggleFavorite(station: StationReference): void;
  toggleHome(station: StationReference): void;
  setHomePreference(providerId: string, preference?: HomePreference): void;
}

const PreferencesContext = createContext<StationPreferences | null>(null);

export function StationPreferencesProvider({ children }: { children: ReactNode }) {
  const [lastStation, setLastStation] = useState(readLastStation);
  const [favorites, setFavorites] = useState(readFavorites);
  const [homes, setHomes] = useState(readHomeStations);
  const [homePreferences, setHomePreferences] = useState(readHomePreferences);
  const [message, setMessage] = useState("");

  const rememberStation = useCallback((station: StationReference) => {
    saveLastStation(station);
    setLastStation((current) => current && sameStation(current, station) ? current : station);
  }, []);

  function toggleFavorite(station: StationReference) {
    const next = favorites.some((item) => sameStation(item, station))
      ? favorites.filter((item) => !sameStation(item, station))
      : [...favorites, station];
    const result = saveFavorites(next);
    if (result === "full") {
      setMessage("Your saved favorites are full. Remove a favorite before adding another.");
      return;
    }
    setFavorites(next);
    setMessage(result === "unavailable"
      ? "Favorites work for this visit, but could not be saved on this device. Check your browser’s cookie settings."
      : "");
  }

  function setHomePreference(providerId: string, preference?: HomePreference) {
    if (preference && preference.stationId !== homes[providerId]) return;
    const next = { ...homePreferences };
    if (preference) next[providerId] = preference;
    else delete next[providerId];
    const result = saveHomePreferences(next);
    if (result === "full") {
      setMessage("Home preference storage is full. Remove a saved direction before adding another.");
      return;
    }
    setHomePreferences(next);
    setMessage(result === "unavailable"
      ? "Home direction changes only apply to this visit. Check your browser’s cookie settings to save them."
      : "");
  }

  function toggleHome({ providerId, stationId }: StationReference) {
    const next = { ...homes };
    if (homes[providerId] === stationId) delete next[providerId];
    else next[providerId] = stationId;
    const result = saveHomeStations(next);
    if (result === "full") {
      setMessage("Home station storage is full. Remove a Home station before adding another.");
      return;
    }
    setHomes(next);
    if (homePreferences[providerId]) setHomePreference(providerId);
    else setMessage("");
    if (result === "unavailable") {
      setMessage("Home changes only apply to this visit. Check your browser’s cookie settings to save them.");
    }
  }

  return <PreferencesContext.Provider value={{
    lastStation, favorites, homes, homePreferences, message, rememberStation, toggleFavorite, toggleHome, setHomePreference,
  }}>
    {children}
  </PreferencesContext.Provider>;
}

export function useStationPreferences() {
  const preferences = useContext(PreferencesContext);
  if (!preferences) throw new Error("Station preferences are not available.");
  return preferences;
}

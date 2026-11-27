import React, {useState, useEffect, useRef, useCallback} from 'react';
import {useMapsLibrary} from '@vis.gl/react-google-maps';
import {Search, MapPin, X, Loader2} from 'lucide-react';
import type {GeoPoint} from '../types.ts';

export interface SelectedPlaceResult {
  name: string;
  address: string;
  location: GeoPoint;
  viewport?: google.maps.LatLngBounds | null;
}

interface FallbackPlaceItem {
  name: string;
  address: string;
  lat: number;
  lng: number;
}

interface PlaceSearchBoxProps {
  placeholder?: string;
  useFallbackSearch?: boolean;
  onPlaceSelected: (place: SelectedPlaceResult) => void;
}

function checkAndDispatchQuotaError(err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  if (
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('QuotaExceeded') ||
    msg.includes('429') ||
    msg.includes('ApiNotActivated') ||
    msg.includes('RefererNotAllowed')
  ) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
}

export function PlaceSearchBox({
  placeholder = 'Cari lokasi atau alamat di peta...',
  useFallbackSearch = false,
  onPlaceSelected,
}: PlaceSearchBoxProps) {
  const placesLib = useMapsLibrary('places');
  const sessionTokenRef =
    useRef<google.maps.places.AutocompleteSessionToken | null>(null);

  const [inputValue, setInputValue] = useState('');
  const [suggestions, setSuggestions] = useState<
    google.maps.places.AutocompleteSuggestion[]
  >([]);
  const [fallbackItems, setFallbackItems] = useState<FallbackPlaceItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isOpen, setIsOpen] = useState(false);

  const fetchNominatimFallback = useCallback(async (query: string) => {
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&addressdetails=1&q=${encodeURIComponent(
        query
      )}`;
      const res = await fetch(url, {
        headers: {'Accept-Language': 'id,en'},
      });
      if (!res.ok) return [];
      const data = (await res.json()) as Array<{
        display_name: string;
        name?: string;
        lat: string;
        lon: string;
      }>;
      return data.map((item) => {
        const parts = item.display_name.split(',');
        return {
          name: item.name || parts[0]?.trim() || 'Lokasi',
          address: item.display_name,
          lat: parseFloat(item.lat),
          lng: parseFloat(item.lon),
        };
      });
    } catch {
      return [];
    }
  }, []);

  useEffect(() => {
    const trimmed = inputValue.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      setFallbackItems([]);
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    setIsLoading(true);

    const timer = setTimeout(async () => {
      if (useFallbackSearch || !placesLib) {
        const items = await fetchNominatimFallback(trimmed);
        if (cancelled) return;
        setFallbackItems(items);
        setSuggestions([]);
        setIsOpen(true);
        setIsLoading(false);
        return;
      }

      try {
        const {AutocompleteSessionToken, AutocompleteSuggestion} = placesLib;
        if (!sessionTokenRef.current) {
          sessionTokenRef.current = new AutocompleteSessionToken();
        }

        const res = await AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input: trimmed,
          sessionToken: sessionTokenRef.current!,
        });
        if (cancelled) return;
        setSuggestions(res?.suggestions ?? []);
        setFallbackItems([]);
        setIsOpen(true);
        setIsLoading(false);
      } catch (err: unknown) {
        if (cancelled) return;
        checkAndDispatchQuotaError(err);
        const items = await fetchNominatimFallback(trimmed);
        if (cancelled) return;
        setFallbackItems(items);
        setSuggestions([]);
        setIsOpen(true);
        setIsLoading(false);
      }
    }, 240);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [placesLib, inputValue, useFallbackSearch, fetchNominatimFallback]);

  const handleSelectSuggestion = useCallback(
    async (suggestion: google.maps.places.AutocompleteSuggestion) => {
      if (!placesLib || !suggestion.placePrediction) return;

      try {
        setIsLoading(true);
        const place = suggestion.placePrediction.toPlace();
        await place.fetchFields({
          fields: ['displayName', 'formattedAddress', 'location', 'viewport'],
        });

        const loc = place.location;
        if (loc) {
          const result: SelectedPlaceResult = {
            name:
              place.displayName ||
              suggestion.placePrediction.text?.text ||
              'Lokasi Terpilih',
            address:
              place.formattedAddress ||
              suggestion.placePrediction.text?.text ||
              '',
            location: {lat: loc.lat(), lng: loc.lng()},
            viewport: place.viewport ?? null,
          };
          onPlaceSelected(result);
        }

        sessionTokenRef.current = null;
        setSuggestions([]);
        setFallbackItems([]);
        setInputValue('');
        setIsOpen(false);
      } catch (err) {
        checkAndDispatchQuotaError(err);
      } finally {
        setIsLoading(false);
      }
    },
    [placesLib, onPlaceSelected]
  );

  const handleSelectFallbackItem = (item: FallbackPlaceItem) => {
    onPlaceSelected({
      name: item.name,
      address: item.address,
      location: {lat: item.lat, lng: item.lng},
      viewport: null,
    });
    setFallbackItems([]);
    setSuggestions([]);
    setInputValue('');
    setIsOpen(false);
  };

  return (
    <div className="relative w-full">
      <div className="relative flex items-center">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
        <input
          type="text"
          value={inputValue}
          onChange={(e) => {
            setInputValue(e.target.value);
            setIsOpen(true);
          }}
          onFocus={() => {
            if (suggestions.length > 0 || fallbackItems.length > 0) {
              setIsOpen(true);
            }
          }}
          placeholder={placeholder}
          className="w-full pl-9 pr-8 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500/40 focus:border-sky-500 transition-colors"
        />
        {isLoading ? (
          <Loader2 className="w-3.5 h-3.5 text-sky-500 animate-spin absolute right-2.5" />
        ) : (
          inputValue && (
            <button
              type="button"
              onClick={() => {
                setInputValue('');
                setSuggestions([]);
                setFallbackItems([]);
                setIsOpen(false);
              }}
              aria-label="Bersihkan pencarian"
              className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 absolute right-2"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )
        )}
      </div>

      {isOpen && (suggestions.length > 0 || fallbackItems.length > 0) && (
        <ul className="absolute left-0 right-0 top-full mt-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-xl z-50 max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
          {suggestions.map((suggestion, idx) => {
            const text = suggestion.placePrediction?.text?.text;
            if (!text) return null;
            return (
              <li key={`gmp-${idx}`}>
                <button
                  type="button"
                  onClick={() => void handleSelectSuggestion(suggestion)}
                  className="w-full text-left px-3 py-2.5 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/70 flex items-start gap-2.5 transition-colors"
                >
                  <MapPin className="w-3.5 h-3.5 text-sky-500 shrink-0 mt-0.5" />
                  <span className="text-slate-700 dark:text-slate-200 leading-snug">
                    {text}
                  </span>
                </button>
              </li>
            );
          })}

          {fallbackItems.map((item, idx) => (
            <li key={`osm-${idx}`}>
              <button
                type="button"
                onClick={() => handleSelectFallbackItem(item)}
                className="w-full text-left px-3 py-2.5 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/70 flex items-start gap-2.5 transition-colors"
              >
                <MapPin className="w-3.5 h-3.5 text-sky-500 shrink-0 mt-0.5" />
                <span className="text-slate-700 dark:text-slate-200 leading-snug">
                  {item.address}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

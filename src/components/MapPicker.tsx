import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { ExternalLink, Link2, MapPin, Search } from 'lucide-react';
import { apiFetch, extractCoordsFromMapLink, getSafeExternalUrl } from '../lib/api';

interface MapPickerProps {
  latitude: number | null;
  longitude: number | null;
  mapLink: string;
  onChange: (next: { latitude: number | null; longitude: number | null; mapLink: string; addressHint?: string }) => void;
}

export function MapPicker({ latitude, longitude, mapLink, onChange }: MapPickerProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.CircleMarker | null>(null);

  const [linkInput, setLinkInput] = useState(mapLink || '');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Array<{ displayName: string; lat: number; lng: number }>>([]);
  const [searching, setSearching] = useState(false);
  const [linkError, setLinkError] = useState('');

  useEffect(() => {
    setLinkInput(mapLink || '');
  }, [mapLink]);

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const initialLat = latitude ?? 10.7769;
    const initialLng = longitude ?? 106.7009;

    const map = L.map(mapContainerRef.current, {
      center: [initialLat, initialLng],
      zoom: latitude && longitude ? 15 : 12,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19,
    }).addTo(map);

    if (latitude !== null && longitude !== null) {
      markerRef.current = L.circleMarker([latitude, longitude], {
        radius: 9,
        color: '#0F766E',
        weight: 3,
        fillColor: '#14B8A6',
        fillOpacity: 0.9,
      }).addTo(map);
    }

    map.on('click', (e: L.LeafletMouseEvent) => {
      const lat = Number(e.latlng.lat.toFixed(6));
      const lng = Number(e.latlng.lng.toFixed(6));
      const generatedLink = `https://www.google.com/maps?q=${lat},${lng}`;
      setLinkInput(generatedLink);
      setLinkError('');
      onChange({ latitude: lat, longitude: lng, mapLink: generatedLink });
    });

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (latitude !== null && longitude !== null) {
      if (markerRef.current) {
        markerRef.current.setLatLng([latitude, longitude]);
      } else {
        markerRef.current = L.circleMarker([latitude, longitude], {
          radius: 9,
          color: '#0F766E',
          weight: 3,
          fillColor: '#14B8A6',
          fillOpacity: 0.9,
        }).addTo(map);
      }
      map.setView([latitude, longitude], Math.max(map.getZoom(), 15));
    }
  }, [latitude, longitude]);

  const handleExtractLink = () => {
    setLinkError('');
    const coords = extractCoordsFromMapLink(linkInput);
    if (!coords) {
      const safe = getSafeExternalUrl(linkInput);
      if (safe) {
        onChange({ latitude, longitude, mapLink: safe });
        setLinkError('Đã lưu link Google Maps. Lưu ý: link rút gọn không chứa sẵn tọa độ, bạn có thể nhấp trực tiếp lên bản đồ để ghim thêm tọa độ.');
        return;
      }
      setLinkError('Không nhận diện được tọa độ hoặc link hợp lệ. Hãy dán link Google Maps chứa @lat,lng hoặc tọa độ (vd: 10.7769, 106.7009).');
      return;
    }

    const cleanUrl = getSafeExternalUrl(linkInput) || `https://www.google.com/maps?q=${coords.lat},${coords.lng}`;
    onChange({ latitude: coords.lat, longitude: coords.lng, mapLink: cleanUrl });
  };

  const handleSearchAddress = async () => {
    if (searchQuery.trim().length < 3) return;
    setSearching(true);
    try {
      const res = await apiFetch<{ results: Array<{ displayName: string; lat: number; lng: number }> }>(
        `/api/geocode?q=${encodeURIComponent(searchQuery.trim())}`
      );
      setSearchResults(res.results || []);
    } catch {
      setSearchResults([]);
    } finally {
      setSearching(false);
    }
  };

  const safeHref = getSafeExternalUrl(
    linkInput || (latitude !== null && longitude !== null ? `https://www.google.com/maps?q=${latitude},${longitude}` : '')
  );

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="flex gap-1.5">
          <input
            type="text"
            value={linkInput}
            onChange={(e) => setLinkInput(e.target.value)}
            placeholder="Dán link Google Maps hoặc tọa độ (10.77, 106.70)..."
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
          />
          <button
            type="button"
            onClick={handleExtractLink}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
          >
            <Link2 className="h-3.5 w-3.5" />
            Lấy vị trí
          </button>
        </div>

        <div className="flex gap-1.5">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSearchAddress();
              }
            }}
            placeholder="Tìm địa chỉ trên bản đồ..."
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
          />
          <button
            type="button"
            onClick={handleSearchAddress}
            disabled={searching}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
          >
            <Search className="h-3.5 w-3.5" />
            {searching ? 'Đang tìm...' : 'Tìm'}
          </button>
        </div>
      </div>

      {linkError && <p className="text-xs text-amber-700">{linkError}</p>}

      {searchResults.length > 0 && (
        <div className="max-h-32 overflow-y-auto rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
          {searchResults.map((r, i) => (
            <button
              key={i}
              type="button"
              onClick={() => {
                const url = `https://www.google.com/maps?q=${r.lat},${r.lng}`;
                setLinkInput(url);
                setSearchResults([]);
                onChange({
                  latitude: Number(r.lat.toFixed(6)),
                  longitude: Number(r.lng.toFixed(6)),
                  mapLink: url,
                  addressHint: r.displayName,
                });
              }}
              className="flex w-full items-start gap-2 px-3 py-2 text-left text-xs text-slate-700 hover:bg-teal-50"
            >
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-600" />
              <span>{r.displayName}</span>
            </button>
          ))}
        </div>
      )}

      <div className="relative overflow-hidden rounded-lg border border-slate-200">
        <div ref={mapContainerRef} className="h-56 w-full bg-slate-100" />
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          <span className="font-mono-num">
            {latitude !== null && longitude !== null
              ? `Tọa độ đã chọn: ${latitude.toFixed(6)}, ${longitude.toFixed(6)}`
              : 'Nhấp trực tiếp vào bản đồ để ghim vị trí trường học'}
          </span>
          {safeHref && (
            <a
              href={safeHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-teal-700 hover:text-teal-800 hover:underline"
            >
              Mở Google Maps
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

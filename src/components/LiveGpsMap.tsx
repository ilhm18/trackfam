import React, {useEffect, useState, useRef, useMemo, useCallback} from 'react';
import {
  Map as GoogleMap,
  AdvancedMarker,
  InfoWindow,
  useAdvancedMarkerRef,
  useMap,
  MapMouseEvent,
} from '@vis.gl/react-google-maps';
import {
  Navigation,
  ShieldCheck,
  Crosshair,
  Compass,
  Layers,
  Route as RouteIcon,
  X,
  Battery,
  BatteryCharging,
  BatteryLow,
  BatteryMedium,
  BatteryFull,
  Plus,
  Minus,
} from 'lucide-react';
import type {
  GeofenceZone,
  GeoPoint,
  TrackedMember,
} from '../types.ts';
import {
  MapCircleOverlay,
  MapPolylineOverlay,
  LiveRouteOverlay,
  type ComputedRouteSummary,
} from './MapOverlays.tsx';
import {PlaceSearchBox, type SelectedPlaceResult} from './PlaceSearchBox.tsx';

function renderBatteryIcon(level: number | null, isCharging: boolean | null) {
  const pct = typeof level === 'number' ? level : 92;
  if (isCharging) {
    return <BatteryCharging className="w-3.5 h-3.5 text-emerald-500 shrink-0" />;
  }
  if (pct <= 20) {
    return <BatteryLow className="w-3.5 h-3.5 text-rose-500 shrink-0" />;
  }
  if (pct <= 50) {
    return <BatteryMedium className="w-3.5 h-3.5 text-amber-500 shrink-0" />;
  }
  if (pct >= 80) {
    return <BatteryFull className="w-3.5 h-3.5 text-emerald-500 shrink-0" />;
  }
  return <Battery className="w-3.5 h-3.5 text-emerald-500 shrink-0" />;
}

function haversineMeters(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinDLng * sinDLng;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

interface MemberMarkerItemProps {
  member: TrackedMember;
  isCurrentUser: boolean;
  isSelected: boolean;
  showHistoryTrail: boolean;
  onSelect: (memberId: string) => void;
  onStartRouteTo: (member: TrackedMember) => void;
}

function MemberMarkerItem({
  member,
  isCurrentUser,
  isSelected,
  showHistoryTrail,
  onSelect,
  onStartRouteTo,
}: MemberMarkerItemProps) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const loc = member.currentLocation;

  if (
    !loc ||
    (member.consentStatus !== 'granted' && member.consentStatus !== 'paused')
  ) {
    return null;
  }

  const isFrozen = member.consentStatus === 'paused';
  const speedKmh =
    typeof loc.speedKmh === 'number' && !Number.isNaN(loc.speedKmh)
      ? Math.round(loc.speedKmh)
      : 0;

  const initials = member.name
    .split(' ')
    .map((n) => n[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const historyPath = member.locationHistory.map((pt) => ({
    lat: pt.lat,
    lng: pt.lng,
  }));

  const batteryPct =
    typeof loc.batteryLevel === 'number'
      ? Math.max(0, Math.min(100, Math.round(loc.batteryLevel)))
      : 92;
  const isCharging = Boolean(loc.isCharging);
  const isLowBattery = batteryPct <= 20 && !isCharging;

  return (
    <>
      {/* GPS Accuracy Radius Circle */}
      <MapCircleOverlay
        center={{lat: loc.lat, lng: loc.lng}}
        radiusMeters={Math.max(15, Math.min(400, loc.accuracyMeters || 20))}
        strokeColor={member.avatarColor}
        fillColor={member.avatarColor}
        fillOpacity={0.1}
        strokeWeight={1}
      />

      {/* Breadcrumb GPS Trail */}
      {showHistoryTrail && historyPath.length > 1 && (
        <MapPolylineOverlay
          path={historyPath}
          strokeColor={member.avatarColor}
          strokeWeight={3}
          strokeOpacity={0.75}
        />
      )}

      <AdvancedMarker
        ref={markerRef}
        position={{lat: loc.lat, lng: loc.lng}}
        onClick={() => onSelect(member.id)}
        title={`${member.name} (${member.roleLabel}) · Baterai ${batteryPct}%`}
      >
        <div className="relative flex flex-col items-center cursor-pointer group">
          <div
            className={`px-2.5 py-1 mb-1.5 rounded-lg text-xs font-semibold tracking-tight shadow-md border whitespace-nowrap flex items-center gap-1.5 transition-all ${
              isSelected
                ? 'bg-slate-900 text-white border-sky-400 scale-105'
                : 'bg-white/95 dark:bg-slate-900/95 text-slate-800 dark:text-slate-100 border-slate-200/90 dark:border-slate-700'
            }`}
          >
            <span>{member.name}</span>
            {isCurrentUser && (
              <span className="text-sky-600 dark:text-sky-400 font-normal">
                (Kamu)
              </span>
            )}
            {isFrozen ? (
              <span className="text-cyan-600 dark:text-cyan-400 font-medium text-[11px]">
                · ❄️ Beku
              </span>
            ) : speedKmh >= 2 ? (
              <span className="text-amber-600 dark:text-amber-400 font-mono text-[11px]">
                · 🚀 {speedKmh} km/j
              </span>
            ) : null}
            <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
              ·
            </span>
            <span
              className={`inline-flex items-center gap-1 font-mono tabular-nums text-[11px] ${
                isLowBattery
                  ? 'text-rose-500 font-bold'
                  : isCharging
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {renderBatteryIcon(batteryPct, isCharging)}
              <span>{batteryPct}%</span>
            </span>
          </div>

          <div
            style={{backgroundColor: member.avatarColor}}
            className={`w-10 h-10 rounded-full flex items-center justify-center text-white font-bold text-xs shadow-md border-2 transition-transform ${
              isSelected
                ? 'border-white ring-2 ring-sky-500 scale-105'
                : isFrozen
                  ? 'border-cyan-400 ring-2 ring-cyan-400/40'
                  : isLowBattery
                    ? 'border-rose-500 ring-2 ring-rose-500/40'
                    : 'border-white dark:border-slate-900'
            }`}
          >
            {initials}
          </div>
        </div>
      </AdvancedMarker>

      {isSelected && marker && (
        <InfoWindow
          anchor={marker}
          maxWidth={290}
          onCloseClick={() => onSelect('')}
        >
          <div className="p-1 text-slate-900 text-xs space-y-2 min-w-[230px]">
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-1.5">
              <div>
                <div className="font-bold text-sm text-slate-900">
                  {member.name}
                </div>
                <div className="text-[11px] text-slate-500">
                  {member.roleLabel} · Izin Aktif ({member.shareDuration === 'always' ? 'Selalu' : member.shareDuration})
                </div>
              </div>
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            </div>

            {/* Battery Status Bar inside InfoWindow */}
            <div className="bg-slate-50 p-2 rounded border border-slate-200 space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-500 font-medium flex items-center gap-1">
                  {renderBatteryIcon(batteryPct, isCharging)}
                  <span>
                    {isCharging
                      ? 'Mengisi Daya'
                      : isLowBattery
                        ? 'Baterai Lemah'
                        : 'Daya Baterai'}
                  </span>
                </span>
                <span
                  className={`font-mono tabular-nums font-bold ${
                    isLowBattery
                      ? 'text-rose-600'
                      : batteryPct <= 50
                        ? 'text-amber-600'
                        : 'text-emerald-600'
                  }`}
                >
                  {batteryPct}%
                </span>
              </div>
              <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                <div
                  style={{width: `${batteryPct}%`}}
                  className={`h-full transition-all ${
                    isLowBattery
                      ? 'bg-rose-500'
                      : batteryPct <= 50
                        ? 'bg-amber-500'
                        : 'bg-emerald-500'
                  }`}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5 font-mono tabular-nums text-[11px] bg-slate-50 p-2 rounded border border-slate-200">
              <div>
                <span className="text-slate-400 block text-[10px]">KOORDINAT</span>
                <span className="text-slate-800 font-medium">
                  {loc.lat.toFixed(5)}, {loc.lng.toFixed(5)}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px]">AKURASI GPS</span>
                <span className="text-slate-800 font-medium">
                  ±{Math.round(loc.accuracyMeters)} m
                </span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px]">KECEPATAN</span>
                <span className="text-slate-800 font-medium">
                  {loc.speedKmh !== null ? `${loc.speedKmh.toFixed(1)} km/j` : '0.0 km/j'}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px]">PEMBARUAN</span>
                <span className="text-slate-800 font-medium">
                  {new Date(loc.timestamp).toLocaleTimeString('id-ID', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </span>
              </div>
            </div>

            {!isCurrentUser && (
              <button
                type="button"
                onClick={() => onStartRouteTo(member)}
                className="w-full py-1.5 px-3 bg-sky-600 hover:bg-sky-700 text-white font-medium rounded flex items-center justify-center gap-1.5 transition-colors"
              >
                <Navigation className="w-3.5 h-3.5" />
                <span>Navigasi Rute ke {member.name}</span>
              </button>
            )}
          </div>
        </InfoWindow>
      )}
    </>
  );
}

interface MapCameraControllerProps {
  focusPoint: GeoPoint | null;
  focusZoom: number | null;
  focusTrigger: number;
}

function MapCameraController({
  focusPoint,
  focusZoom,
  focusTrigger,
}: MapCameraControllerProps) {
  const map = useMap();

  useEffect(() => {
    if (!map || !focusPoint || focusTrigger === 0) return;
    map.panTo(focusPoint);
    if (typeof focusZoom === 'number') {
      map.setZoom(focusZoom);
    }
  }, [map, focusPoint?.lat, focusPoint?.lng, focusZoom, focusTrigger]);

  return null;
}

export type MapClickInteractionMode =
  | 'normal'
  | 'pick_geofence_center'
  | 'manual_gps_pin';

interface LiveGpsMapProps {
  members: TrackedMember[];
  currentMemberId: string | null;
  selectedMemberId: string | null;
  geofences: GeofenceZone[];
  selectedGeofenceId: string | null;
  interactionMode: MapClickInteractionMode;
  manualTargetMemberId: string | null;
  showHistoryTrail: boolean;
  focusPoint: GeoPoint | null;
  focusZoom: number | null;
  focusTrigger: number;
  routeOrigin: GeoPoint | null;
  routeDestination: GeoPoint | null;
  routeTargetName: string | null;
  travelMode: 'DRIVING' | 'WALKING' | 'TWO_WHEELER';
  useFallbackMap?: boolean;
  onSelectMember: (memberId: string) => void;
  onSelectGeofence: (geofenceId: string) => void;
  onMapClickLocation: (point: GeoPoint) => void;
  onGeofenceGeometryChange: (
    geofenceId: string,
    center: GeoPoint,
    radiusMeters: number
  ) => void;
  onStartRouteToMember: (member: TrackedMember) => void;
  onClearRoute: () => void;
  onChangeTravelMode: (mode: 'DRIVING' | 'WALKING' | 'TWO_WHEELER') => void;
  onToggleHistoryTrail: () => void;
  onPlaceFound: (place: SelectedPlaceResult) => void;
  onFitAllMembers: () => void;
}

const DEFAULT_JAKARTA_CENTER: GeoPoint = {
  lat: -6.2088,
  lng: 106.8456,
};

function getGeofenceColors(category: GeofenceZone['category']) {
  switch (category) {
    case 'home':
      return {stroke: '#10b981', fill: '#10b981'};
    case 'office':
      return {stroke: '#0ea5e9', fill: '#0ea5e9'};
    case 'school':
      return {stroke: '#f59e0b', fill: '#f59e0b'};
    case 'hazard':
      return {stroke: '#ef4444', fill: '#ef4444'};
    case 'safe':
    default:
      return {stroke: '#14b8a6', fill: '#14b8a6'};
  }
}

// Web Mercator projection helpers for interactive OSM slippy map fallback
function latLngToWorldPixel(lat: number, lng: number, zoom: number) {
  const scale = 256 * Math.pow(2, zoom);
  const x = ((lng + 180) / 360) * scale;
  const sinLat = Math.sin((lat * Math.PI) / 180);
  const clampedSin = Math.max(-0.9999, Math.min(0.9999, sinLat));
  const y =
    (0.5 - Math.log((1 + clampedSin) / (1 - clampedSin)) / (4 * Math.PI)) *
    scale;
  return {x, y};
}

function worldPixelToLatLng(x: number, y: number, zoom: number): GeoPoint {
  const scale = 256 * Math.pow(2, zoom);
  const lng = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return {lat, lng};
}

function metersToPixelsAtLat(meters: number, lat: number, zoom: number): number {
  const metersPerPixel =
    (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
  return meters / Math.max(0.01, metersPerPixel);
}

interface InteractiveFallbackMapProps {
  members: TrackedMember[];
  currentMemberId: string | null;
  selectedMemberId: string | null;
  geofences: GeofenceZone[];
  selectedGeofenceId: string | null;
  showHistoryTrail: boolean;
  mapTypeId: 'roadmap' | 'hybrid';
  focusPoint: GeoPoint | null;
  focusZoom: number | null;
  focusTrigger: number;
  routeOrigin: GeoPoint | null;
  routeDestination: GeoPoint | null;
  travelMode: 'DRIVING' | 'WALKING' | 'TWO_WHEELER';
  searchedPin: SelectedPlaceResult | null;
  onClearSearchedPin: () => void;
  onSelectMember: (memberId: string) => void;
  onSelectGeofence: (geofenceId: string) => void;
  onMapClickLocation: (point: GeoPoint) => void;
  onStartRouteToMember: (member: TrackedMember) => void;
  onFallbackRouteSummary: (summary: ComputedRouteSummary | null) => void;
}

function InteractiveFallbackMap({
  members,
  currentMemberId,
  selectedMemberId,
  geofences,
  selectedGeofenceId,
  showHistoryTrail,
  mapTypeId,
  focusPoint,
  focusZoom,
  focusTrigger,
  routeOrigin,
  routeDestination,
  travelMode,
  searchedPin,
  onClearSearchedPin,
  onSelectMember,
  onSelectGeofence,
  onMapClickLocation,
  onStartRouteToMember,
  onFallbackRouteSummary,
}: InteractiveFallbackMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [viewportSize, setViewportSize] = useState({width: 900, height: 640});
  const [center, setCenter] = useState<GeoPoint>(
    focusPoint || DEFAULT_JAKARTA_CENTER
  );
  const [zoom, setZoom] = useState<number>(focusZoom || 13);
  const dragStateRef = useRef<{
    isDragging: boolean;
    startX: number;
    startY: number;
    startCenterWorld: {x: number; y: number};
    movedPx: number;
  } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewportSize({width: rect.width, height: rect.height});
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!focusPoint || focusTrigger === 0) return;
    setCenter(focusPoint);
    if (typeof focusZoom === 'number') {
      setZoom(Math.max(3, Math.min(18, Math.round(focusZoom))));
    }
  }, [focusPoint?.lat, focusPoint?.lng, focusZoom, focusTrigger]);

  // Compute direct route distance & duration in fallback mode
  useEffect(() => {
    if (!routeOrigin || !routeDestination) {
      onFallbackRouteSummary(null);
      return;
    }
    const straightMeters = haversineMeters(routeOrigin, routeDestination);
    const roadMeters = Math.round(straightMeters * 1.28);
    const speedKmh =
      travelMode === 'WALKING' ? 4.8 : travelMode === 'TWO_WHEELER' ? 32 : 26;
    const durationMillis = Math.round((roadMeters / 1000 / speedKmh) * 3600000);
    onFallbackRouteSummary({
      distanceMeters: roadMeters,
      durationMillis,
      travelMode,
    });
  }, [
    routeOrigin?.lat,
    routeOrigin?.lng,
    routeDestination?.lat,
    routeDestination?.lng,
    travelMode,
    onFallbackRouteSummary,
  ]);

  const centerWorld = useMemo(
    () => latLngToWorldPixel(center.lat, center.lng, zoom),
    [center.lat, center.lng, zoom]
  );

  const latLngToScreen = useCallback(
    (pt: GeoPoint) => {
      const w = latLngToWorldPixel(pt.lat, pt.lng, zoom);
      return {
        x: viewportSize.width / 2 + (w.x - centerWorld.x),
        y: viewportSize.height / 2 + (w.y - centerWorld.y),
      };
    },
    [zoom, viewportSize.width, viewportSize.height, centerWorld.x, centerWorld.y]
  );

  // Calculate visible slippy map tiles
  const visibleTiles = useMemo(() => {
    const maxTile = Math.pow(2, zoom);
    const topLeftWorldX = centerWorld.x - viewportSize.width / 2;
    const topLeftWorldY = centerWorld.y - viewportSize.height / 2;
    const minTileX = Math.floor(topLeftWorldX / 256);
    const maxTileX = Math.floor((topLeftWorldX + viewportSize.width) / 256);
    const minTileY = Math.max(0, Math.floor(topLeftWorldY / 256));
    const maxTileY = Math.min(
      maxTile - 1,
      Math.floor((topLeftWorldY + viewportSize.height) / 256)
    );

    const tiles: Array<{
      key: string;
      url: string;
      left: number;
      top: number;
    }> = [];

    for (let tx = minTileX; tx <= maxTileX; tx++) {
      for (let ty = minTileY; ty <= maxTileY; ty++) {
        const wrappedX = ((tx % maxTile) + maxTile) % maxTile;
        const left = tx * 256 - topLeftWorldX;
        const top = ty * 256 - topLeftWorldY;
        const url =
          mapTypeId === 'hybrid'
            ? `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${ty}/${wrappedX}`
            : `https://tile.openstreetmap.org/${zoom}/${wrappedX}/${ty}.png`;
        tiles.push({
          key: `${zoom}-${tx}-${ty}-${mapTypeId}`,
          url,
          left,
          top,
        });
      }
    }
    return tiles;
  }, [zoom, centerWorld.x, centerWorld.y, viewportSize.width, viewportSize.height, mapTypeId]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-stop-map-drag="true"]')) {
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      isDragging: true,
      startX: e.clientX,
      startY: e.clientY,
      startCenterWorld: {...centerWorld},
      movedPx: 0,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st || !st.isDragging) return;
    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    st.movedPx = Math.hypot(dx, dy);
    const nextWorldX = st.startCenterWorld.x - dx;
    const nextWorldY = st.startCenterWorld.y - dy;
    setCenter(worldPixelToLatLng(nextWorldX, nextWorldY, zoom));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st) return;
    dragStateRef.current = null;
    if (st.movedPx < 6) {
      const rect = e.currentTarget.getBoundingClientRect();
      const clickX = e.clientX - rect.left;
      const clickY = e.clientY - rect.top;
      const worldX = centerWorld.x + (clickX - viewportSize.width / 2);
      const worldY = centerWorld.y + (clickY - viewportSize.height / 2);
      const clickedLatLng = worldPixelToLatLng(worldX, worldY, zoom);
      onMapClickLocation(clickedLatLng);
    }
  };

  const selectedMember = members.find((m) => m.id === selectedMemberId);

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onWheel={(e) => {
        e.preventDefault();
        setZoom((z) => Math.max(4, Math.min(18, z + (e.deltaY < 0 ? 1 : -1))));
      }}
      className="relative w-full h-full min-h-[480px] select-none overflow-hidden cursor-grab active:cursor-grabbing bg-slate-100 dark:bg-slate-900"
    >
      {/* Slippy Map Street / Satellite Tile Layer */}
      <div className="absolute inset-0 pointer-events-none">
        {visibleTiles.map((tile) => (
          <img
            key={tile.key}
            src={tile.url}
            alt=""
            draggable={false}
            style={{
              left: `${tile.left}px`,
              top: `${tile.top}px`,
              width: '256px',
              height: '256px',
            }}
            className="absolute max-w-none select-none"
          />
        ))}
      </div>

      {/* Vector SVG Overlay for Geofences, Accuracy Circles, Breadcrumb Trails & Live Route */}
      <svg
        width={viewportSize.width}
        height={viewportSize.height}
        className="absolute inset-0 pointer-events-none"
      >
        {/* Geofence Safe Zones */}
        {geofences.map((gf) => {
          const pos = latLngToScreen(gf.center);
          const radiusPx = Math.max(
            14,
            metersToPixelsAtLat(gf.radiusMeters, gf.center.lat, zoom)
          );
          const colors = getGeofenceColors(gf.category);
          const isSelected = gf.id === selectedGeofenceId;
          return (
            <circle
              key={`gf-circle-${gf.id}`}
              cx={pos.x}
              cy={pos.y}
              r={radiusPx}
              fill={colors.fill}
              fillOpacity={isSelected ? 0.24 : 0.14}
              stroke={colors.stroke}
              strokeWidth={isSelected ? 2.5 : 1.5}
              strokeDasharray={isSelected ? undefined : '5 3'}
            />
          );
        })}

        {/* Member GPS Accuracy Radius & Breadcrumb Trails */}
        {members.map((member) => {
          if (
            (member.consentStatus !== 'granted' &&
              member.consentStatus !== 'paused') ||
            !member.currentLocation
          ) {
            return null;
          }
          const loc = member.currentLocation;
          const pos = latLngToScreen({lat: loc.lat, lng: loc.lng});
          const accPx = Math.max(
            10,
            metersToPixelsAtLat(
              Math.max(15, Math.min(400, loc.accuracyMeters || 20)),
              loc.lat,
              zoom
            )
          );
          const trailPoints = member.locationHistory
            .map((pt) => {
              const s = latLngToScreen({lat: pt.lat, lng: pt.lng});
              return `${s.x},${s.y}`;
            })
            .join(' ');

          return (
            <g key={`member-svg-${member.id}`}>
              <circle
                cx={pos.x}
                cy={pos.y}
                r={accPx}
                fill={member.avatarColor}
                fillOpacity={0.12}
                stroke={member.avatarColor}
                strokeWidth={1}
              />
              {showHistoryTrail && member.locationHistory.length > 1 && (
                <polyline
                  fill="none"
                  stroke={member.avatarColor}
                  strokeWidth={3}
                  strokeOpacity={0.8}
                  points={trailPoints}
                />
              )}
            </g>
          );
        })}

        {/* Active Navigation Route Line */}
        {routeOrigin && routeDestination && (
          <line
            x1={latLngToScreen(routeOrigin).x}
            y1={latLngToScreen(routeOrigin).y}
            x2={latLngToScreen(routeDestination).x}
            y2={latLngToScreen(routeDestination).y}
            stroke="#0284c7"
            strokeWidth={4}
            strokeDasharray="8 5"
          />
        )}
      </svg>

      {/* Geofence Labels */}
      {geofences.map((gf) => {
        const pos = latLngToScreen(gf.center);
        const isSelected = gf.id === selectedGeofenceId;
        return (
          <button
            key={`gf-label-${gf.id}`}
            type="button"
            data-stop-map-drag="true"
            onClick={(e) => {
              e.stopPropagation();
              onSelectGeofence(gf.id);
            }}
            style={{
              left: `${pos.x}px`,
              top: `${pos.y}px`,
            }}
            className={`absolute -translate-x-1/2 -translate-y-1/2 px-2 py-0.5 rounded text-[10px] font-medium border shadow-sm whitespace-nowrap transition-transform z-10 ${
              isSelected
                ? 'bg-slate-900 text-white border-emerald-400 scale-105'
                : 'bg-white/90 dark:bg-slate-900/90 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700'
            }`}
          >
            {gf.name} · {gf.radiusMeters}m
          </button>
        );
      })}

      {/* Searched Place Pin */}
      {searchedPin && (
        <button
          type="button"
          data-stop-map-drag="true"
          onClick={(e) => {
            e.stopPropagation();
            onClearSearchedPin();
          }}
          style={{
            left: `${latLngToScreen(searchedPin.location).x}px`,
            top: `${latLngToScreen(searchedPin.location).y}px`,
          }}
          className="absolute -translate-x-1/2 -translate-y-full bg-slate-900 text-white text-[11px] px-2.5 py-1 rounded shadow-lg border border-sky-400 flex items-center gap-1.5 z-20"
        >
          <span>{searchedPin.name}</span>
          <span className="text-slate-400 text-[10px]">×</span>
        </button>
      )}

      {/* Active Consented Member Markers */}
      {members.map((member) => {
        const loc = member.currentLocation;
        if (
          !loc ||
          (member.consentStatus !== 'granted' &&
            member.consentStatus !== 'paused')
        )
          return null;
        const isFrozen = member.consentStatus === 'paused';
        const speedKmh =
          typeof loc.speedKmh === 'number' && !Number.isNaN(loc.speedKmh)
            ? Math.round(loc.speedKmh)
            : 0;
        const pos = latLngToScreen({lat: loc.lat, lng: loc.lng});
        const isSelected = member.id === selectedMemberId;
        const isCurrentUser = member.id === currentMemberId;
        const initials = member.name
          .split(' ')
          .map((n) => n[0])
          .join('')
          .slice(0, 2)
          .toUpperCase();
        const batteryPct =
          typeof loc.batteryLevel === 'number'
            ? Math.max(0, Math.min(100, Math.round(loc.batteryLevel)))
            : 92;
        const isCharging = Boolean(loc.isCharging);
        const isLowBattery = batteryPct <= 20 && !isCharging;

        return (
          <div
            key={`member-pin-${member.id}`}
            data-stop-map-drag="true"
            onClick={(e) => {
              e.stopPropagation();
              onSelectMember(member.id);
            }}
            style={{
              left: `${pos.x}px`,
              top: `${pos.y}px`,
            }}
            className="absolute -translate-x-1/2 -translate-y-full flex flex-col items-center cursor-pointer z-20"
          >
            <div
              className={`px-2.5 py-1 mb-1.5 rounded-lg text-xs font-semibold tracking-tight shadow-md border whitespace-nowrap flex items-center gap-1.5 transition-all ${
                isSelected
                  ? 'bg-slate-900 text-white border-sky-400 scale-105'
                  : 'bg-white/95 dark:bg-slate-900/95 text-slate-800 dark:text-slate-100 border-slate-200/90 dark:border-slate-700'
              }`}
            >
              <span>{member.name}</span>
              {isCurrentUser && (
                <span className="text-sky-600 dark:text-sky-400 font-normal">
                  (Kamu)
                </span>
              )}
              {isFrozen ? (
                <span className="text-cyan-600 dark:text-cyan-400 font-medium text-[11px]">
                  · ❄️ Beku
                </span>
              ) : speedKmh >= 2 ? (
                <span className="text-amber-600 dark:text-amber-400 font-mono text-[11px]">
                  · 🚀 {speedKmh} km/j
                </span>
              ) : null}
              <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                ·
              </span>
              <span
                className={`inline-flex items-center gap-1 font-mono tabular-nums text-[11px] ${
                  isLowBattery
                    ? 'text-rose-500 font-bold'
                    : isCharging
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {renderBatteryIcon(batteryPct, isCharging)}
                <span>{batteryPct}%</span>
              </span>
            </div>

            <div
              style={{backgroundColor: member.avatarColor}}
              className={`w-10 h-10 rounded-full flex items-center justify-center text-white font-bold text-xs shadow-md border-2 transition-transform ${
                isSelected
                  ? 'border-white ring-2 ring-sky-500 scale-105'
                  : isFrozen
                    ? 'border-cyan-400 ring-2 ring-cyan-400/40'
                    : isLowBattery
                      ? 'border-rose-500 ring-2 ring-rose-500/40'
                      : 'border-white dark:border-slate-900'
              }`}
            >
              {initials}
            </div>
          </div>
        );
      })}

      {/* Selected Member Popup Info Card */}
      {selectedMember &&
        (selectedMember.consentStatus === 'granted' ||
          selectedMember.consentStatus === 'paused') &&
        selectedMember.currentLocation && (
          <div
            data-stop-map-drag="true"
            className="absolute bottom-14 right-4 z-30 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl p-3 text-xs space-y-2.5 w-72"
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
              <div>
                <div className="font-bold text-sm">{selectedMember.name}</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {selectedMember.roleLabel} · Izin Aktif (
                  {selectedMember.shareDuration === 'always'
                    ? 'Selalu'
                    : selectedMember.shareDuration}
                  )
                </div>
              </div>
              <button
                type="button"
                onClick={() => onSelectMember('')}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                aria-label="Tutup info anggota"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5 font-mono tabular-nums text-[11px] bg-slate-50 dark:bg-slate-950 p-2 rounded-lg border border-slate-200/80 dark:border-slate-800">
              <div>
                <span className="text-slate-400 block text-[10px]">KOORDINAT</span>
                <span className="font-medium">
                  {selectedMember.currentLocation.lat.toFixed(5)},{' '}
                  {selectedMember.currentLocation.lng.toFixed(5)}
                </span>
              </div>
              <div>
                <span className="text-slate-400 block text-[10px]">AKURASI GPS</span>
                <span className="font-medium">
                  ±{Math.round(selectedMember.currentLocation.accuracyMeters)} m
                </span>
              </div>
            </div>

            {selectedMember.id !== currentMemberId && (
              <button
                type="button"
                onClick={() => onStartRouteToMember(selectedMember)}
                className="w-full py-1.5 px-3 bg-sky-600 hover:bg-sky-700 text-white font-medium rounded-lg flex items-center justify-center gap-1.5 transition-colors"
              >
                <Navigation className="w-3.5 h-3.5" />
                <span>Navigasi Rute ke {selectedMember.name}</span>
              </button>
            )}
          </div>
        )}

      {/* Zoom Controls */}
      <div
        data-stop-map-drag="true"
        className="absolute bottom-4 right-4 z-20 flex flex-col bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800 rounded-lg shadow-lg overflow-hidden"
      >
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(18, z + 1))}
          className="p-2 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 border-b border-slate-200 dark:border-slate-800"
          aria-label="Perbesar peta"
        >
          <Plus className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(4, z - 1))}
          className="p-2 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          aria-label="Perkecil peta"
        >
          <Minus className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

export function LiveGpsMap({
  members,
  currentMemberId,
  selectedMemberId,
  geofences,
  selectedGeofenceId,
  interactionMode,
  manualTargetMemberId,
  showHistoryTrail,
  focusPoint,
  focusZoom,
  focusTrigger,
  routeOrigin,
  routeDestination,
  routeTargetName,
  travelMode,
  useFallbackMap = false,
  onSelectMember,
  onSelectGeofence,
  onMapClickLocation,
  onGeofenceGeometryChange,
  onStartRouteToMember,
  onClearRoute,
  onChangeTravelMode,
  onToggleHistoryTrail,
  onPlaceFound,
  onFitAllMembers,
}: LiveGpsMapProps) {
  const [mapTypeId, setMapTypeId] = useState<'roadmap' | 'hybrid'>('roadmap');
  const [routeSummary, setRouteSummary] = useState<ComputedRouteSummary | null>(
    null
  );
  const [routeError, setRouteError] = useState<string | null>(null);
  const [searchedPin, setSearchedPin] = useState<SelectedPlaceResult | null>(
    null
  );

  const handleMapClick = (e: MapMouseEvent) => {
    const latLng = e.detail?.latLng;
    if (!latLng) return;
    onMapClickLocation({lat: latLng.lat, lng: latLng.lng});
  };

  const manualTargetMember = members.find((m) => m.id === manualTargetMemberId);

  return (
    <div className="relative w-full h-full min-h-[480px] bg-slate-900 overflow-hidden">
      {/* Top Floating Search & Map Layer Controls */}
      <div className="absolute top-3 left-3 right-3 z-20 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        <div className="w-full sm:w-80 pointer-events-auto shadow-lg">
          <PlaceSearchBox
            placeholder="Cari tempat, gedung, atau jalan di peta..."
            useFallbackSearch={useFallbackMap}
            onPlaceSelected={(place) => {
              setSearchedPin(place);
              onPlaceFound(place);
            }}
          />
        </div>

        <div className="flex items-center gap-1.5 pointer-events-auto bg-white/95 dark:bg-slate-900/95 backdrop-blur border border-slate-200 dark:border-slate-800 p-1 rounded-lg shadow-lg">
          <button
            type="button"
            onClick={onFitAllMembers}
            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            title="Tampilkan seluruh anggota yang aktif di peta"
          >
            <Compass className="w-3.5 h-3.5 text-sky-500" />
            <span>Semua Lokasi</span>
          </button>

          <button
            type="button"
            onClick={onToggleHistoryTrail}
            className={`px-2.5 py-1.5 text-xs font-medium rounded flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              showHistoryTrail
                ? 'bg-sky-500/15 text-sky-600 dark:text-sky-400'
                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
            title="Tampilkan jejak riwayat pergerakan GPS"
          >
            <RouteIcon className="w-3.5 h-3.5" />
            <span>Jejak GPS</span>
          </button>

          <button
            type="button"
            onClick={() =>
              setMapTypeId((prev) => (prev === 'roadmap' ? 'hybrid' : 'roadmap'))
            }
            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            title="Ganti tampilan Peta Jalan / Satelit"
          >
            <Layers className="w-3.5 h-3.5 text-slate-500" />
            <span>{mapTypeId === 'roadmap' ? 'Satelit' : 'Peta Jalan'}</span>
          </button>
        </div>
      </div>

      {/* Mode Banner when picking Geofence Center or Manual GPS Coordinate Test */}
      {interactionMode !== 'normal' && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-20 pointer-events-auto bg-slate-900/95 text-white border border-sky-500/60 px-4 py-2 rounded-lg shadow-xl text-xs flex items-center gap-2.5">
          <Crosshair className="w-4 h-4 text-sky-400 shrink-0" />
          {interactionMode === 'pick_geofence_center' ? (
            <span>
              Klik titik mana pun pada peta untuk menetapkan pusat{' '}
              <strong>Zona Geofence</strong> baru.
            </span>
          ) : (
            <span>
              Klik titik pada peta untuk memperbarui posisi GPS{' '}
              <strong>{manualTargetMember?.name || 'Anggota'}</strong> & menguji
              notifikasi geofence.
            </span>
          )}
        </div>
      )}

      {/* Active Route Panel Overlay */}
      {routeOrigin && routeDestination && (
        <div className="absolute bottom-4 left-4 z-20 pointer-events-auto bg-white/95 dark:bg-slate-900/95 backdrop-blur border border-slate-200 dark:border-slate-800 rounded-lg shadow-xl p-3 max-w-xs w-full space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
              <Navigation className="w-3.5 h-3.5 text-sky-500" />
              <span>Rute Langsung ke {routeTargetName || 'Tujuan'}</span>
            </div>
            <button
              type="button"
              onClick={onClearRoute}
              className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded"
              aria-label="Tutup rute"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded">
            {(['DRIVING', 'TWO_WHEELER', 'WALKING'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => onChangeTravelMode(mode)}
                className={`flex-1 py-1 px-2 text-[11px] font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                  travelMode === mode
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                {mode === 'DRIVING'
                  ? 'Mobil'
                  : mode === 'TWO_WHEELER'
                    ? 'Motor'
                    : 'Jalan Kaki'}
              </button>
            ))}
          </div>

          {routeError && !useFallbackMap ? (
            <div className="text-[11px] text-amber-600 dark:text-amber-400">
              {routeError}
            </div>
          ) : routeSummary ? (
            <div className="flex items-center justify-between text-xs font-mono tabular-nums pt-1 border-t border-slate-200 dark:border-slate-800">
              <div>
                <span className="text-slate-400 text-[10px] block">JARAK TEMPUH</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {(routeSummary.distanceMeters / 1000).toFixed(2)} km
                </span>
              </div>
              <div className="text-right">
                <span className="text-slate-400 text-[10px] block">ESTIMASI WAKTU</span>
                <span className="font-semibold text-sky-600 dark:text-sky-400">
                  {Math.max(1, Math.round(routeSummary.durationMillis / 60000))} mnt
                </span>
              </div>
            </div>
          ) : (
            <div className="text-[11px] text-slate-500">
              Menghitung rute tercepat...
            </div>
          )}
        </div>
      )}

      {useFallbackMap ? (
        <InteractiveFallbackMap
          members={members}
          currentMemberId={currentMemberId}
          selectedMemberId={selectedMemberId}
          geofences={geofences}
          selectedGeofenceId={selectedGeofenceId}
          showHistoryTrail={showHistoryTrail}
          mapTypeId={mapTypeId}
          focusPoint={focusPoint}
          focusZoom={focusZoom}
          focusTrigger={focusTrigger}
          routeOrigin={routeOrigin}
          routeDestination={routeDestination}
          travelMode={travelMode}
          searchedPin={searchedPin}
          onClearSearchedPin={() => setSearchedPin(null)}
          onSelectMember={onSelectMember}
          onSelectGeofence={onSelectGeofence}
          onMapClickLocation={onMapClickLocation}
          onStartRouteToMember={onStartRouteToMember}
          onFallbackRouteSummary={(summary) => {
            setRouteSummary(summary);
            setRouteError(null);
          }}
        />
      ) : (
        <GoogleMap
          mapId="DEMO_MAP_ID"
          defaultCenter={DEFAULT_JAKARTA_CENTER}
          defaultZoom={13}
          mapTypeId={mapTypeId}
          gestureHandling="greedy"
          disableDefaultUI={false}
          streetViewControl={false}
          mapTypeControl={false}
          fullscreenControl={false}
          onClick={handleMapClick}
          internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
          className="w-full h-full"
        >
          <MapCameraController
            focusPoint={focusPoint}
            focusZoom={focusZoom}
            focusTrigger={focusTrigger}
          />

          {/* Searched Place Marker */}
          {searchedPin && (
            <AdvancedMarker
              position={searchedPin.location}
              onClick={() => setSearchedPin(null)}
              title={searchedPin.name}
            >
              <div className="bg-slate-900 text-white text-[11px] px-2.5 py-1 rounded shadow-lg border border-sky-400 flex items-center gap-1.5">
                <span>{searchedPin.name}</span>
                <span className="text-slate-400 text-[10px]">×</span>
              </div>
            </AdvancedMarker>
          )}

          {/* Geofence Safe Zones */}
          {geofences.map((gf) => {
            const colors = getGeofenceColors(gf.category);
            const isSelected = gf.id === selectedGeofenceId;
            return (
              <React.Fragment key={gf.id}>
                <MapCircleOverlay
                  center={gf.center}
                  radiusMeters={gf.radiusMeters}
                  strokeColor={colors.stroke}
                  fillColor={colors.fill}
                  fillOpacity={isSelected ? 0.24 : 0.14}
                  strokeWeight={isSelected ? 2.5 : 1.5}
                  editable={isSelected}
                  onRadiusChanged={(newRadius) =>
                    onGeofenceGeometryChange(gf.id, gf.center, newRadius)
                  }
                  onCenterChanged={(newCenter) =>
                    onGeofenceGeometryChange(gf.id, newCenter, gf.radiusMeters)
                  }
                />
                <AdvancedMarker
                  position={gf.center}
                  onClick={() => onSelectGeofence(gf.id)}
                  title={`Zona ${gf.name} (${gf.radiusMeters}m)`}
                >
                  <div
                    className={`px-2 py-0.5 rounded text-[10px] font-medium border shadow-sm whitespace-nowrap transition-transform ${
                      isSelected
                        ? 'bg-slate-900 text-white border-emerald-400 scale-105'
                        : 'bg-white/90 dark:bg-slate-900/90 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                    }`}
                  >
                    {gf.name} · {gf.radiusMeters}m
                  </div>
                </AdvancedMarker>
              </React.Fragment>
            );
          })}

          {/* Active Consented Member Markers */}
          {members.map((member) => (
            <MemberMarkerItem
              key={member.id}
              member={member}
              isCurrentUser={member.id === currentMemberId}
              isSelected={member.id === selectedMemberId}
              showHistoryTrail={showHistoryTrail}
              onSelect={onSelectMember}
              onStartRouteTo={onStartRouteToMember}
            />
          ))}

          {/* Live Route Calculation Overlay */}
          <LiveRouteOverlay
            origin={routeOrigin}
            destination={routeDestination}
            travelMode={travelMode}
            onRouteCalculated={(summary, err) => {
              setRouteSummary(summary);
              setRouteError(err);
            }}
          />
        </GoogleMap>
      )}
    </div>
  );
}

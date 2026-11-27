import React, {useEffect, useState} from 'react';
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

  if (!loc || member.consentStatus !== 'granted') {
    return null;
  }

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
                (Anda)
              </span>
            )}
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
            placeholder="Cari tempat, gedung, atau jalan di Google Maps..."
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

          {routeError ? (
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
              Menghitung rute tercepat melalui Google Maps Routes API...
            </div>
          )}
        </div>
      )}

      {/* Main Google Map Component */}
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
    </div>
  );
}

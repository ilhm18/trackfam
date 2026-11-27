import {useEffect, useRef} from 'react';
import {useMap, useMapsLibrary} from '@vis.gl/react-google-maps';
import type {GeoPoint} from '../types.ts';

function checkAndDispatchQuotaError(err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  if (
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('QuotaExceeded') ||
    msg.includes('429')
  ) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
}

interface MapCircleOverlayProps {
  center: GeoPoint;
  radiusMeters: number;
  strokeColor: string;
  fillColor: string;
  fillOpacity?: number;
  strokeWeight?: number;
  editable?: boolean;
  onRadiusChanged?: (newRadius: number) => void;
  onCenterChanged?: (newCenter: GeoPoint) => void;
}

export function MapCircleOverlay({
  center,
  radiusMeters,
  strokeColor,
  fillColor,
  fillOpacity = 0.16,
  strokeWeight = 2,
  editable = false,
  onRadiusChanged,
  onCenterChanged,
}: MapCircleOverlayProps) {
  const map = useMap();
  const circleRef = useRef<google.maps.Circle | null>(null);

  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps?.Circle) return;

    const circle = new google.maps.Circle({
      map,
      center,
      radius: radiusMeters,
      strokeColor,
      strokeOpacity: 0.9,
      strokeWeight,
      fillColor,
      fillOpacity,
      editable,
      draggable: editable,
      clickable: editable,
    });

    circleRef.current = circle;

    const radiusListener = circle.addListener('radius_changed', () => {
      if (onRadiusChanged) {
        const r = Math.round(circle.getRadius());
        if (Math.abs(r - radiusMeters) > 5) {
          onRadiusChanged(r);
        }
      }
    });

    const centerListener = circle.addListener('center_changed', () => {
      if (onCenterChanged) {
        const c = circle.getCenter();
        if (c) {
          const lat = c.lat();
          const lng = c.lng();
          if (
            Math.abs(lat - center.lat) > 0.0001 ||
            Math.abs(lng - center.lng) > 0.0001
          ) {
            onCenterChanged({lat, lng});
          }
        }
      }
    });

    return () => {
      google.maps.event.removeListener(radiusListener);
      google.maps.event.removeListener(centerListener);
      circle.setMap(null);
      circleRef.current = null;
    };
  }, [map, editable]);

  useEffect(() => {
    const circle = circleRef.current;
    if (!circle) return;
    circle.setCenter(center);
    circle.setRadius(radiusMeters);
    circle.setOptions({
      strokeColor,
      fillColor,
      fillOpacity,
      strokeWeight,
    });
  }, [center.lat, center.lng, radiusMeters, strokeColor, fillColor, fillOpacity, strokeWeight]);

  return null;
}

interface MapPolylineOverlayProps {
  path: GeoPoint[];
  strokeColor: string;
  strokeWeight?: number;
  strokeOpacity?: number;
}

export function MapPolylineOverlay({
  path,
  strokeColor,
  strokeWeight = 3,
  strokeOpacity = 0.75,
}: MapPolylineOverlayProps) {
  const map = useMap();
  const polylineRef = useRef<google.maps.Polyline | null>(null);

  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps?.Polyline) return;

    const poly = new google.maps.Polyline({
      map,
      path,
      strokeColor,
      strokeOpacity,
      strokeWeight,
      geodesic: true,
    });
    polylineRef.current = poly;

    return () => {
      poly.setMap(null);
      polylineRef.current = null;
    };
  }, [map]);

  useEffect(() => {
    const poly = polylineRef.current;
    if (!poly) return;
    poly.setPath(path);
    poly.setOptions({
      strokeColor,
      strokeWeight,
      strokeOpacity,
    });
  }, [path, strokeColor, strokeWeight, strokeOpacity]);

  return null;
}

export interface ComputedRouteSummary {
  distanceMeters: number;
  durationMillis: number;
  travelMode: 'DRIVING' | 'WALKING' | 'TWO_WHEELER';
}

interface LiveRouteOverlayProps {
  origin: GeoPoint | null;
  destination: GeoPoint | null;
  travelMode: 'DRIVING' | 'WALKING' | 'TWO_WHEELER';
  onRouteCalculated: (summary: ComputedRouteSummary | null, errorMsg: string | null) => void;
}

export function LiveRouteOverlay({
  origin,
  destination,
  travelMode,
  onRouteCalculated,
}: LiveRouteOverlayProps) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);

  useEffect(() => {
    // Clear existing polylines
    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];

    if (!map || !routesLib || !origin || !destination) {
      onRouteCalculated(null, null);
      return;
    }

    let cancelled = false;

    const request = {
      origin: {lat: origin.lat, lng: origin.lng},
      destination: {lat: destination.lat, lng: destination.lng},
      travelMode,
      fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
    };

    const routeClass = (routesLib as unknown as {
      Route?: {
        computeRoutes?: (req: unknown) => Promise<{routes?: Array<{
          distanceMeters?: number;
          durationMillis?: number;
          viewport?: google.maps.LatLngBounds;
          createPolylines?: () => google.maps.Polyline[];
        }>}>;
      };
    }).Route;

    if (!routeClass || typeof routeClass.computeRoutes !== 'function') {
      onRouteCalculated(null, 'Layanan Routes API belum siap pada browser.');
      return;
    }

    routeClass
      .computeRoutes(request)
      .then((response) => {
        if (cancelled) return;
        const routes = response?.routes;
        if (!routes || routes.length === 0) {
          onRouteCalculated(null, 'Rute jalan tidak ditemukan antara kedua lokasi.');
          return;
        }

        const primaryRoute = routes[0];
        if (typeof primaryRoute.createPolylines === 'function') {
          const newPolylines = primaryRoute.createPolylines();
          newPolylines.forEach((polyline) => {
            polyline.setOptions({
              strokeColor: '#0ea5e9',
              strokeWeight: 5,
              strokeOpacity: 0.9,
            });
            polyline.setMap(map);
          });
          polylinesRef.current = newPolylines;
        }

        if (primaryRoute.viewport) {
          map.fitBounds(primaryRoute.viewport, 64);
        }

        onRouteCalculated(
          {
            distanceMeters: primaryRoute.distanceMeters ?? 0,
            durationMillis: primaryRoute.durationMillis ?? 0,
            travelMode,
          },
          null
        );
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        checkAndDispatchQuotaError(err);
        const msg = err instanceof Error ? err.message : 'Gagal menghitung rute.';
        onRouteCalculated(null, msg);
      });

    return () => {
      cancelled = true;
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, [map, routesLib, origin?.lat, origin?.lng, destination?.lat, destination?.lng, travelMode]);

  return null;
}

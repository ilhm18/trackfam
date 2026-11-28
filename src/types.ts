export type ConsentStatus = 'pending' | 'granted' | 'revoked' | 'paused';

export type ShareDuration = '1h' | '8h' | '24h' | 'always';

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface LocationSnapshot {
  lat: number;
  lng: number;
  accuracyMeters: number;
  speedKmh: number | null;
  heading: number | null;
  altitudeMeters: number | null;
  batteryLevel: number | null;
  isCharging: boolean | null;
  timestamp: number;
  source: 'gps' | 'manual_pin';
}

export interface TrackedMember {
  id: string;
  deviceCode?: string;
  circleCode: string;
  name: string;
  roleLabel: string; // e.g., "Keluarga", "Teman", "Rekan Kerja", "Perangkat Saya"
  avatarColor: string;
  consentStatus: ConsentStatus;
  shareDuration: ShareDuration;
  consentExpiresAt: number | null;
  consentGrantedAt: number | null;
  consentNote: string;
  isOnline: boolean;
  lastSeenAt: number;
  currentLocation: LocationSnapshot | null;
  locationHistory: LocationSnapshot[];
  insideGeofenceIds: string[];
}

export interface GeofenceZone {
  id: string;
  circleCode: string;
  name: string;
  category: 'home' | 'office' | 'school' | 'safe' | 'hazard';
  center: GeoPoint;
  radiusMeters: number;
  notifyOnEnter: boolean;
  notifyOnExit: boolean;
  notifyOnAccuracyDrop: boolean;
  createdByMemberId: string;
  createdAt: number;
}

export interface GpsAlertNotification {
  id: string;
  circleCode: string;
  memberId: string;
  memberName: string;
  type:
    | 'geofence_enter'
    | 'geofence_exit'
    | 'consent_granted'
    | 'consent_revoked'
    | 'consent_requested'
    | 'sos_signal'
    | 'low_battery'
    | 'gps_update';
  title: string;
  message: string;
  lat: number | null;
  lng: number | null;
  geofenceId?: string;
  geofenceName?: string;
  distanceMeters?: number;
  accuracyMeters?: number;
  timestamp: number;
  readByMemberIds: string[];
}

export interface ConsentRequestItem {
  id: string;
  circleCode: string;
  requesterId: string;
  requesterName: string;
  targetName: string;
  targetMemberId?: string;
  purpose: string;
  requestedDuration: ShareDuration;
  status: 'pending' | 'approved' | 'declined' | 'revoked';
  inviteCode: string;
  createdAt: number;
  respondedAt: number | null;
}

export interface CircleRoomState {
  circleCode: string;
  circleName: string;
  createdAt: number;
  members: TrackedMember[];
  geofences: GeofenceZone[];
  notifications: GpsAlertNotification[];
  consentRequests: ConsentRequestItem[];
}

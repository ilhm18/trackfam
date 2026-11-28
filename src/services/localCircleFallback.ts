import type {
  CircleRoomState,
  ConsentRequestItem,
  ConsentStatus,
  GeofenceZone,
  GeoPoint,
  GpsAlertNotification,
  LocationSnapshot,
  ShareDuration,
  TrackedMember,
} from '../types.ts';

const STORAGE_PREFIX = 'trackfam_circle_v1_';

function haversineMeters(a: GeoPoint, b: GeoPoint): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function durationToExpiry(duration: ShareDuration, now: number): number | null {
  switch (duration) {
    case '1h':
      return now + 3600 * 1000;
    case '8h':
      return now + 8 * 3600 * 1000;
    case '24h':
      return now + 24 * 3600 * 1000;
    case 'always':
      return null;
  }
}

function makeSnapshot(
  lat: number,
  lng: number,
  timestamp: number,
  batteryLevel = 90,
  isCharging = false
): LocationSnapshot {
  return {
    lat,
    lng,
    accuracyMeters: 10,
    speedKmh: 0,
    heading: 0,
    altitudeMeters: null,
    batteryLevel,
    isCharging,
    timestamp,
    source: 'gps',
  };
}

function createInitialLocalCircle(code: string): CircleRoomState {
  const normalized = code.trim().toUpperCase() || 'LK-2026';
  const now = Date.now();

  const homeZone: GeofenceZone = {
    id: `gf-home-${normalized}`,
    circleCode: normalized,
    name: 'Rumah Utama Keluarga',
    category: 'home',
    center: {lat: -6.2088, lng: 106.8456},
    radiusMeters: 400,
    notifyOnEnter: true,
    notifyOnExit: true,
    notifyOnAccuracyDrop: false,
    createdByMemberId: 'system',
    createdAt: now - 3600 * 1000 * 12,
  };

  const officeZone: GeofenceZone = {
    id: `gf-office-${normalized}`,
    circleCode: normalized,
    name: 'Kantor Sudirman Central',
    category: 'office',
    center: {lat: -6.2155, lng: 106.8224},
    radiusMeters: 350,
    notifyOnEnter: true,
    notifyOnExit: true,
    notifyOnAccuracyDrop: false,
    createdByMemberId: 'system',
    createdAt: now - 3600 * 1000 * 10,
  };

  const nadiaCurrent = makeSnapshot(-6.2092, 106.8461, now - 20 * 1000, 88, false);
  const rezaCurrent: LocationSnapshot = {
    lat: -6.2152,
    lng: 106.8229,
    accuracyMeters: 11.2,
    speedKmh: 24.5,
    heading: 215,
    altitudeMeters: 21,
    batteryLevel: 74,
    isCharging: true,
    timestamp: now - 15 * 1000,
    source: 'gps',
  };

  const demoMembers: TrackedMember[] = [
    {
      id: `mem-nadia-${normalized}`,
      circleCode: normalized,
      name: 'Nadia Putri',
      roleLabel: 'Keluarga · Izin Aktif',
      avatarColor: '#10b981',
      consentStatus: 'granted',
      shareDuration: 'always',
      consentGrantedAt: now - 3600 * 1000 * 5,
      consentExpiresAt: null,
      consentNote: 'Berbagi lokasi perjalanan pulang & zona aman rumah.',
      isOnline: true,
      lastSeenAt: now - 20 * 1000,
      currentLocation: nadiaCurrent,
      locationHistory: [
        makeSnapshot(-6.2112, 106.8428, now - 600 * 1000, 89, false),
        makeSnapshot(-6.2101, 106.8445, now - 300 * 1000, 88, false),
        nadiaCurrent,
      ],
      insideGeofenceIds: [homeZone.id],
    },
    {
      id: `mem-reza-${normalized}`,
      circleCode: normalized,
      name: 'Reza Mahendra',
      roleLabel: 'Keluarga · Perjalanan',
      avatarColor: '#0ea5e9',
      consentStatus: 'granted',
      shareDuration: '8h',
      consentGrantedAt: now - 3600 * 1000 * 2,
      consentExpiresAt: now + 3600 * 1000 * 6,
      consentNote: 'Izin pantau rute perjalanan menuju kantor.',
      isOnline: true,
      lastSeenAt: now - 15 * 1000,
      currentLocation: rezaCurrent,
      locationHistory: [
        makeSnapshot(-6.2189, 106.819, now - 540 * 1000, 72, true),
        makeSnapshot(-6.2168, 106.8211, now - 240 * 1000, 73, true),
        rezaCurrent,
      ],
      insideGeofenceIds: [officeZone.id],
    },
  ];

  return {
    circleCode: normalized,
    circleName: `Keluarga TrackFam (${normalized})`,
    createdAt: now - 3600 * 1000 * 24,
    members: demoMembers,
    geofences: [homeZone, officeZone],
    notifications: [
      {
        id: `notif-init-${now}`,
        circleCode: normalized,
        memberId: demoMembers[0].id,
        memberName: demoMembers[0].name,
        type: 'geofence_enter',
        title: 'Memasuki Zona Aman',
        message: `${demoMembers[0].name} berada di dalam radius Rumah Utama Keluarga.`,
        geofenceId: homeZone.id,
        geofenceName: homeZone.name,
        lat: -6.2092,
        lng: 106.8461,
        timestamp: now - 60 * 1000,
        readByMemberIds: [],
      },
    ],
    consentRequests: [],
  };
}

export function getLocalCircle(code: string): CircleRoomState {
  const normalized = (code || 'LK-2026').trim().toUpperCase();
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${normalized}`);
    if (raw) {
      return JSON.parse(raw) as CircleRoomState;
    }
  } catch {
    // fallback to default
  }
  const initial = createInitialLocalCircle(normalized);
  saveLocalCircle(initial);
  return initial;
}

export function saveLocalCircle(
  circle: CircleRoomState,
  skipSupabaseSync = false
): void {
  const normalized = circle.circleCode.trim().toUpperCase();
  try {
    localStorage.setItem(
      `${STORAGE_PREFIX}${normalized}`,
      JSON.stringify(circle)
    );
    if (typeof BroadcastChannel !== 'undefined') {
      const bc = new BroadcastChannel('trackfam_sync_channel');
      bc.postMessage({type: 'circle:updated', circle});
      bc.close();
    }
    if (!skipSupabaseSync) {
      const activeMemberId = localStorage.getItem('lacakkita_member_id');
      import('./supabaseCircleService.ts')
        .then(({syncCircleToSupabase}) => {
          void syncCircleToSupabase(circle, activeMemberId);
        })
        .catch(() => {});
    }
  } catch {
    // ignore quota errors
  }
}

export function seedInviterFromUrlIfPresent(
  code: string,
  params: URLSearchParams
): CircleRoomState {
  const circle = getLocalCircle(code);
  const inviterName = params.get('inviter')?.trim();
  const ilat = Number(params.get('ilat'));
  const ilng = Number(params.get('ilng'));
  const ibat = Number(params.get('ibat'));
  const irole = params.get('irole')?.trim() || 'Pengundang Keluarga';

  if (
    inviterName &&
    !Number.isNaN(ilat) &&
    !Number.isNaN(ilng) &&
    ilat !== 0 &&
    ilng !== 0
  ) {
    const now = Date.now();
    const existingInviter = circle.members.find(
      (m) => m.name.toLowerCase() === inviterName.toLowerCase()
    );
    const snap = makeSnapshot(
      ilat,
      ilng,
      now,
      !Number.isNaN(ibat) && ibat > 0 ? ibat : 92,
      false
    );

    if (!existingInviter) {
      const newInviter: TrackedMember = {
        id: `mem-inviter-${inviterName.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
        circleCode: circle.circleCode,
        name: inviterName,
        roleLabel: irole,
        avatarColor: '#0284c7',
        consentStatus: 'granted',
        shareDuration: 'always',
        consentGrantedAt: now,
        consentExpiresAt: null,
        consentNote: 'Membagikan lokasi melalui tautan undangan keluarga.',
        isOnline: true,
        lastSeenAt: now,
        currentLocation: snap,
        locationHistory: [snap],
        insideGeofenceIds: [],
      };
      circle.members.unshift(newInviter);
    } else {
      existingInviter.currentLocation = snap;
      existingInviter.lastSeenAt = now;
      existingInviter.isOnline = true;
    }
    saveLocalCircle(circle);
  }

  return circle;
}

export function localRegisterOrUpdateMember(
  code: string,
  payload: {
    id?: string;
    name: string;
    roleLabel?: string;
    avatarColor?: string;
    consentStatus?: ConsentStatus;
    shareDuration?: ShareDuration;
    consentNote?: string;
    requestId?: string;
  }
): {member: TrackedMember; circle: CircleRoomState} {
  const circle = getLocalCircle(code);
  const now = Date.now();
  const memberId =
    payload.id || `mem-${now}-${Math.random().toString(36).slice(2, 7)}`;
  let member = circle.members.find((m) => m.id === memberId);
  const duration: ShareDuration = payload.shareDuration || 'always';
  const status: ConsentStatus = payload.consentStatus || 'granted';

  const palette = [
    '#0284c7',
    '#10b981',
    '#f59e0b',
    '#ec4899',
    '#8b5cf6',
    '#06b6d4',
    '#f97316',
  ];
  const autoColor =
    payload.avatarColor ||
    palette[circle.members.length % palette.length] ||
    '#0284c7';

  const matchingReq = circle.consentRequests.find(
    (r) =>
      r.status === 'pending' &&
      ((payload.requestId && r.id === payload.requestId) ||
        r.targetName.toLowerCase() === payload.name.trim().toLowerCase())
  );
  if (matchingReq && status === 'granted') {
    matchingReq.status = 'approved';
    matchingReq.respondedAt = now;
  }

  if (!member) {
    member = {
      id: memberId,
      circleCode: circle.circleCode,
      name: payload.name.trim(),
      roleLabel: payload.roleLabel || 'Anggota Keluarga',
      avatarColor: autoColor,
      consentStatus: status,
      shareDuration: duration,
      consentGrantedAt: status === 'granted' ? now : null,
      consentExpiresAt:
        status === 'granted' ? durationToExpiry(duration, now) : null,
      consentNote:
        payload.consentNote ||
        'Izin berbagi lokasi real-time diberikan secara sadar.',
      isOnline: true,
      lastSeenAt: now,
      currentLocation: null,
      locationHistory: [],
      insideGeofenceIds: [],
    };
    circle.members.push(member);
  } else {
    member.name = payload.name.trim();
    if (payload.roleLabel) member.roleLabel = payload.roleLabel;
    member.consentStatus = status;
    member.shareDuration = duration;
    member.isOnline = true;
    member.lastSeenAt = now;
  }

  saveLocalCircle(circle);
  return {member, circle};
}

export function localPushMemberLocation(
  code: string,
  memberId: string,
  coords: {
    lat: number;
    lng: number;
    accuracyMeters: number;
    speedKmh: number | null;
    heading: number | null;
    batteryLevel?: number;
    isCharging?: boolean;
    source: 'gps' | 'manual_pin';
  }
): {circle: CircleRoomState; triggeredAlerts: GpsAlertNotification[]} {
  const circle = getLocalCircle(code);
  const member = circle.members.find((m) => m.id === memberId);
  const triggeredAlerts: GpsAlertNotification[] = [];
  if (!member || member.consentStatus !== 'granted') {
    return {circle, triggeredAlerts};
  }

  const now = Date.now();
  const prevBattery = member.currentLocation?.batteryLevel ?? 100;
  const batteryLevel =
    typeof coords.batteryLevel === 'number'
      ? Math.max(0, Math.min(100, Math.round(coords.batteryLevel)))
      : prevBattery;
  const isCharging =
    typeof coords.isCharging === 'boolean'
      ? coords.isCharging
      : (member.currentLocation?.isCharging ?? false);

  const newSnap: LocationSnapshot = {
    lat: coords.lat,
    lng: coords.lng,
    accuracyMeters: coords.accuracyMeters || 10,
    speedKmh: coords.speedKmh,
    heading: coords.heading,
    altitudeMeters: null,
    batteryLevel,
    isCharging,
    timestamp: now,
    source: coords.source,
  };

  member.currentLocation = newSnap;
  member.lastSeenAt = now;
  member.isOnline = true;
  member.locationHistory = [...member.locationHistory.slice(-24), newSnap];

  if (batteryLevel <= 20 && prevBattery > 20 && !isCharging) {
    const lowBatAlert: GpsAlertNotification = {
      id: `notif-${now}-bat`,
      circleCode: circle.circleCode,
      memberId: member.id,
      memberName: member.name,
      type: 'low_battery',
      title: `Baterai Lemah: ${member.name} (${batteryLevel}%)`,
      message: `Baterai perangkat ${member.name} tersisa ${batteryLevel}%.`,
      lat: coords.lat,
      lng: coords.lng,
      timestamp: now,
      readByMemberIds: [],
    };
    circle.notifications.unshift(lowBatAlert);
    triggeredAlerts.push(lowBatAlert);
  }

  const currentInsideIds: string[] = [];
  for (const gf of circle.geofences) {
    const dist = haversineMeters(
      {lat: coords.lat, lng: coords.lng},
      gf.center
    );
    const isInside = dist <= gf.radiusMeters;
    const wasInside = member.insideGeofenceIds.includes(gf.id);

    if (isInside) {
      currentInsideIds.push(gf.id);
      if (!wasInside && gf.notifyOnEnter) {
        const alert: GpsAlertNotification = {
          id: `notif-${now}-enter-${gf.id}`,
          circleCode: circle.circleCode,
          memberId: member.id,
          memberName: member.name,
          type: 'geofence_enter',
          title: `Masuk Zona: ${gf.name}`,
          message: `${member.name} memasuki ${gf.name}.`,
          geofenceId: gf.id,
          geofenceName: gf.name,
          lat: coords.lat,
          lng: coords.lng,
          timestamp: now,
          readByMemberIds: [],
        };
        circle.notifications.unshift(alert);
        triggeredAlerts.push(alert);
      }
    } else if (wasInside && gf.notifyOnExit) {
      const alert: GpsAlertNotification = {
        id: `notif-${now}-exit-${gf.id}`,
        circleCode: circle.circleCode,
        memberId: member.id,
        memberName: member.name,
        type: 'geofence_exit',
        title: `Keluar Zona: ${gf.name}`,
        message: `${member.name} meninggalkan ${gf.name}.`,
        geofenceId: gf.id,
        geofenceName: gf.name,
        lat: coords.lat,
        lng: coords.lng,
        timestamp: now,
        readByMemberIds: [],
      };
      circle.notifications.unshift(alert);
      triggeredAlerts.push(alert);
    }
  }

  member.insideGeofenceIds = currentInsideIds;
  saveLocalCircle(circle);
  return {circle, triggeredAlerts};
}

export function localUpdateBattery(
  code: string,
  memberId: string,
  batteryLevel: number,
  isCharging: boolean
): {circle: CircleRoomState; triggeredAlerts: GpsAlertNotification[]} {
  const circle = getLocalCircle(code);
  const member = circle.members.find((m) => m.id === memberId);
  const triggeredAlerts: GpsAlertNotification[] = [];
  if (!member) return {circle, triggeredAlerts};

  const now = Date.now();
  const prevLevel = member.currentLocation?.batteryLevel ?? 100;
  if (member.currentLocation) {
    member.currentLocation.batteryLevel = batteryLevel;
    member.currentLocation.isCharging = isCharging;
    member.currentLocation.timestamp = now;
  }

  if (batteryLevel <= 20 && prevLevel > 20 && !isCharging) {
    const alert: GpsAlertNotification = {
      id: `notif-${now}-bat`,
      circleCode: circle.circleCode,
      memberId: member.id,
      memberName: member.name,
      type: 'low_battery',
      title: `Baterai Lemah: ${member.name} (${batteryLevel}%)`,
      message: `Baterai perangkat ${member.name} tersisa ${batteryLevel}%.`,
      lat: member.currentLocation?.lat ?? null,
      lng: member.currentLocation?.lng ?? null,
      timestamp: now,
      readByMemberIds: [],
    };
    circle.notifications.unshift(alert);
    triggeredAlerts.push(alert);
  }

  saveLocalCircle(circle);
  return {circle, triggeredAlerts};
}

export function localUpdateConsent(
  code: string,
  memberId: string,
  consentStatus: ConsentStatus,
  shareDuration?: ShareDuration
): CircleRoomState {
  const circle = getLocalCircle(code);
  const member = circle.members.find((m) => m.id === memberId);
  if (member) {
    const now = Date.now();
    member.consentStatus = consentStatus;
    if (shareDuration) member.shareDuration = shareDuration;
    if (consentStatus === 'granted') {
      member.consentGrantedAt = now;
      member.consentExpiresAt = durationToExpiry(member.shareDuration, now);
    } else if (consentStatus === 'revoked') {
      member.currentLocation = null;
    }
    saveLocalCircle(circle);
  }
  return circle;
}

export function localDeleteMember(
  code: string,
  memberId: string
): CircleRoomState {
  const circle = getLocalCircle(code);
  circle.members = circle.members.filter((m) => m.id !== memberId);
  saveLocalCircle(circle);
  return circle;
}

export function localCreateConsentRequest(
  code: string,
  payload: {
    requesterId: string;
    requesterName: string;
    targetName: string;
    purpose: string;
    requestedDuration: ShareDuration;
  }
): {consentRequest: ConsentRequestItem; circle: CircleRoomState} {
  const circle = getLocalCircle(code);
  const now = Date.now();
  const inviteCode = `${circle.circleCode}-${Math.random()
    .toString(36)
    .substring(2, 6)
    .toUpperCase()}`;
  const item: ConsentRequestItem = {
    id: `req-${now}-${Math.random().toString(36).slice(2, 6)}`,
    circleCode: circle.circleCode,
    requesterId: payload.requesterId,
    requesterName: payload.requesterName,
    targetName: payload.targetName,
    purpose: payload.purpose,
    requestedDuration: payload.requestedDuration,
    status: 'pending',
    inviteCode,
    createdAt: now,
    respondedAt: null,
  };
  circle.consentRequests.unshift(item);
  saveLocalCircle(circle);
  return {consentRequest: item, circle};
}

export function localRespondConsentRequest(
  code: string,
  requestId: string,
  payload: {
    decision: 'approved' | 'declined';
    roleLabel?: string;
    initialLat?: number;
    initialLng?: number;
    accuracyMeters?: number;
  }
): {member: TrackedMember | null; circle: CircleRoomState} {
  const circle = getLocalCircle(code);
  const reqItem = circle.consentRequests.find((r) => r.id === requestId);
  const now = Date.now();
  let createdMember: TrackedMember | null = null;

  if (reqItem) {
    reqItem.status = payload.decision;
    reqItem.respondedAt = now;
    if (payload.decision === 'approved') {
      const hasCoords =
        typeof payload.initialLat === 'number' &&
        typeof payload.initialLng === 'number';
      const initialSnap: LocationSnapshot | null = hasCoords
        ? {
            lat: payload.initialLat!,
            lng: payload.initialLng!,
            accuracyMeters: payload.accuracyMeters || 11,
            speedKmh: 0,
            heading: 0,
            altitudeMeters: null,
            batteryLevel: 94,
            isCharging: false,
            timestamp: now,
            source: 'gps',
          }
        : null;

      const newMember: TrackedMember = {
        id: `mem-${now}-${Math.random().toString(36).slice(2, 6)}`,
        circleCode: circle.circleCode,
        name: reqItem.targetName,
        roleLabel: payload.roleLabel || 'Anggota Keluarga',
        avatarColor: '#10b981',
        consentStatus: 'granted',
        shareDuration: reqItem.requestedDuration,
        consentGrantedAt: now,
        consentExpiresAt: durationToExpiry(reqItem.requestedDuration, now),
        consentNote: reqItem.purpose,
        isOnline: true,
        lastSeenAt: now,
        currentLocation: initialSnap,
        locationHistory: initialSnap ? [initialSnap] : [],
        insideGeofenceIds: [],
      };
      circle.members.push(newMember);
      createdMember = newMember;
    }
    saveLocalCircle(circle);
  }
  return {member: createdMember, circle};
}

export function localCreateGeofence(
  code: string,
  payload: {
    name: string;
    category: GeofenceZone['category'];
    center: GeoPoint;
    radiusMeters: number;
    notifyOnEnter: boolean;
    notifyOnExit: boolean;
    createdByMemberId: string;
  }
): {geofence: GeofenceZone; circle: CircleRoomState} {
  const circle = getLocalCircle(code);
  const geofence: GeofenceZone = {
    id: `gf-${Date.now()}`,
    circleCode: circle.circleCode,
    ...payload,
    notifyOnAccuracyDrop: false,
    createdAt: Date.now(),
  };
  circle.geofences.push(geofence);
  saveLocalCircle(circle);
  return {geofence, circle};
}

export function localUpdateGeofence(
  code: string,
  geofenceId: string,
  center: GeoPoint,
  radiusMeters: number
): CircleRoomState {
  const circle = getLocalCircle(code);
  const gf = circle.geofences.find((g) => g.id === geofenceId);
  if (gf) {
    gf.center = center;
    gf.radiusMeters = radiusMeters;
    saveLocalCircle(circle);
  }
  return circle;
}

export function localDeleteGeofence(
  code: string,
  geofenceId: string
): CircleRoomState {
  const circle = getLocalCircle(code);
  circle.geofences = circle.geofences.filter((g) => g.id !== geofenceId);
  saveLocalCircle(circle);
  return circle;
}

export function localSendSos(
  code: string,
  memberId: string
): {circle: CircleRoomState; alert: GpsAlertNotification | null} {
  const circle = getLocalCircle(code);
  const member = circle.members.find((m) => m.id === memberId);
  if (!member) return {circle, alert: null};
  const now = Date.now();
  const alert: GpsAlertNotification = {
    id: `notif-sos-${now}`,
    circleCode: circle.circleCode,
    memberId: member.id,
    memberName: member.name,
    type: 'sos_signal',
    title: `Sinyal Darurat / Check-In: ${member.name}`,
    message: `${member.name} mengirimkan sinyal darurat / check-in lokasi saat ini.`,
    lat: member.currentLocation?.lat ?? null,
    lng: member.currentLocation?.lng ?? null,
    timestamp: now,
    readByMemberIds: [],
  };
  circle.notifications.unshift(alert);
  saveLocalCircle(circle);
  return {circle, alert};
}

export function localClearNotifications(code: string): CircleRoomState {
  const circle = getLocalCircle(code);
  circle.notifications = [];
  saveLocalCircle(circle);
  return circle;
}

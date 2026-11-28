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

function isDummyDemoMember(member: {id?: string; name?: string}): boolean {
  const id = (member.id || '').toLowerCase();
  const name = (member.name || '').trim().toLowerCase();
  return (
    id.startsWith('mem-nadia-') ||
    id.startsWith('mem-reza-') ||
    id.startsWith('demo-') ||
    name === 'nadia putri' ||
    name === 'reza mahendra'
  );
}

function isDummyDemoGeofence(gf: {name?: string}): boolean {
  const name = (gf.name || '').trim().toLowerCase();
  return (
    name === 'rumah utama keluarga' || name === 'kantor sudirman central'
  );
}

function createInitialLocalCircle(code: string): CircleRoomState {
  const normalized = code.trim().toUpperCase() || 'TF-LOCAL';
  const now = Date.now();

  return {
    circleCode: normalized,
    circleName: `Keluarga ${normalized}`,
    createdAt: now,
    members: [],
    geofences: [],
    notifications: [],
    consentRequests: [],
  };
}

export function getLocalCircle(code: string): CircleRoomState {
  const normalized = (code || 'TF-LOCAL').trim().toUpperCase();
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${normalized}`);
    if (raw) {
      const parsed = JSON.parse(raw) as CircleRoomState;
      const origMembersLen = (parsed.members || []).length;
      const origGeofencesLen = (parsed.geofences || []).length;
      parsed.members = (parsed.members || []).filter(
        (m) => !isDummyDemoMember(m)
      );
      parsed.geofences = (parsed.geofences || []).filter(
        (g) => !isDummyDemoGeofence(g)
      );
      if (
        parsed.members.length !== origMembersLen ||
        parsed.geofences.length !== origGeofencesLen
      ) {
        saveLocalCircle(parsed, true);
      }
      return parsed;
    }
  } catch {
    // fallback to default
  }
  const initial = createInitialLocalCircle(normalized);
  saveLocalCircle(initial, true);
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
    deviceCode?: string;
    name: string;
    roleLabel?: string;
    avatarColor?: string;
    consentStatus?: ConsentStatus;
    shareDuration?: ShareDuration;
    consentNote?: string;
    requestId?: string;
  },
  skipSupabaseSync = false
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
      deviceCode: payload.deviceCode || memberId.toUpperCase(),
      circleCode: circle.circleCode,
      name: payload.name.trim(),
      roleLabel: payload.roleLabel || '🔥 Live',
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
    if (payload.deviceCode) member.deviceCode = payload.deviceCode;
    member.circleCode = circle.circleCode;
    if (payload.roleLabel) member.roleLabel = payload.roleLabel;
    member.consentStatus = status;
    member.shareDuration = duration;
    member.isOnline = true;
    member.lastSeenAt = now;
  }

  saveLocalCircle(circle, skipSupabaseSync);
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
  },
  fallbackProfile?: {
    name?: string;
    roleLabel?: string;
    deviceCode?: string;
  },
  skipSupabaseSync = false
): {circle: CircleRoomState; triggeredAlerts: GpsAlertNotification[]} {
  const circle = getLocalCircle(code);
  let member = circle.members.find((m) => m.id === memberId);
  const triggeredAlerts: GpsAlertNotification[] = [];
  const now = Date.now();

  // Self-heal if member was temporarily missing from local cache during a join/poll race
  if (!member && fallbackProfile) {
    const palette = [
      '#0284c7',
      '#10b981',
      '#f59e0b',
      '#ec4899',
      '#8b5cf6',
      '#06b6d4',
      '#f97316',
    ];
    member = {
      id: memberId,
      deviceCode:
        fallbackProfile.deviceCode ||
        `JOIN-${memberId.slice(-4).toUpperCase()}`,
      circleCode: circle.circleCode,
      name: (fallbackProfile.name || 'Anggota Keluarga').trim(),
      roleLabel: (fallbackProfile.roleLabel || '🔥 Live').trim(),
      avatarColor: palette[circle.members.length % palette.length] || '#10b981',
      consentStatus: 'granted',
      shareDuration: 'always',
      consentGrantedAt: now,
      consentExpiresAt: null,
      consentNote: 'Tersinkronisasi otomatis melalui GPS perangkat.',
      isOnline: true,
      lastSeenAt: now,
      currentLocation: null,
      locationHistory: [],
      insideGeofenceIds: [],
    };
    circle.members.push(member);
  }

  if (!member || member.consentStatus !== 'granted') {
    return {circle, triggeredAlerts};
  }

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
  saveLocalCircle(circle, skipSupabaseSync);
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
  memberId: string,
  customNote?: string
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
    title: customNote
      ? `Sapaan Zenly: ${member.name}`
      : `Sinyal Darurat / Check-In: ${member.name}`,
    message:
      customNote ||
      `${member.name} mengirimkan sinyal darurat / check-in lokasi saat ini.`,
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

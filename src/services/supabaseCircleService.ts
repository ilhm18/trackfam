import type {RealtimeChannel} from '@supabase/supabase-js';
import {getSupabaseClient, initSupabaseClient} from '../lib/supabase.ts';
import type {
  CircleRoomState,
  ConsentStatus,
  ShareDuration,
  TrackedMember,
} from '../types.ts';
import {getLocalCircle} from './localCircleFallback.ts';

interface SupabaseMemberRow {
  member_id: string;
  device_code?: string | null;
  circle_code: string;
  joined_via_code?: string | null;
  name: string;
  role_label: string;
  avatar_color: string;
  consent_status: string;
  share_duration: string;
  lat: number | null;
  lng: number | null;
  accuracy_meters: number | null;
  speed_kmh: number | null;
  heading: number | null;
  battery_level: number | null;
  is_charging: boolean | null;
  is_online: boolean | null;
  last_seen_at: number | null;
}

const activeChannels = new Map<string, RealtimeChannel>();
const subscribedChannelFlags = new Set<string>();
let runtimeConfigChecked = false;

export async function ensureSupabaseInitialized(): Promise<boolean> {
  if (getSupabaseClient()) return true;
  if (runtimeConfigChecked) return Boolean(getSupabaseClient());
  runtimeConfigChecked = true;
  try {
    const res = await fetch('/api/config/public');
    if (res.ok) {
      const data = (await res.json()) as {
        supabaseUrl?: string;
        supabaseAnonKey?: string;
      };
      if (data.supabaseUrl && data.supabaseAnonKey) {
        initSupabaseClient(data.supabaseUrl, data.supabaseAnonKey);
      }
    }
  } catch {
    // Ignore on static hosts
  }
  return Boolean(getSupabaseClient());
}

function isDummyDemoMember(member: {
  id?: string;
  member_id?: string;
  name?: string;
}): boolean {
  const id = (member.id || member.member_id || '').toLowerCase();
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

function rowToTrackedMember(
  row: SupabaseMemberRow,
  normalizedCircleCode: string,
  existing?: TrackedMember | null
): TrackedMember {
  const nowMs = Math.round(Number(row.last_seen_at) || Date.now());
  const latNum =
    row.lat !== null && row.lat !== undefined ? Number(row.lat) : null;
  const lngNum =
    row.lng !== null && row.lng !== undefined ? Number(row.lng) : null;
  const hasCoords =
    typeof latNum === 'number' &&
    typeof lngNum === 'number' &&
    !Number.isNaN(latNum) &&
    !Number.isNaN(lngNum);

  // In Zenly mode: 'granted' = Live GPS, 'paused' = Frozen (keep last coordinate visible), 'revoked' = Ghost (hide location)
  const showLocationOnMap =
    row.consent_status === 'granted' || row.consent_status === 'paused';

  const snap =
    hasCoords && showLocationOnMap
      ? {
          lat: latNum,
          lng: lngNum,
          accuracyMeters: Number(row.accuracy_meters) || 12,
          speedKmh:
            row.speed_kmh !== null && row.speed_kmh !== undefined
              ? Number(row.speed_kmh)
              : 0,
          heading:
            row.heading !== null && row.heading !== undefined
              ? Number(row.heading)
              : null,
          altitudeMeters: null,
          batteryLevel:
            typeof row.battery_level === 'number'
              ? Math.max(0, Math.min(100, Math.round(row.battery_level)))
              : 92,
          isCharging: Boolean(row.is_charging),
          timestamp: nowMs,
          source: 'gps' as const,
        }
      : null;

  const prevHistory = existing?.locationHistory || [];
  let nextHistory = prevHistory;
  if (snap) {
    const lastHist = prevHistory[prevHistory.length - 1];
    const changedEnough =
      !lastHist ||
      Math.abs(lastHist.lat - snap.lat) > 0.00001 ||
      Math.abs(lastHist.lng - snap.lng) > 0.00001;
    nextHistory = changedEnough
      ? [...prevHistory.slice(-40), snap]
      : prevHistory.length > 0
        ? prevHistory
        : [snap];
  }

  return {
    id: row.member_id,
    deviceCode: (row.device_code || row.member_id || normalizedCircleCode)
      .trim()
      .toUpperCase(),
    circleCode: normalizedCircleCode,
    name: row.name,
    roleLabel: row.role_label || '🔥 Live',
    avatarColor: row.avatar_color || existing?.avatarColor || '#0284c7',
    consentStatus: (row.consent_status as ConsentStatus) || 'granted',
    shareDuration: (row.share_duration as ShareDuration) || 'always',
    consentGrantedAt: existing?.consentGrantedAt ?? nowMs,
    consentExpiresAt: existing?.consentExpiresAt ?? null,
    consentNote:
      existing?.consentNote ||
      'Tersinkronisasi real-time melalui Supabase.',
    isOnline: row.is_online !== false,
    lastSeenAt: nowMs,
    currentLocation: snap,
    locationHistory: nextHistory,
    insideGeofenceIds: existing?.insideGeofenceIds ?? [],
  };
}

export function mergeMembersIntoCircle(
  baseCircle: CircleRoomState,
  incomingMembers: TrackedMember[]
): CircleRoomState {
  const byId = new Map<string, TrackedMember>();
  for (const m of baseCircle.members) {
    if (!isDummyDemoMember(m)) {
      byId.set(m.id, m);
    }
  }
  for (const inc of incomingMembers) {
    if (isDummyDemoMember(inc)) continue;
    const prev = byId.get(inc.id);
    if (!prev) {
      byId.set(inc.id, inc);
      continue;
    }

    const incTime = inc.lastSeenAt || 0;
    const prevTime = prev.lastSeenAt || 0;
    const incHasLoc = Boolean(inc.currentLocation);
    const prevHasLoc = Boolean(prev.currentLocation);

    // Prefer incoming if newer timestamp, OR if incoming brings a location that prev didn't have (when same/close timestamp)
    const shouldTakeIncoming =
      incTime >= prevTime ||
      (incHasLoc && !prevHasLoc && inc.consentStatus !== 'revoked');

    if (shouldTakeIncoming) {
      // Preserve accumulated breadcrumb trail
      const mergedHistory =
        inc.locationHistory && inc.locationHistory.length >= (prev.locationHistory?.length || 0)
          ? inc.locationHistory
          : inc.currentLocation
            ? [...(prev.locationHistory || []).slice(-40), inc.currentLocation]
            : prev.locationHistory || [];

      byId.set(inc.id, {
        ...prev,
        ...inc,
        // Don't accidentally drop an existing location if incoming update has null location while status is still granted
        currentLocation:
          inc.consentStatus === 'revoked'
            ? null
            : inc.currentLocation || prev.currentLocation,
        locationHistory: mergedHistory,
      });
    }
  }
  return {
    ...baseCircle,
    geofences: (baseCircle.geofences || []).filter(
      (g) => !isDummyDemoGeofence(g)
    ),
    members: Array.from(byId.values()),
  };
}

/**
 * Safely merges a remote Supabase snapshot with local state so an in-flight join
 * or fresher local GPS tick for `currentMemberId` is NEVER wiped out by a stale poll.
 */
export function mergeRemoteCircleWithLocal(
  remoteCircle: CircleRoomState,
  localCircle: CircleRoomState | null,
  currentMemberId: string | null
): {circle: CircleRoomState; selfMissingRemotely: boolean} {
  if (
    !localCircle ||
    localCircle.circleCode.toUpperCase() !== remoteCircle.circleCode.toUpperCase()
  ) {
    return {circle: remoteCircle, selfMissingRemotely: false};
  }

  const localSelf = currentMemberId
    ? localCircle.members.find((m) => m.id === currentMemberId) || null
    : null;
  const remoteSelf = currentMemberId
    ? remoteCircle.members.find((m) => m.id === currentMemberId) || null
    : null;

  const selfMissingRemotely = Boolean(localSelf && !remoteSelf);

  // Preserve locationHistory from localCircle for remote members
  const enrichedRemoteMembers = remoteCircle.members.map((rm) => {
    const prevLocal = localCircle.members.find((lm) => lm.id === rm.id);
    if (!prevLocal) return rm;
    const mergedHist =
      rm.currentLocation && prevLocal.locationHistory.length > 0
        ? (() => {
            const last =
              prevLocal.locationHistory[prevLocal.locationHistory.length - 1];
            const moved =
              !last ||
              Math.abs(last.lat - rm.currentLocation.lat) > 0.00001 ||
              Math.abs(last.lng - rm.currentLocation.lng) > 0.00001;
            return moved
              ? [...prevLocal.locationHistory.slice(-40), rm.currentLocation]
              : prevLocal.locationHistory;
          })()
        : rm.locationHistory.length > 0
          ? rm.locationHistory
          : prevLocal.locationHistory;

    return {
      ...rm,
      locationHistory: mergedHist,
    };
  });

  let mergedCircle: CircleRoomState = {
    ...remoteCircle,
    members: enrichedRemoteMembers,
  };

  // Never lose our own device if local state is fresher or remote hasn't persisted our join yet
  if (localSelf) {
    const localHasNewerData =
      !remoteSelf ||
      (localSelf.lastSeenAt || 0) > (remoteSelf.lastSeenAt || 0) ||
      (Boolean(localSelf.currentLocation) && !remoteSelf.currentLocation);

    if (localHasNewerData) {
      mergedCircle = mergeMembersIntoCircle(mergedCircle, [localSelf]);
    }
  }

  return {circle: mergedCircle, selfMissingRemotely};
}

export async function fetchCircleFromSupabase(
  circleCode: string
): Promise<CircleRoomState | null> {
  const normalized = circleCode.trim().toUpperCase();
  if (!normalized) return null;
  await ensureSupabaseInitialized();
  const supabase = getSupabaseClient();
  if (!supabase) return null;

  try {
    const [circleRes, membersResInitial] = await Promise.all([
      supabase
        .from('trackfam_circles')
        .select('*')
        .eq('circle_code', normalized)
        .maybeSingle(),
      supabase
        .from('trackfam_members')
        .select('*')
        .or(`circle_code.eq.${normalized},device_code.eq.${normalized}`),
    ]);

    // Fallback if user's Supabase DB hasn't added the device_code column yet
    let memberRows = membersResInitial.data;
    if (membersResInitial.error) {
      const fallbackRes = await supabase
        .from('trackfam_members')
        .select('*')
        .eq('circle_code', normalized);
      memberRows = fallbackRes.data;
    }

    const circleRow = circleRes.data;

    const baseCircle: CircleRoomState =
      circleRow?.state_json &&
      typeof circleRow.state_json === 'object' &&
      'circleCode' in circleRow.state_json
        ? (circleRow.state_json as CircleRoomState)
        : getLocalCircle(normalized);

    baseCircle.circleCode = normalized;
    baseCircle.members = (baseCircle.members || []).filter(
      (m) => !isDummyDemoMember(m)
    );
    baseCircle.geofences = (baseCircle.geofences || []).filter(
      (g) => !isDummyDemoGeofence(g)
    );

    if (Array.isArray(memberRows) && memberRows.length > 0) {
      const typedRows = memberRows as SupabaseMemberRow[];
      const demoRowIds = typedRows
        .filter((row) => isDummyDemoMember(row))
        .map((row) => row.member_id);

      if (demoRowIds.length > 0) {
        void supabase
          .from('trackfam_members')
          .delete()
          .in('member_id', demoRowIds);
      }

      const convertedMembers: TrackedMember[] = typedRows
        .filter((row) => !isDummyDemoMember(row))
        .map((row) => {
          const existing = baseCircle.members.find(
            (m) => m.id === row.member_id
          );
          return rowToTrackedMember(row, normalized, existing);
        });

      return {
        ...baseCircle,
        members: convertedMembers,
      };
    }

    return circleRow ? baseCircle : null;
  } catch {
    return null;
  }
}

export interface CodeOwnerPreview {
  found: boolean;
  inputCode: string;
  resolvedCircleCode: string;
  ownerName: string | null;
  circleName: string | null;
  memberCount: number;
  memberNames: string[];
}

export async function lookupCodeOwnerInSupabase(
  rawCode: string
): Promise<CodeOwnerPreview> {
  const cleaned = rawCode.trim().toUpperCase();
  const fallback: CodeOwnerPreview = {
    found: false,
    inputCode: cleaned,
    resolvedCircleCode: cleaned,
    ownerName: null,
    circleName: null,
    memberCount: 0,
    memberNames: [],
  };
  if (!cleaned || cleaned.length < 3) return fallback;

  await ensureSupabaseInitialized();
  const supabase = getSupabaseClient();
  if (!supabase) return fallback;

  try {
    const [membersRes, circlesRes] = await Promise.all([
      supabase
        .from('trackfam_members')
        .select('member_id, device_code, circle_code, name')
        .or(`device_code.eq.${cleaned},circle_code.eq.${cleaned}`),
      supabase
        .from('trackfam_circles')
        .select('circle_code, circle_name, owner_device_code, owner_name')
        .or(`circle_code.eq.${cleaned},owner_device_code.eq.${cleaned}`)
        .limit(1),
    ]);

    let rawMemberData = membersRes.data;
    if (membersRes.error) {
      const fb = await supabase
        .from('trackfam_members')
        .select('member_id, circle_code, name')
        .eq('circle_code', cleaned);
      rawMemberData = fb.data as typeof membersRes.data;
    }

    const matchedMembers = (
      (rawMemberData as Array<{
        member_id: string;
        device_code?: string | null;
        circle_code: string;
        name: string;
      }>) || []
    ).filter((r) => !isDummyDemoMember(r));

    const matchedCircle =
      Array.isArray(circlesRes.data) && circlesRes.data.length > 0
        ? (circlesRes.data[0] as {
            circle_code: string;
            circle_name?: string | null;
            owner_device_code?: string | null;
            owner_name?: string | null;
          })
        : null;

    if (matchedMembers.length === 0 && !matchedCircle) {
      return fallback;
    }

    const exactDeviceOwner = matchedMembers.find(
      (r) =>
        typeof r.device_code === 'string' &&
        r.device_code.toUpperCase() === cleaned
    );

    const resolvedCircleCode = (
      exactDeviceOwner?.circle_code ||
      matchedMembers[0]?.circle_code ||
      matchedCircle?.circle_code ||
      cleaned
    ).toUpperCase();

    let allCircleMembers = matchedMembers;
    if (resolvedCircleCode) {
      const {data: fullRows} = await supabase
        .from('trackfam_members')
        .select('member_id, device_code, circle_code, name')
        .eq('circle_code', resolvedCircleCode);
      if (Array.isArray(fullRows) && fullRows.length > 0) {
        allCircleMembers = (
          fullRows as Array<{
            member_id: string;
            device_code?: string | null;
            circle_code: string;
            name: string;
          }>
        ).filter((r) => !isDummyDemoMember(r));
      }
    }

    const ownerName =
      matchedCircle?.owner_name ||
      exactDeviceOwner?.name ||
      allCircleMembers[0]?.name ||
      null;

    return {
      found: true,
      inputCode: cleaned,
      resolvedCircleCode,
      ownerName,
      circleName: matchedCircle?.circle_name || `Keluarga ${resolvedCircleCode}`,
      memberCount: allCircleMembers.length,
      memberNames: allCircleMembers.map((m) => m.name).slice(0, 5),
    };
  } catch {
    return fallback;
  }
}

export async function connectToDeviceCodeInSupabase(
  targetInputCode: string,
  myMemberId: string | null,
  myDeviceCode: string,
  myOldCircleCode: string
): Promise<{
  resolvedCircleCode: string;
  ownerName: string | null;
  circle: CircleRoomState | null;
}> {
  const cleanedTarget = targetInputCode.trim().toUpperCase();
  const cleanedMyDevice = myDeviceCode.trim().toUpperCase();
  const cleanedOldCircle = myOldCircleCode.trim().toUpperCase();

  await ensureSupabaseInitialized();
  const supabase = getSupabaseClient();
  if (!supabase) {
    return {resolvedCircleCode: cleanedTarget, ownerName: null, circle: null};
  }

  let resolvedCircleCode = cleanedTarget;
  let ownerName: string | null = null;

  try {
    const [membersRes, circlesRes] = await Promise.all([
      supabase
        .from('trackfam_members')
        .select('member_id, device_code, circle_code, name')
        .or(`device_code.eq.${cleanedTarget},circle_code.eq.${cleanedTarget}`),
      supabase
        .from('trackfam_circles')
        .select('circle_code, owner_device_code, owner_name')
        .or(`circle_code.eq.${cleanedTarget},owner_device_code.eq.${cleanedTarget}`)
        .limit(1),
    ]);

    let rawRows = membersRes.data;
    if (membersRes.error) {
      const fb = await supabase
        .from('trackfam_members')
        .select('member_id, circle_code, name')
        .eq('circle_code', cleanedTarget);
      rawRows = fb.data as typeof membersRes.data;
    }

    const matchedRows = (
      (rawRows as Array<{
        member_id: string;
        device_code?: string | null;
        circle_code: string;
        name: string;
      }>) || []
    ).filter((r) => !isDummyDemoMember(r));

    const matchedCircle =
      Array.isArray(circlesRes.data) && circlesRes.data.length > 0
        ? (circlesRes.data[0] as {
            circle_code: string;
            owner_device_code?: string | null;
            owner_name?: string | null;
          })
        : null;

    if (matchedRows.length > 0) {
      const exactDeviceMatch = matchedRows.find(
        (r) =>
          typeof r.device_code === 'string' &&
          r.device_code.toUpperCase() === cleanedTarget
      );
      if (exactDeviceMatch?.circle_code) {
        resolvedCircleCode = exactDeviceMatch.circle_code.toUpperCase();
        ownerName = matchedCircle?.owner_name || exactDeviceMatch.name || null;
      } else if (matchedRows[0]?.circle_code) {
        resolvedCircleCode = matchedRows[0].circle_code.toUpperCase();
        ownerName = matchedCircle?.owner_name || matchedRows[0].name || null;
      }
    } else if (matchedCircle?.circle_code) {
      resolvedCircleCode = matchedCircle.circle_code.toUpperCase();
      ownerName = matchedCircle.owner_name || null;
    }

    // Move my device (and any members already connected with myOldCircleCode) into resolvedCircleCode
    const orFilters: string[] = [];
    if (cleanedMyDevice) {
      orFilters.push(`device_code.eq.${cleanedMyDevice}`);
    }
    if (myMemberId) {
      orFilters.push(`member_id.eq.${myMemberId}`);
    }
    if (cleanedOldCircle && cleanedOldCircle !== resolvedCircleCode) {
      orFilters.push(`circle_code.eq.${cleanedOldCircle}`);
    }

    if (orFilters.length > 0) {
      const {error: moveErr} = await supabase
        .from('trackfam_members')
        .update({
          circle_code: resolvedCircleCode,
          joined_via_code: cleanedTarget,
          updated_at: new Date().toISOString(),
        })
        .or(orFilters.join(','));

      if (moveErr) {
        await supabase
          .from('trackfam_members')
          .update({
            circle_code: resolvedCircleCode,
            updated_at: new Date().toISOString(),
          })
          .or(orFilters.join(','));
      }
    }

    // Ensure the target device owner row also points to resolvedCircleCode
    await supabase
      .from('trackfam_members')
      .update({
        circle_code: resolvedCircleCode,
        updated_at: new Date().toISOString(),
      })
      .eq('device_code', cleanedTarget);

    const freshCircle = await fetchCircleFromSupabase(resolvedCircleCode);
    return {
      resolvedCircleCode,
      ownerName,
      circle: freshCircle,
    };
  } catch {
    return {resolvedCircleCode, ownerName, circle: null};
  }
}

/**
 * Broadcasts a single member's live state over the active Supabase Realtime Channel
 * so peer devices (like User 1 when User 2 joins) receive it in <100ms.
 */
export function announceMemberToActiveChannel(
  circleCode: string,
  member: TrackedMember
): void {
  const normalized = circleCode.trim().toUpperCase();
  if (!normalized || !member) return;
  const ch = activeChannels.get(normalized);
  if (!ch || !subscribedChannelFlags.has(normalized)) return;

  const normalizedMember: TrackedMember = {
    ...member,
    circleCode: normalized,
  };

  ch.send({
    type: 'broadcast',
    event: 'member:update',
    payload: {circleCode: normalized, member: normalizedMember},
  }).catch(() => {});

  ch.track({member: normalizedMember, updatedAt: Date.now()}).catch(() => {});
}

export async function syncCircleToSupabase(
  circle: CircleRoomState,
  activeMemberId?: string | null,
  options?: {
    ownerDeviceCode?: string;
    ownerName?: string;
    joinedViaCode?: string;
    skipCircleUpsert?: boolean;
  }
): Promise<void> {
  const normalized = circle.circleCode.trim().toUpperCase();
  if (!normalized) return;
  await ensureSupabaseInitialized();
  const supabase = getSupabaseClient();
  if (!supabase) return;

  const activeMe = activeMemberId
    ? circle.members.find((m) => m.id === activeMemberId) || null
    : null;

  // 1. Broadcast immediately over Supabase Realtime Channel for instant bidirectional peer-to-peer sync
  const ch = activeChannels.get(normalized);
  if (ch && subscribedChannelFlags.has(normalized)) {
    if (activeMe) {
      const normalizedMe: TrackedMember = {
        ...activeMe,
        circleCode: normalized,
      };
      ch.send({
        type: 'broadcast',
        event: 'member:update',
        payload: {circleCode: normalized, member: normalizedMe},
      }).catch(() => {});
      ch.track({member: normalizedMe, updatedAt: Date.now()}).catch(() => {});
    }

    if (!options?.skipCircleUpsert) {
      ch.send({
        type: 'broadcast',
        event: 'circle:sync',
        payload: {circle: {...circle, circleCode: normalized}},
      }).catch(() => {});
    }
  }

  // 2. Persist to Supabase Postgres tables (trackfam_circles & trackfam_members)
  try {
    if (!options?.skipCircleUpsert) {
      const circlePayload: Record<string, unknown> = {
        circle_code: normalized,
        circle_name: circle.circleName,
        state_json: {...circle, circleCode: normalized},
        updated_at: new Date().toISOString(),
      };
      if (options?.ownerDeviceCode) {
        circlePayload.owner_device_code = options.ownerDeviceCode.toUpperCase();
      }
      if (options?.ownerName) {
        circlePayload.owner_name = options.ownerName;
      }

      const {error: circleErr} = await supabase
        .from('trackfam_circles')
        .upsert(circlePayload, {onConflict: 'circle_code'});

      if (circleErr) {
        await supabase.from('trackfam_circles').upsert(
          {
            circle_code: normalized,
            circle_name: circle.circleName,
            state_json: {...circle, circleCode: normalized},
            updated_at: new Date().toISOString(),
          },
          {onConflict: 'circle_code'}
        );
      }
    }

    // Only upsert the active/modified member so Device A NEVER overwrites Device B's fresh coordinates
    const targetMembers = activeMemberId
      ? circle.members.filter((m) => m.id === activeMemberId)
      : circle.members;

    const membersToUpsert = targetMembers.map((m) => {
      const rawBattery = m.currentLocation?.batteryLevel;
      const safeBattery =
        typeof rawBattery === 'number' && !Number.isNaN(rawBattery)
          ? Math.max(0, Math.min(100, Math.round(rawBattery)))
          : 92;

      return {
        member_id: m.id,
        device_code: (m.deviceCode || m.id || normalized).trim().toUpperCase(),
        circle_code: normalized,
        joined_via_code: options?.joinedViaCode
          ? options.joinedViaCode.trim().toUpperCase()
          : null,
        name: m.name,
        role_label: m.roleLabel || '🔥 Live',
        avatar_color: m.avatarColor || '#0284c7',
        consent_status: m.consentStatus || 'granted',
        share_duration: m.shareDuration || 'always',
        lat:
          typeof m.currentLocation?.lat === 'number' &&
          !Number.isNaN(m.currentLocation.lat)
            ? m.currentLocation.lat
            : null,
        lng:
          typeof m.currentLocation?.lng === 'number' &&
          !Number.isNaN(m.currentLocation.lng)
            ? m.currentLocation.lng
            : null,
        accuracy_meters:
          typeof m.currentLocation?.accuracyMeters === 'number' &&
          !Number.isNaN(m.currentLocation.accuracyMeters)
            ? m.currentLocation.accuracyMeters
            : null,
        speed_kmh:
          typeof m.currentLocation?.speedKmh === 'number' &&
          !Number.isNaN(m.currentLocation.speedKmh)
            ? m.currentLocation.speedKmh
            : null,
        heading:
          typeof m.currentLocation?.heading === 'number' &&
          !Number.isNaN(m.currentLocation.heading)
            ? m.currentLocation.heading
            : null,
        battery_level: safeBattery,
        is_charging: Boolean(m.currentLocation?.isCharging),
        is_online: m.isOnline !== false,
        last_seen_at: Math.round(Number(m.lastSeenAt) || Date.now()),
        updated_at: new Date().toISOString(),
      };
    });

    if (membersToUpsert.length > 0) {
      const {error} = await supabase
        .from('trackfam_members')
        .upsert(membersToUpsert, {onConflict: 'member_id'});

      // Graceful fallback if the user hasn't migrated joined_via_code / device_code columns yet
      if (error) {
        const noJoinedVia = membersToUpsert.map(
          ({joined_via_code: _jv, ...rest}) => rest
        );
        const {error: err2} = await supabase
          .from('trackfam_members')
          .upsert(noJoinedVia, {onConflict: 'member_id'});
        if (err2) {
          const legacyMembers = noJoinedVia.map(
            ({device_code: _dc, ...rest}) => rest
          );
          const {error: err3} = await supabase
            .from('trackfam_members')
            .upsert(legacyMembers, {onConflict: 'member_id'});
          if (err3) {
            console.warn('[TrackFam] Supabase member upsert failed:', err3.message);
          }
        }
      }
    }
  } catch (err) {
    console.warn('[TrackFam] Supabase sync warning:', err);
  }
}

export async function removeMemberFromSupabase(
  circleCode: string,
  memberId: string,
  updatedCircle: CircleRoomState
): Promise<void> {
  await ensureSupabaseInitialized();
  const supabase = getSupabaseClient();
  if (!supabase) return;
  try {
    await supabase
      .from('trackfam_members')
      .delete()
      .eq('member_id', memberId);
    await syncCircleToSupabase(updatedCircle);
  } catch {
    // Ignore if table not created yet
  }
}

export function subscribeToSupabaseCircle(
  circleCode: string,
  getCurrentState: () => {
    circle: CircleRoomState | null;
    currentMemberId: string | null;
  },
  onCircleUpdate: (updatedCircle: CircleRoomState) => void
): () => void {
  const normalized = circleCode.trim().toUpperCase();
  if (!normalized) {
    return () => {};
  }
  let cancelled = false;
  let cleanupFn: (() => void) | null = null;

  void ensureSupabaseInitialized().then(() => {
    if (cancelled) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const existing = activeChannels.get(normalized);
    if (existing) {
      subscribedChannelFlags.delete(normalized);
      supabase.removeChannel(existing);
      activeChannels.delete(normalized);
    }

    const channel = supabase.channel(`trackfam:${normalized}`, {
      config: {
        broadcast: {self: false},
      },
    });

    const applyIncomingMembers = (incomingMembers: TrackedMember[]) => {
      if (cancelled || incomingMembers.length === 0) return;
      const current = getCurrentState().circle || getLocalCircle(normalized);
      onCircleUpdate(mergeMembersIntoCircle(current, incomingMembers));
    };

    channel
      // 1. Instant single-member live GPS / profile update
      .on('broadcast', {event: 'member:update'}, (payload) => {
        const incomingMember = payload?.payload?.member as
          | TrackedMember
          | undefined;
        const payloadCode = (
          (payload?.payload?.circleCode as string | undefined) ||
          incomingMember?.circleCode ||
          ''
        )
          .trim()
          .toUpperCase();
        if (!incomingMember || payloadCode !== normalized) return;
        applyIncomingMembers([
          {...incomingMember, circleCode: normalized},
        ]);
      })
      // 2. Peer handshake: when User 2 joins, User 1 immediately merges User 2 AND replies with User 1's own live state
      .on('broadcast', {event: 'peer:hello'}, (payload) => {
        const peerMember = payload?.payload?.member as
          | TrackedMember
          | undefined;
        const payloadCode = (
          (payload?.payload?.circleCode as string | undefined) ||
          peerMember?.circleCode ||
          ''
        )
          .trim()
          .toUpperCase();
        if (payloadCode !== normalized) return;

        if (peerMember) {
          applyIncomingMembers([{...peerMember, circleCode: normalized}]);
        }

        // Reply immediately with our own current device state so the newcomer sees us too
        const {circle, currentMemberId} = getCurrentState();
        if (circle && currentMemberId) {
          const me = circle.members.find((m) => m.id === currentMemberId);
          if (me) {
            channel
              .send({
                type: 'broadcast',
                event: 'member:update',
                payload: {
                  circleCode: normalized,
                  member: {...me, circleCode: normalized},
                },
              })
              .catch(() => {});
          }
        }
      })
      // 3. Full circle metadata sync (geofences, notifications, members)
      .on('broadcast', {event: 'circle:sync'}, (payload) => {
        const incoming = payload?.payload?.circle as
          | CircleRoomState
          | undefined;
        if (
          !incoming ||
          incoming.circleCode.trim().toUpperCase() !== normalized
        ) {
          return;
        }
        const {circle: current, currentMemberId} = getCurrentState();
        if (current) {
          const merged = mergeMembersIntoCircle(current, incoming.members);
          onCircleUpdate({
            ...merged,
            geofences:
              incoming.geofences && incoming.geofences.length > 0
                ? incoming.geofences
                : merged.geofences,
            notifications:
              incoming.notifications && incoming.notifications.length > 0
                ? incoming.notifications
                : merged.notifications,
          });
        } else {
          const {circle: safeMerged} = mergeRemoteCircleWithLocal(
            incoming,
            current,
            currentMemberId
          );
          onCircleUpdate(safeMerged);
        }
      })
      // 4. Presence sync & join (immediate awareness of all connected peers)
      .on('presence', {event: 'sync'}, () => {
        const presenceState = channel.presenceState<{
          member?: TrackedMember;
          updatedAt?: number;
        }>();
        const onlineMembers: TrackedMember[] = [];
        for (const key of Object.keys(presenceState)) {
          const list = presenceState[key];
          for (const item of list) {
            if (
              item.member &&
              item.member.circleCode.trim().toUpperCase() === normalized
            ) {
              onlineMembers.push({...item.member, circleCode: normalized});
            }
          }
        }
        if (onlineMembers.length > 0) {
          applyIncomingMembers(onlineMembers);
        }
      })
      // 5. Postgres Changes on trackfam_members (DIRECT payload merge — zero extra round-trip!)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'trackfam_members',
          filter: `circle_code=eq.${normalized}`,
        },
        (payload) => {
          if (cancelled) return;
          const {circle: current} = getCurrentState();
          const base = current || getLocalCircle(normalized);

          if (payload.eventType === 'DELETE') {
            const deletedId = (payload.old as {member_id?: string})?.member_id;
            if (deletedId) {
              onCircleUpdate({
                ...base,
                members: base.members.filter((m) => m.id !== deletedId),
              });
            }
            return;
          }

          const newRow = payload.new as SupabaseMemberRow | undefined;
          if (newRow && newRow.member_id && !isDummyDemoMember(newRow)) {
            const existing = base.members.find(
              (m) => m.id === newRow.member_id
            );
            const updatedMember = rowToTrackedMember(
              newRow,
              normalized,
              existing
            );
            onCircleUpdate(mergeMembersIntoCircle(base, [updatedMember]));
          }
        }
      )
      // 6. Postgres Changes on trackfam_circles (geofences & circle metadata updates)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'trackfam_circles',
          filter: `circle_code=eq.${normalized}`,
        },
        async () => {
          if (cancelled) return;
          const fresh = await fetchCircleFromSupabase(normalized);
          if (fresh && !cancelled) {
            const {circle: current, currentMemberId} = getCurrentState();
            const {circle: safeMerged} = mergeRemoteCircleWithLocal(
              fresh,
              current,
              currentMemberId
            );
            onCircleUpdate(safeMerged);
          }
        }
      )
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          subscribedChannelFlags.add(normalized);
          const {circle, currentMemberId} = getCurrentState();
          const me =
            circle && currentMemberId
              ? circle.members.find((m) => m.id === currentMemberId) || null
              : null;

          if (me) {
            const normalizedMe: TrackedMember = {
              ...me,
              circleCode: normalized,
            };
            await channel
              .track({member: normalizedMe, updatedAt: Date.now()})
              .catch(() => {});
            await channel
              .send({
                type: 'broadcast',
                event: 'peer:hello',
                payload: {circleCode: normalized, member: normalizedMe},
              })
              .catch(() => {});
          } else {
            await channel
              .send({
                type: 'broadcast',
                event: 'peer:hello',
                payload: {circleCode: normalized},
              })
              .catch(() => {});
          }

          // Reconcile full DB state once subscribed without wiping local self
          const fresh = await fetchCircleFromSupabase(normalized);
          if (fresh && !cancelled) {
            const latest = getCurrentState();
            const {circle: safeMerged, selfMissingRemotely} =
              mergeRemoteCircleWithLocal(
                fresh,
                latest.circle,
                latest.currentMemberId
              );
            onCircleUpdate(safeMerged);
            if (selfMissingRemotely && latest.currentMemberId) {
              void syncCircleToSupabase(safeMerged, latest.currentMemberId, {
                skipCircleUpsert: true,
              });
            }
          }
        } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR') {
          subscribedChannelFlags.delete(normalized);
        }
      });

    activeChannels.set(normalized, channel);
    cleanupFn = () => {
      subscribedChannelFlags.delete(normalized);
      activeChannels.delete(normalized);
      supabase.removeChannel(channel);
    };
  });

  return () => {
    cancelled = true;
    if (cleanupFn) cleanupFn();
  };
}

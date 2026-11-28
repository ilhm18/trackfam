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
    if (!prev || (inc.lastSeenAt || 0) >= (prev.lastSeenAt || 0)) {
      byId.set(inc.id, inc);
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

export async function fetchCircleFromSupabase(
  circleCode: string
): Promise<CircleRoomState | null> {
  const normalized = circleCode.trim().toUpperCase();
  if (!normalized) return null;
  await ensureSupabaseInitialized();
  const supabase = getSupabaseClient();
  if (!supabase) return null;

  try {
    const [circleRes, membersRes] = await Promise.all([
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

    const circleRow = circleRes.data;
    const memberRows = membersRes.data;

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
          const nowMs = Number(row.last_seen_at) || Date.now();
          const hasCoords =
            typeof row.lat === 'number' &&
            typeof row.lng === 'number' &&
            !Number.isNaN(row.lat) &&
            !Number.isNaN(row.lng);

          // In Zenly mode: 'granted' = Live GPS, 'paused' = Frozen (keep last coordinate visible), 'revoked' = Ghost (hide location)
          const showLocationOnMap =
            row.consent_status === 'granted' || row.consent_status === 'paused';

          const snap =
            hasCoords && showLocationOnMap
              ? {
                  lat: row.lat!,
                  lng: row.lng!,
                  accuracyMeters: row.accuracy_meters ?? 12,
                  speedKmh: row.speed_kmh ?? 0,
                  heading: row.heading ?? null,
                  altitudeMeters: null,
                  batteryLevel: row.battery_level ?? 92,
                  isCharging: Boolean(row.is_charging),
                  timestamp: nowMs,
                  source: 'gps' as const,
                }
              : null;

          return {
            id: row.member_id,
            deviceCode: row.device_code || row.circle_code || normalized,
            circleCode: normalized,
            name: row.name,
            roleLabel: row.role_label || '🔥 Live',
            avatarColor: row.avatar_color || '#0284c7',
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
            locationHistory: existing?.locationHistory?.length
              ? snap
                ? [...existing.locationHistory.slice(-40), snap]
                : existing.locationHistory
              : snap
                ? [snap]
                : [],
            insideGeofenceIds: existing?.insideGeofenceIds ?? [],
          };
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

    const matchedMembers = (
      (membersRes.data as Array<{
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

    // Fetch all members currently in that resolved circle for accurate count & names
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
      exactDeviceOwner?.name ||
      matchedCircle?.owner_name ||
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
    // 1. Check both trackfam_members and trackfam_circles for targetInputCode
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

    const matchedRows = (
      (membersRes.data as Array<{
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
        ownerName = exactDeviceMatch.name || null;
      } else if (matchedRows[0]?.circle_code) {
        resolvedCircleCode = matchedRows[0].circle_code.toUpperCase();
        ownerName = matchedRows[0].name || null;
      }
    } else if (matchedCircle?.circle_code) {
      resolvedCircleCode = matchedCircle.circle_code.toUpperCase();
      ownerName = matchedCircle.owner_name || null;
    }

    // 2. Move my device (and any members already connected with myOldCircleCode) into resolvedCircleCode so both families/devices merge seamlessly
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

    // Also ensure any member whose device_code === cleanedTarget has circle_code === resolvedCircleCode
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

export async function syncCircleToSupabase(
  circle: CircleRoomState,
  activeMemberId?: string | null,
  options?: {
    ownerDeviceCode?: string;
    ownerName?: string;
    joinedViaCode?: string;
  }
): Promise<void> {
  const normalized = circle.circleCode.trim().toUpperCase();
  if (!normalized) return;
  await ensureSupabaseInitialized();
  const supabase = getSupabaseClient();
  if (!supabase) return;

  // 1. Broadcast immediately over Supabase Realtime Channel for instant peer-to-peer sync
  const ch = activeChannels.get(normalized);
  if (ch) {
    ch.send({
      type: 'broadcast',
      event: 'circle:sync',
      payload: {circle},
    }).catch(() => {});

    if (activeMemberId) {
      const me = circle.members.find((m) => m.id === activeMemberId);
      if (me) {
        ch.track({member: me, updatedAt: Date.now()}).catch(() => {});
      }
    }
  }

  // 2. Persist to Supabase Postgres tables (trackfam_circles & trackfam_members)
  try {
    const circlePayload: Record<string, unknown> = {
      circle_code: normalized,
      circle_name: circle.circleName,
      state_json: circle,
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
      // Fallback if user hasn't run the SQL migration adding owner_device_code / owner_name yet
      await supabase.from('trackfam_circles').upsert(
        {
          circle_code: normalized,
          circle_name: circle.circleName,
          state_json: circle,
          updated_at: new Date().toISOString(),
        },
        {onConflict: 'circle_code'}
      );
    }

    // Only upsert the active/modified member so Device A never overwrites Device B's fresh coordinates
    const targetMembers = activeMemberId
      ? circle.members.filter((m) => m.id === activeMemberId)
      : circle.members;

    const membersToUpsert = targetMembers.map((m) => ({
      member_id: m.id,
      device_code: m.deviceCode || normalized,
      circle_code: normalized,
      joined_via_code: options?.joinedViaCode || null,
      name: m.name,
      role_label: m.roleLabel,
      avatar_color: m.avatarColor,
      consent_status: m.consentStatus,
      share_duration: m.shareDuration,
      lat: m.currentLocation?.lat ?? null,
      lng: m.currentLocation?.lng ?? null,
      accuracy_meters: m.currentLocation?.accuracyMeters ?? null,
      speed_kmh: m.currentLocation?.speedKmh ?? null,
      heading: m.currentLocation?.heading ?? null,
      battery_level: m.currentLocation?.batteryLevel ?? 92,
      is_charging: Boolean(m.currentLocation?.isCharging),
      is_online: m.isOnline,
      last_seen_at: m.lastSeenAt || Date.now(),
      updated_at: new Date().toISOString(),
    }));

    if (membersToUpsert.length > 0) {
      const {error} = await supabase
        .from('trackfam_members')
        .upsert(membersToUpsert, {onConflict: 'member_id'});

      // Fallback if the user hasn't run the new SQL with joined_via_code / device_code column yet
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
          await supabase
            .from('trackfam_members')
            .upsert(legacyMembers, {onConflict: 'member_id'});
        }
      }
    }
  } catch {
    // Table might not be created yet; Realtime Broadcast + Presence still works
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
      supabase.removeChannel(existing);
      activeChannels.delete(normalized);
    }

    const channel = supabase.channel(`trackfam:${normalized}`, {
      config: {
        broadcast: {self: false},
      },
    });

    channel
      .on('broadcast', {event: 'circle:sync'}, (payload) => {
        const incoming = payload?.payload?.circle as
          | CircleRoomState
          | undefined;
        if (!incoming || incoming.circleCode !== normalized) return;
        const current = getCurrentState().circle;
        if (current) {
          onCircleUpdate(mergeMembersIntoCircle(current, incoming.members));
        } else {
          onCircleUpdate(incoming);
        }
      })
      .on('presence', {event: 'sync'}, () => {
        const presenceState = channel.presenceState<{
          member?: TrackedMember;
          updatedAt?: number;
        }>();
        const onlineMembers: TrackedMember[] = [];
        for (const key of Object.keys(presenceState)) {
          const list = presenceState[key];
          for (const item of list) {
            if (item.member && item.member.circleCode === normalized) {
              onlineMembers.push(item.member);
            }
          }
        }
        if (onlineMembers.length > 0) {
          const current =
            getCurrentState().circle || getLocalCircle(normalized);
          onCircleUpdate(mergeMembersIntoCircle(current, onlineMembers));
        }
      })
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'trackfam_members',
          filter: `circle_code=eq.${normalized}`,
        },
        async () => {
          const fresh = await fetchCircleFromSupabase(normalized);
          if (fresh) {
            onCircleUpdate(fresh);
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'trackfam_circles',
          filter: `circle_code=eq.${normalized}`,
        },
        async () => {
          const fresh = await fetchCircleFromSupabase(normalized);
          if (fresh) {
            onCircleUpdate(fresh);
          }
        }
      )
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          const {circle, currentMemberId} = getCurrentState();
          if (circle && currentMemberId) {
            const me = circle.members.find((m) => m.id === currentMemberId);
            if (me) {
              await channel
                .track({member: me, updatedAt: Date.now()})
                .catch(() => {});
            }
          }
        }
      });

    activeChannels.set(normalized, channel);
    cleanupFn = () => {
      activeChannels.delete(normalized);
      supabase.removeChannel(channel);
    };
  });

  return () => {
    cancelled = true;
    if (cleanupFn) cleanupFn();
  };
}

import React, {useState, useEffect, useRef, useCallback, useMemo} from 'react';
import {APIProvider} from '@vis.gl/react-google-maps';
import {
  ShieldCheck,
  ShieldOff,
  ShieldAlert,
  Navigation,
  MapPin,
  Bell,
  BellRing,
  UserPlus,
  Radio,
  Crosshair,
  Trash2,
  Check,
  X,
  Copy,
  Sun,
  Moon,
  Volume2,
  VolumeX,
  RefreshCw,
  AlertTriangle,
  Plus,
  Battery,
  BatteryCharging,
  BatteryLow,
  BatteryMedium,
  BatteryFull,
  Zap,
  Share2,
  Users,
  Link2,
  MessageCircle,
  ExternalLink,
} from 'lucide-react';
import type {
  CircleRoomState,
  ConsentStatus,
  GeofenceZone,
  GeoPoint,
  GpsAlertNotification,
  ShareDuration,
  TrackedMember,
} from './types.ts';
import {
  LiveGpsMap,
  type MapClickInteractionMode,
} from './components/LiveGpsMap.tsx';
import type {SelectedPlaceResult} from './components/PlaceSearchBox.tsx';
import {
  getLocalCircle,
  localClearNotifications,
  localCreateConsentRequest,
  localCreateGeofence,
  localDeleteGeofence,
  localDeleteMember,
  localPushMemberLocation,
  localRegisterOrUpdateMember,
  localRespondConsentRequest,
  localSendSos,
  localUpdateBattery,
  localUpdateConsent,
  localUpdateGeofence,
  saveLocalCircle,
  seedInviterFromUrlIfPresent,
} from './services/localCircleFallback.ts';
import {
  announceMemberToActiveChannel,
  connectToDeviceCodeInSupabase,
  fetchCircleFromSupabase,
  lookupCodeOwnerInSupabase,
  mergeMembersIntoCircle,
  mergeRemoteCircleWithLocal,
  removeMemberFromSupabase,
  subscribeToSupabaseCircle,
  syncCircleToSupabase,
  type CodeOwnerPreview,
} from './services/supabaseCircleService.ts';

function generateFreshDeviceCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `TF-${suffix}`;
}

function getSavedDeviceCode(): string {
  const saved = localStorage.getItem('trackfam_device_code');
  if (saved && saved.trim().length >= 4) {
    return saved.trim().toUpperCase();
  }
  return '';
}

function getOrCreateDeviceMemberId(): string {
  const saved = localStorage.getItem('lacakkita_member_id');
  if (saved && saved.trim().length >= 4) {
    return saved.trim();
  }
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let rand = '';
  for (let i = 0; i < 8; i++) {
    rand += chars[Math.floor(Math.random() * chars.length)];
  }
  const created = `dev-${rand}`;
  localStorage.setItem('lacakkita_member_id', created);
  return created;
}

function extractConnectCode(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  if (trimmed.includes('http://') || trimmed.includes('https://') || trimmed.includes('?')) {
    try {
      const normalizedUrl = trimmed.startsWith('http')
        ? trimmed
        : `https://trackfam.local/${trimmed.replace(/^\/+/, '')}`;
      const parsed = new URL(normalizedUrl);
      const fromParam =
        parsed.searchParams.get('connect') || parsed.searchParams.get('circle');
      if (fromParam && fromParam.trim()) {
        return fromParam.trim().toUpperCase();
      }
    } catch {
      const match = trimmed.match(/[?&](?:connect|circle)=([A-Za-z0-9_-]+)/i);
      if (match?.[1]) {
        return match[1].trim().toUpperCase();
      }
    }
  }
  return trimmed.toUpperCase().replace(/\s+/g, '');
}

const GOOGLE_MAPS_API_KEY =
  (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';

type WorkspaceSection = 'map' | 'consent' | 'geofence' | 'alerts';

function getShareableBaseUrl(): string {
  // Convert developer preview origin (ais-dev-*) to public shared origin (ais-pre-*) so external family members can open the link on their own devices
  const origin = window.location.origin.replace('//ais-dev-', '//ais-pre-');
  return `${origin}${window.location.pathname}`;
}

function getBatteryVisuals(level: number | null, isCharging: boolean | null) {
  const pct =
    typeof level === 'number'
      ? Math.max(0, Math.min(100, Math.round(level)))
      : 92;
  const charging = Boolean(isCharging);
  const isLow = pct <= 20 && !charging;

  let IconComponent = Battery;
  if (charging) {
    IconComponent = BatteryCharging;
  } else if (pct <= 20) {
    IconComponent = BatteryLow;
  } else if (pct <= 50) {
    IconComponent = BatteryMedium;
  } else if (pct >= 80) {
    IconComponent = BatteryFull;
  }

  const textColor = isLow
    ? 'text-rose-600 dark:text-rose-400'
    : charging
      ? 'text-emerald-600 dark:text-emerald-400'
      : pct <= 50
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-emerald-600 dark:text-emerald-400';

  const barColor = isLow
    ? 'bg-rose-500'
    : charging
      ? 'bg-emerald-500'
      : pct <= 50
        ? 'bg-amber-500'
        : 'bg-emerald-500';

  const statusText = charging
    ? 'Mengisi Daya'
    : isLow
      ? 'Baterai Lemah'
      : pct <= 50
        ? 'Daya Sedang'
        : 'Daya Optimal';

  return {pct, charging, isLow, IconComponent, textColor, barColor, statusText};
}

function computeDistanceMeters(a: GeoPoint, b: GeoPoint): number {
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

function formatDistance(meters: number): string {
  if (meters < 1000) {
    return `${Math.round(meters)} m`;
  }
  return `${(meters / 1000).toFixed(2)} km`;
}

function formatDurationLabel(d: ShareDuration): string {
  switch (d) {
    case '1h':
      return '1 Jam';
    case '8h':
      return '8 Jam';
    case '24h':
      return '24 Jam';
    case 'always':
      return 'Selalu Aktif';
  }
}

function formatConsentStatusLabel(status: ConsentStatus): string {
  switch (status) {
    case 'granted':
      return '🟢 Live GPS';
    case 'paused':
      return '❄️ Lokasi Beku';
    case 'revoked':
      return '👻 Mode Hantu';
    case 'pending':
      return 'Menunggu Persetujuan';
  }
}

function playNotificationTone(type: GpsAlertNotification['type']) {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as {webkitAudioContext: typeof AudioContext})
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (
      type === 'sos_signal' ||
      type === 'geofence_exit' ||
      type === 'low_battery'
    ) {
      osc.frequency.setValueAtTime(740, ctx.currentTime);
      osc.frequency.setValueAtTime(520, ctx.currentTime + 0.14);
    } else {
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.12);
    }

    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.32);
    osc.start();
    osc.stop(ctx.currentTime + 0.32);
  } catch {
    // Ignore audio context restrictions if user hasn't interacted yet
  }
}

export default function App() {
  // Mandatory GMP Demo Key Quota State
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);

  useEffect(() => {
    const handleQuotaExceeded = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    return () => {
      window.removeEventListener('gmp-quota-exceeded', handleQuotaExceeded);
    };
  }, []);

  // Theme State (Clean, airy Light Mode default for easy viewing, synced with document.documentElement)
  const [isDark, setIsDark] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [isDark]);

  // Clean UI Collapse States for a simpler, uncluttered look
  const [isEditingMyProfile, setIsEditingMyProfile] = useState(false);
  const [expandedMemberToolsId, setExpandedMemberToolsId] = useState<
    string | null
  >(null);

  // Active Navigation Section
  const [activeSection, setActiveSection] = useState<WorkspaceSection>('map');

  // Unique Per-Device Code — KOSONG pada pertama kali dibuka sampai user klik "Buat Kode Unik"
  const [myDeviceCode, setMyDeviceCode] = useState<string>(() =>
    getSavedDeviceCode()
  );
  const [pendingNewCode, setPendingNewCode] = useState<string>(() =>
    getSavedDeviceCode()
  );
  const [copiedDeviceCode, setCopiedDeviceCode] = useState(false);

  // Active Family Circle Code — KOSONG pada pertama kali dibuka (kecuali membuka link undangan atau sudah pernah membuat/gabung kode)
  const [circleCode, setCircleCode] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get('connect') || params.get('circle');
    if (fromUrl && fromUrl.trim()) {
      return fromUrl.trim().toUpperCase();
    }
    const saved = localStorage.getItem('lacakkita_circle_code');
    if (saved && saved.trim() && saved.trim().toUpperCase() !== 'LK-2026') {
      return saved.trim().toUpperCase();
    }
    return getSavedDeviceCode();
  });
  const circleCodeRef = useRef<string>(circleCode);
  useEffect(() => {
    circleCodeRef.current = circleCode;
  }, [circleCode]);

  const [connectCodeInput, setConnectCodeInput] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get('connect') || params.get('circle');
    return fromUrl ? fromUrl.trim().toUpperCase() : '';
  });
  const [isConnectingCode, setIsConnectingCode] = useState(false);

  const [currentMemberId, setCurrentMemberId] = useState<string | null>(() =>
    localStorage.getItem('lacakkita_member_id')
  );
  const currentMemberIdRef = useRef<string | null>(currentMemberId);
  useEffect(() => {
    currentMemberIdRef.current = currentMemberId;
  }, [currentMemberId]);

  const [myProfileName, setMyProfileName] = useState<string>(
    () => localStorage.getItem('lacakkita_member_name') || 'Perangkat Saya'
  );
  const myProfileNameRef = useRef<string>(myProfileName);
  useEffect(() => {
    myProfileNameRef.current = myProfileName;
  }, [myProfileName]);

  const [myRoleLabel, setMyRoleLabel] = useState<string>(
    () => localStorage.getItem('lacakkita_member_role') || '🔥 Live'
  );
  const myRoleLabelRef = useRef<string>(myRoleLabel);
  useEffect(() => {
    myRoleLabelRef.current = myRoleLabel;
  }, [myRoleLabel]);

  const myDeviceCodeRef = useRef<string>(myDeviceCode);
  useEffect(() => {
    myDeviceCodeRef.current = myDeviceCode;
  }, [myDeviceCode]);

  const [myShareDuration, setMyShareDuration] = useState<ShareDuration>('always');

  // Server-Synchronized Circle State
  const [circleState, setCircleState] = useState<CircleRoomState | null>(null);
  const [wsConnected, setWsConnected] = useState(false);

  // Hardware GPS Watch State & Web Battery Status API
  const [isGpsSharingActive, setIsGpsSharingActive] = useState(false);
  const [gpsStatusMessage, setGpsStatusMessage] = useState<string>(
    'Siap menghubungkan sensor GPS perangkat'
  );
  const [myBatteryLevel, setMyBatteryLevel] = useState<number>(92);
  const [myIsCharging, setMyIsCharging] = useState<boolean>(false);
  const myBatteryRef = useRef<{level: number; charging: boolean}>({
    level: 92,
    charging: false,
  });

  useEffect(() => {
    myBatteryRef.current = {level: myBatteryLevel, charging: myIsCharging};
  }, [myBatteryLevel, myIsCharging]);

  useEffect(() => {
    interface BatteryManagerLike extends EventTarget {
      level: number;
      charging: boolean;
      addEventListener: (type: string, listener: () => void) => void;
      removeEventListener: (type: string, listener: () => void) => void;
    }
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<BatteryManagerLike>;
    };
    if (typeof nav.getBattery !== 'function') return;

    let batteryObj: BatteryManagerLike | null = null;
    const syncBattery = () => {
      if (!batteryObj) return;
      const pct = Math.round(batteryObj.level * 100);
      setMyBatteryLevel(pct);
      setMyIsCharging(Boolean(batteryObj.charging));
    };

    nav
      .getBattery()
      .then((bat) => {
        batteryObj = bat;
        syncBattery();
        bat.addEventListener('levelchange', syncBattery);
        bat.addEventListener('chargingchange', syncBattery);
      })
      .catch(() => {});

    return () => {
      if (batteryObj) {
        batteryObj.removeEventListener('levelchange', syncBattery);
        batteryObj.removeEventListener('chargingchange', syncBattery);
      }
    };
  }, []);

  const [soundAlertsEnabled, setSoundAlertsEnabled] = useState(true);
  const [browserNotifPermission, setBrowserNotifPermission] =
    useState<NotificationPermission>(() =>
      typeof Notification !== 'undefined' ? Notification.permission : 'default'
    );

  // Map Selection & Camera State
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [selectedGeofenceId, setSelectedGeofenceId] = useState<string | null>(
    null
  );
  const [memberFilter, setMemberFilter] = useState<
    'all' | 'granted' | 'revoked'
  >('all');
  const [showHistoryTrail, setShowHistoryTrail] = useState(true);
  const [interactionMode, setInteractionMode] =
    useState<MapClickInteractionMode>('normal');
  const [manualTargetMemberId, setManualTargetMemberId] = useState<
    string | null
  >(null);

  const [focusPoint, setFocusPoint] = useState<GeoPoint | null>({
    lat: -6.2088,
    lng: 106.8456,
  });
  const [focusZoom, setFocusZoom] = useState<number | null>(13);
  const [focusTrigger, setFocusTrigger] = useState(0);

  // Live Route State
  const [routeTargetMember, setRouteTargetMember] =
    useState<TrackedMember | null>(null);
  const [travelMode, setTravelMode] = useState<
    'DRIVING' | 'WALKING' | 'TWO_WHEELER'
  >('DRIVING');

  // Modal / Form States
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteTargetName, setInviteTargetName] = useState('');
  const [invitePurpose, setInvitePurpose] = useState(
    'Saling berbagi lokasi real-time & notifikasi zona aman keluarga'
  );
  const [inviteDuration, setInviteDuration] = useState<ShareDuration>('always');

  // Share Family Link Modal State
  const [showShareLinkModal, setShowShareLinkModal] = useState(false);
  const [shareLinkContext, setShareLinkContext] = useState<{
    targetName?: string;
    requestId?: string;
    duration?: ShareDuration;
    purpose?: string;
  } | null>(null);
  const [copiedShareModalLink, setCopiedShareModalLink] = useState(false);

  // Incoming Family Link Recipient Onboarding Modal State
  const [incomingInviteParams] = useState<{
    isJoinLink: boolean;
    inviterName: string;
    targetName: string;
    requestId: string;
    duration: ShareDuration;
  }>(() => {
    const params = new URLSearchParams(window.location.search);
    const joinFlag =
      params.get('join') === '1' ||
      Boolean(params.get('connect')) ||
      Boolean(params.get('reqId')) ||
      Boolean(params.get('target'));
    const rawDur = params.get('duration');
    const validDuration: ShareDuration =
      rawDur === '1h' || rawDur === '8h' || rawDur === '24h' || rawDur === 'always'
        ? rawDur
        : 'always';
    return {
      isJoinLink: joinFlag,
      inviterName: params.get('inviter') || 'Anggota Keluarga',
      targetName: params.get('target') || '',
      requestId: params.get('reqId') || '',
      duration: validDuration,
    };
  });

  const [showJoinConsentModal, setShowJoinConsentModal] = useState<boolean>(
    () =>
      incomingInviteParams.isJoinLink ||
      !circleCode ||
      !localStorage.getItem('lacakkita_onboarded')
  );
  const [onboardingMode, setOnboardingMode] = useState<'create' | 'join'>(() =>
    incomingInviteParams.isJoinLink ? 'join' : 'create'
  );
  const [codeOwnerPreview, setCodeOwnerPreview] =
    useState<CodeOwnerPreview | null>(null);
  const [isCheckingOwnerCode, setIsCheckingOwnerCode] = useState(false);
  const [joinName, setJoinName] = useState<string>(() => {
    if (incomingInviteParams.targetName) {
      return incomingInviteParams.targetName;
    }
    const saved = localStorage.getItem('lacakkita_member_name');
    return saved && saved !== 'Perangkat Utama' ? saved : '';
  });
  const [joinRole, setJoinRole] = useState<string>(() => {
    const saved = localStorage.getItem('lacakkita_member_role');
    return saved && saved !== 'Pemilik Lingkaran' ? saved : '🔥 Live';
  });
  const [joinDuration, setJoinDuration] = useState<ShareDuration>(
    () => incomingInviteParams.duration || 'always'
  );
  const [isJoiningSubmitting, setIsJoiningSubmitting] = useState(false);

  // Live Supabase lookup of the target code owner when user is in "Gabung Kode / Link" mode
  useEffect(() => {
    if (!showJoinConsentModal || onboardingMode !== 'join') {
      setCodeOwnerPreview(null);
      setIsCheckingOwnerCode(false);
      return;
    }
    const extracted = extractConnectCode(connectCodeInput);
    if (!extracted || extracted.length < 4) {
      setCodeOwnerPreview(null);
      setIsCheckingOwnerCode(false);
      return;
    }

    let cancelled = false;
    setIsCheckingOwnerCode(true);
    const timer = setTimeout(() => {
      void lookupCodeOwnerInSupabase(extracted).then((preview) => {
        if (!cancelled) {
          setCodeOwnerPreview(preview);
          setIsCheckingOwnerCode(false);
        }
      });
    }, 320);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [showJoinConsentModal, onboardingMode, connectCodeInput]);

  // New Geofence Form State
  const [newZoneName, setNewZoneName] = useState('');
  const [newZoneCategory, setNewZoneCategory] =
    useState<GeofenceZone['category']>('safe');
  const [newZoneRadius, setNewZoneRadius] = useState(350);
  const [newZoneCenter, setNewZoneCenter] = useState<GeoPoint>({
    lat: -6.2088,
    lng: 106.8456,
  });
  const [newZoneEnterAlert, setNewZoneEnterAlert] = useState(true);
  const [newZoneExitAlert, setNewZoneExitAlert] = useState(true);

  // Toast Alert Banner
  const [liveToast, setLiveToast] = useState<GpsAlertNotification | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const soundEnabledRef = useRef(soundAlertsEnabled);
  useEffect(() => {
    soundEnabledRef.current = soundAlertsEnabled;
  }, [soundAlertsEnabled]);

  const panMapTo = useCallback((point: GeoPoint, zoom = 15) => {
    setFocusPoint(point);
    setFocusZoom(zoom);
    setFocusTrigger((prev) => prev + 1);
  }, []);

  // Trigger browser & audio notifications when server emits new GPS/Geofence alerts
  const handleIncomingAlerts = useCallback((alerts: GpsAlertNotification[]) => {
    if (!alerts || alerts.length === 0) return;
    const latest = alerts[0];
    setLiveToast(latest);

    if (soundEnabledRef.current) {
      playNotificationTone(latest.type);
    }

    if (
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      try {
        new Notification(latest.title, {
          body: latest.message,
        });
      } catch {
        // Ignore notification errors inside sandboxed frames
      }
    }
  }, []);

  const circleStateRef = useRef<CircleRoomState | null>(null);
  useEffect(() => {
    circleStateRef.current = circleState;
  }, [circleState]);

  // Connect to Real-Time Supabase + WebSocket Server Multi-User Sync (with automatic Static Fallback)
  useEffect(() => {
    if (!circleCode.trim()) {
      setCircleState(null);
      setWsConnected(false);
      return;
    }
    localStorage.setItem('lacakkita_circle_code', circleCode);
    const urlParams = new URLSearchParams(window.location.search);

    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let isUnmounted = false;
    let isStaticFallbackMode = false;

    const applyRemoteSnapshotSafely = (remoteCircle: CircleRoomState) => {
      if (isUnmounted) return;
      const myId = currentMemberIdRef.current;
      const {circle: merged, selfMissingRemotely} = mergeRemoteCircleWithLocal(
        remoteCircle,
        circleStateRef.current,
        myId
      );
      circleStateRef.current = merged;
      saveLocalCircle(merged, true);
      setCircleState(merged);

      // If our own device hasn't landed in Supabase yet (e.g. concurrent poll right after joining), re-push immediately so peers see us!
      if (selfMissingRemotely && myId) {
        void syncCircleToSupabase(merged, myId, {skipCircleUpsert: true});
      }
    };

    const enableStaticFallback = async () => {
      if (isUnmounted) return;
      isStaticFallbackMode = true;
      setWsConnected(true);
      const localData = seedInviterFromUrlIfPresent(circleCode, urlParams);
      const supaData = await fetchCircleFromSupabase(circleCode);
      if (!isUnmounted && supaData) {
        applyRemoteSnapshotSafely(supaData);
        return;
      }
      if (!isUnmounted) {
        setCircleState((prev) =>
          prev && prev.circleCode === localData.circleCode
            ? mergeMembersIntoCircle(prev, localData.members)
            : localData
        );
      }
    };

    // Subscribe to Supabase Realtime Channel (Broadcast + Presence + Postgres Changes)
    // Uses refs so changing currentMemberId during join NEVER tears down & misses peer updates
    const unsubscribeSupabase = subscribeToSupabaseCircle(
      circleCode,
      () => ({
        circle: circleStateRef.current,
        currentMemberId: currentMemberIdRef.current,
      }),
      (updatedFromSupabase) => {
        if (isUnmounted) return;
        circleStateRef.current = updatedFromSupabase;
        saveLocalCircle(updatedFromSupabase, true);
        setCircleState(updatedFromSupabase);
      }
    );

    // Listen to BroadcastChannel for cross-tab real-time sync on GitHub Pages
    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      bc = new BroadcastChannel('trackfam_sync_channel');
      bc.onmessage = (ev) => {
        if (
          !isUnmounted &&
          ev.data?.type === 'circle:updated' &&
          ev.data?.circle?.circleCode === circleCode
        ) {
          applyRemoteSnapshotSafely(ev.data.circle);
        }
      };
    }

    const fetchCircleFromDb = async () => {
      if (isUnmounted) return;
      const supaCircle = await fetchCircleFromSupabase(circleCode);
      if (!isUnmounted && supaCircle) {
        setWsConnected(true);
        applyRemoteSnapshotSafely(supaCircle);
        // Supabase is authoritative when configured — never overwrite it with stale local server memory
        return;
      }
      if (isStaticFallbackMode) return;
      fetch(`/api/circles/${encodeURIComponent(circleCode)}`)
        .then((r) => {
          if (!r.ok) throw new Error('Static hosting mode');
          return r.json();
        })
        .then((data: CircleRoomState) => {
          if (!isUnmounted && data?.circleCode) {
            applyRemoteSnapshotSafely(data);
          } else {
            void enableStaticFallback();
          }
        })
        .catch(() => {
          void enableStaticFallback();
        });
    };

    void fetchCircleFromDb();

    // Poll circle state every 3.5 seconds as a safety net alongside instant Realtime events
    pollTimer = setInterval(() => {
      void fetchCircleFromDb();
    }, 3500);

    const connect = () => {
      if (isUnmounted || isStaticFallbackMode) return;
      if (window.location.hostname.endsWith('.github.io')) {
        void enableStaticFallback();
        return;
      }
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;
      try {
        ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        ws.onopen = () => {
          if (isUnmounted) return;
          setWsConnected(true);
          ws?.send(
            JSON.stringify({
              type: 'circle:join',
              circleCode,
              memberId: currentMemberIdRef.current,
            })
          );
        };

        ws.onmessage = (event) => {
          try {
            const payload = JSON.parse(event.data);
            if (
              payload.type === 'circle:init' ||
              payload.type === 'circle:updated'
            ) {
              if (payload.circle) {
                applyRemoteSnapshotSafely(payload.circle);
              }
              if (
                Array.isArray(payload.triggeredAlerts) &&
                payload.triggeredAlerts.length > 0
              ) {
                handleIncomingAlerts(payload.triggeredAlerts);
              }
            }
          } catch {
            // ignore malformed frame
          }
        };

        ws.onclose = () => {
          if (isUnmounted || isStaticFallbackMode) return;
          setWsConnected(false);
          reconnectTimer = setTimeout(connect, 4000);
        };
      } catch {
        void enableStaticFallback();
      }
    };

    connect();

    return () => {
      isUnmounted = true;
      unsubscribeSupabase();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (pollTimer) clearInterval(pollTimer);
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.close();
      }
      if (bc) {
        bc.close();
      }
    };
  }, [circleCode, handleIncomingAlerts]);

  const currentMember = useMemo(() => {
    if (!circleState || !currentMemberId) return null;
    return circleState.members.find((m) => m.id === currentMemberId) || null;
  }, [circleState, currentMemberId]);

  // Register or sync current device member profile in the active Circle
  const handleRegisterOrActivateMyDevice = useCallback(
    async (overrideCircleCode?: string) => {
      const targetCircle = (
        overrideCircleCode ||
        circleCodeRef.current ||
        circleCode
      )
        .trim()
        .toUpperCase();
      if (!targetCircle) {
        setShowJoinConsentModal(true);
        return null;
      }
      const preferredMemberId =
        currentMemberIdRef.current ||
        currentMemberId ||
        getOrCreateDeviceMemberId();
      const effectiveDeviceCode =
        myDeviceCodeRef.current ||
        myDeviceCode ||
        `JOIN-${preferredMemberId.slice(-4).toUpperCase()}`;
      const payload = {
        id: preferredMemberId,
        deviceCode: effectiveDeviceCode,
        name: myProfileNameRef.current.trim() || 'Perangkat Saya',
        roleLabel: myRoleLabelRef.current.trim() || '🔥 Live',
        avatarColor: '#0284c7',
        consentStatus: 'granted' as const,
        shareDuration: myShareDuration,
        consentNote: myDeviceCodeRef.current
          ? `Perangkat aktif dengan Kode Unik ${myDeviceCodeRef.current}.`
          : `Terintegrasi ke Kode ${targetCircle}.`,
      };

      const mergeAndSync = async (
        member: TrackedMember,
        incomingCircle: CircleRoomState
      ) => {
        const merged =
          circleStateRef.current &&
          circleStateRef.current.circleCode === targetCircle
            ? mergeMembersIntoCircle(circleStateRef.current, [member])
            : incomingCircle;
        currentMemberIdRef.current = member.id;
        circleStateRef.current = merged;
        setCurrentMemberId(member.id);
        localStorage.setItem('lacakkita_member_id', member.id);
        localStorage.setItem('lacakkita_member_name', member.name);
        localStorage.setItem('lacakkita_member_role', member.roleLabel);
        saveLocalCircle(merged, true);
        setCircleState(merged);
        announceMemberToActiveChannel(targetCircle, member);
        await syncCircleToSupabase(merged, member.id, {
          skipCircleUpsert: true,
        });
        return member.id;
      };

      try {
        const res = await fetch(
          `/api/circles/${encodeURIComponent(targetCircle)}/members`,
          {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(payload),
          }
        );
        if (!res.ok) throw new Error('Static mode');
        const data = await res.json();
        if (data.member) {
          return await mergeAndSync(data.member, data.circle);
        }
      } catch {
        const localRes = localRegisterOrUpdateMember(
          targetCircle,
          payload,
          true
        );
        return await mergeAndSync(localRes.member, localRes.circle);
      }
      return currentMemberIdRef.current;
    },
    [circleCode, currentMemberId, myDeviceCode, myShareDuration]
  );

  // Connect & integrate this device into another device's family circle via Device Code or Link
  const handleConnectToFamilyCode = useCallback(
    async (rawTargetCode: string) => {
      const cleaned = extractConnectCode(rawTargetCode);
      if (!cleaned) return circleCode;
      setIsConnectingCode(true);
      try {
        let resolvedCode = cleaned;
        let mergedCircle: CircleRoomState | null = null;
        let ownerName: string | null = null;

        // 1. Resolve & merge in Supabase (looks up target device_code or circle_code)
        const supaRes = await connectToDeviceCodeInSupabase(
          cleaned,
          currentMemberId,
          myDeviceCode,
          circleCode
        );
        if (supaRes.resolvedCircleCode) {
          resolvedCode = supaRes.resolvedCircleCode;
        }
        if (supaRes.ownerName) {
          ownerName = supaRes.ownerName;
        }
        if (supaRes.circle) {
          mergedCircle = supaRes.circle;
        }

        // 2. Also merge on local backend server if running
        try {
          const res = await fetch('/api/devices/connect', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({
              targetCode: cleaned,
              myMemberId: currentMemberId,
              myDeviceCode,
              myOldCircleCode: circleCode,
            }),
          });
          if (res.ok) {
            const data = await res.json();
            if (data.resolvedCircleCode && !supaRes.circle) {
              resolvedCode = data.resolvedCircleCode;
            }
            if (data.circle && !mergedCircle) {
              mergedCircle = data.circle;
            }
          }
        } catch {
          // Ignore on static hosting (GitHub Pages)
        }

        circleCodeRef.current = resolvedCode;
        setCircleCode(resolvedCode);
        localStorage.setItem('lacakkita_circle_code', resolvedCode);
        setConnectCodeInput('');

        if (mergedCircle) {
          saveLocalCircle(mergedCircle, true);
          setCircleState(mergedCircle);
        }

        // Register/update our device in the resolved family circle so everyone sees us immediately
        await handleRegisterOrActivateMyDevice(resolvedCode);

        handleIncomingAlerts([
          {
            id: `notif-connect-${Date.now()}`,
            circleCode: resolvedCode,
            memberId: currentMemberId || `dev-${myDeviceCode}`,
            memberName: myProfileName,
            type: 'consent_granted',
            title: ownerName
              ? `Terintegrasi dengan ${ownerName}!`
              : 'Terhubung ke Keluarga TrackFam!',
            message: ownerName
              ? `Perangkat Anda (${myDeviceCode}) sekarang terintegrasi dengan pemilik kode ${ownerName} (Kode Keluarga: ${resolvedCode}).`
              : `Perangkat Anda (${myDeviceCode}) sekarang saling terintegrasi di lingkaran keluarga kode ${resolvedCode}.`,
            lat: null,
            lng: null,
            timestamp: Date.now(),
            readByMemberIds: [],
          },
        ]);

        return resolvedCode;
      } finally {
        setIsConnectingCode(false);
      }
    },
    [
      circleCode,
      currentMemberId,
      myDeviceCode,
      myProfileName,
      handleRegisterOrActivateMyDevice,
      handleIncomingAlerts,
    ]
  );

  // Push GPS coordinates & battery telemetry to Supabase + server (or local fallback on GitHub Pages)
  const pushLocationToServer = useCallback(
    async (
      targetMemberId: string,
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
    ) => {
      const activeMemberId = currentMemberIdRef.current || currentMemberId;
      const isMyDevice = targetMemberId === activeMemberId;
      const payloadCoords = {
        ...coords,
        batteryLevel:
          typeof coords.batteryLevel === 'number'
            ? coords.batteryLevel
            : isMyDevice
              ? myBatteryRef.current.level
              : undefined,
        isCharging:
          typeof coords.isCharging === 'boolean'
            ? coords.isCharging
            : isMyDevice
              ? myBatteryRef.current.charging
              : undefined,
      };

      const activeCircleCode = (circleCodeRef.current || circleCode)
        .trim()
        .toUpperCase();
      if (!activeCircleCode) return;

      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'location:push',
            circleCode: activeCircleCode,
            memberId: targetMemberId,
            ...payloadCoords,
          })
        );
      }

      const fallbackProfile = isMyDevice
        ? {
            name: myProfileNameRef.current || 'Anggota Keluarga',
            roleLabel: myRoleLabelRef.current || '🔥 Live',
            deviceCode:
              myDeviceCodeRef.current ||
              `JOIN-${targetMemberId.slice(-4).toUpperCase()}`,
          }
        : undefined;

      const applyAndBroadcastLocation = (
        incomingCircle: CircleRoomState,
        triggeredAlerts?: GpsAlertNotification[]
      ) => {
        const updatedMember = incomingCircle.members.find(
          (m) => m.id === targetMemberId
        );
        const merged =
          circleStateRef.current &&
          circleStateRef.current.circleCode === activeCircleCode &&
          updatedMember
            ? mergeMembersIntoCircle(circleStateRef.current, [updatedMember])
            : incomingCircle;

        circleStateRef.current = merged;
        saveLocalCircle(merged, true);
        setCircleState(merged);
        if (updatedMember) {
          announceMemberToActiveChannel(activeCircleCode, updatedMember);
        }
        // Only upsert the single member row in trackfam_members so peers never overwrite each other's circle metadata
        void syncCircleToSupabase(merged, targetMemberId, {
          skipCircleUpsert: true,
        });
        if (triggeredAlerts && triggeredAlerts.length > 0) {
          handleIncomingAlerts(triggeredAlerts);
        }
      };

      try {
        const res = await fetch(
          `/api/circles/${encodeURIComponent(activeCircleCode)}/members/${encodeURIComponent(targetMemberId)}/location`,
          {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(payloadCoords),
          }
        );
        if (!res.ok) throw new Error('Static mode');
        const data = await res.json();
        if (data.circle) {
          applyAndBroadcastLocation(data.circle, data.triggeredAlerts);
        }
      } catch {
        const localRes = localPushMemberLocation(
          activeCircleCode,
          targetMemberId,
          payloadCoords,
          fallbackProfile,
          true
        );
        applyAndBroadcastLocation(localRes.circle, localRes.triggeredAlerts);
      }
    },
    [circleCode, currentMemberId, handleIncomingAlerts]
  );

  // Direct battery telemetry update handler
  const handleUpdateMemberBattery = useCallback(
    async (memberId: string, batteryLevel: number, isCharging: boolean) => {
      if (memberId === currentMemberId) {
        setMyBatteryLevel(batteryLevel);
        setMyIsCharging(isCharging);
      }
      try {
        const res = await fetch(
          `/api/circles/${encodeURIComponent(circleCode)}/members/${encodeURIComponent(memberId)}/battery`,
          {
            method: 'PATCH',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({batteryLevel, isCharging}),
          }
        );
        if (!res.ok) throw new Error('Static mode');
        const data = await res.json();
        if (data.circle) {
          setCircleState(data.circle);
          void syncCircleToSupabase(data.circle, memberId);
          if (data.triggeredAlerts?.length) {
            handleIncomingAlerts(data.triggeredAlerts);
          }
        }
      } catch {
        const localRes = localUpdateBattery(
          circleCode,
          memberId,
          batteryLevel,
          isCharging
        );
        setCircleState(localRes.circle);
        void syncCircleToSupabase(localRes.circle, memberId);
        if (localRes.triggeredAlerts.length) {
          handleIncomingAlerts(localRes.triggeredAlerts);
        }
      }
    },
    [circleCode, currentMemberId, handleIncomingAlerts]
  );

  // Start / Stop Live Hardware GPS Watch (`navigator.geolocation.watchPosition`)
  const handleToggleHardwareGps = useCallback(async () => {
    if (isGpsSharingActive) {
      if (watchIdRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      setIsGpsSharingActive(false);
      setGpsStatusMessage('Pemancaran GPS perangkat dihentikan');
      return;
    }

    if (!('geolocation' in navigator)) {
      setGpsStatusMessage('Browser ini tidak mendukung Geolocation GPS.');
      return;
    }

    setGpsStatusMessage('Meminta izin sensor GPS presisi tinggi...');
    let activeId = currentMemberIdRef.current || currentMemberId;
    if (!activeId || !currentMember) {
      activeId = await handleRegisterOrActivateMyDevice();
    } else if (currentMember.consentStatus !== 'granted') {
      try {
        const res = await fetch(
          `/api/circles/${encodeURIComponent(circleCode)}/members/${encodeURIComponent(activeId)}/consent`,
          {
            method: 'PATCH',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({
              consentStatus: 'granted',
              shareDuration: myShareDuration,
            }),
          }
        );
        if (!res.ok) throw new Error('Static mode');
      } catch {
        const updated = localUpdateConsent(
          circleCode,
          activeId,
          'granted',
          myShareDuration
        );
        circleStateRef.current = updated;
        setCircleState(updated);
        void syncCircleToSupabase(updated, activeId, {skipCircleUpsert: true});
      }
    }

    if (!activeId) return;

    let firstFix = true;
    let fallbackUsed = false;

    const handlePosSuccess = (pos: GeolocationPosition) => {
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      const accuracyMeters = pos.coords.accuracy || 12;
      const speedKmh =
        typeof pos.coords.speed === 'number' && !Number.isNaN(pos.coords.speed)
          ? Math.round(pos.coords.speed * 3.6 * 10) / 10
          : null;
      const heading =
        typeof pos.coords.heading === 'number' &&
        !Number.isNaN(pos.coords.heading)
          ? pos.coords.heading
          : null;

      setIsGpsSharingActive(true);
      setGpsStatusMessage(
        `GPS Aktif · Akurasi ±${Math.round(accuracyMeters)}m`
      );

      void pushLocationToServer(activeId!, {
        lat,
        lng,
        accuracyMeters,
        speedKmh,
        heading,
        source: 'gps',
      });

      if (firstFix) {
        firstFix = false;
        setNewZoneCenter({lat, lng});
        panMapTo({lat, lng}, 15);
      }
    };

    const startWatch = (highAccuracy: boolean) => {
      const watchId = navigator.geolocation.watchPosition(
        handlePosSuccess,
        (err) => {
          if (highAccuracy && !fallbackUsed && (err.code === 2 || err.code === 3)) {
            fallbackUsed = true;
            if (watchIdRef.current !== null) {
              navigator.geolocation.clearWatch(watchIdRef.current);
            }
            setGpsStatusMessage('Mencari lokasi via Wi-Fi / jaringan seluler...');
            startWatch(false);
            return;
          }
          setIsGpsSharingActive(false);
          setGpsStatusMessage(
            `Akses GPS gagal (${err.message}). Gunakan tombol Uji Posisi di Peta jika izin sensor diblokir browser.`
          );
        },
        {
          enableHighAccuracy: highAccuracy,
          maximumAge: highAccuracy ? 3000 : 15000,
          timeout: highAccuracy ? 12000 : 20000,
        }
      );
      watchIdRef.current = watchId;
    };

    navigator.geolocation.getCurrentPosition(
      handlePosSuccess,
      () => {},
      {enableHighAccuracy: false, maximumAge: 30000, timeout: 6000}
    );
    startWatch(true);
  }, [
    isGpsSharingActive,
    currentMemberId,
    currentMember,
    circleCode,
    myShareDuration,
    handleRegisterOrActivateMyDevice,
    pushLocationToServer,
    panMapTo,
  ]);

  // Helper to start live hardware GPS for a specific registered memberId immediately
  // Includes automatic Wi-Fi / cell fallback if high-accuracy GPS times out indoors
  const startGpsWatchForMember = useCallback(
    (activeId: string) => {
      if (!('geolocation' in navigator)) {
        setGpsStatusMessage('Browser ini tidak mendukung Geolocation GPS.');
        return;
      }

      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }

      setGpsStatusMessage('Mengaktifkan sensor GPS presisi tinggi...');
      let firstFix = true;
      let fallbackUsed = false;

      const handlePositionSuccess = (pos: GeolocationPosition) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const accuracyMeters = pos.coords.accuracy || 12;
        const speedKmh =
          typeof pos.coords.speed === 'number' && !Number.isNaN(pos.coords.speed)
            ? Math.round(pos.coords.speed * 3.6 * 10) / 10
            : null;
        const heading =
          typeof pos.coords.heading === 'number' &&
          !Number.isNaN(pos.coords.heading)
            ? pos.coords.heading
            : null;

        setIsGpsSharingActive(true);
        localStorage.setItem('lacakkita_auto_gps', 'true');
        setGpsStatusMessage(
          `GPS Aktif · Saling Berbagi Lokasi (±${Math.round(accuracyMeters)}m)`
        );

        void pushLocationToServer(activeId, {
          lat,
          lng,
          accuracyMeters,
          speedKmh,
          heading,
          source: 'gps',
        });

        if (firstFix) {
          firstFix = false;
          setNewZoneCenter({lat, lng});
          panMapTo({lat, lng}, 15);
        }
      };

      const startWatch = (highAccuracy: boolean) => {
        const watchId = navigator.geolocation.watchPosition(
          handlePositionSuccess,
          (err) => {
            // If high-accuracy GPS timed out or is unavailable indoors, seamlessly fall back to network/Wi-Fi location
            if (highAccuracy && !fallbackUsed && (err.code === 2 || err.code === 3)) {
              fallbackUsed = true;
              if (watchIdRef.current !== null) {
                navigator.geolocation.clearWatch(watchIdRef.current);
              }
              setGpsStatusMessage('Mencari lokasi via Wi-Fi / jaringan seluler...');
              startWatch(false);
              return;
            }
            setIsGpsSharingActive(false);
            setGpsStatusMessage(
              `Izin GPS browser belum aktif (${err.message}). Mohon izinkan akses lokasi pada popup browser atau gunakan tombol Uji Titik GPS di kartu nama Anda.`
            );
          },
          {
            enableHighAccuracy: highAccuracy,
            maximumAge: highAccuracy ? 3000 : 15000,
            timeout: highAccuracy ? 12000 : 20000,
          }
        );
        watchIdRef.current = watchId;
      };

      // Also request a fast one-shot position so peers (like User 1) see User 2 immediately on join
      navigator.geolocation.getCurrentPosition(
        handlePositionSuccess,
        () => {
          // Watch loop below handles fallback and error UI
        },
        {enableHighAccuracy: false, maximumAge: 30000, timeout: 6000}
      );

      startWatch(true);
    },
    [pushLocationToServer, panMapTo]
  );

  // 1-Click Family Member Create Code / Join Code & Activate GPS Handler
  const handleConfirmJoinAndActivateGps = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalName = joinName.trim() || 'Anggota Keluarga';
    const requestedConnectCode = extractConnectCode(connectCodeInput);

    if (onboardingMode === 'join' && !requestedConnectCode) {
      return;
    }

    setIsJoiningSubmitting(true);

    const preferredId = currentMemberId || getOrCreateDeviceMemberId();

    let activeOwnCode = myDeviceCode;
    let targetCircle = '';
    let joinedViaCode: string | undefined;
    let ownerNameFound: string | null = null;
    let preloadedRemoteCircle: CircleRoomState | null = null;

    if (onboardingMode === 'join' && requestedConnectCode) {
      joinedViaCode = requestedConnectCode;
      const supaRes = await connectToDeviceCodeInSupabase(
        requestedConnectCode,
        preferredId,
        activeOwnCode,
        circleCode
      );
      targetCircle = supaRes.resolvedCircleCode || requestedConnectCode;
      ownerNameFound = supaRes.ownerName || codeOwnerPreview?.ownerName || null;
      if (supaRes.circle) {
        preloadedRemoteCircle = supaRes.circle;
        // Seed localStorage with the owner's existing members first so nothing gets lost locally
        saveLocalCircle(supaRes.circle, true);
      }

      try {
        const connRes = await fetch('/api/devices/connect', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            targetCode: requestedConnectCode,
            myMemberId: preferredId,
            myDeviceCode: activeOwnCode,
            myOldCircleCode: circleCode,
          }),
        });
        if (connRes.ok && !supaRes.circle) {
          const connData = await connRes.json();
          if (connData.resolvedCircleCode) {
            targetCircle = connData.resolvedCircleCode;
          }
          if (connData.circle) {
            preloadedRemoteCircle = connData.circle;
            saveLocalCircle(connData.circle, true);
          }
        }
      } catch {
        // Ignore on static hosting
      }
    } else {
      // Create New Unique Code mode: generate if user hasn't clicked preview button yet
      const createdCode =
        (pendingNewCode || '').trim().toUpperCase() || generateFreshDeviceCode();
      activeOwnCode = createdCode;
      targetCircle = createdCode;
      setPendingNewCode(createdCode);
      setMyDeviceCode(createdCode);
      localStorage.setItem('trackfam_device_code', createdCode);
    }

    const uniqueDeviceCodeForRow =
      onboardingMode === 'create'
        ? activeOwnCode || targetCircle
        : activeOwnCode || `JOIN-${preferredId.slice(-4).toUpperCase()}`;

    const payload = {
      id: preferredId,
      deviceCode: uniqueDeviceCodeForRow,
      name: finalName,
      roleLabel: joinRole.trim() || '🔥 Live',
      consentStatus: 'granted' as const,
      shareDuration: joinDuration,
      requestId: incomingInviteParams.requestId || undefined,
      consentNote:
        onboardingMode === 'join'
          ? `Terintegrasi dengan pemilik kode ${ownerNameFound || joinedViaCode || targetCircle}.`
          : `Pemilik Kode Unik ${targetCircle}.`,
    };

    try {
      let memberObj: TrackedMember | null = null;
      let updatedCircle: CircleRoomState | null = null;

      try {
        const res = await fetch(
          `/api/circles/${encodeURIComponent(targetCircle)}/members`,
          {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(payload),
          }
        );
        if (!res.ok) throw new Error('Static mode');
        const data = await res.json();
        memberObj = data.member;
        updatedCircle = data.circle;
      } catch {
        const localRes = localRegisterOrUpdateMember(targetCircle, payload, true);
        memberObj = localRes.member;
        updatedCircle = localRes.circle;
      }

      if (memberObj) {
        const newMemberId = memberObj.id;
        // Merge owner's existing remote members immediately so both users appear instantly on map
        const finalMergedCircle =
          preloadedRemoteCircle && updatedCircle
            ? mergeMembersIntoCircle(preloadedRemoteCircle, updatedCircle.members)
            : updatedCircle;

        // Synchronously update refs before syncing & starting GPS watch so coordinates stream straight to targetCircle
        circleCodeRef.current = targetCircle;
        currentMemberIdRef.current = newMemberId;
        myProfileNameRef.current = memberObj.name;
        myRoleLabelRef.current = memberObj.roleLabel;
        if (onboardingMode === 'create' && activeOwnCode) {
          myDeviceCodeRef.current = activeOwnCode;
        }
        if (finalMergedCircle) {
          circleStateRef.current = finalMergedCircle;
        }

        setCircleCode(targetCircle);
        setConnectCodeInput('');
        setCurrentMemberId(newMemberId);
        setMyProfileName(memberObj.name);
        setMyRoleLabel(memberObj.roleLabel);
        setMyShareDuration(joinDuration);

        localStorage.setItem('lacakkita_circle_code', targetCircle);
        localStorage.setItem('lacakkita_member_id', newMemberId);
        localStorage.setItem('lacakkita_member_name', memberObj.name);
        localStorage.setItem('lacakkita_member_role', memberObj.roleLabel);
        localStorage.setItem('lacakkita_auto_gps', 'true');
        localStorage.setItem('lacakkita_onboarded', 'true');

        if (finalMergedCircle) {
          saveLocalCircle(finalMergedCircle, true);
          setCircleState(finalMergedCircle);
          await syncCircleToSupabase(finalMergedCircle, newMemberId, {
            ownerDeviceCode:
              onboardingMode === 'create' ? targetCircle : undefined,
            ownerName: onboardingMode === 'create' ? finalName : undefined,
            joinedViaCode,
            // When joining an existing owner's circle, don't overwrite the owner's trackfam_circles row — only upsert our member row!
            skipCircleUpsert: onboardingMode === 'join',
          });
          announceMemberToActiveChannel(targetCircle, memberObj);
        }
        setSelectedMemberId(newMemberId);
        setShowJoinConsentModal(false);
        setActiveSection('map');

        if (onboardingMode === 'join') {
          handleIncomingAlerts([
            {
              id: `notif-joined-${Date.now()}`,
              circleCode: targetCircle,
              memberId: newMemberId,
              memberName: finalName,
              type: 'consent_granted',
              title: ownerNameFound
                ? `Terintegrasi dengan ${ownerNameFound}!`
                : `Terhubung ke Kode ${targetCircle}!`,
              message: ownerNameFound
                ? `Anda sekarang terhubung langsung dengan ${ownerNameFound} di peta keluarga (${targetCircle}).`
                : `Perangkat Anda berhasil terintegrasi ke keluarga kode ${targetCircle}.`,
              lat: null,
              lng: null,
              timestamp: Date.now(),
              readByMemberIds: [],
            },
          ]);
        } else {
          handleIncomingAlerts([
            {
              id: `notif-created-${Date.now()}`,
              circleCode: targetCircle,
              memberId: newMemberId,
              memberName: finalName,
              type: 'consent_granted',
              title: `Kode Unik ${targetCircle} Siap Dibagikan!`,
              message: `Bagikan kode ${targetCircle} atau link undangan ke keluarga agar mereka bisa bergabung ke peta Anda.`,
              lat: null,
              lng: null,
              timestamp: Date.now(),
              readByMemberIds: [],
            },
          ]);
        }

        // Clean up join params from URL so refreshing won't re-trigger the modal
        const cleanUrl = `${window.location.pathname}?connect=${encodeURIComponent(targetCircle)}`;
        window.history.replaceState({}, '', cleanUrl);

        // Immediately trigger hardware GPS watch targeting targetCircle
        startGpsWatchForMember(newMemberId);
      }
    } catch (err) {
      console.error('Failed to join family circle:', err);
    } finally {
      setIsJoiningSubmitting(false);
    }
  };

  // Auto-resume GPS for returning onboarded users (Zenly zero-login persistence)
  const autoResumedRef = useRef(false);
  useEffect(() => {
    if (autoResumedRef.current) return;
    const isOnboarded = localStorage.getItem('lacakkita_onboarded') === 'true';
    const savedId = localStorage.getItem('lacakkita_member_id');
    const savedAutoGps = localStorage.getItem('lacakkita_auto_gps') === 'true';
    if (isOnboarded && savedId && circleCode) {
      autoResumedRef.current = true;
      void handleRegisterOrActivateMyDevice().then((activeId) => {
        if (activeId && savedAutoGps) {
          startGpsWatchForMember(activeId);
        }
      });
    }
  }, [circleCode, handleRegisterOrActivateMyDevice, startGpsWatchForMember]);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  // Request Browser Notification Permission
  const handleEnableBrowserNotifications = async () => {
    if (typeof Notification === 'undefined') return;
    try {
      const perm = await Notification.requestPermission();
      setBrowserNotifPermission(perm);
    } catch {
      // Ignore inside restricted iframe
    }
  };

  // Consent status change handler (Grant / Pause / Revoke)
  const handleUpdateMemberConsent = async (
    memberId: string,
    consentStatus: ConsentStatus,
    shareDuration?: ShareDuration
  ) => {
    if (memberId === currentMemberId && consentStatus !== 'granted') {
      if (watchIdRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      setIsGpsSharingActive(false);
      setGpsStatusMessage('Izin berbagi lokasi dicabut / dijeda');
    }

    try {
      const res = await fetch(
        `/api/circles/${encodeURIComponent(circleCode)}/members/${encodeURIComponent(memberId)}/consent`,
        {
          method: 'PATCH',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({consentStatus, shareDuration}),
        }
      );
      if (!res.ok) throw new Error('Static mode');
      const data = await res.json();
      if (data.circle) {
        setCircleState(data.circle);
        void syncCircleToSupabase(data.circle, memberId);
      }
    } catch {
      const updated = localUpdateConsent(
        circleCode,
        memberId,
        consentStatus,
        shareDuration
      );
      setCircleState(updated);
      void syncCircleToSupabase(updated, memberId);
    }
  };

  // Delete member
  const handleDeleteMember = async (memberId: string) => {
    try {
      const res = await fetch(
        `/api/circles/${encodeURIComponent(circleCode)}/members/${encodeURIComponent(memberId)}`,
        {method: 'DELETE'}
      );
      if (!res.ok) throw new Error('Static mode');
      const data = await res.json();
      if (data.circle) {
        setCircleState(data.circle);
        void removeMemberFromSupabase(circleCode, memberId, data.circle);
      }
    } catch {
      const updated = localDeleteMember(circleCode, memberId);
      setCircleState(updated);
      void removeMemberFromSupabase(circleCode, memberId, updated);
    }
    if (selectedMemberId === memberId) setSelectedMemberId(null);
  };

  // Send Consent Request & Immediately Open Shareable Link Dialog for the Family Member
  const handleCreateConsentRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteTargetName.trim()) return;

    const targetTrimmed = inviteTargetName.trim();
    const purposeTrimmed = invitePurpose.trim();
    const payload = {
      requesterId: currentMemberId || 'host',
      requesterName: myProfileName || 'Keluarga',
      targetName: targetTrimmed,
      purpose: purposeTrimmed,
      requestedDuration: inviteDuration,
    };

    let createdReqId: string | undefined;
    try {
      const res = await fetch(
        `/api/circles/${encodeURIComponent(circleCode)}/consent-requests`,
        {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify(payload),
        }
      );
      if (!res.ok) throw new Error('Static mode');
      const data = await res.json();
      if (data.circle) setCircleState(data.circle);
      createdReqId = data.consentRequest?.id;
    } catch {
      const localRes = localCreateConsentRequest(circleCode, payload);
      setCircleState(localRes.circle);
      createdReqId = localRes.consentRequest.id;
    }

    setInviteTargetName('');
    setShowInviteModal(false);
    setShareLinkContext({
      targetName: targetTrimmed,
      requestId: createdReqId,
      duration: inviteDuration,
      purpose: purposeTrimmed,
    });
    setShowShareLinkModal(true);
  };

  // Respond to Consent Request (Approve or Decline)
  const handleRespondConsentRequest = async (
    requestId: string,
    decision: 'approved' | 'declined',
    useCurrentMapFocus = true
  ) => {
    const basePoint =
      currentMember?.currentLocation ||
      focusPoint || {lat: -6.2088, lng: 106.8456};
    const offsetLat = useCurrentMapFocus
      ? basePoint.lat + (Math.random() - 0.5) * 0.008
      : undefined;
    const offsetLng = useCurrentMapFocus
      ? basePoint.lng + (Math.random() - 0.5) * 0.008
      : undefined;

    const payload = {
      decision,
      roleLabel: '🔥 Live',
      initialLat: offsetLat,
      initialLng: offsetLng,
      accuracyMeters: 11,
    };

    try {
      const res = await fetch(
        `/api/circles/${encodeURIComponent(circleCode)}/consent-requests/${encodeURIComponent(requestId)}/respond`,
        {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify(payload),
        }
      );
      if (!res.ok) throw new Error('Static mode');
      const data = await res.json();
      if (data.circle) {
        setCircleState(data.circle);
        if (decision === 'approved' && data.member?.currentLocation) {
          setSelectedMemberId(data.member.id);
          panMapTo(
            {
              lat: data.member.currentLocation.lat,
              lng: data.member.currentLocation.lng,
            },
            15
          );
        }
      }
    } catch {
      const localRes = localRespondConsentRequest(
        circleCode,
        requestId,
        payload
      );
      setCircleState(localRes.circle);
      if (decision === 'approved' && localRes.member?.currentLocation) {
        setSelectedMemberId(localRes.member.id);
        panMapTo(
          {
            lat: localRes.member.currentLocation.lat,
            lng: localRes.member.currentLocation.lng,
          },
          15
        );
      }
    }
  };

  // Create Geofence Safe Zone
  const handleCreateGeofence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newZoneName.trim()) return;

    const payload = {
      name: newZoneName.trim(),
      category: newZoneCategory,
      center: newZoneCenter,
      radiusMeters: newZoneRadius,
      notifyOnEnter: newZoneEnterAlert,
      notifyOnExit: newZoneExitAlert,
      createdByMemberId: currentMemberId || 'host',
    };

    try {
      const res = await fetch(
        `/api/circles/${encodeURIComponent(circleCode)}/geofences`,
        {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify(payload),
        }
      );
      if (!res.ok) throw new Error('Static mode');
      const data = await res.json();
      if (data.circle) {
        setCircleState(data.circle);
        setNewZoneName('');
        if (data.geofence) {
          setSelectedGeofenceId(data.geofence.id);
          panMapTo(data.geofence.center, 15);
        }
      }
    } catch {
      const localRes = localCreateGeofence(circleCode, payload);
      setCircleState(localRes.circle);
      setNewZoneName('');
      setSelectedGeofenceId(localRes.geofence.id);
      panMapTo(localRes.geofence.center, 15);
    }
  };

  // Update Geofence Geometry when dragged/resized on Map
  const handleGeofenceGeometryChange = useCallback(
    async (geofenceId: string, center: GeoPoint, radiusMeters: number) => {
      try {
        const res = await fetch(
          `/api/circles/${encodeURIComponent(circleCode)}/geofences/${encodeURIComponent(geofenceId)}`,
          {
            method: 'PATCH',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({center, radiusMeters}),
          }
        );
        if (!res.ok) throw new Error('Static mode');
        const data = await res.json();
        if (data.circle) setCircleState(data.circle);
      } catch {
        setCircleState(
          localUpdateGeofence(circleCode, geofenceId, center, radiusMeters)
        );
      }
    },
    [circleCode]
  );

  // Delete Geofence
  const handleDeleteGeofence = async (geofenceId: string) => {
    try {
      const res = await fetch(
        `/api/circles/${encodeURIComponent(circleCode)}/geofences/${encodeURIComponent(geofenceId)}`,
        {method: 'DELETE'}
      );
      if (!res.ok) throw new Error('Static mode');
      const data = await res.json();
      if (data.circle) setCircleState(data.circle);
    } catch {
      setCircleState(localDeleteGeofence(circleCode, geofenceId));
    }
    if (selectedGeofenceId === geofenceId) setSelectedGeofenceId(null);
  };

  // Map Click Handler for Picking Geofence Center or Manual GPS Coordinate Update
  const handleMapClickLocation = useCallback(
    async (point: GeoPoint) => {
      if (interactionMode === 'pick_geofence_center') {
        setNewZoneCenter(point);
        setInteractionMode('normal');
        setActiveSection('geofence');
        return;
      }

      if (interactionMode === 'manual_gps_pin' && manualTargetMemberId) {
        await pushLocationToServer(manualTargetMemberId, {
          lat: point.lat,
          lng: point.lng,
          accuracyMeters: 9,
          speedKmh: null,
          heading: null,
          source: 'manual_pin',
        });
        setInteractionMode('normal');
        return;
      }
    },
    [interactionMode, manualTargetMemberId, pushLocationToServer]
  );

  // Send Emergency SOS / Check-In or Zenly Emoji Poke Alert
  const handleSendSosCheckIn = async (memberId: string, customNote?: string) => {
    try {
      const res = await fetch(
        `/api/circles/${encodeURIComponent(circleCode)}/members/${encodeURIComponent(memberId)}/sos`,
        {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({note: customNote}),
        }
      );
      if (!res.ok) throw new Error('Static mode');
      const data = await res.json();
      if (data.circle) {
        setCircleState(data.circle);
        void syncCircleToSupabase(data.circle, currentMemberId);
        if (data.alert) handleIncomingAlerts([data.alert]);
      }
    } catch {
      const localRes = localSendSos(circleCode, memberId, customNote);
      setCircleState(localRes.circle);
      void syncCircleToSupabase(localRes.circle, currentMemberId);
      if (localRes.alert) handleIncomingAlerts([localRes.alert]);
    }
  };

  const members = circleState?.members ?? [];
  const geofences = circleState?.geofences ?? [];
  const notifications = circleState?.notifications ?? [];
  const consentRequests = circleState?.consentRequests ?? [];

  const filteredMembers = useMemo(() => {
    return members.filter((m) => {
      if (memberFilter === 'all') return true;
      if (memberFilter === 'granted') return m.consentStatus === 'granted';
      return m.consentStatus !== 'granted';
    });
  }, [members, memberFilter]);

  const activeGrantedCount = useMemo(
    () => members.filter((m) => m.consentStatus === 'granted').length,
    [members]
  );

  const pendingRequestCount = useMemo(
    () => consentRequests.filter((r) => r.status === 'pending').length,
    [consentRequests]
  );

  // Determine Origin for Live Route Calculation
  const routeOrigin = useMemo<GeoPoint | null>(() => {
    if (!routeTargetMember?.currentLocation) return null;
    if (
      currentMember?.currentLocation &&
      currentMember.id !== routeTargetMember.id
    ) {
      return {
        lat: currentMember.currentLocation.lat,
        lng: currentMember.currentLocation.lng,
      };
    }
    const otherWithLoc = members.find(
      (m) =>
        m.id !== routeTargetMember.id &&
        m.consentStatus === 'granted' &&
        m.currentLocation
    );
    if (otherWithLoc?.currentLocation) {
      return {
        lat: otherWithLoc.currentLocation.lat,
        lng: otherWithLoc.currentLocation.lng,
      };
    }
    return focusPoint;
  }, [routeTargetMember, currentMember, members, focusPoint]);

  const routeDestination = useMemo<GeoPoint | null>(() => {
    if (!routeTargetMember?.currentLocation) return null;
    return {
      lat: routeTargetMember.currentLocation.lat,
      lng: routeTargetMember.currentLocation.lng,
    };
  }, [routeTargetMember]);

  const activeShareCode = circleCode || myDeviceCode;

  const buildFamilyInviteUrl = useCallback(
    (opts?: {
      targetName?: string;
      requestId?: string;
      duration?: ShareDuration;
    }) => {
      const base = getShareableBaseUrl();
      const params = new URLSearchParams();
      const codeToShare = circleCode || myDeviceCode;
      if (codeToShare) {
        params.set('connect', codeToShare);
        params.set('circle', codeToShare);
      }
      params.set('join', '1');
      if (myProfileName.trim()) {
        params.set('inviter', myProfileName.trim());
      }
      if (opts?.targetName) {
        params.set('target', opts.targetName);
      }
      if (opts?.requestId) {
        params.set('reqId', opts.requestId);
      }
      if (opts?.duration) {
        params.set('duration', opts.duration);
      }
      if (currentMember?.currentLocation) {
        params.set('ilat', currentMember.currentLocation.lat.toFixed(6));
        params.set('ilng', currentMember.currentLocation.lng.toFixed(6));
        params.set('ibat', String(myBatteryLevel));
        params.set('irole', myRoleLabel || '🔥 Live');
      }
      return `${base}?${params.toString()}`;
    },
    [
      myDeviceCode,
      circleCode,
      myProfileName,
      currentMember,
      myBatteryLevel,
      myRoleLabel,
    ]
  );

  const handleCopyCircleLink = () => {
    if (!activeShareCode) {
      setOnboardingMode('create');
      setShowJoinConsentModal(true);
      return;
    }
    const shareUrl = buildFamilyInviteUrl();
    navigator.clipboard?.writeText(shareUrl);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const handleCopyMyDeviceCode = (codeOverride?: string) => {
    const codeToCopy = codeOverride || activeShareCode;
    if (!codeToCopy) {
      setOnboardingMode('create');
      setShowJoinConsentModal(true);
      return;
    }
    navigator.clipboard?.writeText(codeToCopy);
    setCopiedDeviceCode(true);
    setTimeout(() => setCopiedDeviceCode(false), 2000);
  };

  const handleOpenGeneralShareModal = () => {
    if (!activeShareCode) {
      setOnboardingMode('create');
      setShowJoinConsentModal(true);
      return;
    }
    setShareLinkContext(null);
    setShowShareLinkModal(true);
  };

  const handleFitAllMembers = () => {
    const activeLocs = members
      .filter((m) => m.consentStatus === 'granted' && m.currentLocation)
      .map((m) => m.currentLocation!);
    if (activeLocs.length > 0) {
      const avgLat =
        activeLocs.reduce((acc, c) => acc + c.lat, 0) / activeLocs.length;
      const avgLng =
        activeLocs.reduce((acc, c) => acc + c.lng, 0) / activeLocs.length;
      panMapTo({lat: avgLat, lng: avgLng}, activeLocs.length === 1 ? 15 : 13);
    }
  };

  // Dedicated, Clean Full-Screen Start Page on First Open (before any code is created or joined)
  if (!activeShareCode) {
    return (
      <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
        <header className="flex items-center justify-between px-6 py-4 bg-white dark:bg-slate-900 border-b border-slate-200/80 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <span className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              TrackFam
            </span>
          </div>
          <button
            type="button"
            onClick={() => setIsDark((prev) => !prev)}
            className="p-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg text-slate-600 dark:text-slate-300 transition-colors"
            title={isDark ? 'Mode Terang' : 'Mode Gelap'}
            aria-label="Toggle tema terang atau gelap"
          >
            {isDark ? (
              <Sun className="w-4 h-4 text-amber-400" />
            ) : (
              <Moon className="w-4 h-4 text-slate-600" />
            )}
          </button>
        </header>

        <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-xl space-y-5">
            <div className="space-y-1.5 text-center">
              <div className="w-11 h-11 mx-auto rounded-2xl bg-sky-500/10 border border-sky-500/20 flex items-center justify-center text-sky-600 dark:text-sky-400">
                <MapPin className="w-5 h-5" />
              </div>
              <h1 className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                Peta Lokasi Keluarga Real-Time
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Tanpa login. Buat kode unik baru untuk dibagikan, atau gabung ke
                kode milik keluarga/teman agar langsung saling melihat di peta.
              </p>
            </div>

            {/* 2 Clear Mode Choices */}
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 rounded-xl">
              <button
                type="button"
                onClick={() => setOnboardingMode('create')}
                className={`py-2.5 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                  onboardingMode === 'create'
                    ? 'bg-white dark:bg-slate-800 text-sky-600 dark:text-sky-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Buat Kode Baru</span>
              </button>
              <button
                type="button"
                onClick={() => setOnboardingMode('join')}
                className={`py-2.5 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                  onboardingMode === 'join'
                    ? 'bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>Gabung Kode / Link</span>
              </button>
            </div>

            <form
              onSubmit={(e) => void handleConfirmJoinAndActivateGps(e)}
              className="space-y-4 text-xs"
            >
              {onboardingMode === 'create' ? (
                <div className="p-4 bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200/80 dark:border-sky-800/50 rounded-xl space-y-2.5">
                  {pendingNewCode ? (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-sky-800 dark:text-sky-300">
                          Kode Unik Baru Siap Dipakai
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingNewCode(generateFreshDeviceCode())
                          }
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline"
                        >
                          <RefreshCw className="w-3 h-3" />
                          Acak Ulang
                        </button>
                      </div>
                      <div className="flex items-center justify-between gap-2 bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800/70 rounded-lg px-3.5 py-2.5">
                        <span className="font-mono text-xl font-extrabold tracking-widest text-sky-600 dark:text-sky-400">
                          {pendingNewCode}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopyMyDeviceCode(pendingNewCode)}
                          className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-md text-[11px] font-semibold flex items-center gap-1 transition-colors"
                        >
                          {copiedDeviceCode ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-500" />
                              <span>Tersalin</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>Salin</span>
                            </>
                          )}
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400">
                        Bagikan kode ini ke keluarga/teman agar mereka bisa
                        bergabung ke peta Anda.
                      </p>
                    </>
                  ) : (
                    <div className="space-y-2.5 text-center py-1">
                      <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                        Belum ada kode unik di perangkat ini
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Buat kode unik dulu, lalu bagikan kode atau link ke user
                        lain agar saling terintegrasi.
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          setPendingNewCode(generateFreshDeviceCode())
                        }
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-xs font-bold shadow-xs transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Generate Kode Unik</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-4 bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/50 rounded-xl space-y-2.5">
                  <label className="font-semibold text-emerald-800 dark:text-emerald-300 block">
                    Masukkan Kode Unik atau Tempel Link Undangan
                  </label>
                  <input
                    type="text"
                    required
                    value={connectCodeInput}
                    onChange={(e) =>
                      setConnectCodeInput(extractConnectCode(e.target.value))
                    }
                    placeholder="Contoh: TF-4K9M atau tempel link..."
                    className="w-full px-3 py-2.5 font-mono text-sm font-bold bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 rounded-lg text-emerald-700 dark:text-emerald-300 placeholder:font-sans placeholder:font-normal placeholder:text-xs placeholder:text-slate-400"
                  />
                  {isCheckingOwnerCode ? (
                    <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-500" />
                      <span>Mencari pemilik kode...</span>
                    </div>
                  ) : codeOwnerPreview?.found ? (
                    <div className="p-2.5 bg-white dark:bg-slate-900 border border-emerald-300/80 dark:border-emerald-700/60 rounded-lg space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                          <Check className="w-3.5 h-3.5" />
                          Pemilik Kode Ditemukan!
                        </span>
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 font-bold">
                          {codeOwnerPreview.resolvedCircleCode}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-700 dark:text-slate-300">
                        Pemilik:{' '}
                        <strong>
                          {codeOwnerPreview.ownerName || 'Anggota TrackFam'}
                        </strong>
                        {codeOwnerPreview.memberCount > 0 && (
                          <> · {codeOwnerPreview.memberCount} perangkat aktif</>
                        )}
                      </p>
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Langsung terintegrasi dengan pemilik kode sehingga kalian
                      bisa saling melihat lokasi walau di beda HP.
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-1.5">
                <label className="font-semibold text-slate-700 dark:text-slate-300 block">
                  Nama Panggilanmu di Peta
                </label>
                <input
                  type="text"
                  required
                  value={joinName}
                  onChange={(e) => setJoinName(e.target.value)}
                  placeholder="Contoh: Ilham, Rizky, Ibu, Ayah"
                  className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 font-medium"
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-semibold text-slate-700 dark:text-slate-300 block">
                  Status Saat Ini
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    '🔥 Live',
                    '🏠 Di Rumah',
                    '🛵 OTW',
                    '☕ Nongkrong',
                    '💼 Kerja',
                    '🎓 Kampus',
                  ].map((role) => (
                    <button
                      key={role}
                      type="button"
                      onClick={() => setJoinRole(role)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                        joinRole === role
                          ? 'bg-sky-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {role}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={
                  isJoiningSubmitting ||
                  (onboardingMode === 'join' && !connectCodeInput.trim())
                }
                className={`w-full py-3 px-4 disabled:opacity-60 text-white font-bold rounded-xl flex items-center justify-center gap-2 shadow-md transition-colors ${
                  onboardingMode === 'create'
                    ? 'bg-sky-600 hover:bg-sky-500'
                    : 'bg-emerald-600 hover:bg-emerald-500'
                }`}
              >
                <Radio className="w-4 h-4" />
                <span>
                  {isJoiningSubmitting
                    ? 'Menghubungkan...'
                    : onboardingMode === 'create'
                      ? pendingNewCode
                        ? `Aktifkan Kode ${pendingNewCode} & Masuk Peta`
                        : 'Buat Kode Unik & Masuk Peta'
                      : 'Gabung & Masuk Peta Sekarang'}
                </span>
              </button>
            </form>
          </div>
        </main>
      </div>
    );
  }

  const workspaceMainContent = (
    <main className="flex-1 grid grid-cols-1 lg:grid-cols-12 min-h-[calc(100vh-58px)]">
      {/* Left Command & Control Sidebar (Bottom on Mobile so Map is First!) */}
      <aside className="order-2 lg:order-1 lg:col-span-5 xl:col-span-4 border-t lg:border-t-0 lg:border-r border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col lg:max-h-[calc(100vh-58px)] lg:overflow-y-auto">
            {/* Simplified My Device Status Card */}
            <div className="p-4 border-b border-slate-100 dark:border-slate-800/80">
              {(() => {
                const myBat = getBatteryVisuals(myBatteryLevel, myIsCharging);
                const MyBatIcon = myBat.IconComponent;
                return (
                  <div className="p-3.5 rounded-xl bg-slate-50/90 dark:bg-slate-950/70 border border-slate-200/70 dark:border-slate-800 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-full bg-sky-600 text-white font-bold text-xs flex items-center justify-center shrink-0">
                          {myProfileName.slice(0, 2).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                              {myProfileName}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setIsEditingMyProfile((prev) => !prev)
                              }
                              className="text-[11px] text-sky-600 dark:text-sky-400 hover:underline shrink-0"
                            >
                              {isEditingMyProfile ? 'Tutup' : 'Ubah'}
                            </button>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {gpsStatusMessage}
                          </p>
                        </div>
                      </div>

                      {/* Clean Battery Readout */}
                      <div className="text-right shrink-0">
                        <div
                          className={`inline-flex items-center gap-1 font-mono tabular-nums text-xs font-semibold ${myBat.textColor}`}
                        >
                          <MyBatIcon className="w-4 h-4" />
                          <span>{myBat.pct}%</span>
                        </div>
                        <div className="w-16 h-1.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden mt-1 ml-auto">
                          <div
                            style={{width: `${myBat.pct}%`}}
                            className={`h-full transition-all ${myBat.barColor}`}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Collapsible Edit Profile Form */}
                    {isEditingMyProfile && (
                      <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={myProfileName}
                          onChange={(e) => setMyProfileName(e.target.value)}
                          placeholder="Nama Anda"
                          className="px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100"
                        />
                        <div className="flex items-center gap-1.5">
                          <select
                            value={myShareDuration}
                            onChange={(e) =>
                              setMyShareDuration(
                                e.target.value as ShareDuration
                              )
                            }
                            className="flex-1 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100"
                            aria-label="Durasi berbagi lokasi"
                          >
                            <option value="1h">Izin 1 Jam</option>
                            <option value="8h">Izin 8 Jam</option>
                            <option value="24h">Izin 24 Jam</option>
                            <option value="always">Selalu Aktif</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => {
                              void handleRegisterOrActivateMyDevice();
                              setIsEditingMyProfile(false);
                            }}
                            className="px-3 py-1.5 text-xs font-medium bg-slate-900 dark:bg-slate-700 text-white rounded-lg whitespace-nowrap shrink-0"
                          >
                            Simpan
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Zenly Ghost Mode Switcher (Live / Beku / Hantu) */}
                    {currentMember && (
                      <div className="pt-1">
                        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                          <span>Mode Privasi Zenly (Ghost Mode):</span>
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            {currentMember.consentStatus === 'granted'
                              ? '🟢 Live Real-Time'
                              : currentMember.consentStatus === 'paused'
                                ? '❄️ Lokasi Dibekukan'
                                : '👻 Sembunyi di Peta'}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-1.5 bg-slate-200/70 dark:bg-slate-900 p-1 rounded-lg text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              void handleUpdateMemberConsent(
                                currentMember.id,
                                'granted',
                                'always'
                              );
                              if (!isGpsSharingActive) {
                                startGpsWatchForMember(currentMember.id);
                              }
                            }}
                            className={`py-1.5 px-2 rounded-md font-semibold transition-all ${
                              currentMember.consentStatus === 'granted'
                                ? 'bg-emerald-600 text-white shadow-xs'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                            }`}
                          >
                            🟢 Live
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleUpdateMemberConsent(
                                currentMember.id,
                                'paused'
                              )
                            }
                            className={`py-1.5 px-2 rounded-md font-semibold transition-all ${
                              currentMember.consentStatus === 'paused'
                                ? 'bg-cyan-600 text-white shadow-xs'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                            }`}
                            title="Bekukan posisi terakhir Anda di peta tanpa update pergerakan baru"
                          >
                            ❄️ Beku
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleUpdateMemberConsent(
                                currentMember.id,
                                'revoked'
                              )
                            }
                            className={`py-1.5 px-2 rounded-md font-semibold transition-all ${
                              currentMember.consentStatus === 'revoked'
                                ? 'bg-slate-800 dark:bg-slate-700 text-white shadow-xs'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                            }`}
                            title="Sembunyikan pin Anda sepenuhnya dari peta"
                          >
                            👻 Hantu
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Primary Quick Actions */}
                    <div className="flex items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => void handleToggleHardwareGps()}
                        className={`flex-1 py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                          isGpsSharingActive
                            ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                            : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-sky-500'
                        }`}
                      >
                        <Radio className="w-3.5 h-3.5" />
                        <span>
                          {isGpsSharingActive
                            ? 'GPS Live Aktif'
                            : 'Nyalakan GPS Live'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={handleOpenGeneralShareModal}
                        className="py-2 px-3 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        <span>Undang Teman</span>
                      </button>

                      {currentMember && (
                        <button
                          type="button"
                          onClick={() =>
                            void handleSendSosCheckIn(currentMember.id)
                          }
                          className="py-2 px-2.5 text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 border border-rose-200/70 dark:border-rose-800/50 rounded-lg flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                          title="Kirim sinyal darurat / Check-In lokasi"
                        >
                          <AlertTriangle className="w-3.5 h-3.5" />
                          <span>SOS</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Section 1: Daftar Anggota Keluarga */}
            {activeSection === 'map' && (
              <div className="p-4 space-y-3.5 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Anggota Keluarga
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Klik nama untuk melihat posisi di peta
                    </p>
                  </div>

                  {/* Clean Filter Segmented Control */}
                  <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
                    {(
                      [
                        ['all', 'Semua'],
                        ['granted', 'Aktif'],
                        ['revoked', 'Nonaktif'],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setMemberFilter(key)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
                          memberFilter === key
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredMembers.length === 0 ? (
                  <div className="p-6 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      Belum ada keluarga yang terhubung di kode{' '}
                      <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                        {circleCode}
                      </span>
                      . Bagikan link undangan ke WhatsApp keluarga Anda.
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={handleOpenGeneralShareModal}
                        className="px-3.5 py-2 text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white rounded-lg whitespace-nowrap shrink-0"
                      >
                        Bagikan Link Keluarga
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleHardwareGps()}
                        className="px-3.5 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-200 rounded-lg whitespace-nowrap shrink-0"
                      >
                        Aktifkan GPS Saya
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {filteredMembers.map((member) => {
                      const loc = member.currentLocation;
                      const isSelected = member.id === selectedMemberId;
                      const isMe = member.id === currentMemberId;
                      const isToolsExpanded =
                        expandedMemberToolsId === member.id;

                      let distanceFromMe: string | null = null;
                      let isHangingOutTogether = false;
                      if (
                        !isMe &&
                        loc &&
                        currentMember?.currentLocation &&
                        (member.consentStatus === 'granted' ||
                          member.consentStatus === 'paused')
                      ) {
                        const dist = computeDistanceMeters(
                          {
                            lat: currentMember.currentLocation.lat,
                            lng: currentMember.currentLocation.lng,
                          },
                          {lat: loc.lat, lng: loc.lng}
                        );
                        distanceFromMe = formatDistance(dist);
                        isHangingOutTogether = dist <= 120;
                      }

                      const activeZoneNames = geofences
                        .filter((g) => member.insideGeofenceIds.includes(g.id))
                        .map((g) => g.name);

                      const bat = getBatteryVisuals(
                        loc?.batteryLevel ?? (isMe ? myBatteryLevel : 92),
                        loc?.isCharging ?? (isMe ? myIsCharging : false)
                      );
                      const BatIcon = bat.IconComponent;

                      return (
                        <div
                          key={member.id}
                          className={`p-3.5 rounded-xl border transition-all ${
                            isSelected
                              ? 'bg-sky-50/50 dark:bg-sky-950/25 border-sky-400/70 dark:border-sky-500/60 shadow-xs'
                              : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                          }`}
                        >
                          <div className="flex items-start gap-3">
                            {/* Avatar Circle */}
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedMemberId(member.id);
                                if (
                                  loc &&
                                  (member.consentStatus === 'granted' ||
                                    member.consentStatus === 'paused')
                                ) {
                                  panMapTo({lat: loc.lat, lng: loc.lng}, 16);
                                }
                              }}
                              style={{backgroundColor: member.avatarColor}}
                              className="w-10 h-10 rounded-full flex items-center justify-center text-white font-bold text-xs shrink-0 shadow-xs"
                            >
                              {member.name.slice(0, 2).toUpperCase()}
                            </button>

                            {/* Main Info Column */}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedMemberId(member.id);
                                      if (
                                        loc &&
                                        (member.consentStatus === 'granted' ||
                                          member.consentStatus === 'paused')
                                      ) {
                                        panMapTo(
                                          {lat: loc.lat, lng: loc.lng},
                                          16
                                        );
                                      }
                                    }}
                                    className="font-bold text-sm text-slate-900 dark:text-white hover:text-sky-600 dark:hover:text-sky-400 truncate text-left"
                                  >
                                    {member.name}
                                  </button>
                                  {isMe && (
                                    <span className="text-xs text-sky-600 dark:text-sky-400 shrink-0">
                                      (Kamu)
                                    </span>
                                  )}
                                  {member.deviceCode && (
                                    <span className="px-1.5 py-0.5 font-mono text-[10px] bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 rounded shrink-0">
                                      {member.deviceCode}
                                    </span>
                                  )}
                                  {isHangingOutTogether && (
                                    <span className="px-1.5 py-0.5 text-[10px] font-bold bg-amber-500/15 text-amber-600 dark:text-amber-400 rounded-md shrink-0">
                                      🔥 Sedang Bersama!
                                    </span>
                                  )}
                                </div>

                                {/* Clean Battery Indicator */}
                                {(member.consentStatus === 'granted' ||
                                  member.consentStatus === 'paused') && (
                                  <div
                                    className={`flex items-center gap-1 font-mono tabular-nums text-xs shrink-0 ${bat.textColor}`}
                                    title={`Baterai: ${bat.pct}% (${bat.statusText})`}
                                  >
                                    <BatIcon className="w-4 h-4 shrink-0" />
                                    <span className="font-semibold">
                                      {bat.pct}%
                                    </span>
                                    {bat.charging && (
                                      <Zap className="w-3 h-3 text-amber-500 shrink-0" />
                                    )}
                                  </div>
                                )}
                              </div>

                              {/* Clean Role & Status Summary Line */}
                              <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                                <span>{member.roleLabel}</span>
                                <span aria-hidden="true">·</span>
                                {member.consentStatus === 'granted' ? (
                                  activeZoneNames.length > 0 ? (
                                    <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                                      Di {activeZoneNames.join(', ')}
                                    </span>
                                  ) : (
                                    <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                                      🟢 Live
                                    </span>
                                  )
                                ) : member.consentStatus === 'paused' ? (
                                  <span className="text-cyan-600 dark:text-cyan-400 font-medium">
                                    ❄️ Lokasi Beku
                                  </span>
                                ) : (
                                  <span className="text-slate-400 dark:text-slate-500 font-medium">
                                    👻 Mode Hantu
                                  </span>
                                )}
                                {loc &&
                                  typeof loc.speedKmh === 'number' &&
                                  loc.speedKmh >= 2 &&
                                  member.consentStatus === 'granted' && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="font-mono text-amber-600 dark:text-amber-400 font-semibold">
                                        🚀 {Math.round(loc.speedKmh)} km/j
                                      </span>
                                    </>
                                  )}
                                {distanceFromMe && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                      {distanceFromMe}
                                    </span>
                                  </>
                                )}
                                {loc &&
                                  (member.consentStatus === 'granted' ||
                                    member.consentStatus === 'paused') && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span>
                                        {new Date(
                                          loc.timestamp
                                        ).toLocaleTimeString('id-ID', {
                                          hour: '2-digit',
                                          minute: '2-digit',
                                        })}
                                      </span>
                                    </>
                                  )}
                              </div>

                              {/* Slim Visual Battery Bar */}
                              {(member.consentStatus === 'granted' ||
                                member.consentStatus === 'paused') && (
                                <div className="w-full h-1 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden mt-2">
                                  <div
                                    style={{width: `${bat.pct}%`}}
                                    className={`h-full transition-all ${bat.barColor}`}
                                  />
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Simple Action Footer */}
                          <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800/70 flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {(member.consentStatus === 'granted' ||
                                member.consentStatus === 'paused') &&
                                loc && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedMemberId(member.id);
                                      panMapTo({lat: loc.lat, lng: loc.lng}, 16);
                                    }}
                                    className="px-2.5 py-1 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-md flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                                  >
                                    <MapPin className="w-3 h-3 text-sky-500" />
                                    <span>Lacak</span>
                                  </button>
                                )}

                              {(member.consentStatus === 'granted' ||
                                member.consentStatus === 'paused') &&
                                loc &&
                                !isMe && (
                                  <button
                                    type="button"
                                    onClick={() => setRouteTargetMember(member)}
                                    className="px-2.5 py-1 text-xs font-medium bg-sky-50 dark:bg-sky-950/50 hover:bg-sky-100 text-sky-600 dark:text-sky-400 rounded-md flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                                  >
                                    <Navigation className="w-3 h-3" />
                                    <span>Rute</span>
                                  </button>
                                )}

                              {!isMe && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleSendSosCheckIn(
                                      member.id,
                                      `👋 ${myProfileName} menyapa ${member.name} di peta TrackFam! ("Lagi di mana nih?")`
                                    )
                                  }
                                  className="px-2.5 py-1 text-xs font-medium bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 text-amber-700 dark:text-amber-300 rounded-md flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                                  title="Kirim sapaan real-time ala Zenly"
                                >
                                  <span>👋 Sapa</span>
                                </button>
                              )}
                            </div>

                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedMemberToolsId((prev) =>
                                    prev === member.id ? null : member.id
                                  )
                                }
                                className="text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                              >
                                {isToolsExpanded ? 'Tutup Opsi' : 'Opsi'}
                              </button>

                              {member.consentStatus === 'granted' ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleUpdateMemberConsent(
                                      member.id,
                                      'revoked'
                                    )
                                  }
                                  className="px-2 py-1 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-md whitespace-nowrap shrink-0 transition-colors"
                                >
                                  Cabut Izin
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleUpdateMemberConsent(
                                      member.id,
                                      'granted',
                                      'always'
                                    )
                                  }
                                  className="px-2.5 py-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 rounded-md whitespace-nowrap shrink-0 transition-colors"
                                >
                                  Aktifkan Izin
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Expandable Secondary Options & Simulator Controls */}
                          {isToolsExpanded && (
                            <div className="mt-2.5 pt-2.5 border-t border-dashed border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 space-y-2">
                              {loc && (
                                <div className="font-mono tabular-nums">
                                  GPS: {loc.lat.toFixed(5)}, {loc.lng.toFixed(5)}{' '}
                                  · Akurasi ±{Math.round(loc.accuracyMeters)}m ·{' '}
                                  {loc.speedKmh !== null
                                    ? `${loc.speedKmh.toFixed(1)} km/j`
                                    : '0 km/j'}
                                </div>
                              )}
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setManualTargetMemberId(member.id);
                                      setInteractionMode((prev) =>
                                        prev === 'manual_gps_pin' &&
                                        manualTargetMemberId === member.id
                                          ? 'normal'
                                          : 'manual_gps_pin'
                                      );
                                    }}
                                    className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 ${
                                      interactionMode === 'manual_gps_pin' &&
                                      manualTargetMemberId === member.id
                                        ? 'bg-sky-600 text-white'
                                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                                    }`}
                                  >
                                    <Crosshair className="w-3 h-3" />
                                    <span>Pindahkan Titik di Peta</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleUpdateMemberBattery(
                                        member.id,
                                        bat.isLow ? 90 : 15,
                                        false
                                      )
                                    }
                                    className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                                  >
                                    {bat.isLow
                                      ? 'Baterai 90%'
                                      : 'Uji Baterai 15%'}
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleUpdateMemberBattery(
                                        member.id,
                                        bat.pct,
                                        !bat.charging
                                      )
                                    }
                                    className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                                  >
                                    {bat.charging
                                      ? 'Lepas Charger'
                                      : 'Mode Charging'}
                                  </button>
                                </div>

                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleDeleteMember(member.id)
                                  }
                                  className="text-rose-500 hover:underline flex items-center gap-1"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Hapus</span>
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Section 2: Manajemen Izin & Persetujuan (Consent-First Architecture) */}
            {activeSection === 'consent' && (
              <div className="p-4 space-y-5 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Manajemen Izin & Persetujuan Lokasi
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Pelacakan GPS mewajibkan persetujuan eksplisit yang dapat
                      dicabut kapan saja
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowInviteModal(true)}
                    className="px-3 py-1.5 text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Buat Permintaan</span>
                  </button>
                </div>

                {/* Pending / Historical Consent Requests */}
                <div className="space-y-2.5">
                  <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Daftar Permintaan Izin ({consentRequests.length})
                  </h4>

                  {consentRequests.length === 0 ? (
                    <div className="p-5 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg text-xs text-slate-500">
                      Belum ada permintaan izin lokasi yang dikirim. Klik{' '}
                      <strong>Buat Permintaan</strong> untuk mengundang anggota
                      keluarga atau teman dengan persetujuan transparan.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                      {consentRequests.map((req) => (
                        <div key={req.id} className="p-3.5 space-y-2 text-xs">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="font-semibold text-slate-900 dark:text-white">
                                Kepada: {req.targetName}
                              </div>
                              <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                                Diminta oleh {req.requesterName} · Durasi:{' '}
                                {formatDurationLabel(req.requestedDuration)} ·
                                Kode:{' '}
                                <span className="font-mono font-medium text-slate-700 dark:text-slate-200">
                                  {req.inviteCode}
                                </span>
                              </div>
                            </div>
                            <span
                              className={`font-medium ${
                                req.status === 'approved'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : req.status === 'declined'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-amber-600 dark:text-amber-400'
                              }`}
                            >
                              {req.status === 'approved'
                                ? 'Disetujui'
                                : req.status === 'declined'
                                  ? 'Ditolak'
                                  : 'Menunggu Persetujuan'}
                            </span>
                          </div>

                          <p className="text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 p-2 rounded border border-slate-200/70 dark:border-slate-800">
                            Tujuan: &ldquo;{req.purpose}&rdquo;
                          </p>

                          <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setShareLinkContext({
                                  targetName: req.targetName,
                                  requestId: req.id,
                                  duration: req.requestedDuration,
                                  purpose: req.purpose,
                                });
                                setShowShareLinkModal(true);
                              }}
                              className="px-2.5 py-1 bg-sky-600 hover:bg-sky-500 text-white font-medium rounded flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                            >
                              <Share2 className="w-3.5 h-3.5" />
                              <span>Bagikan Link ke {req.targetName}</span>
                            </button>

                            {req.status === 'pending' && (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleRespondConsentRequest(
                                      req.id,
                                      'approved',
                                      true
                                    )
                                  }
                                  className="px-2.5 py-1 bg-emerald-600/15 hover:bg-emerald-600/25 text-emerald-700 dark:text-emerald-300 font-medium rounded flex items-center gap-1 whitespace-nowrap shrink-0"
                                  title="Simulasikan persetujuan langsung di perangkat ini"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>Simulasi Setujui</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleRespondConsentRequest(
                                      req.id,
                                      'declined',
                                      false
                                    )
                                  }
                                  className="px-2.5 py-1 bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-medium rounded whitespace-nowrap shrink-0"
                                >
                                  Tolak
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Active Member Consent Audit Table */}
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Kontrol Hak Akses Lokasi Anggota ({members.length})
                  </h4>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                    {members.map((m) => (
                      <div
                        key={m.id}
                        className="p-3 flex items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {m.name}
                          </div>
                          <div className="text-slate-500 dark:text-slate-400">
                            {formatConsentStatusLabel(m.consentStatus)} ·{' '}
                            {formatDurationLabel(m.shareDuration)}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <select
                            value={m.shareDuration}
                            onChange={(e) =>
                              void handleUpdateMemberConsent(
                                m.id,
                                m.consentStatus,
                                e.target.value as ShareDuration
                              )
                            }
                            className="px-2 py-1 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded"
                            aria-label="Ubah durasi izin"
                          >
                            <option value="1h">1 Jam</option>
                            <option value="8h">8 Jam</option>
                            <option value="24h">24 Jam</option>
                            <option value="always">Selalu</option>
                          </select>
                          {m.consentStatus === 'granted' ? (
                            <button
                              type="button"
                              onClick={() =>
                                void handleUpdateMemberConsent(m.id, 'revoked')
                              }
                              className="px-2.5 py-1 bg-rose-600/10 text-rose-600 dark:text-rose-400 hover:bg-rose-600/20 font-medium rounded whitespace-nowrap shrink-0"
                            >
                              Cabut
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                void handleUpdateMemberConsent(
                                  m.id,
                                  'granted',
                                  m.shareDuration
                                )
                              }
                              className="px-2.5 py-1 bg-emerald-600/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-600/20 font-medium rounded whitespace-nowrap shrink-0"
                            >
                              Aktifkan
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Section 3: Zona Geofence (Safe Zones & Automated Arrival/Exit Notifications) */}
            {activeSection === 'geofence' && (
              <div className="p-4 space-y-5 flex-1">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Zona Geofence & Notifikasi Batas Area
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Terima peringatan real-time saat anggota memasuki atau
                    meninggalkan radius koordinat GPS yang ditentukan
                  </p>
                </div>

                {/* Form Tambah Zona Geofence */}
                <form
                  onSubmit={(e) => void handleCreateGeofence(e)}
                  className="p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg space-y-3 text-xs"
                >
                  <div className="font-semibold text-slate-900 dark:text-white flex items-center justify-between">
                    <span>Tambah Zona Geofence Baru</span>
                    <button
                      type="button"
                      onClick={() =>
                        setInteractionMode((prev) =>
                          prev === 'pick_geofence_center'
                            ? 'normal'
                            : 'pick_geofence_center'
                        )
                      }
                      className={`px-2.5 py-1 rounded font-medium flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                        interactionMode === 'pick_geofence_center'
                          ? 'bg-sky-600 text-white'
                          : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-sky-600 dark:text-sky-400'
                      }`}
                    >
                      <Crosshair className="w-3.5 h-3.5" />
                      <span>
                        {interactionMode === 'pick_geofence_center'
                          ? 'Klik pada Peta...'
                          : 'Pilih Titik di Peta'}
                      </span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      value={newZoneName}
                      onChange={(e) => setNewZoneName(e.target.value)}
                      placeholder="Nama Zona (mis. Rumah, Kampus)"
                      className="px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100"
                    />
                    <select
                      value={newZoneCategory}
                      onChange={(e) =>
                        setNewZoneCategory(
                          e.target.value as GeofenceZone['category']
                        )
                      }
                      className="px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100"
                      aria-label="Kategori Zona"
                    >
                      <option value="home">Rumah (Hijau)</option>
                      <option value="office">Kantor (Biru)</option>
                      <option value="school">Sekolah / Kampus (Kuning)</option>
                      <option value="safe">Zona Aman Umum (Teal)</option>
                      <option value="hazard">Area Waspada (Merah)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                      <span>Radius Geofence</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                        {newZoneRadius} meter
                      </span>
                    </div>
                    <input
                      type="range"
                      min={100}
                      max={5000}
                      step={50}
                      value={newZoneRadius}
                      onChange={(e) => setNewZoneRadius(Number(e.target.value))}
                      className="w-full accent-sky-500"
                    />
                  </div>

                  <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    Titik Pusat: {newZoneCenter.lat.toFixed(5)},{' '}
                    {newZoneCenter.lng.toFixed(5)}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-4">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newZoneEnterAlert}
                          onChange={(e) =>
                            setNewZoneEnterAlert(e.target.checked)
                          }
                          className="accent-sky-500"
                        />
                        <span>Notifikasi Masuk</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newZoneExitAlert}
                          onChange={(e) =>
                            setNewZoneExitAlert(e.target.checked)
                          }
                          className="accent-sky-500"
                        />
                        <span>Notifikasi Keluar</span>
                      </label>
                    </div>

                    <button
                      type="submit"
                      className="px-3.5 py-1.5 bg-sky-600 hover:bg-sky-500 text-white font-semibold rounded-lg flex items-center gap-1 whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Simpan Zona</span>
                    </button>
                  </div>
                </form>

                {/* Daftar Zona Geofence Aktif */}
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Zona Aktif di Peta ({geofences.length})
                  </h4>
                  {geofences.length === 0 ? (
                    <div className="p-5 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg text-xs text-slate-500">
                      Belum ada zona geofence. Pilih titik pada peta atau cari
                      alamat di kotak pencarian Google Maps lalu klik{' '}
                      <strong>Simpan Zona</strong>.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                      {geofences.map((gf) => {
                        const insideMembers = members.filter(
                          (m) =>
                            m.consentStatus === 'granted' &&
                            m.insideGeofenceIds.includes(gf.id)
                        );
                        const isSelected = gf.id === selectedGeofenceId;

                        return (
                          <div
                            key={gf.id}
                            className={`p-3 text-xs space-y-1.5 ${
                              isSelected
                                ? 'bg-sky-50/70 dark:bg-sky-950/30'
                                : ''
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedGeofenceId(gf.id);
                                    panMapTo(gf.center, 15);
                                  }}
                                  className="font-semibold text-slate-900 dark:text-white hover:text-sky-500 text-left"
                                >
                                  {gf.name}
                                </button>
                                <div className="text-slate-500 dark:text-slate-400 font-mono tabular-nums text-[11px]">
                                  Radius {gf.radiusMeters}m ·{' '}
                                  {gf.center.lat.toFixed(4)},{' '}
                                  {gf.center.lng.toFixed(4)}
                                </div>
                              </div>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedGeofenceId(gf.id);
                                    panMapTo(gf.center, 15);
                                  }}
                                  className="px-2 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded text-slate-700 dark:text-slate-300"
                                >
                                  Fokus
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleDeleteGeofence(gf.id)
                                  }
                                  className="p-1 text-slate-400 hover:text-rose-500"
                                  aria-label="Hapus zona"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            <div className="text-slate-600 dark:text-slate-400">
                              <span>
                                Peringatan:{' '}
                                {[
                                  gf.notifyOnEnter ? 'Saat Masuk' : null,
                                  gf.notifyOnExit ? 'Saat Keluar' : null,
                                ]
                                  .filter(Boolean)
                                  .join(' & ') || 'Nonaktif'}
                              </span>
                              <span aria-hidden="true"> · </span>
                              <span>
                                Anggota di dalam ({insideMembers.length}):{' '}
                                {insideMembers.length > 0
                                  ? insideMembers.map((m) => m.name).join(', ')
                                  : 'Tidak ada'}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Section 4: Riwayat Notifikasi GPS & Log Kejadian */}
            {activeSection === 'alerts' && (
              <div className="p-4 space-y-4 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Log Notifikasi GPS Real-Time
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Catatan masuk/keluar geofence, perubahan izin, dan sinyal
                      darurat
                    </p>
                  </div>
                  {notifications.length > 0 && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await fetch(
                            `/api/circles/${encodeURIComponent(circleCode)}/notifications`,
                            {method: 'DELETE'}
                          );
                          if (!res.ok) throw new Error('Static mode');
                          const data = await res.json();
                          if (data.circle) setCircleState(data.circle);
                        } catch {
                          setCircleState(localClearNotifications(circleCode));
                        }
                      }}
                      className="px-2.5 py-1 text-xs text-slate-500 hover:text-rose-500 whitespace-nowrap shrink-0"
                    >
                      Bersihkan Log
                    </button>
                  )}
                </div>

                {notifications.length === 0 ? (
                  <div className="p-6 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg text-xs text-slate-500">
                    Belum ada riwayat notifikasi. Notifikasi akan muncul secara
                    otomatis saat anggota menyetujui izin lokasi, memasuki/keluar
                    zona geofence, atau mengirim sinyal check-in.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                    {notifications.map((notif) => (
                      <div key={notif.id} className="p-3.5 space-y-1 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {notif.title}
                          </span>
                          <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
                            {new Date(notif.timestamp).toLocaleTimeString(
                              'id-ID',
                              {
                                hour: '2-digit',
                                minute: '2-digit',
                                second: '2-digit',
                              }
                            )}
                          </span>
                        </div>
                        <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                          {notif.message}
                        </p>
                        {notif.lat !== null && notif.lng !== null && (
                          <div className="pt-1 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
                            <span>
                              GPS: {notif.lat.toFixed(5)},{' '}
                              {notif.lng.toFixed(5)}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                panMapTo(
                                  {lat: notif.lat!, lng: notif.lng!},
                                  16
                                );
                                setActiveSection('map');
                              }}
                              className="font-sans font-medium text-sky-600 dark:text-sky-400 hover:underline"
                            >
                              Lacak Titik di Peta →
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Quiet Legal & Privacy Consent Footer */}
            <footer className="p-3.5 border-t border-slate-100 dark:border-slate-800/80 text-[11px] text-slate-400 dark:text-slate-500 flex items-center justify-between gap-2 mt-auto">
              <span>TrackFam · Pelacakan keluarga berbasis izin</span>
              <button
                type="button"
                onClick={async () => {
                  const supa = await fetchCircleFromSupabase(circleCode);
                  if (supa) {
                    const {circle: merged} = mergeRemoteCircleWithLocal(
                      supa,
                      circleStateRef.current,
                      currentMemberIdRef.current
                    );
                    circleStateRef.current = merged;
                    saveLocalCircle(merged, true);
                    setCircleState(merged);
                    return;
                  }
                  fetch(`/api/circles/${encodeURIComponent(circleCode)}`)
                    .then((r) => {
                      if (!r.ok) throw new Error('Static mode');
                      return r.json();
                    })
                    .then((data: CircleRoomState) => setCircleState(data))
                    .catch(() => {
                      setCircleState(getLocalCircle(circleCode));
                    });
                }}
                className="flex items-center gap-1 hover:text-slate-700 dark:hover:text-slate-300"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Segarkan</span>
              </button>
            </footer>
          </aside>

          {/* Right Interactive Live Map Viewport (Top on Mobile, Right 7–8 cols on Desktop) */}
          <section className="order-1 lg:order-2 lg:col-span-7 xl:col-span-8 relative h-[48vh] min-h-[340px] lg:h-auto lg:min-h-full">
            <LiveGpsMap
              members={members}
              currentMemberId={currentMemberId}
              selectedMemberId={selectedMemberId}
              geofences={geofences}
              selectedGeofenceId={selectedGeofenceId}
              interactionMode={interactionMode}
              manualTargetMemberId={manualTargetMemberId}
              showHistoryTrail={showHistoryTrail}
              focusPoint={focusPoint}
              focusZoom={focusZoom}
              focusTrigger={focusTrigger}
              routeOrigin={routeOrigin}
              routeDestination={routeDestination}
              routeTargetName={routeTargetMember?.name ?? null}
              travelMode={travelMode}
              useFallbackMap={gmpQuotaExceeded || !GOOGLE_MAPS_API_KEY}
              onSelectMember={(id) => setSelectedMemberId(id || null)}
              onSelectGeofence={(id) => setSelectedGeofenceId(id || null)}
              onMapClickLocation={(pt) => void handleMapClickLocation(pt)}
              onGeofenceGeometryChange={(id, center, radius) =>
                void handleGeofenceGeometryChange(id, center, radius)
              }
              onStartRouteToMember={(member) => setRouteTargetMember(member)}
              onClearRoute={() => setRouteTargetMember(null)}
              onChangeTravelMode={(mode) => setTravelMode(mode)}
              onToggleHistoryTrail={() => setShowHistoryTrail((prev) => !prev)}
              onPlaceFound={(place: SelectedPlaceResult) => {
                setNewZoneCenter(place.location);
                if (!newZoneName) {
                  setNewZoneName(place.name);
                }
                panMapTo(place.location, 16);
              }}
              onFitAllMembers={handleFitAllMembers}
            />
          </section>
        </main>
  );

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Tier 1 & Tier 2 Google Maps Platform Demo Key Quota Banner (only when a GMP key is active) */}
      {Boolean(GOOGLE_MAPS_API_KEY) && gmpQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {/* Single Clean Top Header */}
      <header className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3 bg-white dark:bg-slate-900 border-b border-slate-200/80 dark:border-slate-800 shrink-0">
        {/* Left: Wordmark + Active Code Badge */}
        <div className="flex items-center gap-3 min-w-0">
          <a
            href="#keluarga"
            onClick={(e) => {
              e.preventDefault();
              setActiveSection('map');
            }}
            className="text-lg sm:text-xl font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            TrackFam
          </a>

          <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700 px-2.5 py-1 rounded-lg text-xs">
            <span className="hidden sm:inline text-slate-500 dark:text-slate-400">
              Kode:
            </span>
            <span className="font-mono font-bold text-sky-600 dark:text-sky-400">
              {activeShareCode}
            </span>
            <button
              type="button"
              onClick={() => handleCopyMyDeviceCode(activeShareCode)}
              className="text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
              title="Salin Kode Unik"
            >
              {copiedDeviceCode ? (
                <Check className="w-3.5 h-3.5 text-emerald-500" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setPendingNewCode('');
                setOnboardingMode('join');
                setShowJoinConsentModal(true);
              }}
              className="ml-0.5 pl-1.5 border-l border-slate-300 dark:border-slate-600 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:text-sky-600 dark:hover:text-sky-400 whitespace-nowrap"
              title="Buat kode baru atau gabung kode lain"
            >
              Ganti / Gabung
            </button>
          </div>
        </div>

        {/* Center: 3 Clean Navigation Tabs */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-500 dark:text-slate-400">
          <button
            type="button"
            onClick={() => setActiveSection('map')}
            className={`hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
              activeSection === 'map'
                ? 'text-sky-600 dark:text-sky-400 font-semibold underline underline-offset-8 decoration-sky-500 decoration-2'
                : ''
            }`}
          >
            Keluarga ({activeGrantedCount})
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('geofence')}
            className={`hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
              activeSection === 'geofence'
                ? 'text-sky-600 dark:text-sky-400 font-semibold underline underline-offset-8 decoration-sky-500 decoration-2'
                : ''
            }`}
          >
            Zona Aman ({geofences.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('alerts')}
            className={`hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
              activeSection === 'alerts'
                ? 'text-sky-600 dark:text-sky-400 font-semibold underline underline-offset-8 decoration-sky-500 decoration-2'
                : ''
            }`}
          >
            Notifikasi ({notifications.length})
          </button>
        </nav>

        {/* Right: Primary Share Action + Compact Utilities */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleOpenGeneralShareModal}
            className="px-3.5 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-500 rounded-lg shadow-xs transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>Bagikan Kode</span>
          </button>

          <button
            type="button"
            onClick={() => setSoundAlertsEnabled((prev) => !prev)}
            className="hidden sm:inline-flex p-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg text-slate-600 dark:text-slate-300 transition-colors"
            title={
              soundAlertsEnabled
                ? 'Suara notifikasi aktif'
                : 'Suara notifikasi dibisukan'
            }
            aria-label="Toggle suara notifikasi"
          >
            {soundAlertsEnabled ? (
              <Volume2 className="w-3.5 h-3.5 text-sky-500" />
            ) : (
              <VolumeX className="w-3.5 h-3.5 text-slate-400" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setIsDark((prev) => !prev)}
            className="p-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg text-slate-600 dark:text-slate-300 transition-colors"
            title={isDark ? 'Mode Terang' : 'Mode Gelap'}
            aria-label="Toggle tema terang atau gelap"
          >
            {isDark ? (
              <Sun className="w-3.5 h-3.5 text-amber-400" />
            ) : (
              <Moon className="w-3.5 h-3.5 text-slate-600" />
            )}
          </button>
        </div>
      </header>

      {/* Compact Mobile Tab Strip */}
      <div className="flex md:hidden items-center justify-center gap-1 px-4 py-2 bg-white dark:bg-slate-900 border-b border-slate-200/80 dark:border-slate-800 text-xs">
        {(
          [
            ['map', `Keluarga (${activeGrantedCount})`],
            ['geofence', `Zona (${geofences.length})`],
            ['alerts', `Notifikasi (${notifications.length})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveSection(key)}
            className={`flex-1 py-1.5 px-2.5 rounded-lg font-semibold transition-colors ${
              activeSection === key
                ? 'bg-sky-600 text-white'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Live Alert Toast */}
      {liveToast && (
        <div className="mx-4 sm:mx-6 mt-3 px-4 py-3 bg-white dark:bg-slate-900 border border-sky-500/50 rounded-xl shadow-lg flex items-center justify-between gap-4">
          <div className="flex items-start gap-3 text-xs">
            <Bell className="w-4 h-4 text-sky-500 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-slate-900 dark:text-white">
                {liveToast.title}
              </div>
              <div className="text-slate-600 dark:text-slate-300 mt-0.5">
                {liveToast.message}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {liveToast.lat !== null && liveToast.lng !== null && (
              <button
                type="button"
                onClick={() => {
                  panMapTo({lat: liveToast.lat!, lng: liveToast.lng!}, 16);
                  setActiveSection('map');
                  setLiveToast(null);
                }}
                className="px-2.5 py-1 text-xs font-medium bg-sky-600 text-white rounded hover:bg-sky-500 whitespace-nowrap shrink-0"
              >
                Lihat di Peta
              </button>
            )}
            <button
              type="button"
              onClick={() => setLiveToast(null)}
              className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              aria-label="Tutup peringatan"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {GOOGLE_MAPS_API_KEY ? (
        <APIProvider
          apiKey={GOOGLE_MAPS_API_KEY}
          language="id"
          region="ID"
        >
          {workspaceMainContent}
        </APIProvider>
      ) : (
        workspaceMainContent
      )}

      {/* Modal Permintaan Izin Lokasi Baru (Consent Request Modal) */}
      {showInviteModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Minta Izin Pemantauan Lokasi
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Penerima akan melihat identitas Anda, tujuan pemantauan, serta
                  durasi izin sebelum lokasi GPS mereka dibagikan.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowInviteModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                aria-label="Tutup modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleCreateConsentRequest(e)}
              className="space-y-3.5 text-xs"
            >
              <div className="space-y-1">
                <label className="font-medium text-slate-700 dark:text-slate-300 block">
                  Nama Kontak / Anggota Keluarga
                </label>
                <input
                  type="text"
                  required
                  value={inviteTargetName}
                  onChange={(e) => setInviteTargetName(e.target.value)}
                  placeholder="Contoh: Ibu, Ayah, Kakak"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="space-y-1">
                <label className="font-medium text-slate-700 dark:text-slate-300 block">
                  Tujuan Permintaan Izin Lokasi
                </label>
                <input
                  type="text"
                  required
                  value={invitePurpose}
                  onChange={(e) => setInvitePurpose(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="space-y-1">
                <label className="font-medium text-slate-700 dark:text-slate-300 block">
                  Batas Waktu Izin Berbagi Lokasi
                </label>
                <select
                  value={inviteDuration}
                  onChange={(e) =>
                    setInviteDuration(e.target.value as ShareDuration)
                  }
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100"
                >
                  <option value="1h">1 Jam (Otomatis Berakhir)</option>
                  <option value="8h">8 Jam (Perjalanan / Jam Kerja)</option>
                  <option value="24h">24 Jam (Sehari Penuh)</option>
                  <option value="always">
                    Selalu Aktif (Hingga Dicabut Penerima)
                  </option>
                </select>
              </div>

              <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg flex items-start gap-2.5 text-[11px] text-slate-600 dark:text-slate-400">
                <ShieldAlert className="w-4 h-4 text-sky-500 shrink-0 mt-0.5" />
                <span>
                  Sesuai kebijakan privasi & ketentuan layanan, lokasi hanya
                  dapat dipantau setelah kontak menyetujui permintaan ini atau
                  bergabung ke Kode Lingkaran{' '}
                  <strong className="font-mono">{circleCode}</strong>.
                </span>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowInviteModal(false)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900"
                >
                  Batal
                </button>
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white rounded-lg"
                  >
                    Buat & Bagikan Link Undangan
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

      {/* Modal Bagikan Link Lacak Keluarga (WhatsApp / Copy Link / Native Share) */}
      {showShareLinkModal &&
        (() => {
          const inviteUrl = buildFamilyInviteUrl({
            targetName: shareLinkContext?.targetName,
            requestId: shareLinkContext?.requestId,
            duration: shareLinkContext?.duration,
          });
          const waMessage = `Halo ${shareLinkContext?.targetName ? shareLinkContext.targetName : 'Keluarga'}, ayo gabung ke peta live *TrackFam* bareng saya (${myProfileName})!\n\nBisa pilih salah satu cara:\n1️⃣ Klik link otomatis ini:\n${inviteUrl}\n\n2️⃣ Atau buka TrackFam lalu pilih *Gabung Kode* dan masukkan: *${activeShareCode}*`;
          const waUrl = `https://wa.me/?text=${encodeURIComponent(waMessage)}`;

          return (
            <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-5 shadow-2xl space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Share2 className="w-4 h-4 text-sky-500" />
                      <span>Bagikan Kode Unik / Link Keluarga</span>
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      User lain cukup masukkan kode{' '}
                      <strong className="font-mono text-sky-600 dark:text-sky-400">
                        {activeShareCode}
                      </strong>{' '}
                      atau klik link di bawah agar langsung terintegrasi dan
                      saling melihat posisi GPS secara real-time di beda perangkat.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowShareLinkModal(false)}
                    className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    aria-label="Tutup modal bagikan"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Active Share Code Strip */}
                <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 rounded-xl flex items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">
                      Kode Unik Aktif
                    </div>
                    <div className="flex items-center gap-2 mt-0.5">
                      <span className="font-mono tabular-nums font-extrabold text-lg text-sky-600 dark:text-sky-400">
                        {activeShareCode}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyMyDeviceCode(activeShareCode)}
                        className="px-2 py-0.5 text-[11px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded hover:bg-slate-100 text-slate-700 dark:text-slate-300"
                      >
                        {copiedDeviceCode ? 'Tersalin!' : 'Salin Kode'}
                      </button>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-slate-500 dark:text-slate-400">
                      Status Integrasi
                    </div>
                    <div className="font-semibold text-emerald-600 dark:text-emerald-400 mt-0.5">
                      Siap Dibagikan
                    </div>
                  </div>
                </div>

                {/* Shareable Public Link Input & Copy Button */}
                <div className="space-y-1.5 text-xs">
                  <label className="font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5 text-sky-500" />
                    <span>Link Undangan Otomatis (Klik Langsung Gabung)</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={inviteUrl}
                      onFocus={(e) => e.currentTarget.select()}
                      className="flex-1 px-3 py-2 font-mono text-[11px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-800 dark:text-slate-200"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(inviteUrl);
                        setCopiedShareModalLink(true);
                        setTimeout(() => setCopiedShareModalLink(false), 2500);
                      }}
                      className="px-3.5 py-2 bg-sky-600 hover:bg-sky-500 text-white font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                    >
                      {copiedShareModalLink ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Tersalin!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Salin Link</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Direct Share Actions: WhatsApp & Mobile Native Share */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 text-xs">
                  <a
                    href={waUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-lg flex items-center justify-center gap-2 transition-colors"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>Kirim ke WhatsApp</span>
                    <ExternalLink className="w-3 h-3 opacity-80" />
                  </a>

                  <button
                    type="button"
                    onClick={() => {
                      if (typeof navigator.share === 'function') {
                        navigator
                          .share({
                            title: `Gabung Keluarga TrackFam (${activeShareCode})`,
                            text: waMessage,
                            url: inviteUrl,
                          })
                          .catch(() => {});
                      } else {
                        navigator.clipboard?.writeText(waMessage);
                        setCopiedShareModalLink(true);
                        setTimeout(() => setCopiedShareModalLink(false), 2500);
                      }
                    }}
                    className="px-4 py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-semibold rounded-lg flex items-center justify-center gap-2 transition-colors"
                  >
                    <Share2 className="w-4 h-4 text-sky-500" />
                    <span>Salin Pesan & Kode</span>
                  </button>
                </div>

                {/* How It Works Guide for Family Members */}
                <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg space-y-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                  <div className="font-semibold text-slate-800 dark:text-slate-200">
                    Cara Saling Terintegrasi di Beda Perangkat:
                  </div>
                  <ol className="list-decimal list-inside space-y-1">
                    <li>
                      Bagikan kode unik{' '}
                      <strong className="font-mono text-sky-600 dark:text-sky-400">
                        {activeShareCode}
                      </strong>{' '}
                      atau link di atas ke user lain.
                    </li>
                    <li>
                      User lain buka TrackFam → pilih <strong>Gabung Kode</strong>{' '}
                      lalu masukkan kode atau klik link tersebut.
                    </li>
                    <li>
                      Kedua perangkat langsung terintegrasi lewat Supabase Realtime
                      dan bisa saling melihat posisi GPS secara langsung!
                    </li>
                  </ol>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setShowShareLinkModal(false);
                      setShowInviteModal(true);
                    }}
                    className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
                  >
                    + Buat Link Khusus untuk Nama Lain
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowShareLinkModal(false)}
                    className="px-4 py-1.5 text-xs font-semibold bg-slate-900 dark:bg-slate-800 text-white rounded-lg"
                  >
                    Selesai
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

      {/* Modal Awal: Buat Kode Baru atau Gabung Kode / Link (Terintegrasi Pemilik Kode) */}
      {showJoinConsentModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-5 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-sky-500/10 border border-sky-500/20 flex items-center justify-center text-sky-600 dark:text-sky-400 shrink-0 mt-0.5">
                  <Users className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Selamat Datang di TrackFam
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {incomingInviteParams.isJoinLink ? (
                      <>
                        Anda membuka undangan dari{' '}
                        <strong className="text-slate-800 dark:text-slate-200">
                          {codeOwnerPreview?.ownerName ||
                            incomingInviteParams.inviterName}
                        </strong>
                        . Langsung terintegrasi tanpa login!
                      </>
                    ) : (
                      <>
                        Pilih <strong>Buat Kode Baru</strong> untuk memulai
                        lingkaran sendiri, atau <strong>Gabung Kode</strong>{' '}
                        untuk langsung terintegrasi dengan pemilik kode.
                      </>
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowJoinConsentModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                aria-label="Tutup modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Dual Mode Switcher: Buat Kode Baru vs Gabung Kode / Link */}
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 rounded-xl">
              <button
                type="button"
                onClick={() => setOnboardingMode('create')}
                className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                  onboardingMode === 'create'
                    ? 'bg-white dark:bg-slate-800 text-sky-600 dark:text-sky-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Buat Kode Baru</span>
              </button>
              <button
                type="button"
                onClick={() => setOnboardingMode('join')}
                className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                  onboardingMode === 'join'
                    ? 'bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>Gabung Kode / Link</span>
              </button>
            </div>

            <form
              onSubmit={(e) => void handleConfirmJoinAndActivateGps(e)}
              className="space-y-3.5 text-xs"
            >
              {onboardingMode === 'create' ? (
                <div className="p-3.5 bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200/80 dark:border-sky-800/50 rounded-xl space-y-2.5">
                  {pendingNewCode ? (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-sky-800 dark:text-sky-300">
                          Kode Unik Baru Siap Digunakan
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            const fresh = generateFreshDeviceCode();
                            setPendingNewCode(fresh);
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline"
                        >
                          <RefreshCw className="w-3 h-3" />
                          Acak Ulang
                        </button>
                      </div>
                      <div className="flex items-center justify-between gap-2 bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800/70 rounded-lg px-3 py-2">
                        <span className="font-mono text-lg font-extrabold tracking-widest text-sky-600 dark:text-sky-400">
                          {pendingNewCode}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopyMyDeviceCode(pendingNewCode)}
                          className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-md text-[11px] font-semibold flex items-center gap-1 transition-colors"
                        >
                          {copiedDeviceCode ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-500" />
                              <span>Tersalin</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>Salin</span>
                            </>
                          )}
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                        Setelah klik tombol di bawah, kode{' '}
                        <strong className="font-mono text-sky-600 dark:text-sky-400">
                          {pendingNewCode}
                        </strong>{' '}
                        akan aktif di Supabase dan bisa langsung Anda bagikan ke
                        user lain.
                      </p>
                    </>
                  ) : (
                    <div className="space-y-2.5 text-center py-1">
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        Belum ada kode unik di perangkat ini
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Klik tombol di bawah untuk membuat kode unik baru yang
                        nantinya dapat Anda bagikan ke user lain.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setPendingNewCode(generateFreshDeviceCode());
                        }}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-xs font-bold shadow-xs transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Generate Kode Unik Baru</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-3.5 bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/50 rounded-xl space-y-2.5">
                  <label className="font-semibold text-emerald-800 dark:text-emerald-300 block">
                    Masukkan Kode Unik User Lain atau Tempel Link Undangan
                  </label>
                  <input
                    type="text"
                    required
                    value={connectCodeInput}
                    onChange={(e) =>
                      setConnectCodeInput(extractConnectCode(e.target.value))
                    }
                    placeholder="Contoh: TF-4K9M atau tempel link undangan..."
                    className="w-full px-3 py-2.5 font-mono text-sm font-bold bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 rounded-lg text-emerald-700 dark:text-emerald-300 placeholder:font-sans placeholder:font-normal placeholder:text-xs placeholder:text-slate-400"
                  />

                  {/* Real-time Supabase Owner Lookup Preview */}
                  {isCheckingOwnerCode ? (
                    <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-500" />
                      <span>Mencari pemilik kode di Supabase...</span>
                    </div>
                  ) : codeOwnerPreview?.found ? (
                    <div className="p-2.5 bg-white dark:bg-slate-900 border border-emerald-300/80 dark:border-emerald-700/60 rounded-lg space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                          <Check className="w-3.5 h-3.5" />
                          Pemilik Kode Ditemukan!
                        </span>
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 font-bold">
                          {codeOwnerPreview.resolvedCircleCode}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-700 dark:text-slate-300">
                        Pemilik:{' '}
                        <strong>
                          {codeOwnerPreview.ownerName || 'Anggota TrackFam'}
                        </strong>
                        {codeOwnerPreview.memberCount > 0 && (
                          <>
                            {' '}
                            · {codeOwnerPreview.memberCount} perangkat aktif
                          </>
                        )}
                      </p>
                    </div>
                  ) : connectCodeInput.trim().length >= 4 ? (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Siap terintegrasi dengan kode{' '}
                      <strong className="font-mono text-slate-700 dark:text-slate-200">
                        {extractConnectCode(connectCodeInput)}
                      </strong>
                      . Posisi GPS akan langsung sinkron lintas perangkat lewat
                      Supabase.
                    </p>
                  ) : (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Tidak perlu membuat kode sendiri — masukkan kode unik milik
                      keluarga/teman agar langsung saling melihat di peta walau
                      beda perangkat.
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-1">
                <label className="font-medium text-slate-700 dark:text-slate-300 block">
                  Nama Panggilanmu di Peta
                </label>
                <input
                  type="text"
                  required
                  value={joinName}
                  onChange={(e) => setJoinName(e.target.value)}
                  placeholder="Contoh: Ilham, Rizky, Sari, Ayah"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 font-medium"
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-medium text-slate-700 dark:text-slate-300 block">
                  Status / Mood Zenly Kamu Saat Ini
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    '🔥 Live',
                    '🏠 Di Rumah',
                    '🛵 OTW',
                    '☕ Nongkrong',
                    '💼 Kerja',
                    '🎓 Kampus / Sekolah',
                    '🎮 Santai',
                  ].map((role) => (
                    <button
                      key={role}
                      type="button"
                      onClick={() => setJoinRole(role)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                        joinRole === role
                          ? 'bg-sky-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {role}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg flex items-start gap-2.5 text-[11px] text-slate-600 dark:text-slate-300">
                <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                <span>
                  Tanpa login! Anda bebas beralih antara{' '}
                  <strong>🟢 Live</strong>, <strong>❄️ Beku</strong>, atau{' '}
                  <strong>👻 Hantu</strong> kapan saja.
                </span>
              </div>

              <div className="pt-1 flex flex-col gap-2">
                <button
                  type="submit"
                  disabled={
                    isJoiningSubmitting ||
                    (onboardingMode === 'join' && !connectCodeInput.trim())
                  }
                  className={`w-full py-2.5 px-4 disabled:opacity-60 text-white font-bold rounded-lg flex items-center justify-center gap-2 shadow-md transition-colors ${
                    onboardingMode === 'create'
                      ? 'bg-sky-600 hover:bg-sky-500'
                      : 'bg-emerald-600 hover:bg-emerald-500'
                  }`}
                >
                  <Radio className="w-4 h-4" />
                  <span>
                    {isJoiningSubmitting
                      ? 'Menghubungkan & Mengintegrasikan...'
                      : onboardingMode === 'create'
                        ? pendingNewCode
                          ? `Simpan Kode ${pendingNewCode} & Aktifkan GPS`
                          : 'Buat Kode Unik & Aktifkan GPS'
                        : 'Gabung & Terintegrasi Sekarang'}
                  </span>
                </button>
                {activeShareCode && (
                  <button
                    type="button"
                    onClick={() => setShowJoinConsentModal(false)}
                    className="w-full py-1.5 text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                  >
                    Kembali ke Peta
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

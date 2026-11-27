import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import {fileURLToPath} from 'url';
import {createServer as createViteServer} from 'vite';
import {WebSocket, WebSocketServer} from 'ws';
import type {
  CircleRoomState,
  ConsentRequestItem,
  ConsentStatus,
  GeofenceZone,
  GpsAlertNotification,
  LocationSnapshot,
  ShareDuration,
  TrackedMember,
} from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const DATA_DIR = path.resolve(__dirname, '.data');
const STATE_FILE = path.resolve(DATA_DIR, 'circles.json');

// Haversine distance in meters between two GPS coordinates
function computeDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function durationToExpiry(duration: ShareDuration, now: number): number | null {
  switch (duration) {
    case '1h':
      return now + 60 * 60 * 1000;
    case '8h':
      return now + 8 * 60 * 60 * 1000;
    case '24h':
      return now + 24 * 60 * 60 * 1000;
    case 'always':
      return null;
  }
}

// Persistent server state dictionary keyed by circleCode
let circlesStore: Record<string, CircleRoomState> = {};

function loadStore() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, {recursive: true});
    }
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf-8');
      circlesStore = JSON.parse(raw);
    }
  } catch (err) {
    console.error('Failed to load state store:', err);
    circlesStore = {};
  }
}

function saveStore() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, {recursive: true});
    }
    fs.writeFileSync(STATE_FILE, JSON.stringify(circlesStore, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to save state store:', err);
  }
}

function getOrCreateCircle(circleCode: string, circleName?: string): CircleRoomState {
  const normalized = circleCode.trim().toUpperCase();
  if (!circlesStore[normalized]) {
    circlesStore[normalized] = {
      circleCode: normalized,
      circleName: circleName?.trim() || `Lingkaran ${normalized}`,
      createdAt: Date.now(),
      members: [],
      geofences: [],
      notifications: [],
      consentRequests: [],
    };
    saveStore();
  }
  return circlesStore[normalized];
}

function pushNotification(
  circle: CircleRoomState,
  notif: Omit<GpsAlertNotification, 'id' | 'timestamp' | 'readByMemberIds'>
): GpsAlertNotification {
  const full: GpsAlertNotification = {
    ...notif,
    id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: Date.now(),
    readByMemberIds: [],
  };
  circle.notifications.unshift(full);
  if (circle.notifications.length > 100) {
    circle.notifications = circle.notifications.slice(0, 100);
  }
  return full;
}

loadStore();

async function startServer() {
  const app = express();
  app.use(express.json());

  const server = http.createServer(app);
  const wss = new WebSocketServer({server, path: '/ws'});

  interface ClientConnection {
    ws: WebSocket;
    circleCode: string;
    memberId: string | null;
  }

  const clients = new Set<ClientConnection>();

  function broadcastToCircle(circleCode: string, payload: unknown) {
    const normalized = circleCode.trim().toUpperCase();
    const message = JSON.stringify(payload);
    for (const client of clients) {
      if (
        client.circleCode === normalized &&
        client.ws.readyState === WebSocket.OPEN
      ) {
        client.ws.send(message);
      }
    }
  }

  // REST endpoint to fetch or initialize a circle
  app.get('/api/circles/:code', (req, res) => {
    const code = (req.params.code || 'LK-2026').toUpperCase();
    const circle = getOrCreateCircle(code);
    res.json(circle);
  });

  // REST endpoint to register or update a member in a circle
  app.post('/api/circles/:code/members', (req, res) => {
    const code = (req.params.code || 'LK-2026').toUpperCase();
    const circle = getOrCreateCircle(code, req.body.circleName);
    const {
      id,
      name,
      roleLabel,
      avatarColor,
      consentStatus,
      shareDuration,
      consentNote,
      requestId,
    } = req.body;

    if (!name || typeof name !== 'string') {
      res.status(400).json({error: 'Nama anggota wajib diisi.'});
      return;
    }

    const now = Date.now();
    const memberId =
      id || `mem-${now}-${Math.random().toString(36).slice(2, 7)}`;
    let member = circle.members.find((m) => m.id === memberId);
    const duration: ShareDuration = shareDuration || '24h';
    const status: ConsentStatus = consentStatus || 'granted';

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
      avatarColor ||
      palette[circle.members.length % palette.length] ||
      '#0284c7';

    // If joining via a personal consent request link or matching target name, mark request approved
    const matchingReq = circle.consentRequests.find(
      (r) =>
        r.status === 'pending' &&
        ((typeof requestId === 'string' && r.id === requestId) ||
          r.targetName.toLowerCase() === name.trim().toLowerCase())
    );
    if (matchingReq && status === 'granted') {
      matchingReq.status = 'approved';
      matchingReq.respondedAt = now;
    }

    if (!member) {
      member = {
        id: memberId,
        circleCode: code,
        name: name.trim(),
        roleLabel: roleLabel || 'Anggota Keluarga',
        avatarColor: autoColor,
        consentStatus: status,
        shareDuration: duration,
        consentGrantedAt: status === 'granted' ? now : null,
        consentExpiresAt:
          status === 'granted' ? durationToExpiry(duration, now) : null,
        consentNote:
          consentNote || 'Izin berbagi lokasi real-time diberikan secara sadar.',
        isOnline: true,
        lastSeenAt: now,
        currentLocation: null,
        locationHistory: [],
        insideGeofenceIds: [],
      };
      circle.members.push(member);

      if (status === 'granted') {
        pushNotification(circle, {
          circleCode: code,
          memberId: member.id,
          memberName: member.name,
          type: 'consent_granted',
          title: 'Anggota Keluarga Bergabung & Mengaktifkan GPS',
          message: `${member.name} (${member.roleLabel}) bergabung melalui tautan undangan dan mengaktifkan izin lokasi (${duration === 'always' ? 'Selalu Aktif' : duration}).`,
          lat: null,
          lng: null,
        });
      }
    } else {
      member.name = name.trim();
      if (roleLabel) member.roleLabel = roleLabel;
      if (avatarColor) member.avatarColor = avatarColor;
      member.consentStatus = status;
      member.shareDuration = duration;
      if (status === 'granted') {
        member.consentGrantedAt = member.consentGrantedAt || now;
        member.consentExpiresAt = durationToExpiry(duration, now);
      }
      member.isOnline = true;
      member.lastSeenAt = now;
    }

    saveStore();
    broadcastToCircle(code, {type: 'circle:updated', circle});
    res.json({member, circle});
  });

  // REST endpoint to update member consent status (grant / pause / revoke)
  app.patch('/api/circles/:code/members/:memberId/consent', (req, res) => {
    const code = (req.params.code || 'LK-2026').toUpperCase();
    const {memberId} = req.params;
    const {consentStatus, shareDuration, consentNote} = req.body as {
      consentStatus: ConsentStatus;
      shareDuration?: ShareDuration;
      consentNote?: string;
    };

    const circle = getOrCreateCircle(code);
    const member = circle.members.find((m) => m.id === memberId);
    if (!member) {
      res.status(404).json({error: 'Anggota tidak ditemukan.'});
      return;
    }

    const now = Date.now();
    member.consentStatus = consentStatus;
    if (shareDuration) {
      member.shareDuration = shareDuration;
    }
    if (consentNote !== undefined) {
      member.consentNote = consentNote;
    }

    if (consentStatus === 'granted') {
      member.consentGrantedAt = now;
      member.consentExpiresAt = durationToExpiry(member.shareDuration, now);
      pushNotification(circle, {
        circleCode: code,
        memberId: member.id,
        memberName: member.name,
        type: 'consent_granted',
        title: 'Izin Berbagi Lokasi Disetujui',
        message: `${member.name} mengaktifkan izin pelacakan GPS (${member.shareDuration === 'always' ? 'Tanpa Batas Waktu' : member.shareDuration}).`,
        lat: member.currentLocation?.lat ?? null,
        lng: member.currentLocation?.lng ?? null,
      });
    } else if (consentStatus === 'revoked' || consentStatus === 'paused') {
      member.consentExpiresAt = null;
      if (consentStatus === 'revoked') {
        member.currentLocation = null;
      }
      pushNotification(circle, {
        circleCode: code,
        memberId: member.id,
        memberName: member.name,
        type: 'consent_revoked',
        title:
          consentStatus === 'revoked'
            ? 'Izin Lokasi Dicabut'
            : 'Berbagi Lokasi Dijeda',
        message:
          consentStatus === 'revoked'
            ? `${member.name} mencabut izin berbagi lokasi. Koordinat langsung dihentikan.`
            : `${member.name} menjeda sementara pemantauan lokasi GPS.`,
        lat: null,
        lng: null,
      });
    }

    saveStore();
    broadcastToCircle(code, {type: 'circle:updated', circle});
    res.json({member, circle});
  });

  // REST endpoint to delete a member from a circle
  app.delete('/api/circles/:code/members/:memberId', (req, res) => {
    const code = (req.params.code || 'LK-2026').toUpperCase();
    const {memberId} = req.params;
    const circle = getOrCreateCircle(code);
    circle.members = circle.members.filter((m) => m.id !== memberId);
    saveStore();
    broadcastToCircle(code, {type: 'circle:updated', circle});
    res.json({circle});
  });

  // REST endpoint to create a consent request / invitation
  app.post('/api/circles/:code/consent-requests', (req, res) => {
    const code = (req.params.code || 'LK-2026').toUpperCase();
    const circle = getOrCreateCircle(code);
    const {requesterId, requesterName, targetName, purpose, requestedDuration} =
      req.body;

    if (!targetName) {
      res.status(400).json({error: 'Nama kontak tujuan wajib diisi.'});
      return;
    }

    const inviteCode = `${code}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
    const item: ConsentRequestItem = {
      id: `req-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      circleCode: code,
      requesterId: requesterId || 'system',
      requesterName: requesterName || 'Pengguna',
      targetName: targetName.trim(),
      purpose:
        purpose?.trim() || 'Pemantauan keamanan perjalanan & notifikasi zona aman',
      requestedDuration: requestedDuration || '24h',
      status: 'pending',
      inviteCode,
      createdAt: Date.now(),
      respondedAt: null,
    };

    circle.consentRequests.unshift(item);
    pushNotification(circle, {
      circleCode: code,
      memberId: requesterId || 'system',
      memberName: requesterName || 'Pengguna',
      type: 'consent_requested',
      title: 'Permintaan Izin Lokasi Dikirim',
      message: `${requesterName} meminta izin memantau lokasi ${item.targetName} (Kode Izin: ${inviteCode}).`,
      lat: null,
      lng: null,
    });

    saveStore();
    broadcastToCircle(code, {type: 'circle:updated', circle});
    res.json({consentRequest: item, circle});
  });

  // REST endpoint to respond to a consent request (Approve & create/link member, or Decline)
  app.post(
    '/api/circles/:code/consent-requests/:requestId/respond',
    (req, res) => {
      const code = (req.params.code || 'LK-2026').toUpperCase();
      const {requestId} = req.params;
      const {decision, roleLabel, initialLat, initialLng, accuracyMeters} =
        req.body as {
          decision: 'approved' | 'declined';
          roleLabel?: string;
          initialLat?: number;
          initialLng?: number;
          accuracyMeters?: number;
        };

      const circle = getOrCreateCircle(code);
      const reqItem = circle.consentRequests.find((r) => r.id === requestId);
      if (!reqItem) {
        res.status(404).json({error: 'Permintaan izin tidak ditemukan.'});
        return;
      }

      const now = Date.now();
      reqItem.status = decision;
      reqItem.respondedAt = now;

      let createdMember: TrackedMember | null = null;

      if (decision === 'approved') {
        const palette = [
          '#10b981',
          '#f59e0b',
          '#ec4899',
          '#8b5cf6',
          '#06b6d4',
          '#f97316',
        ];
        const color =
          palette[circle.members.length % palette.length] || '#10b981';

        const hasCoords =
          typeof initialLat === 'number' && typeof initialLng === 'number';

        const initialSnap: LocationSnapshot | null = hasCoords
          ? {
              lat: initialLat!,
              lng: initialLng!,
              accuracyMeters: accuracyMeters || 12,
              speedKmh: 0,
              heading: 0,
              altitudeMeters: null,
              batteryLevel: 94,
              isCharging: false,
              timestamp: now,
              source: 'gps',
            }
          : null;

        createdMember = {
          id: `mem-${now}-${Math.random().toString(36).slice(2, 7)}`,
          circleCode: code,
          name: reqItem.targetName,
          roleLabel: roleLabel || 'Kontak Terverifikasi',
          avatarColor: color,
          consentStatus: 'granted',
          shareDuration: reqItem.requestedDuration,
          consentGrantedAt: now,
          consentExpiresAt: durationToExpiry(reqItem.requestedDuration, now),
          consentNote: `Disetujui melalui Kode Izin ${reqItem.inviteCode}: "${reqItem.purpose}"`,
          isOnline: true,
          lastSeenAt: now,
          currentLocation: initialSnap,
          locationHistory: initialSnap ? [initialSnap] : [],
          insideGeofenceIds: [],
        };

        // Check initial geofences if coordinates exist
        if (initialSnap) {
          for (const gf of circle.geofences) {
            const dist = computeDistanceMeters(
              initialSnap.lat,
              initialSnap.lng,
              gf.center.lat,
              gf.center.lng
            );
            if (dist <= gf.radiusMeters) {
              createdMember.insideGeofenceIds.push(gf.id);
            }
          }
        }

        circle.members.push(createdMember);
        reqItem.targetMemberId = createdMember.id;

        pushNotification(circle, {
          circleCode: code,
          memberId: createdMember.id,
          memberName: createdMember.name,
          type: 'consent_granted',
          title: 'Kontak Menyetujui Izin Lokasi',
          message: `${createdMember.name} menyetujui permintaan izin dari ${reqItem.requesterName} (${reqItem.requestedDuration === 'always' ? 'Selalu Aktif' : reqItem.requestedDuration}).`,
          lat: initialSnap?.lat ?? null,
          lng: initialSnap?.lng ?? null,
        });
      }

      saveStore();
      broadcastToCircle(code, {type: 'circle:updated', circle});
      res.json({consentRequest: reqItem, member: createdMember, circle});
    }
  );

  // REST endpoint to create a geofence zone
  app.post('/api/circles/:code/geofences', (req, res) => {
    const code = (req.params.code || 'LK-2026').toUpperCase();
    const circle = getOrCreateCircle(code);
    const {
      name,
      category,
      center,
      radiusMeters,
      notifyOnEnter,
      notifyOnExit,
      notifyOnAccuracyDrop,
      createdByMemberId,
    } = req.body;

    if (
      !name ||
      !center ||
      typeof center.lat !== 'number' ||
      typeof center.lng !== 'number'
    ) {
      res.status(400).json({error: 'Nama dan koordinat zona wajib diisi.'});
      return;
    }

    const zone: GeofenceZone = {
      id: `gf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      circleCode: code,
      name: name.trim(),
      category: category || 'safe',
      center: {lat: Number(center.lat), lng: Number(center.lng)},
      radiusMeters: Math.max(50, Math.min(50000, Number(radiusMeters) || 350)),
      notifyOnEnter: notifyOnEnter !== false,
      notifyOnExit: notifyOnExit !== false,
      notifyOnAccuracyDrop: Boolean(notifyOnAccuracyDrop),
      createdByMemberId: createdByMemberId || 'system',
      createdAt: Date.now(),
    };

    // Initialize current inside state for existing members
    for (const member of circle.members) {
      if (member.currentLocation && member.consentStatus === 'granted') {
        const dist = computeDistanceMeters(
          member.currentLocation.lat,
          member.currentLocation.lng,
          zone.center.lat,
          zone.center.lng
        );
        if (dist <= zone.radiusMeters) {
          if (!member.insideGeofenceIds.includes(zone.id)) {
            member.insideGeofenceIds.push(zone.id);
          }
        }
      }
    }

    circle.geofences.push(zone);
    saveStore();
    broadcastToCircle(code, {type: 'circle:updated', circle});
    res.json({geofence: zone, circle});
  });

  // REST endpoint to update a geofence zone (center / radius / toggles)
  app.patch('/api/circles/:code/geofences/:geofenceId', (req, res) => {
    const code = (req.params.code || 'LK-2026').toUpperCase();
    const {geofenceId} = req.params;
    const circle = getOrCreateCircle(code);
    const zone = circle.geofences.find((g) => g.id === geofenceId);
    if (!zone) {
      res.status(404).json({error: 'Geofence tidak ditemukan.'});
      return;
    }

    if (req.body.name) zone.name = String(req.body.name).trim();
    if (req.body.radiusMeters !== undefined) {
      zone.radiusMeters = Math.max(
        50,
        Math.min(50000, Number(req.body.radiusMeters))
      );
    }
    if (
      req.body.center &&
      typeof req.body.center.lat === 'number' &&
      typeof req.body.center.lng === 'number'
    ) {
      zone.center = {
        lat: Number(req.body.center.lat),
        lng: Number(req.body.center.lng),
      };
    }
    if (req.body.notifyOnEnter !== undefined) {
      zone.notifyOnEnter = Boolean(req.body.notifyOnEnter);
    }
    if (req.body.notifyOnExit !== undefined) {
      zone.notifyOnExit = Boolean(req.body.notifyOnExit);
    }

    saveStore();
    broadcastToCircle(code, {type: 'circle:updated', circle});
    res.json({geofence: zone, circle});
  });

  // REST endpoint to delete a geofence zone
  app.delete('/api/circles/:code/geofences/:geofenceId', (req, res) => {
    const code = (req.params.code || 'LK-2026').toUpperCase();
    const {geofenceId} = req.params;
    const circle = getOrCreateCircle(code);
    circle.geofences = circle.geofences.filter((g) => g.id !== geofenceId);
    for (const m of circle.members) {
      m.insideGeofenceIds = m.insideGeofenceIds.filter(
        (id) => id !== geofenceId
      );
    }
    saveStore();
    broadcastToCircle(code, {type: 'circle:updated', circle});
    res.json({circle});
  });

  // Process incoming GPS location update (shared between HTTP and WebSocket)
  function processMemberLocationUpdate(
    circleCode: string,
    memberId: string,
    locationInput: Partial<LocationSnapshot> & {lat: number; lng: number}
  ): {
    circle: CircleRoomState;
    member: TrackedMember | null;
    triggeredAlerts: GpsAlertNotification[];
  } {
    const code = circleCode.toUpperCase();
    const circle = getOrCreateCircle(code);
    const member = circle.members.find((m) => m.id === memberId);
    const triggeredAlerts: GpsAlertNotification[] = [];

    if (!member) {
      return {circle, member: null, triggeredAlerts};
    }

    const now = Date.now();

    // Check if consent expired
    if (
      member.consentStatus === 'granted' &&
      member.consentExpiresAt &&
      now > member.consentExpiresAt
    ) {
      member.consentStatus = 'revoked';
      member.currentLocation = null;
      const alert = pushNotification(circle, {
        circleCode: code,
        memberId: member.id,
        memberName: member.name,
        type: 'consent_revoked',
        title: 'Durasi Izin Lokasi Berakhir',
        message: `Batas waktu izin berbagi lokasi untuk ${member.name} telah habis secara otomatis.`,
        lat: null,
        lng: null,
      });
      triggeredAlerts.push(alert);
      saveStore();
      return {circle, member, triggeredAlerts};
    }

    if (member.consentStatus !== 'granted') {
      return {circle, member, triggeredAlerts};
    }

    // Calculate speed if not supplied by GPS hardware and previous location exists
    let computedSpeedKmh =
      typeof locationInput.speedKmh === 'number'
        ? locationInput.speedKmh
        : null;
    if (computedSpeedKmh === null && member.currentLocation) {
      const dtSeconds = (now - member.currentLocation.timestamp) / 1000;
      if (dtSeconds > 0.5 && dtSeconds < 300) {
        const distMeters = computeDistanceMeters(
          member.currentLocation.lat,
          member.currentLocation.lng,
          locationInput.lat,
          locationInput.lng
        );
        computedSpeedKmh = Math.round((distMeters / dtSeconds) * 3.6 * 10) / 10;
      } else {
        computedSpeedKmh = 0;
      }
    }

    const prevBattery = member.currentLocation?.batteryLevel ?? null;

    const snapshot: LocationSnapshot = {
      lat: Number(locationInput.lat),
      lng: Number(locationInput.lng),
      accuracyMeters: Number(locationInput.accuracyMeters) || 10,
      speedKmh: computedSpeedKmh ?? 0,
      heading:
        typeof locationInput.heading === 'number'
          ? locationInput.heading
          : null,
      altitudeMeters:
        typeof locationInput.altitudeMeters === 'number'
          ? locationInput.altitudeMeters
          : null,
      batteryLevel:
        typeof locationInput.batteryLevel === 'number'
          ? Math.max(0, Math.min(100, Math.round(locationInput.batteryLevel)))
          : member.currentLocation?.batteryLevel ?? 92,
      isCharging:
        typeof locationInput.isCharging === 'boolean'
          ? locationInput.isCharging
          : member.currentLocation?.isCharging ?? false,
      timestamp: now,
      source: locationInput.source || 'gps',
    };

    // Emit low battery notification when battery drops to <= 20% while not charging
    if (
      snapshot.batteryLevel !== null &&
      snapshot.batteryLevel <= 20 &&
      !snapshot.isCharging &&
      (prevBattery === null || prevBattery > 20)
    ) {
      const alert = pushNotification(circle, {
        circleCode: code,
        memberId: member.id,
        memberName: member.name,
        type: 'low_battery',
        title: `Baterai Lemah (${snapshot.batteryLevel}%): ${member.name}`,
        message: `Daya baterai perangkat ${member.name} tersisa ${snapshot.batteryLevel}% pada koordinat (${snapshot.lat.toFixed(5)}, ${snapshot.lng.toFixed(5)}).`,
        lat: snapshot.lat,
        lng: snapshot.lng,
        accuracyMeters: Math.round(snapshot.accuracyMeters),
      });
      triggeredAlerts.push(alert);
    }

    member.currentLocation = snapshot;
    member.isOnline = true;
    member.lastSeenAt = now;
    member.locationHistory.push(snapshot);
    if (member.locationHistory.length > 60) {
      member.locationHistory = member.locationHistory.slice(-60);
    }

    // Evaluate all Geofences in the circle for Entry / Exit transitions
    const previousInside = new Set(member.insideGeofenceIds || []);
    const nextInside: string[] = [];

    for (const gf of circle.geofences) {
      const distMeters = computeDistanceMeters(
        snapshot.lat,
        snapshot.lng,
        gf.center.lat,
        gf.center.lng
      );
      const isNowInside = distMeters <= gf.radiusMeters;

      if (isNowInside) {
        nextInside.push(gf.id);
        if (!previousInside.has(gf.id) && gf.notifyOnEnter) {
          const alert = pushNotification(circle, {
            circleCode: code,
            memberId: member.id,
            memberName: member.name,
            type: 'geofence_enter',
            title: `Memasuki Zona: ${gf.name}`,
            message: `${member.name} baru saja memasuki radius ${gf.name} (Jarak ke pusat: ${Math.round(distMeters)}m · Akurasi GPS ±${Math.round(snapshot.accuracyMeters)}m).`,
            lat: snapshot.lat,
            lng: snapshot.lng,
            geofenceId: gf.id,
            geofenceName: gf.name,
            distanceMeters: Math.round(distMeters),
            accuracyMeters: Math.round(snapshot.accuracyMeters),
          });
          triggeredAlerts.push(alert);
        }
      } else {
        if (previousInside.has(gf.id) && gf.notifyOnExit) {
          const alert = pushNotification(circle, {
            circleCode: code,
            memberId: member.id,
            memberName: member.name,
            type: 'geofence_exit',
            title: `Meninggalkan Zona: ${gf.name}`,
            message: `${member.name} keluar dari batas zona ${gf.name} (Jarak saat ini: ${Math.round(distMeters)}m dari titik pusat).`,
            lat: snapshot.lat,
            lng: snapshot.lng,
            geofenceId: gf.id,
            geofenceName: gf.name,
            distanceMeters: Math.round(distMeters),
            accuracyMeters: Math.round(snapshot.accuracyMeters),
          });
          triggeredAlerts.push(alert);
        }
      }
    }

    member.insideGeofenceIds = nextInside;
    saveStore();
    return {circle, member, triggeredAlerts};
  }

  // REST endpoint for updating GPS coordinates & evaluating geofences
  app.post('/api/circles/:code/members/:memberId/location', (req, res) => {
    const code = (req.params.code || 'LK-2026').toUpperCase();
    const {memberId} = req.params;
    const {
      lat,
      lng,
      accuracyMeters,
      speedKmh,
      heading,
      batteryLevel,
      isCharging,
      source,
    } = req.body;

    if (typeof lat !== 'number' || typeof lng !== 'number') {
      res.status(400).json({error: 'Koordinat lat & lng harus berupa angka.'});
      return;
    }

    const result = processMemberLocationUpdate(code, memberId, {
      lat,
      lng,
      accuracyMeters,
      speedKmh,
      heading,
      batteryLevel,
      isCharging,
      source,
    });

    broadcastToCircle(code, {
      type: 'circle:updated',
      circle: result.circle,
      triggeredAlerts: result.triggeredAlerts,
    });

    res.json(result);
  });

  // REST endpoint to send SOS / Immediate Check-In notification with exact GPS coordinates
  app.post('/api/circles/:code/members/:memberId/sos', (req, res) => {
    const code = (req.params.code || 'LK-2026').toUpperCase();
    const {memberId} = req.params;
    const {note, lat, lng, accuracyMeters} = req.body;
    const circle = getOrCreateCircle(code);
    const member = circle.members.find((m) => m.id === memberId);

    if (!member) {
      res.status(404).json({error: 'Anggota tidak ditemukan.'});
      return;
    }

    const alertLat =
      typeof lat === 'number' ? lat : member.currentLocation?.lat ?? null;
    const alertLng =
      typeof lng === 'number' ? lng : member.currentLocation?.lng ?? null;

    const alert = pushNotification(circle, {
      circleCode: code,
      memberId: member.id,
      memberName: member.name,
      type: 'sos_signal',
      title: `Sinyal Darurat / Check-In: ${member.name}`,
      message:
        note ||
        `${member.name} mengirimkan sinyal lokasi prioritas tinggi${alertLat !== null ? ` pada koordinat (${alertLat.toFixed(5)}, ${alertLng?.toFixed(5)})` : ''}.`,
      lat: alertLat,
      lng: alertLng,
      accuracyMeters: accuracyMeters || member.currentLocation?.accuracyMeters,
    });

    saveStore();
    broadcastToCircle(code, {
      type: 'circle:updated',
      circle,
      triggeredAlerts: [alert],
    });
    res.json({alert, circle});
  });

  // REST endpoint to update member battery telemetry directly
  app.patch('/api/circles/:code/members/:memberId/battery', (req, res) => {
    const code = (req.params.code || 'LK-2026').toUpperCase();
    const {memberId} = req.params;
    const {batteryLevel, isCharging} = req.body as {
      batteryLevel?: number;
      isCharging?: boolean;
    };

    const circle = getOrCreateCircle(code);
    const member = circle.members.find((m) => m.id === memberId);
    if (!member) {
      res.status(404).json({error: 'Anggota tidak ditemukan.'});
      return;
    }

    const now = Date.now();
    const prevBattery = member.currentLocation?.batteryLevel ?? null;
    const nextBattery =
      typeof batteryLevel === 'number'
        ? Math.max(0, Math.min(100, Math.round(batteryLevel)))
        : prevBattery ?? 92;
    const nextCharging =
      typeof isCharging === 'boolean'
        ? isCharging
        : member.currentLocation?.isCharging ?? false;

    const triggeredAlerts: GpsAlertNotification[] = [];

    if (member.currentLocation) {
      member.currentLocation.batteryLevel = nextBattery;
      member.currentLocation.isCharging = nextCharging;
      member.lastSeenAt = now;
    }

    if (
      nextBattery <= 20 &&
      !nextCharging &&
      (prevBattery === null || prevBattery > 20)
    ) {
      const alert = pushNotification(circle, {
        circleCode: code,
        memberId: member.id,
        memberName: member.name,
        type: 'low_battery',
        title: `Baterai Lemah (${nextBattery}%): ${member.name}`,
        message: `Daya baterai perangkat ${member.name} turun ke ${nextBattery}%${
          member.currentLocation
            ? ` di koordinat (${member.currentLocation.lat.toFixed(5)}, ${member.currentLocation.lng.toFixed(5)})`
            : ''
        }.`,
        lat: member.currentLocation?.lat ?? null,
        lng: member.currentLocation?.lng ?? null,
        accuracyMeters: member.currentLocation
          ? Math.round(member.currentLocation.accuracyMeters)
          : undefined,
      });
      triggeredAlerts.push(alert);
    }

    saveStore();
    broadcastToCircle(code, {
      type: 'circle:updated',
      circle,
      triggeredAlerts,
    });
    res.json({member, circle, triggeredAlerts});
  });

  // Clear notifications
  app.delete('/api/circles/:code/notifications', (req, res) => {
    const code = (req.params.code || 'LK-2026').toUpperCase();
    const circle = getOrCreateCircle(code);
    circle.notifications = [];
    saveStore();
    broadcastToCircle(code, {type: 'circle:updated', circle});
    res.json({circle});
  });

  // WebSocket real-time channel
  wss.on('connection', (ws) => {
    const conn: ClientConnection = {
      ws,
      circleCode: 'LK-2026',
      memberId: null,
    };
    clients.add(conn);

    ws.on('message', (raw) => {
      try {
        const data = JSON.parse(String(raw));

        if (data.type === 'circle:join') {
          const code = String(data.circleCode || 'LK-2026').toUpperCase();
          conn.circleCode = code;
          conn.memberId = data.memberId || null;
          const circle = getOrCreateCircle(code);

          if (conn.memberId) {
            const member = circle.members.find((m) => m.id === conn.memberId);
            if (member) {
              member.isOnline = true;
              member.lastSeenAt = Date.now();
              saveStore();
            }
          }

          ws.send(JSON.stringify({type: 'circle:init', circle}));
          broadcastToCircle(code, {type: 'circle:updated', circle});
        } else if (data.type === 'location:push') {
          const code = String(
            data.circleCode || conn.circleCode || 'LK-2026'
          ).toUpperCase();
          const memberId = String(data.memberId || conn.memberId || '');
          if (
            memberId &&
            typeof data.lat === 'number' &&
            typeof data.lng === 'number'
          ) {
            const result = processMemberLocationUpdate(code, memberId, {
              lat: data.lat,
              lng: data.lng,
              accuracyMeters: data.accuracyMeters,
              speedKmh: data.speedKmh,
              heading: data.heading,
              batteryLevel: data.batteryLevel,
              isCharging: data.isCharging,
              source: data.source || 'gps',
            });
            broadcastToCircle(code, {
              type: 'circle:updated',
              circle: result.circle,
              triggeredAlerts: result.triggeredAlerts,
            });
          }
        }
      } catch (err) {
        console.error('WebSocket message error:', err);
      }
    });

    ws.on('close', () => {
      clients.delete(conn);
      if (conn.memberId && conn.circleCode) {
        const circle = circlesStore[conn.circleCode];
        if (circle) {
          const stillConnected = Array.from(clients).some(
            (c) =>
              c.circleCode === conn.circleCode && c.memberId === conn.memberId
          );
          if (!stillConnected) {
            const member = circle.members.find((m) => m.id === conn.memberId);
            if (member) {
              member.isOnline = false;
              member.lastSeenAt = Date.now();
              saveStore();
              broadcastToCircle(conn.circleCode, {
                type: 'circle:updated',
                circle,
              });
            }
          }
        }
      }
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`LacakKita real-time GPS server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();

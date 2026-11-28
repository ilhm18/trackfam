import {eq} from 'drizzle-orm';
import {db} from './index.ts';
import {circles, circleMembers} from './schema.ts';
import type {
  CircleRoomState,
  ConsentStatus,
  ShareDuration,
  TrackedMember,
} from '../types.ts';

export async function loadCircleFromDb(
  code: string
): Promise<CircleRoomState | null> {
  try {
    const normalized = code.trim().toUpperCase();
    const rows = await db
      .select()
      .from(circles)
      .where(eq(circles.code, normalized));

    if (!rows.length) {
      return null;
    }

    const parsed = JSON.parse(rows[0].stateJson) as CircleRoomState;
    const memberRows = await db
      .select()
      .from(circleMembers)
      .where(eq(circleMembers.circleCode, normalized));

    if (memberRows.length > 0) {
      const existingById = new Map<string, TrackedMember>(
        parsed.members.map((m) => [m.id, m])
      );

      for (const row of memberRows) {
        const existing = existingById.get(row.memberId);
        const hasCoords = row.lat !== null && row.lng !== null;
        const parsedLat = hasCoords ? parseFloat(row.lat!) : null;
        const parsedLng = hasCoords ? parseFloat(row.lng!) : null;
        const rowUpdatedMs = row.updatedAt
          ? new Date(row.updatedAt).getTime()
          : Date.now();

        if (existing) {
          existing.name = row.name;
          existing.roleLabel = row.roleLabel;
          existing.avatarColor = row.avatarColor;
          existing.consentStatus = row.consentStatus as ConsentStatus;
          existing.shareDuration = row.shareDuration as ShareDuration;
          if (
            parsedLat !== null &&
            parsedLng !== null &&
            !Number.isNaN(parsedLat) &&
            !Number.isNaN(parsedLng) &&
            (existing.consentStatus === 'granted' ||
              existing.consentStatus === 'paused')
          ) {
            existing.currentLocation = {
              lat: parsedLat,
              lng: parsedLng,
              accuracyMeters: row.accuracyMeters ?? 12,
              speedKmh: existing.currentLocation?.speedKmh ?? 0,
              heading: existing.currentLocation?.heading ?? null,
              altitudeMeters: existing.currentLocation?.altitudeMeters ?? null,
              batteryLevel: row.batteryLevel ?? 92,
              isCharging: row.isCharging === 1,
              timestamp:
                existing.currentLocation?.timestamp &&
                existing.currentLocation.timestamp > rowUpdatedMs
                  ? existing.currentLocation.timestamp
                  : rowUpdatedMs,
              source: existing.currentLocation?.source ?? 'gps',
            };
          }
        } else {
          const snap =
            parsedLat !== null &&
            parsedLng !== null &&
            !Number.isNaN(parsedLat) &&
            !Number.isNaN(parsedLng)
              ? {
                  lat: parsedLat,
                  lng: parsedLng,
                  accuracyMeters: row.accuracyMeters ?? 12,
                  speedKmh: 0,
                  heading: null,
                  altitudeMeters: null,
                  batteryLevel: row.batteryLevel ?? 92,
                  isCharging: row.isCharging === 1,
                  timestamp: rowUpdatedMs,
                  source: 'gps' as const,
                }
              : null;

          existingById.set(row.memberId, {
            id: row.memberId,
            circleCode: normalized,
            name: row.name,
            roleLabel: row.roleLabel,
            avatarColor: row.avatarColor,
            consentStatus: row.consentStatus as ConsentStatus,
            shareDuration: row.shareDuration as ShareDuration,
            consentGrantedAt: rowUpdatedMs,
            consentExpiresAt: null,
            consentNote: 'Tersinkronisasi melalui database.',
            isOnline: true,
            lastSeenAt: rowUpdatedMs,
            currentLocation: snap,
            locationHistory: snap ? [snap] : [],
            insideGeofenceIds: [],
          });
        }
      }

      parsed.members = Array.from(existingById.values());
    }

    parsed.members = (parsed.members || []).filter(
      (m) =>
        !m.id.startsWith('mem-nadia-') && !m.id.startsWith('mem-reza-')
    );

    return parsed;
  } catch (error) {
    console.error('Database query failed in loadCircleFromDb:', error);
    throw new Error('Failed to load family circle from database.', {
      cause: error,
    });
  }
}

export async function saveCircleToDb(
  circle: CircleRoomState,
  userUid?: string | null
): Promise<void> {
  try {
    const normalized = circle.circleCode.trim().toUpperCase();
    const stateJson = JSON.stringify(circle);

    await db
      .insert(circles)
      .values({
        code: normalized,
        name: circle.circleName,
        stateJson,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: circles.code,
        set: {
          name: circle.circleName,
          stateJson,
          updatedAt: new Date(),
        },
      });

    for (const member of circle.members) {
      await syncCircleMemberRow(normalized, member, userUid);
    }
  } catch (error) {
    console.error('Database query failed in saveCircleToDb:', error);
    throw new Error('Failed to save family circle to database.', {
      cause: error,
    });
  }
}

export async function deleteCircleMemberFromDb(memberId: string): Promise<void> {
  try {
    await db
      .delete(circleMembers)
      .where(eq(circleMembers.memberId, memberId));
  } catch (error) {
    console.error('Database query failed in deleteCircleMemberFromDb:', error);
    throw new Error('Failed to remove member from database.', {cause: error});
  }
}

async function syncCircleMemberRow(
  circleCode: string,
  member: TrackedMember,
  userUid?: string | null
) {
  try {
    const loc = member.currentLocation;
    await db
      .insert(circleMembers)
      .values({
        memberId: member.id,
        circleCode,
        userUid: userUid || null,
        name: member.name,
        roleLabel: member.roleLabel,
        avatarColor: member.avatarColor,
        consentStatus: member.consentStatus,
        shareDuration: member.shareDuration,
        lat: loc ? String(loc.lat) : null,
        lng: loc ? String(loc.lng) : null,
        accuracyMeters: loc ? Math.round(loc.accuracyMeters) : null,
        batteryLevel:
          loc && typeof loc.batteryLevel === 'number'
            ? Math.round(loc.batteryLevel)
            : null,
        isCharging: loc?.isCharging ? 1 : 0,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: circleMembers.memberId,
        set: {
          circleCode,
          name: member.name,
          roleLabel: member.roleLabel,
          avatarColor: member.avatarColor,
          consentStatus: member.consentStatus,
          shareDuration: member.shareDuration,
          lat: loc ? String(loc.lat) : null,
          lng: loc ? String(loc.lng) : null,
          accuracyMeters: loc ? Math.round(loc.accuracyMeters) : null,
          batteryLevel:
            loc && typeof loc.batteryLevel === 'number'
              ? Math.round(loc.batteryLevel)
              : null,
          isCharging: loc?.isCharging ? 1 : 0,
          updatedAt: new Date(),
        },
      });
  } catch (error) {
    console.error('Database query failed in syncCircleMemberRow:', error);
    throw new Error('Failed to synchronize circle member row.', {
      cause: error,
    });
  }
}

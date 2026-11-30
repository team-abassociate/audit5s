import { and, eq, inArray } from 'drizzle-orm';
import type { LocalDatabase } from './local-database';
import { localAuditZones, localEvidence, localKaizenPhotos, localKaizens, outbox } from './schema';

/**
 * Photos that stopped after every automatic upload attempt (`DEAD_LETTER`), told to the person
 * who took them with the server's reason, so they can decide (§7.4, §9.7: "a human decides").
 *
 * Before this list the only choice was "Retry", and a photo the server will never take (its
 * audit closed, its Zone gone) failed again: the popup came back at every visit and logout
 * stayed blocked (owner, 2026-11-30).
 */
export interface StuckPhoto {
  entityType: 'evidence' | 'kaizen_photo';
  /** The photo's id. Upload and commit are two outbox rows; this is the photo, once. */
  entityId: string;
  /** Where it was taken: the audit Zone's name, or the Kaizen's number. */
  place: string | null;
  capturedAt: string | null;
  /** The last attempt's error, as the server or the connection gave it. */
  reason: string | null;
  attempts: number;
}

const PHOTO_ENTITIES = ['evidence', 'kaizen_photo'] as const;

export async function listStuckPhotos(database: LocalDatabase): Promise<StuckPhoto[]> {
  const rows = await database
    .select()
    .from(outbox)
    .where(and(eq(outbox.state, 'DEAD_LETTER'), inArray(outbox.entityType, [...PHOTO_ENTITIES])));

  const byPhoto = new Map<string, StuckPhoto>();
  for (const row of rows) {
    const key = `${row.entityType}:${row.entityId}`;
    const seen = byPhoto.get(key);
    if (seen) {
      seen.reason ??= row.lastError;
      seen.attempts = Math.max(seen.attempts, row.attempts);
      continue;
    }
    byPhoto.set(key, {
      entityType: row.entityType as StuckPhoto['entityType'],
      entityId: row.entityId,
      place: null,
      capturedAt: null,
      reason: row.lastError,
      attempts: row.attempts,
    });
  }

  for (const photo of byPhoto.values()) {
    if (photo.entityType === 'evidence') {
      const [found] = await database
        .select({ capturedAt: localEvidence.capturedAt, zone: localAuditZones.zoneNameSnapshot })
        .from(localEvidence)
        .leftJoin(localAuditZones, eq(localAuditZones.id, localEvidence.auditZoneId))
        .where(eq(localEvidence.id, photo.entityId));
      photo.capturedAt = found?.capturedAt ?? null;
      photo.place = found?.zone ?? null;
    } else {
      const [found] = await database
        .select({ capturedAt: localKaizenPhotos.capturedAt, kaizenNo: localKaizens.kaizenNo })
        .from(localKaizenPhotos)
        .leftJoin(localKaizens, eq(localKaizens.id, localKaizenPhotos.kaizenId))
        .where(eq(localKaizenPhotos.id, photo.entityId));
      photo.capturedAt = found?.capturedAt ?? null;
      photo.place = found?.kaizenNo ? `Kaizen ${found.kaizenNo}` : found ? 'Kaizen' : null;
    }
  }
  return [...byPhoto.values()].sort((a, b) => (a.capturedAt ?? '').localeCompare(b.capturedAt ?? ''));
}

/**
 * The person chose to give up on a stuck photo: it leaves the outbox and the screens on this
 * phone, and never reaches the server. Its outbox rows are settled rather than deleted, with
 * the reason, so the device keeps a record of what was dropped and why (§9.3).
 */
export async function removeStuckPhoto(
  database: LocalDatabase,
  photo: Pick<StuckPhoto, 'entityType' | 'entityId'>,
  now: string = new Date().toISOString(),
): Promise<void> {
  await database
    .update(outbox)
    .set({ state: 'SYNCED', lastError: 'Removed from this phone by its owner after the upload stopped' })
    .where(
      and(
        eq(outbox.entityType, photo.entityType),
        eq(outbox.entityId, photo.entityId),
        eq(outbox.state, 'DEAD_LETTER'),
      ),
    );
  if (photo.entityType === 'evidence') {
    await database.update(localEvidence).set({ deletedAt: now }).where(eq(localEvidence.id, photo.entityId));
  } else {
    await database.update(localKaizenPhotos).set({ deletedAt: now }).where(eq(localKaizenPhotos.id, photo.entityId));
  }
}

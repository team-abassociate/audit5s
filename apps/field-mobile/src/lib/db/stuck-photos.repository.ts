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

/**
 * Every other item the server refused and the phone stopped sending (`DEAD_LETTER`): what it
 * is, where, and the server's reason. The red bar said "N items need attention" and nothing
 * else, so nobody could tell which (owner, 2026-12-03).
 */
export interface StuckItem {
  outboxId: string;
  /** What it is, in words: "Zone answers", "Kaizen K-12", "Audit". */
  what: string;
  /** Where: the Zone's name, when the phone knows it. */
  place: string | null;
  createdAt: string;
  reason: string | null;
}

const ITEM_WORDS: Record<string, string> = {
  audit: 'Audit',
  audit_zone: 'Zone of an audit',
  question_response: 'Answer in an audit',
  corrective_action_submission: 'Corrective action response',
  kaizen: 'Kaizen',
  kaizen_submission: 'Kaizen submission',
};

export async function listStuckItems(database: LocalDatabase): Promise<StuckItem[]> {
  const rows = await database.select().from(outbox).where(eq(outbox.state, 'DEAD_LETTER'));
  const items: StuckItem[] = [];
  for (const row of rows) {
    // Photos are listed above, once each.
    if ((PHOTO_ENTITIES as readonly string[]).includes(row.entityType)) continue;
    const payload = safeJson(row.payload);
    let what = ITEM_WORDS[row.entityType] ?? 'Item';
    let place: string | null = null;
    const zoneId =
      row.entityType === 'audit_zone' ? row.entityId : typeof payload.auditZoneId === 'string' ? payload.auditZoneId : null;
    if (zoneId) {
      const [zone] = await database
        .select({ name: localAuditZones.zoneNameSnapshot })
        .from(localAuditZones)
        .where(eq(localAuditZones.id, zoneId));
      place = zone?.name ?? null;
    }
    const kaizenId =
      row.entityType === 'kaizen' ? row.entityId : typeof payload.kaizenId === 'string' ? payload.kaizenId : null;
    if (kaizenId) {
      const [kaizen] = await database
        .select({ kaizenNo: localKaizens.kaizenNo, zone: localKaizens.zoneName })
        .from(localKaizens)
        .where(eq(localKaizens.id, kaizenId));
      if (kaizen?.kaizenNo) what = `${what} ${kaizen.kaizenNo}`;
      place = kaizen?.zone || place;
    }
    items.push({ outboxId: row.id, what, place, createdAt: row.createdAt, reason: row.lastError });
  }
  return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * The person set a stuck item aside: the phone stops showing and sending it. Settled, not
 * deleted, with the reason, as a held item is (§9.3); the server's own copy of the refusal
 * stays in Sync Health.
 */
export async function setAsideStuckItem(database: LocalDatabase, outboxId: string): Promise<void> {
  await database
    .update(outbox)
    .set({ state: 'SYNCED', lastError: 'Set aside on this phone by its owner after the server refused it' })
    .where(and(eq(outbox.id, outboxId), eq(outbox.state, 'DEAD_LETTER')));
}

function safeJson(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

import { and, desc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';
import {
  createKaizenRequestSchema,
  kaizenFieldsSchema,
  kaizenPhotoUploadIntentRequestSchema,
  type Kaizen,
  type KaizenFields,
  type KaizenPhotoKind,
  type KaizenStatus,
} from '@audit5s/contracts';
import { missingKaizenFields } from '@audit5s/domain';
import type { LocalDatabase } from './local-database';
import { enqueue, uuidv7 } from './audit.repository';
import { UNSETTLED_STATES } from './outbox.repository';
import type { EditableImage, PhotoEditStep } from '../capture/photo-markup';
import { localKaizenDiscards, localKaizenPhotoEdits, localKaizenPhotos, localKaizenSubmissions, localKaizens, outbox } from './schema';

/**
 * A Zone Leader's Kaizens on the device (R-48, plans/kaizen-module.md step 4).
 *
 * Saved when SQLite commits, like an answer: each write is the row plus its outbox item.
 *
 *   - the sheet → `kaizen:upsert`, carrying the **whole** sheet (the outbox coalesces, and
 *     the server replaces an unsynced payload whole);
 *   - a photo → `kaizen_photo:upsert` on the media queue, then `commit` once the PUT lands;
 *   - Submit → `kaizen_submission:submit`, with a fresh id per submission so a late replay
 *     cannot resubmit a Kaizen the Coordinator has since sent back;
 *   - Delete draft → `kaizen:discard`, unless the server never heard of the draft (R-49).
 *
 * Every payload names its `kaizenId`, which is how `refreshLocalKaizens` knows not to
 * overwrite a Kaizen that still has anything unsent.
 */

export type LocalKaizenRow = typeof localKaizens.$inferSelect;
export type LocalKaizenPhoto = typeof localKaizenPhotos.$inferSelect;
export interface LocalKaizenZone {
  id: string;
  code: string;
  name: string;
}
/** What an edited photo was made from: "Edit photo" reopens this, not the flattened result. */
export interface LocalKaizenPhotoEdit {
  original: EditableImage;
  steps: readonly PhotoEditStep[];
}

export interface LocalKaizen extends Omit<LocalKaizenRow, 'sheet' | 'status'> {
  sheet: KaizenFields;
  /** What the Kaizen is from this device's point of view: a pending Submit wins. */
  status: KaizenStatus;
  pendingSubmissionId: string | null;
  /** The live photo of each kind, if any. */
  before: LocalKaizenPhoto | null;
  after: LocalKaizenPhoto | null;
}

/** Only these may be edited or submitted (`KAIZEN_TRANSITIONS`). */
const EDITABLE: readonly KaizenStatus[] = ['DRAFT', 'SENT_BACK'];

export async function listLocalKaizens(database: LocalDatabase, kaizenId?: string): Promise<LocalKaizen[]> {
  const one = (column: SQLiteColumn) => (kaizenId === undefined ? undefined : eq(column, kaizenId));
  // A deleted draft is in no list, no count and no screen (R-49).
  const discarded = database.select({ id: localKaizenDiscards.kaizenId }).from(localKaizenDiscards);
  const rows = await database
    .select()
    .from(localKaizens)
    .where(and(notInArray(localKaizens.id, discarded), one(localKaizens.id)))
    .orderBy(desc(localKaizens.updatedAt));
  const pending = await database.select().from(localKaizenSubmissions).where(one(localKaizenSubmissions.kaizenId));
  const byKaizen = new Map(pending.map((submission) => [submission.kaizenId, submission.id]));
  const photos = await database
    .select()
    .from(localKaizenPhotos)
    .where(and(isNull(localKaizenPhotos.deletedAt), one(localKaizenPhotos.kaizenId)));
  const photo = (kaizenId: string, kind: KaizenPhotoKind) =>
    photos.find((row) => row.kaizenId === kaizenId && row.kind === kind) ?? null;
  return rows.map((row) => {
    const pendingSubmissionId = byKaizen.get(row.id) ?? null;
    return {
      ...row,
      sheet: JSON.parse(row.sheet) as KaizenFields,
      status: pendingSubmissionId ? 'SUBMITTED' : (row.status as KaizenStatus),
      pendingSubmissionId,
      before: photo(row.id, 'BEFORE'),
      after: photo(row.id, 'AFTER'),
    };
  });
}

export async function getLocalKaizen(database: LocalDatabase, kaizenId: string): Promise<LocalKaizen | null> {
  return (await listLocalKaizens(database, kaizenId))[0] ?? null;
}

/** The module picker's Kaizen line: what is waiting on the leader. */
export async function localKaizenCounts(
  database: LocalDatabase,
): Promise<{ sentBack: number; drafts: number }> {
  const kaizens = await listLocalKaizens(database);
  return {
    sentBack: kaizens.filter((kaizen) => kaizen.status === 'SENT_BACK').length,
    drafts: kaizens.filter((kaizen) => kaizen.status === 'DRAFT').length,
  };
}

/** A new DRAFT in a Unit, under a Zone or none yet (R-88). "No Zone" is `''` in this table. */
export async function createLocalKaizen(
  database: LocalDatabase,
  input: {
    unitId: string;
    zone: LocalKaizenZone | null;
    sheet?: KaizenFields;
    now?: string;
  },
): Promise<string> {
  const id = uuidv7();
  const now = input.now ?? new Date().toISOString();
  const sheet = input.sheet ?? {};
  const payload = upsertPayload(id, input.zone?.id ?? '', input.unitId, sheet);

  await database.insert(localKaizens).values({
    id,
    unitId: input.unitId,
    zoneId: input.zone?.id ?? '',
    zoneCode: input.zone?.code ?? '',
    zoneName: input.zone?.name ?? '',
    sheet: JSON.stringify(sheet),
    createdAt: now,
    updatedAt: now,
  });
  try {
    await enqueue(database, 'kaizen', id, 'upsert', payload, now);
  } catch (caught) {
    // Unqueued it would never sync, and the form's retry would add another beside it.
    await database.delete(localKaizens).where(eq(localKaizens.id, id)).catch(() => undefined);
    throw caught;
  }
  return id;
}

/** One or more fields, merged into the sheet and queued with the rest of it. */
export async function saveLocalKaizenFields(
  database: LocalDatabase,
  kaizenId: string,
  fields: KaizenFields,
  now: string = new Date().toISOString(),
): Promise<void> {
  const kaizen = await editableKaizen(database, kaizenId);
  const sheet = { ...kaizen.sheet, ...fields };
  const payload = upsertPayload(kaizenId, kaizen.zoneId, kaizen.unitId, sheet);

  await database
    .update(localKaizens)
    .set({ sheet: JSON.stringify(sheet), updatedAt: now })
    .where(eq(localKaizens.id, kaizenId));
  await enqueue(database, 'kaizen', kaizenId, 'upsert', payload, now);
}

/** Files it under another Zone, or none. The server renumbers it to match on the next sync. */
export async function saveLocalKaizenZone(
  database: LocalDatabase,
  kaizenId: string,
  zone: LocalKaizenZone | null,
  now: string = new Date().toISOString(),
): Promise<void> {
  const kaizen = await editableKaizen(database, kaizenId);
  const payload = upsertPayload(kaizenId, zone?.id ?? '', kaizen.unitId, kaizen.sheet);

  await database
    .update(localKaizens)
    .set({ zoneId: zone?.id ?? '', zoneCode: zone?.code ?? '', zoneName: zone?.name ?? '', updatedAt: now })
    .where(eq(localKaizens.id, kaizenId));
  await enqueue(database, 'kaizen', kaizenId, 'upsert', payload, now);
}

/** The live photo of one kind, if any. */
export async function getLocalKaizenPhoto(
  database: LocalDatabase,
  kaizenId: string,
  kind: KaizenPhotoKind,
): Promise<LocalKaizenPhoto | null> {
  const [photo] = await database
    .select()
    .from(localKaizenPhotos)
    .where(
      and(
        eq(localKaizenPhotos.kaizenId, kaizenId),
        eq(localKaizenPhotos.kind, kind),
        isNull(localKaizenPhotos.deletedAt),
      ),
    )
    .limit(1);
  return photo ?? null;
}

/** How this photo was edited on this device, if it was. Read only for the editor: originals are large on the web. */
export async function getLocalKaizenPhotoEdit(database: LocalDatabase, photoId: string): Promise<LocalKaizenPhotoEdit | null> {
  const [row] = await database.select().from(localKaizenPhotoEdits).where(eq(localKaizenPhotoEdits.photoId, photoId)).limit(1);
  if (!row) return null;
  return {
    original: { uri: row.originalUri, width: row.originalWidth, height: row.originalHeight },
    steps: JSON.parse(row.steps) as PhotoEditStep[],
  };
}

/**
 * A before or after photo, already downscaled by the capture pipeline. Replaces the live one
 * of the same kind: the server holds one per kind, so the old one is removed first.
 *
 * ponytail: a replaced photo's files stay on the device, its original now too (a few hundred KB
 * each). Sweep `evidence/` for files no live row names if a phone ever runs short of space.
 */
export async function addLocalKaizenPhoto(
  database: LocalDatabase,
  input: {
    kaizenId: string;
    kind: KaizenPhotoKind;
    localFileUri: string;
    byteSize: number;
    checksumSha256: string;
    width?: number | null;
    height?: number | null;
    /** False for a photo chosen from the gallery, which Kaizen allows (R-48). */
    isLiveCapture: boolean;
    edit?: LocalKaizenPhotoEdit | null;
    now?: string;
  },
): Promise<string> {
  await editableKaizen(database, input.kaizenId);
  const now = input.now ?? new Date().toISOString();
  const id = uuidv7();
  // Validated with the server's schema first, so a photo it would refuse never queues.
  const intent = kaizenPhotoUploadIntentRequestSchema.parse({
    id,
    kaizenId: input.kaizenId,
    kind: input.kind,
    contentType: 'image/jpeg',
    byteSize: input.byteSize,
    checksumSha256: input.checksumSha256,
    capturedAt: now,
    isLiveCapture: input.isLiveCapture,
  });

  const previous = await getLocalKaizenPhoto(database, input.kaizenId, input.kind);
  if (previous) await removeLocalKaizenPhoto(database, previous.id, now);

  await database.insert(localKaizenPhotos).values({
    id,
    kaizenId: input.kaizenId,
    kind: input.kind,
    localFileUri: input.localFileUri,
    byteSize: input.byteSize,
    width: input.width ?? null,
    height: input.height ?? null,
    checksumSha256: input.checksumSha256,
    isLiveCapture: input.isLiveCapture ? 1 : 0,
    capturedAt: now,
  });
  if (input.edit) {
    await database.insert(localKaizenPhotoEdits).values({
      photoId: id,
      originalUri: input.edit.original.uri,
      originalWidth: input.edit.original.width,
      originalHeight: input.edit.original.height,
      steps: JSON.stringify(input.edit.steps),
    });
  }
  await enqueue(database, 'kaizen_photo', id, 'upsert', intent, now, { queue: 'media' });
  await touch(database, input.kaizenId, now);
  return id;
}

/**
 * Removes a photo. One that never left the phone just has its upload cancelled; one the
 * server may already hold is deleted there too (nothing is hard-deleted on either side).
 */
export async function removeLocalKaizenPhoto(
  database: LocalDatabase,
  photoId: string,
  now: string = new Date().toISOString(),
): Promise<void> {
  const [photo] = await database.select().from(localKaizenPhotos).where(eq(localKaizenPhotos.id, photoId)).limit(1);
  if (!photo || photo.deletedAt) return;
  await editableKaizen(database, photo.kaizenId);

  await database.update(localKaizenPhotos).set({ deletedAt: now }).where(eq(localKaizenPhotos.id, photoId));
  await database.delete(localKaizenPhotoEdits).where(eq(localKaizenPhotoEdits.photoId, photoId));
  const queued = await database
    .select({ operation: outbox.operation })
    .from(outbox)
    .where(and(eq(outbox.entityType, 'kaizen_photo'), eq(outbox.entityId, photoId)));
  await database
    .delete(outbox)
    .where(and(eq(outbox.entityType, 'kaizen_photo'), eq(outbox.entityId, photoId)));

  // Still waiting for its intent ⇒ the server has never heard of it.
  const neverSent = queued.some((item) => item.operation === 'upsert') && photo.objectKey === null;
  if (!neverSent) {
    await enqueue(database, 'kaizen_photo', photoId, 'delete', { kaizenId: photo.kaizenId }, now);
  }
  await touch(database, photo.kaizenId, now);
}

/**
 * Submit, refused here for a missing required field, as the server refuses it. Photos are
 * optional (owner, 2026-10-11); one that was added goes up before the submit
 * (`kaizensAwaitingPhotos`).
 */
export async function submitLocalKaizen(
  database: LocalDatabase,
  kaizenId: string,
  now: string = new Date().toISOString(),
): Promise<string> {
  const kaizen = await editableKaizen(database, kaizenId);
  const missing = missingKaizenFields({ ...kaizen.sheet, zoneId: kaizen.zoneId });
  if (missing.length > 0) {
    throw new Error(`Fill in every required step first (${missing.length} left).`);
  }

  const id = uuidv7();
  await database.insert(localKaizenSubmissions).values({ id, kaizenId, createdAt: now });
  await enqueue(database, 'kaizen_submission', id, 'submit', { kaizenId }, now);
  return id;
}

/**
 * Deletes a draft (R-49): the row stays, and a `kaizen_discard` row takes it out of every list. Its
 * unsent photo work is dropped (the server takes no photo change on a discarded draft).
 *
 * The server hears of it only if it may hold the draft. It certainly does not when the
 * draft's first upsert is still queued untried: that row is the one `createLocalKaizen`
 * wrote (same `createdAt`), so it and everything else just go. Otherwise `kaizen:discard`
 * is queued, sorted after an upsert the server may still need to see first.
 *
 * ponytail: a first upsert the server applied but whose reply was lost, then edited again,
 * looks untried (a coalesced re-save resets `attempts`). The server keeps that draft; the
 * phone never shows it again (its `kaizen_discard` row survives every pull). Record "accepted once"
 * on the row if an orphan draft on the server ever matters.
 */
export async function discardLocalKaizen(
  database: LocalDatabase,
  kaizenId: string,
  now: string = new Date().toISOString(),
): Promise<void> {
  const kaizen = await editableKaizen(database, kaizenId);
  if (kaizen.status !== 'DRAFT' || kaizen.submittedAt) throw new Error('Only a draft never submitted can be deleted.');

  const [upsert] = await database
    .select()
    .from(outbox)
    .where(and(eq(outbox.entityType, 'kaizen'), eq(outbox.entityId, kaizenId), eq(outbox.operation, 'upsert')))
    .limit(1);
  const first = upsert?.createdAt === kaizen.createdAt;
  const neverSent = first && upsert?.state === 'PENDING' && upsert.attempts === 0;

  await database.insert(localKaizenDiscards).values({ kaizenId, discardedAt: now }).onConflictDoNothing();
  const photoIds = (
    await database.select({ id: localKaizenPhotos.id }).from(localKaizenPhotos).where(eq(localKaizenPhotos.kaizenId, kaizenId))
  ).map((row) => row.id);
  if (photoIds.length > 0) {
    await database.delete(outbox).where(and(eq(outbox.entityType, 'kaizen_photo'), inArray(outbox.entityId, photoIds)));
    await database.delete(localKaizenPhotoEdits).where(inArray(localKaizenPhotoEdits.photoId, photoIds));
  }
  // A later edit is moot; the first upsert stays when the server may not have the draft yet.
  if (upsert && (neverSent || !first)) await database.delete(outbox).where(eq(outbox.id, upsert.id));
  if (!neverSent) await enqueue(database, 'kaizen', kaizenId, 'discard', {}, now);
}

// ------------------------------------------------------------------ the sync engine's

/** Whether the leader deleted this draft: the engine then drops its photo work. */
export async function isLocalKaizenDiscarded(database: LocalDatabase, kaizenId: string): Promise<boolean> {
  const [row] = await database
    .select()
    .from(localKaizenDiscards)
    .where(eq(localKaizenDiscards.kaizenId, kaizenId))
    .limit(1);
  return row !== undefined;
}

/**
 * Kaizens with a live before or after photo not yet committed on the server. Their
 * submission waits, so the Coordinator reviews the sheet with the photos the leader added.
 * Photos are optional (owner, 2026-10-11): a Kaizen with none is never held.
 */
export async function kaizensAwaitingPhotos(database: LocalDatabase): Promise<Set<string>> {
  const rows = await database
    .select({ kaizenId: localKaizenPhotos.kaizenId })
    .from(localKaizenPhotos)
    .where(and(isNull(localKaizenPhotos.deletedAt), isNull(localKaizenPhotos.uploadedAt)));
  return new Set(rows.map((row) => row.kaizenId));
}

export async function getKaizenPhotoById(database: LocalDatabase, photoId: string) {
  const [photo] = await database.select().from(localKaizenPhotos).where(eq(localKaizenPhotos.id, photoId)).limit(1);
  return photo ?? null;
}

export async function markKaizenPhotoIntentIssued(
  database: LocalDatabase,
  photoId: string,
  objectKey: string,
): Promise<void> {
  await database.update(localKaizenPhotos).set({ objectKey }).where(eq(localKaizenPhotos.id, photoId));
}

/** Phase two of the upload, queued rather than called (§9.6): a kill here replays it. */
export async function queueKaizenPhotoCommit(database: LocalDatabase, photo: LocalKaizenPhoto): Promise<void> {
  await enqueue(database, 'kaizen_photo', photo.id, 'commit', {
    kaizenId: photo.kaizenId,
    checksumSha256: photo.checksumSha256,
    ...(photo.width ? { width: photo.width } : {}),
    ...(photo.height ? { height: photo.height } : {}),
  });
}

export async function markKaizenPhotoUploaded(
  database: LocalDatabase,
  photoId: string,
  now: string = new Date().toISOString(),
): Promise<void> {
  await database.update(localKaizenPhotos).set({ uploadedAt: now }).where(eq(localKaizenPhotos.id, photoId));
}

/** The server has the submission: the Kaizen is SUBMITTED until the next pull says more. */
export async function confirmLocalKaizenSubmission(
  database: LocalDatabase,
  submissionId: string,
  now: string = new Date().toISOString(),
): Promise<void> {
  const [submission] = await database
    .select()
    .from(localKaizenSubmissions)
    .where(eq(localKaizenSubmissions.id, submissionId))
    .limit(1);
  if (!submission) return;
  await database
    .update(localKaizens)
    .set({ status: 'SUBMITTED', submittedAt: sql`coalesce(${localKaizens.submittedAt}, ${now})`, updatedAt: now })
    .where(eq(localKaizens.id, submission.kaizenId));
  await settleLocalKaizenSubmission(database, submissionId);
}

/** Quarantined or refused server-side: the pull decides what the Kaizen is. */
export async function settleLocalKaizenSubmission(database: LocalDatabase, submissionId: string): Promise<void> {
  await database.delete(localKaizenSubmissions).where(eq(localKaizenSubmissions.id, submissionId));
}

/**
 * The server's copy of the leader's Kaizens (`GET /kaizens?mine=true`), written over the
 * local rows — except a Kaizen with anything still in the outbox, whose local copy is newer
 * by definition. That is the rule that keeps a pull from undoing an offline edit.
 */
export async function refreshLocalKaizens(database: LocalDatabase, kaizens: readonly Kaizen[]): Promise<void> {
  const busy = await kaizensWithUnsentWork(database);
  // A draft deleted here never comes back, even while the server still lists it.
  for (const row of await database.select().from(localKaizenDiscards)) busy.add(row.kaizenId);

  for (const kaizen of kaizens) {
    if (busy.has(kaizen.id)) continue;
    const row = {
      unitId: kaizen.unitId,
      zoneId: kaizen.zoneId ?? '',
      zoneCode: kaizen.zoneCode ?? '',
      zoneName: kaizen.zoneName ?? '',
      kaizenNo: kaizen.kaizenNo,
      sheet: JSON.stringify(sheetOf(kaizen)),
      status: kaizen.status,
      submittedAt: kaizen.submittedAt,
      reviewDecision: kaizen.latestReview?.decision ?? null,
      reviewComment: kaizen.latestReview?.comment ?? null,
      reviewedAt: kaizen.latestReview?.createdAt ?? null,
      updatedAt: kaizen.updatedAt,
    };
    await database
      .insert(localKaizens)
      .values({ id: kaizen.id, createdAt: kaizen.createdAt, ...row })
      .onConflictDoUpdate({ target: localKaizens.id, set: row });

    // A photo known only from the server: no file here, so a screen fetches its view URL.
    for (const photo of [kaizen.beforePhoto, kaizen.afterPhoto]) {
      if (!photo) continue;
      await database
        .insert(localKaizenPhotos)
        .values({
          id: photo.id,
          kaizenId: kaizen.id,
          kind: photo.kind,
          contentType: photo.contentType,
          byteSize: photo.byteSize,
          width: photo.width,
          height: photo.height,
          checksumSha256: photo.checksumSha256,
          isLiveCapture: photo.isLiveCapture ? 1 : 0,
          capturedAt: photo.capturedAt,
          uploadedAt: photo.uploadedAt,
        })
        .onConflictDoNothing();
    }
    // A photo the server replaced or removed is gone here too, so one kind has one live row.
    const live = [kaizen.beforePhoto, kaizen.afterPhoto].flatMap((photo) => (photo ? [photo.id] : []));
    await database
      .update(localKaizenPhotos)
      .set({ deletedAt: new Date().toISOString() })
      .where(
        and(
          eq(localKaizenPhotos.kaizenId, kaizen.id),
          isNull(localKaizenPhotos.deletedAt),
          ...(live.length > 0 ? [notInArray(localKaizenPhotos.id, live)] : []),
        ),
      );
  }
}

// ---------------------------------------------------------------------------- helpers

async function editableKaizen(database: LocalDatabase, kaizenId: string): Promise<LocalKaizen> {
  const kaizen = await getLocalKaizen(database, kaizenId);
  if (!kaizen) throw new Error('This Kaizen is not on the device.');
  if (!EDITABLE.includes(kaizen.status)) {
    throw new Error('Only a draft or a Kaizen sent back to you can be changed.');
  }
  return kaizen;
}

function upsertPayload(id: string, zoneId: string, unitId: string, sheet: KaizenFields): Record<string, unknown> {
  // The server's schema, so a sheet it would refuse is refused before it is queued.
  const { id: _id, ...payload } = createKaizenRequestSchema.parse({ ...sheet, id, zoneId: zoneId || null, unitId });
  void _id;
  return payload;
}

function touch(database: LocalDatabase, kaizenId: string, now: string) {
  return database.update(localKaizens).set({ updatedAt: now }).where(eq(localKaizens.id, kaizenId));
}

const SHEET_KEYS = Object.keys(kaizenFieldsSchema.shape) as (keyof KaizenFields)[];

/** The sheet fields of a server Kaizen, as the device stores them. */
export function sheetOf(kaizen: Kaizen): KaizenFields {
  return Object.fromEntries(SHEET_KEYS.map((key) => [key, kaizen[key]])) as KaizenFields;
}

async function kaizensWithUnsentWork(database: LocalDatabase): Promise<Set<string>> {
  const rows = await database
    .select({ entityType: outbox.entityType, entityId: outbox.entityId, payload: outbox.payload })
    .from(outbox)
    .where(
      and(
        inArray(outbox.entityType, ['kaizen', 'kaizen_photo', 'kaizen_submission']),
        inArray(outbox.state, [...UNSETTLED_STATES]),
      ),
    );
  const pending = await database.select({ kaizenId: localKaizenSubmissions.kaizenId }).from(localKaizenSubmissions);
  return new Set([
    ...rows.map((row) =>
      row.entityType === 'kaizen' ? row.entityId : (JSON.parse(row.payload) as { kaizenId: string }).kaizenId,
    ),
    ...pending.map((row) => row.kaizenId),
  ]);
}

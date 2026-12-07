import type {
  SyncBatchItem,
  SyncBatchResponse,
  SyncBatchResult,
  SyncEntityType,
  SyncOperation,
  UploadIntentResponse,
} from '@audit5s/contracts';
import {
  MAX_SYNC_ATTEMPTS,
  MAX_SYNC_BATCH_ITEMS,
  decideRetry,
  isStaleSyncing,
  serverTimeOffsetMs,
  sortSyncItems,
} from '@audit5s/domain';
import type { LocalDatabase } from '../db/local-database';
import { SYNC_META_KEYS } from '../db/schema';
import { enqueue, uuidv7 } from '../db/audit.repository';
import { setSyncMeta } from '../db/catalogue.repository';
import {
  evidenceById,
  itemsInState,
  isZoneHeld,
  markDeadLetter,
  auditsAwaitingPhotos,
  zonesAwaitingPhotos,
  markPending,
  markSettled,
  markSyncing,
  parentHeldHere,
  readyItems,
  removeItem,
  removePrematureCommits,
  requeueHeldZoneCompletions,
  resetDeadLetters,
  scheduleRetry,
  strandedUploads,
  type OutboxRow,
} from '../db/outbox.repository';
import {
  markEvidenceIntentIssued,
  markEvidenceSynced,
  queueEvidenceCommit,
  recordUploadAttempt,
} from '../db/evidence.repository';
import { confirmLocalSubmission, settleLocalSubmission } from '../db/corrective-action.repository';
import {
  confirmLocalKaizenSubmission,
  getKaizenPhotoById,
  isLocalKaizenDiscarded,
  kaizensAwaitingPhotos,
  markKaizenPhotoIntentIssued,
  markKaizenPhotoUploaded,
  queueKaizenPhotoCommit,
  settleLocalKaizenSubmission,
} from '../db/kaizen.repository';
import type { SyncTransport } from './transport';

/**
 * The sync engine (ARCHITECTURE.md §9.3, §9.4, §9.6).
 *
 * This is what Phase 3's acceptance test stood in for with a hand-written `drainOutbox`.
 * It drains the two queues §9.3 describes:
 *
 *   **data** — small ordered JSON, batched ≤100 and topologically sorted, to `/sync/batch`;
 *   **media** — large binary, uploaded straight to storage through a presigned PUT.
 *
 * Four properties are the reason it is a module rather than a loop at a call site, and
 * each is tested against real SQLite:
 *
 *   1. **A verdict is acted on, never inferred.** Every one of §9.3's five statuses maps to
 *      the device action that table defines, and nothing else touches an outbox row's state.
 *   2. **Failure is bounded but never destructive.** Backoff with full jitter, eight
 *      attempts, `Retry-After` honoured, a non-retryable 4xx stopped immediately — and at
 *      the end `DEAD_LETTER`, which keeps the row and the file.
 *   3. **A crash is recoverable by repeating yourself.** `recoverStaleWork` resets SYNCING
 *      rows older than ten minutes and re-queues commits whose objects already landed.
 *   4. **It never throws at the UI.** A sync that fails leaves the local store exactly as
 *      it was, because §9.1 makes that store the source of truth while an audit is running.
 */

export interface SyncResult {
  /** Items the server accepted or recognised as already applied. */
  accepted: number;
  /** Items quarantined server-side. The device treats these as settled (§9.3). */
  conflicted: number;
  /** Items refused; they retry until `MAX_SYNC_ATTEMPTS` and then dead-letter. */
  failed: number;
  /** Items whose parent had not arrived; left PENDING to re-sort next cycle. */
  deferred: number;
  photosUploaded: number;
  /** True when nothing was pending and no request was made. */
  idle: boolean;
  error?: string;
}

const EMPTY: SyncResult = {
  accepted: 0,
  conflicted: 0,
  failed: 0,
  deferred: 0,
  photosUploaded: 0,
  idle: true,
};

/**
 * One full sync cycle, in the order §9.3 sets out and **not** in any other:
 *
 *   `audit → audit_zone → question_response → evidence(metadata) → evidence(commit)`
 *
 * Read literally, that order runs *through* the media queue rather than beside it, so a
 * cycle is three passes and not two:
 *
 *   1. **structure** — the `upsert`s and `delete`s on the data queue. These create the
 *      audit, its Zones and its answers, which is what an `upload-intent` names.
 *   2. **media** — the photographs. A media pass ahead of the structure pass asks the
 *      server to accept a photograph for an audit it has never heard of: a 404, and after
 *      eight of them a dead-lettered photograph that was never at fault.
 *   3. **the rest** — `commit`, `pause`, `resume`, `complete`. These have to follow the
 *      photographs, because §7.1's `selfie_captured` guard is what moves an audit from
 *      ASSIGNED to READY: run them first and an audit sits at ASSIGNED while its pause,
 *      its resume and its completion all fail as transitions the machine does not define.
 *
 * That third point is the one that is easy to get wrong and expensive to get wrong: the
 * failures are three dead-lettered lifecycle items and an audit stranded at ASSIGNED, with
 * every answer present and none of it completable.
 */
export async function runSync(
  database: LocalDatabase,
  transport: SyncTransport,
  options: { deviceId: string; appVersion?: string; now?: () => number } = { deviceId: '' },
): Promise<SyncResult> {
  const now = options.now ?? (() => Date.now());

  await recoverStaleWork(database, transport, now());

  // 5S and Kaizen never share a batch: a server that refuses one module's items (a server
  // rolled back to before Kaizen refuses the whole batch) must not take the other's with it.
  const structure = await drainDataQueue(database, transport, options, now, 'five-s', STRUCTURE_OPERATIONS);
  const kaizenStructure = await drainDataQueue(database, transport, options, now, 'kaizen', STRUCTURE_OPERATIONS);
  await settleHeldZonePhotos(database);
  const media = await drainMediaQueue(database, transport, now);
  const rest = await drainDataQueue(database, transport, options, now, 'five-s');
  const kaizenRest = await drainDataQueue(database, transport, options, now, 'kaizen');
  // A submission held for its photos goes as soon as their commits land: here, in this
  // cycle, rather than on the next tick. Nothing is ready (and nothing is sent) otherwise.
  const kaizenHeld = await drainDataQueue(database, transport, options, now, 'kaizen');

  const passes = [structure, kaizenStructure, rest, kaizenRest, kaizenHeld];
  const error = passes.find((pass) => pass.error !== undefined)?.error;

  return {
    accepted: sum(passes, 'accepted'),
    conflicted: sum(passes, 'conflicted'),
    failed: sum(passes, 'failed') + media.failed,
    deferred: sum(passes, 'deferred'),
    photosUploaded: media.uploaded,
    idle:
      passes.every((pass) => pass.idle) && media.uploaded === 0 && media.failed === 0,
    ...(error !== undefined ? { error } : {}),
  };
}

/**
 * The operations that must precede the photographs.
 *
 * `commit` is deliberately absent: it confirms an object, so it belongs after the upload,
 * in the third pass.
 */
const STRUCTURE_OPERATIONS: readonly SyncOperation[] = ['upsert', 'delete'];

const KAIZEN_ENTITY_TYPES = new Set<string>(['kaizen', 'kaizen_photo', 'kaizen_submission']);

function sum(passes: SyncResult[], key: 'accepted' | 'conflicted' | 'failed' | 'deferred'): number {
  return passes.reduce((total, pass) => total + pass[key], 0);
}

// --------------------------------------------------------------------- crash recovery

/**
 * §9.6, the two cases that need a sweep rather than a retry.
 *
 * *App killed mid-upload*: a row is `SYNCING` with a `started_at`, and no attempt is in
 * flight because the process that owned it is gone. Anything older than ten minutes goes
 * back to `PENDING`. The window is generous because resetting a transfer that is still
 * running wastes the bandwidth that is already scarce.
 *
 * *App killed between the PUT and the commit*: the object is in storage and the device
 * never heard the confirmation. Calling `commit` again is the recovery — the server HEADs
 * the object, finds it, and completes. Idempotent by contract, not by luck.
 */
export async function recoverStaleWork(
  database: LocalDatabase,
  transport: SyncTransport,
  nowMs: number,
): Promise<number> {
  const syncing = await itemsInState(database, 'SYNCING');

  let reset = 0;
  for (const row of syncing) {
    if (!isStaleSyncing(row.startedAt, nowMs)) continue;
    await markPending(database, row.id);
    reset += 1;
  }

  // A commit queued ahead of its own PUT — the old sweep's mistake — is dropped while the
  // photograph still waits to go up; the media pass queues it again once the bytes land.
  await removePrematureCommits(database);

  // A Zone's completion held as "not found" before its Zone arrived goes once more, with
  // the audit's finish behind it (2026-10-18; see `requeueHeldZoneCompletions`).
  await requeueHeldZoneCompletions(database);

  // Evidence whose object went up but whose commit never did. Re-queued rather than
  // called here: the commit then rides the ordinary data batch with everything else.
  for (const row of await strandedUploads(database)) {
    await queueEvidenceCommit(database, row.id);
  }

  void transport;
  return reset;
}

/**
 * A photo of a held Zone that dead-lettered before the media pass learned to hold it
 * (0c7f996) stayed dead, and its "could not be uploaded" popup came back at every sign-in
 * (staging, 2026-11-26). It can never go: it is held with its Zone, as a new one now is.
 * Run after the structure pass, so a Zone held in this same sync counts.
 */
async function settleHeldZonePhotos(database: LocalDatabase): Promise<void> {
  for (const row of await itemsInState(database, 'DEAD_LETTER')) {
    // A 5S change the server refused because its audit was cancelled or had moved on, before
    // the server learned to hold such items (staging, 2026-12-03): "N items need attention",
    // and Retry refused them the same way. Settled like a held item, its reason kept.
    if (OVERTAKEN_ENTITIES.has(row.entityType) && row.lastError !== null && OVERTAKEN.test(row.lastError)) {
      await markSettled(database, row.id, `Held for review: ${row.lastError}`);
      continue;
    }
    if (row.entityType !== 'evidence') continue;
    const [photo] = await evidenceById(database, row.entityId);
    if (!photo) continue;
    // Likewise a photo of an audit that was cancelled, refused before this learned to set it
    // aside (staging, 2026-12-03): what it said when it died is all the phone has to go on.
    if (row.lastError !== null && AUDIT_CANCELLED.test(row.lastError)) {
      await markEvidenceSynced(database, photo.id);
      await markSettled(database, row.id, CANCELLED_NOTE);
      continue;
    }
    if (!photo.auditZoneId || !(await isZoneHeld(database, photo.auditZoneId))) continue;
    await markEvidenceSynced(database, photo.id);
    await markSettled(database, row.id, 'Held for review: its Zone was held');
  }
}

/**
 * The server's answer for a photo of an audit that was cancelled (409, evidence.service
 * `assertWritable`). Such a photo can never go: the audit it belongs to is over. On staging
 * (2026-12-03) every person in a cancelled audit got "photos could not be uploaded" for its
 * photos, with Retry the only way out, and Retry is refused the same way.
 */
const AUDIT_CANCELLED = /audit was cancelled/i;

/**
 * The server's two refusals of a 5S change its audit had overtaken: cancelled, or moved on to
 * another stage (`held-item-detail.ts`, INVALID_STATE_TRANSITION). Never accepted on a retry.
 * A photo has its own branch, kept with its own note.
 */
const OVERTAKEN = /audit was cancelled|already moved on to another stage/i;
const OVERTAKEN_ENTITIES = new Set<string>(['audit', 'audit_zone', 'question_response']);
const CANCELLED_NOTE = 'Not uploaded: its audit was cancelled';

function isAuditCancelled(error: unknown): boolean {
  const failure = error as { status?: number; message?: unknown } | null;
  return failure?.status === 409 && typeof failure.message === 'string' && AUDIT_CANCELLED.test(failure.message);
}

// ----------------------------------------------------------------------- media queue

/**
 * §9.4's two-phase media flow, per photograph:
 *
 *   `upload-intent` → presigned PUT → queue the commit.
 *
 * Concurrency is one at a time. §9.3 permits two, and one is the honest default on a
 * mid-range Android sharing a plant's connection: the second upload competes with the
 * first for the same scarce uplink, and a half-finished pair is worse than one finished
 * photo. It is a constant rather than a config so raising it is a deliberate change.
 */
async function drainMediaQueue(
  database: LocalDatabase,
  transport: SyncTransport,
  now: () => number,
): Promise<{ uploaded: number; failed: number }> {
  const ready = await readyItems(database, 'media', new Date(now()).toISOString());
  let uploaded = 0;
  let failed = 0;

  for (const item of ready) {
    if (item.entityType === 'kaizen_photo') {
      const sent = await uploadKaizenPhoto(database, transport, item, now);
      if (sent === true) uploaded += 1;
      if (sent === false) failed += 1;
      continue;
    }

    const [row] = await evidenceById(database, item.entityId);

    // The photo was deleted before it ever went up; the queued metadata is moot.
    if (!row || row.deletedAt) {
      await removeItem(database, item.id);
      continue;
    }

    await markSyncing(database, item.id, new Date(now()).toISOString());
    await recordUploadAttempt(database, row.id);

    try {
      const intent = await transport.uploadIntent(
        JSON.parse(item.payload) as Record<string, unknown>,
      );
      await markEvidenceIntentIssued(database, row.id, intent.objectKey);

      await transport.uploadObject(intent, row.localFileUri ?? '', row.contentType);

      // Phase two is queued, not called: an app killed here finds the commit pending and
      // replays it, which is exactly §9.6's path.
      await queueEvidenceCommit(database, row.id);
      await removeItem(database, item.id);
      uploaded += 1;
    } catch (error) {
      // A photo of a Zone the server held for review is held with it, as a CONFLICT is:
      // retrying cannot succeed, and a dead letter told the auditor to check the connection.
      const status = (error as { status?: number } | null)?.status;
      if (status === 404 && row.auditZoneId && (await isZoneHeld(database, row.auditZoneId))) {
        await markEvidenceSynced(database, row.id);
        await markSettled(database, item.id, 'Held for review: its Zone was held');
        continue;
      }
      // A photo of a cancelled audit is set aside, kept on the phone, rather than raising a
      // popup whose Retry is refused again: the audit is over, so it has nowhere to go.
      if (isAuditCancelled(error)) {
        await markEvidenceSynced(database, row.id);
        await markSettled(database, item.id, CANCELLED_NOTE);
        continue;
      }
      await recordFailure(database, item, error, now());
      failed += 1;
    }
  }

  return { uploaded, failed };
}

/**
 * One Kaizen photo (R-48): the evidence flow on the Kaizen's own route and table.
 * `null` ⇒ the photo was removed before it went, and its item with it.
 */
async function uploadKaizenPhoto(
  database: LocalDatabase,
  transport: SyncTransport,
  item: OutboxRow,
  now: () => number,
): Promise<boolean | null> {
  const photo = await getKaizenPhotoById(database, item.entityId);
  if (!photo || photo.deletedAt || !photo.localFileUri) {
    await removeItem(database, item.id);
    return null;
  }

  await markSyncing(database, item.id, new Date(now()).toISOString());
  try {
    const intent = await transport.kaizenPhotoUploadIntent(
      photo.kaizenId,
      JSON.parse(item.payload) as Record<string, unknown>,
    );
    await markKaizenPhotoIntentIssued(database, photo.id, intent.objectKey);
    if (!intent.alreadyExists) {
      await transport.uploadObject(intent, photo.localFileUri, photo.contentType);
    }
    // Its draft deleted meanwhile: nothing follows, since a discarded draft takes no photo change.
    if (await isLocalKaizenDiscarded(database, photo.kaizenId)) {
      await removeItem(database, item.id);
      return true;
    }
    // Removed while it was in flight: the server now holds it, so delete it there instead.
    if ((await getKaizenPhotoById(database, photo.id))?.deletedAt) {
      await enqueue(database, 'kaizen_photo', photo.id, 'delete', { kaizenId: photo.kaizenId });
    } else {
      await queueKaizenPhotoCommit(database, photo);
    }
    await removeItem(database, item.id);
    return true;
  } catch (error) {
    await recordFailure(database, item, error, now());
    return false;
  }
}

// ------------------------------------------------------------------------ data queue

async function drainDataQueue(
  database: LocalDatabase,
  transport: SyncTransport,
  options: { deviceId: string; appVersion?: string },
  now: () => number,
  module: 'five-s' | 'kaizen',
  /** When given, only these operations are sent — the pass structure above. */
  operations?: readonly SyncOperation[],
): Promise<SyncResult> {
  const all = (await readyItems(database, 'data', new Date(now()).toISOString())).filter(
    (row) => KAIZEN_ENTITY_TYPES.has(row.entityType) === (module === 'kaizen'),
  );
  // An audit's or Zone's `complete` waits for its photographs (see `auditsAwaitingPhotos`), and a
  // Kaizen's submission for its before and after (`kaizensAwaitingPhotos`). Each stays
  // PENDING and goes in the first cycle after the last photo is committed.
  const holding = await auditsAwaitingPhotos(database);
  const zonesHolding = await zonesAwaitingPhotos(database);
  const kaizensHolding = await kaizensAwaitingPhotos(database);
  const ready = (operations
    ? all.filter((row) => operations.includes(row.operation as SyncOperation))
    : all
  ).filter(
    (row) =>
      !(row.entityType === 'audit' && row.operation === 'complete' && holding.has(row.entityId)) &&
      !(row.entityType === 'audit_zone' && row.operation === 'complete' && zonesHolding.has(row.entityId)) &&
      !(
        row.entityType === 'kaizen_submission' &&
        kaizensHolding.has((JSON.parse(row.payload) as { kaizenId: string }).kaizenId)
      ),
  );

  if (ready.length === 0) {
    return { ...EMPTY };
  }

  // Sorted with the **shared** comparator, so the device and the server agree about order
  // because they run one function rather than two implementations of one rule.
  const ordered = sortSyncItems(
    ready.map((row) => ({
      entityType: row.entityType as SyncEntityType,
      operation: row.operation as SyncOperation,
      createdAt: row.createdAt,
      row,
    })),
  ).slice(0, MAX_SYNC_BATCH_ITEMS);

  const batchId = uuidv7();
  const items: SyncBatchItem[] = ordered.map((entry) => ({
    outboxId: entry.row.id,
    entityType: entry.entityType,
    entityId: entry.row.entityId,
    operation: entry.operation,
    payload: JSON.parse(entry.row.payload) as Record<string, unknown>,
  }));

  for (const entry of ordered) {
    await markSyncing(database, entry.row.id, new Date(now()).toISOString(), batchId);
  }

  let response: SyncBatchResponse;
  try {
    response = await transport.pushBatch({
      batchId,
      deviceId: options.deviceId,
      ...(options.appVersion ? { appVersion: options.appVersion } : {}),
      clientTime: new Date(now()).toISOString(),
      items,
    });
  } catch (error) {
    // The batch itself failed — a timeout, a 503, no signal. Every item goes back to
    // PENDING with a backoff; nothing is marked failed, because nothing was judged.
    for (const entry of ordered) {
      await recordFailure(database, entry.row, error, now());
    }
    return {
      ...EMPTY,
      idle: false,
      failed: ordered.length,
      error: error instanceof Error ? error.message : 'Sync failed',
    };
  }

  // §9.5: the authoritative clock, so a device with a skewed clock can normalise.
  await setSyncMeta(
    database,
    SYNC_META_KEYS.serverTimeOffsetMs,
    String(serverTimeOffsetMs(new Date(now()).toISOString(), response.serverTime)),
  );
  await setSyncMeta(database, SYNC_META_KEYS.lastSuccessfulPushAt, response.serverTime);

  const result = { ...EMPTY, idle: false };
  const byOutboxId = new Map(ordered.map((entry) => [entry.row.id, entry.row]));

  for (const verdict of response.results) {
    const row = byOutboxId.get(verdict.outboxId);
    if (!row) continue;
    await applyVerdict(database, row, verdict, result, now());
  }

  return result;
}

/**
 * §9.3's result table, as code. Each branch is one row of it:
 *
 * | `ACCEPTED` / `DUPLICATE` | mark SYNCED, delete the outbox row |
 * | `RETRY_AFTER_PARENT`     | leave PENDING, re-sort, retry next cycle |
 * | `CONFLICT`               | mark SYNCED locally — the server has quarantined it |
 * | `REJECTED`               | mark FAILED; after max attempts DEAD_LETTER + a banner |
 */
async function applyVerdict(
  database: LocalDatabase,
  row: OutboxRow,
  verdict: SyncBatchResult,
  result: SyncResult,
  nowMs: number,
): Promise<void> {
  switch (verdict.status) {
    case 'ACCEPTED':
    case 'DUPLICATE': {
      if (row.entityType === 'evidence' && row.operation === 'commit') {
        await markEvidenceSynced(database, row.entityId);
      }
      if (row.entityType === 'corrective_action_submission') {
        await confirmLocalSubmission(database, row.entityId);
      }
      if (row.entityType === 'kaizen_photo' && row.operation === 'commit') {
        await markKaizenPhotoUploaded(database, row.entityId);
      }
      if (row.entityType === 'kaizen_submission') {
        await confirmLocalKaizenSubmission(database, row.entityId);
      }
      await removeItem(database, row.id);
      result.accepted += 1;
      return;
    }

    case 'RETRY_AFTER_PARENT': {
      // Unless the parent will never come: this phone settled it as held, cancelled or set
      // aside. Then the child is held with it, and its reason said, rather than sent again at
      // every sync for ever as "Saved on this device" (staging, 2026-12-03).
      const parent = await heldParent(database, verdict.missingParent);
      if (parent) {
        if (row.entityType === 'evidence') await markEvidenceSynced(database, row.entityId);
        if (row.entityType === 'kaizen_submission') await settleLocalKaizenSubmission(database, row.entityId);
        await markSettled(database, row.id, `Held for review with its ${parent.word}: ${parent.reason}`);
        result.conflicted += 1;
        return;
      }
      // Not a failure: the parent is in a later batch or a later cycle. The attempt count
      // is deliberately **not** incremented — a torn queue must not exhaust its retries on
      // work that is perfectly good.
      await markPending(database, row.id, `Waiting for ${verdict.missingParent ?? 'a parent'}`);
      result.deferred += 1;
      return;
    }

    case 'CONFLICT': {
      // §9.3 is explicit: mark SYNCED locally, because the server has quarantined the
      // payload and it is therefore safe. The device stops retrying; a human decides.
      if (row.entityType === 'evidence') {
        await markEvidenceSynced(database, row.entityId);
      }
      if (row.entityType === 'corrective_action_submission') {
        await settleLocalSubmission(database, row.entityId);
      }
      if (row.entityType === 'kaizen_submission') {
        await settleLocalKaizenSubmission(database, row.entityId);
      }
      await markSettled(database, row.id, `Held for review: ${verdict.reason ?? 'conflict'}`);
      result.conflicted += 1;
      return;
    }

    case 'REJECTED': {
      // A malformed payload. Retrying it changes nothing — the server will refuse it
      // identically — so it goes straight to DEAD_LETTER and a visible banner rather than
      // burning eight attempts to arrive at the same place.
      if (row.entityType === 'kaizen_submission') {
        // Back to its own status (draft or sent back), so the leader can fix and resubmit it.
        await settleLocalKaizenSubmission(database, row.entityId);
      }
      if (row.entityType === 'corrective_action_submission') {
        // Likewise open again, rather than "Waiting to sync" for an attempt that never will.
        await settleLocalSubmission(database, row.entityId);
      }
      await markDeadLetter(database, row.id, {
        attempts: MAX_SYNC_ATTEMPTS,
        lastError: (verdict.errors ?? ['Rejected by the server']).join('; '),
      });
      result.failed += 1;
      return;
    }
  }
  void nowMs;
}

// ---------------------------------------------------------------------------- helpers

/** The parents a child can wait for, in words. */
const PARENT_WORDS: Record<string, string> = {
  audit: 'audit',
  audit_zone: 'Zone',
  question_response: 'answer',
  evidence: 'photo',
  kaizen: 'Kaizen',
};

/** A `kind:id` the server is waiting for that this phone will never send, with why. */
async function heldParent(
  database: LocalDatabase,
  missingParent: string | undefined,
): Promise<{ word: string; reason: string } | null> {
  const at = missingParent?.indexOf(':') ?? -1;
  if (!missingParent || at < 0) return null;
  const kind = missingParent.slice(0, at);
  const word = PARENT_WORDS[kind];
  if (!word) return null;
  const reason = await parentHeldHere(database, kind, missingParent.slice(at + 1));
  return reason ? { word, reason: reason.replace(/^Held for review: /, '') } : null;
}


/**
 * One failed attempt, scheduled or abandoned by the **shared** retry policy.
 *
 * `decideRetry` is the same function the server-side tests exercise: full jitter over the
 * capped exponential, eight attempts, `Retry-After` honoured, and a non-retryable 4xx
 * stopped at once rather than repeated forever.
 */
async function recordFailure(
  database: LocalDatabase,
  row: OutboxRow,
  error: unknown,
  nowMs: number,
): Promise<void> {
  const attempts = row.attempts + 1;
  const status = (error as { status?: number } | null)?.status ?? null;
  const retryAfterMs = (error as { retryAfterMs?: number } | null)?.retryAfterMs ?? null;
  const message = error instanceof Error ? error.message : 'Unknown error';

  const decision = decideRetry({ attempts, status, retryAfterMs });

  if (!decision.retry) {
    // Never discarded: the row and the file stay on the device, the banner appears, and
    // logout stays blocked until somebody deals with it (§7.4, §9.7).
    await markDeadLetter(database, row.id, { attempts, lastError: message });
    return;
  }

  await scheduleRetry(database, row.id, {
    attempts,
    nextAttemptAtIso: new Date(nowMs + decision.delayMs).toISOString(),
    lastError: message,
  });
}

/** Re-queues every dead-lettered item — §7.4's "manual Sync Now or app upgrade". */
export function retryDeadLetters(database: LocalDatabase): Promise<number> {
  return resetDeadLetters(database);
}

export type { UploadIntentResponse };

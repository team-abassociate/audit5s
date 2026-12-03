import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { outbox } from './schema';
import type { SyncBatchRequest } from '@audit5s/contracts';
import { runSync } from '../sync/engine';
import type { SyncTransport } from '../sync/transport';
import {
  addLocalZone,
  createLocalAudit,
  editLocalZone,
  enqueue,
  getLocalAuditZone,
  listOutbox,
  saveLocalResponse,
} from './audit.repository';
import {
  captureLocalEvidence,
  deleteLocalEvidence,
  getLocalAuditeePhoto,
  getLocalEvidence,
  hasLocalSelfie,
  listLocalEvidenceForZone,
  markEvidenceIntentIssued,
  markEvidenceSynced,
  pendingPhotoCount,
  pickLocalSummaryPhoto,
  queueEvidenceCommit,
  reclassifyLocalEvidence,
  responseIdFor,
  retakeLocalSelfie,
  selfieStatuses,
  setLocalEvidenceRemark,
  setLocalSummaryFlag,
  updateLocalWalkByEvidence,
  zoneHasLocalEvidence,
} from './evidence.repository';
import { replaceCatalogue } from './catalogue.repository';
import {
  auditsAwaitingPhotos,
  markDeadLetter,
  markSettled,
  requeueHeldZoneCompletions,
  resetDeadLetters,
  zonesAwaitingPhotos,
} from './outbox.repository';
import { createLocalDatabase, migrateLocalDatabase, type LocalDatabase } from './local-database';
import { LOCAL_SCHEMA_VERSION } from './migrations';
import { createNodeExecutor } from './node-executor';
import { FIXTURE_UNIT as UNIT, catalogue } from './test-fixtures';
import { readSyncStatus } from '../sync/status';

/**
 * The device's evidence store, against **real SQLite**.
 *
 * The same reasoning as `audit.repository.test.ts`: these are the statements Drizzle issues
 * on a phone, executed by an actual SQLite. A photograph is the one piece of audit data
 * that cannot be re-derived from anything — an answer can be asked again, a Zone can be
 * re-walked, but the state of a rack at 09:14 on a Tuesday is gone — so the queries that
 * hold it get the same treatment as the ones that hold the answers.
 */

let executor: ReturnType<typeof createNodeExecutor>;
let database: LocalDatabase;

beforeEach(async () => {
  executor = createNodeExecutor();
  await migrateLocalDatabase(executor);
  database = createLocalDatabase(executor);
  await replaceCatalogue(database, catalogue());
});

afterEach(() => {
  executor.close();
});



/** An audit with one Zone, ready for photographs. */
async function auditWithZone() {
  const auditId = await createLocalAudit(database, {
    unitId: UNIT,
    auditType: 'WALK_BY',
    checklistVersionId: null,
  });
  const auditZoneId = await addLocalZone(database, {
    auditId,
    zoneNumber: 1,
    sequenceNo: 1,
    checklistVersionId: null,
  });
  return { auditId, auditZoneId };
}

const PHOTO = {
  localFileUri: 'file:///data/audit5s/photo-1.jpg',
  byteSize: 184_320,
  width: 1920,
  height: 1440,
  checksumSha256: 'a'.repeat(64),
};

describe('the local schema reaches version 3', () => {
  it('creates evidence and the media-queue columns', async () => {
    // Version 3 brought evidence; later phases only add, so it is a floor, not a pin.
    expect(LOCAL_SCHEMA_VERSION).toBeGreaterThanOrEqual(3);
    expect(await executor.userVersion()).toBe(LOCAL_SCHEMA_VERSION);

    const columns = await executor.query(`PRAGMA table_info(evidence)`, []);
    const names = columns.map((row) => String(row[1]));
    // §9.1's evidence table, including the `upload_attempts` it puts here rather than on
    // the outbox — it outlives the queue row, which is the point.
    expect(names).toEqual(
      expect.arrayContaining([
        'id',
        'kind',
        'audit_id',
        'audit_zone_id',
        'question_response_id',
        'local_file_uri',
        'object_key',
        'checksum_sha256',
        'score_at_capture',
        'classification',
        'is_summary_flagged',
        'is_live_capture',
        'captured_at',
        'sync_state',
        'upload_attempts',
      ]),
    );

    const outboxColumns = await executor.query(`PRAGMA table_info(outbox)`, []);
    const outboxNames = outboxColumns.map((row) => String(row[1]));
    // §9.6's ten-minute stale-SYNCING sweep needs `started_at`; without it a row that
    // loses its process is stuck SYNCING forever and blocks logout with something that
    // will never retry.
    expect(outboxNames).toEqual(expect.arrayContaining(['started_at', 'batch_id', 'queue']));
  });

  it('is forward-only and idempotent — re-running it changes nothing', async () => {
    const { auditZoneId } = await auditWithZone();
    await captureLocalEvidence(database, {
      auditId: (await getLocalAuditZone(database, auditZoneId))[0]!.auditId,
      auditZoneId,
      kind: 'WALK_BY_PHOTO',
      ...PHOTO,
    });

    // A device that upgrades twice — an OTA landing while the app restarts — must not lose
    // the only copy of its unsynced work.
    await migrateLocalDatabase(executor);
    expect(await executor.userVersion()).toBe(LOCAL_SCHEMA_VERSION);
    expect(await listLocalEvidenceForZone(database, auditZoneId)).toHaveLength(1);
  });
});

describe('capturing a photograph (§9.1, §9.4)', () => {
  it('writes the row and both halves of the queue in one path', async () => {
    const { auditId, auditZoneId } = await auditWithZone();

    const evidenceId = await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'WALK_BY_PHOTO',
      classification: 'NONCONFORMITY',
      ...PHOTO,
    });

    const [row] = await getLocalEvidence(database, evidenceId);
    expect(row).toMatchObject({
      kind: 'WALK_BY_PHOTO',
      classification: 'NONCONFORMITY',
      syncState: 'LOCAL_ONLY',
      isLiveCapture: 1,
      byteSize: PHOTO.byteSize,
    });

    // The metadata rides the **media** queue: §9.3 separates large binary from the small
    // ordered JSON batch precisely so one 4 MB photo cannot delay fifty answers.
    const queued = await listOutbox(database);
    const media = queued.filter((item) => item.queue === 'media');
    expect(media).toHaveLength(1);
    expect(media[0]).toMatchObject({ entityType: 'evidence', operation: 'upsert' });
  });

  it('moves a walk-by Zone off DRAFT on the first photograph (§7.2)', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    expect((await getLocalAuditZone(database, auditZoneId))[0]!.status).toBe('DRAFT');

    await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'WALK_BY_PHOTO',
      ...PHOTO,
    });

    // A walk-by has no questionnaire, so the response upsert never fires. Without this the
    // Zone would sit in DRAFT for its whole life and could never be finished.
    const [zone] = await getLocalAuditZone(database, auditZoneId);
    expect(zone!.status).toBe('IN_PROGRESS');
    expect(zone!.startedAt).not.toBeNull();
  });

  it('does not push `started_at` forward on the second photograph', async () => {
    const { auditId, auditZoneId } = await auditWithZone();

    await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'WALK_BY_PHOTO',
      ...PHOTO,
      now: '2026-09-09T08:00:00.000Z',
    });
    await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'WALK_BY_PHOTO',
      ...PHOTO,
      checksumSha256: 'b'.repeat(64),
      now: '2026-09-09T09:30:00.000Z',
    });

    expect((await getLocalAuditZone(database, auditZoneId))[0]!.startedAt).toBe(
      '2026-09-09T08:00:00.000Z',
    );
  });
  it('stores a gallery photo on a question as not live, and says so in its upload intent', async () => {
    const { auditId, auditZoneId } = await auditWithZone();

    const evidenceId = await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'QUESTION_EVIDENCE',
      ...PHOTO,
      isLiveCapture: false,
    });

    expect((await getLocalEvidence(database, evidenceId))[0]!.isLiveCapture).toBe(0);
    const [intent] = (await listOutbox(database)).filter((item) => item.queue === 'media');
    expect(JSON.parse(intent!.payload)).toMatchObject({ isLiveCapture: false });
  });
});

describe('invariant E-1 on the device', () => {
  it('classifies a question photograph from the answer that stands', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    const responseId = await saveLocalResponse(database, {
      auditZoneId,
      auditId,
      checklistQuestionId: 'q-01',
      section: 'S1_SORT',
      globalOrder: 1,
      value: 'SCORE_2',
    });

    const evidenceId = await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'QUESTION_EVIDENCE',
      questionResponseId: responseId,
      scoreAtCapture: 'SCORE_2',
      ...PHOTO,
    });

    // The same `classifyEvidence` the server runs, so the tick the auditor sees offline is
    // the one the report will print.
    expect((await getLocalEvidence(database, evidenceId))[0]!.classification).toBe('GOOD');
  });

  it('leaves a photograph taken before its answer NEUTRAL, then re-files it (E-2)', async () => {
    const { auditId, auditZoneId } = await auditWithZone();

    // The auditor photographs first and judges second, which is the order the job happens.
    const evidenceId = await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'QUESTION_EVIDENCE',
      ...PHOTO,
    });
    expect((await getLocalEvidence(database, evidenceId))[0]!.classification).toBe('NEUTRAL');

    const responseId = await saveLocalResponse(database, {
      auditZoneId,
      auditId,
      checklistQuestionId: 'q-01',
      section: 'S1_SORT',
      globalOrder: 1,
      value: 'SCORE_0',
    });

    // Linked after the fact, then reclassified — which is what the questionnaire does.
    await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'QUESTION_EVIDENCE',
      questionResponseId: responseId,
      scoreAtCapture: 'SCORE_0',
      checksumSha256: 'c'.repeat(64),
      localFileUri: 'file:///data/audit5s/photo-2.jpg',
      byteSize: PHOTO.byteSize,
    });

    await reclassifyLocalEvidence(database, responseId, 'SCORE_0');
    const photos = await listLocalEvidenceForZone(database, auditZoneId);
    const linked = photos.filter((photo) => photo.questionResponseId === responseId);
    expect(linked.every((photo) => photo.classification === 'NONCONFORMITY')).toBe(true);
  });

  it('drops the summary flag when a reclassification makes a photo NEUTRAL (E-3)', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    const responseId = await saveLocalResponse(database, {
      auditZoneId,
      auditId,
      checklistQuestionId: 'q-02',
      section: 'S1_SORT',
      globalOrder: 2,
      value: 'SCORE_2',
    });

    const evidenceId = await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'QUESTION_EVIDENCE',
      questionResponseId: responseId,
      scoreAtCapture: 'SCORE_2',
      ...PHOTO,
    });

    expect(await setLocalSummaryFlag(database, evidenceId, true)).toEqual({ ok: true });

    // NA makes it NEUTRAL, and E-3 forbids a flagged NEUTRAL — the flag comes off in the
    // same statement rather than leaving a row the server's CHECK would refuse.
    await reclassifyLocalEvidence(database, responseId, 'NA');

    const [row] = await getLocalEvidence(database, evidenceId);
    expect(row).toMatchObject({ classification: 'NEUTRAL', isSummaryFlagged: 0 });
  });

  it("saves a question photograph's own remark and queues it for the server", async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    const evidenceId = await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'QUESTION_EVIDENCE',
      scoreAtCapture: 'SCORE_0',
      ...PHOTO,
    });

    await setLocalEvidenceRemark(database, evidenceId, 'Oil drip under the press');

    const [row] = await getLocalEvidence(database, evidenceId);
    expect(row?.remark).toBe('Oil drip under the press');
    const patch = (await listOutbox(database)).find(
      (item) => item.entityType === 'evidence' && item.operation === 'patch',
    );
    expect(JSON.parse(patch!.payload)).toMatchObject({ remark: 'Oil drip under the press' });
  });

  it('finds the response a question already has, or null', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    expect(await responseIdFor(database, auditZoneId, 'q-03')).toBeNull();

    const responseId = await saveLocalResponse(database, {
      auditZoneId,
      auditId,
      checklistQuestionId: 'q-03',
      section: 'S1_SORT',
      globalOrder: 3,
      value: 'SCORE_1',
    });
    expect(await responseIdFor(database, auditZoneId, 'q-03')).toBe(responseId);
  });
});

describe('§5.6 — one flagged photo of each classification per Zone', () => {
  async function flaggable(classification: 'GOOD' | 'NONCONFORMITY', seed: string) {
    const { auditId, auditZoneId } = await auditWithZone();
    const first = await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'WALK_BY_PHOTO',
      classification,
      ...PHOTO,
      checksumSha256: seed.repeat(64).slice(0, 64),
    });
    const second = await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'WALK_BY_PHOTO',
      classification,
      ...PHOTO,
      checksumSha256: 'd'.repeat(64),
      localFileUri: 'file:///data/audit5s/photo-2.jpg',
    });
    return { auditZoneId, first, second };
  }

  it('refuses the second flag of the same classification', async () => {
    const { first, second } = await flaggable('GOOD', 'a');

    expect(await setLocalSummaryFlag(database, first, true)).toEqual({ ok: true });
    // Locally enforced so the auditor finds out at the tap, not three hours later when the
    // queue drains. The partial unique indexes on the server are the actual control.
    expect(await setLocalSummaryFlag(database, second, true)).toEqual({
      ok: false,
      reason: 'TAKEN',
    });
  });

  it('allows one GOOD and one NONCONFORMITY in the same Zone', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    const good = await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'WALK_BY_PHOTO',
      classification: 'GOOD',
      ...PHOTO,
    });
    const bad = await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'WALK_BY_PHOTO',
      classification: 'NONCONFORMITY',
      ...PHOTO,
      checksumSha256: 'e'.repeat(64),
      localFileUri: 'file:///data/audit5s/photo-3.jpg',
    });

    expect(await setLocalSummaryFlag(database, good, true)).toEqual({ ok: true });
    expect(await setLocalSummaryFlag(database, bad, true)).toEqual({ ok: true });

    const patches = (await listOutbox(database)).filter(
      (item) => item.entityType === 'evidence' && item.operation === 'patch',
    );
    expect(patches).toHaveLength(2);
    expect(patches.every((item) => item.queue === 'data')).toBe(true);
    expect(patches.map((item) => JSON.parse(item.payload).isSummaryFlagged)).toEqual([
      true,
      true,
    ]);
  });

  it('coalesces a walk-by re-judgement, remark and flag into one data patch', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    const evidenceId = await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'WALK_BY_PHOTO',
      classification: 'GOOD',
      ...PHOTO,
    });

    expect(await setLocalSummaryFlag(database, evidenceId, true)).toEqual({ ok: true });
    expect(
      await updateLocalWalkByEvidence(database, evidenceId, {
        classification: 'NONCONFORMITY',
        remark: 'Guard missing from the drive',
      }),
    ).toEqual({ ok: true });

    const patches = (await listOutbox(database)).filter(
      (item) => item.entityType === 'evidence' && item.operation === 'patch',
    );
    expect(patches).toHaveLength(1);
    expect(patches[0]!.queue).toBe('data');
    expect(JSON.parse(patches[0]!.payload)).toEqual({
      classification: 'NONCONFORMITY',
      isSummaryFlagged: true,
      remark: 'Guard missing from the drive',
    });
  });

  it('refuses to flag a NEUTRAL photograph', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    const neutral = await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'WALK_BY_PHOTO',
      ...PHOTO,
    });

    expect(await setLocalSummaryFlag(database, neutral, false)).toEqual({ ok: true });
    expect(await setLocalSummaryFlag(database, neutral, true)).toEqual({
      ok: false,
      reason: 'NEUTRAL',
    });
  });

  it('R-91: a summary photo of its own is classified by its slot, outside the photo cap', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    const own = await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'SUMMARY_PHOTO',
      classification: 'NONCONFORMITY',
      ...PHOTO,
    });

    const [row] = await getLocalEvidence(database, own);
    expect(row!.classification).toBe('NONCONFORMITY');
    expect(row!.questionResponseId).toBeNull();
    const upsert = (await listOutbox(database)).find(
      (item) => item.entityId === own && item.operation === 'upsert',
    );
    expect(JSON.parse(upsert!.payload)).toMatchObject({ kind: 'SUMMARY_PHOTO', classification: 'NONCONFORMITY' });
  });

  it('R-91: picking a photo replaces the slot, deleting a replaced photo of its own', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    const own = await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'SUMMARY_PHOTO',
      classification: 'GOOD',
      ...PHOTO,
    });
    const walkBy = await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'WALK_BY_PHOTO',
      classification: 'GOOD',
      ...PHOTO,
      checksumSha256: '9'.repeat(64),
      localFileUri: 'file:///data/audit5s/photo-9.jpg',
    });
    const another = await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'WALK_BY_PHOTO',
      classification: 'GOOD',
      ...PHOTO,
      checksumSha256: '8'.repeat(64),
      localFileUri: 'file:///data/audit5s/photo-8.jpg',
    });

    expect(await pickLocalSummaryPhoto(database, own)).toEqual({ ok: true });
    expect(await pickLocalSummaryPhoto(database, walkBy)).toEqual({ ok: true });
    // The photo of its own had no purpose but the slot, so it goes.
    expect((await getLocalEvidence(database, own))[0]!.deletedAt).not.toBeNull();

    expect(await pickLocalSummaryPhoto(database, another)).toEqual({ ok: true });
    // A question or walk-by photo stays, only unflagged.
    const [kept] = await getLocalEvidence(database, walkBy);
    expect(kept!.deletedAt).toBeNull();
    expect(kept!.isSummaryFlagged).toBe(0);
    expect((await getLocalEvidence(database, another))[0]!.isSummaryFlagged).toBe(1);

    // The slot is freed before it is taken, so the server never sees two flagged.
    const patches = (await listOutbox(database)).filter((item) => item.operation === 'patch');
    const freed = patches.find((item) => item.entityId === walkBy)!;
    const taken = patches.find((item) => item.entityId === another)!;
    expect(JSON.parse(freed.payload).isSummaryFlagged).toBe(false);
    expect(freed.createdAt < taken.createdAt).toBe(true);
  });

  it('frees the flag when the flagged photo is deleted', async () => {
    const { first, second } = await flaggable('NONCONFORMITY', 'f');

    await setLocalSummaryFlag(database, first, true);
    await deleteLocalEvidence(database, first);

    expect(await setLocalSummaryFlag(database, second, true)).toEqual({ ok: true });
  });
});

describe('deleting a photograph before completion (E-4, §9.4)', () => {
  it('cancels the queued upload when the server has never seen it', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    const evidenceId = await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'WALK_BY_PHOTO',
      ...PHOTO,
    });

    expect((await listOutbox(database)).filter((i) => i.entityType === 'evidence')).toHaveLength(1);

    await deleteLocalEvidence(database, evidenceId);

    // §9.4: "Outbox media row cancelled if still PENDING." Telling the server about a
    // photograph it has no row for would be a delete for something that never existed.
    expect((await listOutbox(database)).filter((i) => i.entityType === 'evidence')).toHaveLength(0);
    expect(await listLocalEvidenceForZone(database, auditZoneId)).toHaveLength(0);

    // Soft, not hard: the row survives, exactly as on the server.
    const rows = await executor.query(`SELECT deleted_at FROM evidence WHERE id = ?`, [evidenceId]);
    expect(rows[0]?.[0]).not.toBeNull();
  });

  it('queues a delete when the server already has the row', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    const evidenceId = await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'WALK_BY_PHOTO',
      ...PHOTO,
    });

    await markEvidenceIntentIssued(database, evidenceId, 'evidence/u/a/z/e.jpg');
    await markEvidenceSynced(database, evidenceId);
    await deleteLocalEvidence(database, evidenceId);

    const queued = await listOutbox(database);
    expect(queued.filter((i) => i.entityType === 'evidence' && i.operation === 'delete')).toHaveLength(
      1,
    );
  });
});

describe('the two-phase media commit on the device (§9.4, §9.6)', () => {
  it('records the minted key and queues the commit as a separate item', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    const evidenceId = await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'WALK_BY_PHOTO',
      ...PHOTO,
    });

    await markEvidenceIntentIssued(database, evidenceId, 'evidence/u/a/z/e.jpg');
    expect((await getLocalEvidence(database, evidenceId))[0]).toMatchObject({
      objectKey: 'evidence/u/a/z/e.jpg',
      syncState: 'SYNCING',
    });

    await queueEvidenceCommit(database, evidenceId);

    // Queued, not called: an app killed between the PUT and the confirmation finds the
    // commit still pending and replays it, which is §9.6's recovery path.
    const commit = (await listOutbox(database)).find((i) => i.operation === 'commit');
    expect(commit).toBeTruthy();
    expect(JSON.parse(commit!.payload)).toMatchObject({ checksumSha256: PHOTO.checksumSha256 });
  });
});

describe('the gates the device answers offline', () => {
  it('answers the §7.1 selfie gate from SQLite', async () => {
    const { auditId } = await auditWithZone();
    expect(await hasLocalSelfie(database, auditId)).toBe(false);

    await captureLocalEvidence(database, {
      auditId,
      kind: 'AUDITOR_SELFIE',
      ...PHOTO,
    });
    expect(await hasLocalSelfie(database, auditId)).toBe(true);
  });

  it('does not accept a gallery image as a selfie (§12.10)', async () => {
    const { auditId } = await auditWithZone();
    await captureLocalEvidence(database, {
      auditId,
      kind: 'AUDITOR_SELFIE',
      isLiveCapture: false,
      ...PHOTO,
    });
    expect(await hasLocalSelfie(database, auditId)).toBe(false);
  });

  it('answers the §7.2 walk-by gate from SQLite', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    expect(await zoneHasLocalEvidence(database, auditZoneId)).toBe(false);

    await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'WALK_BY_PHOTO',
      ...PHOTO,
    });
    expect(await zoneHasLocalEvidence(database, auditZoneId)).toBe(true);
  });

  it('counts photographs separately from items, as §9.9 asks', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    expect(await pendingPhotoCount(database)).toBe(0);

    const evidenceId = await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'WALK_BY_PHOTO',
      ...PHOTO,
    });
    expect(await pendingPhotoCount(database)).toBe(1);

    await markEvidenceSynced(database, evidenceId);
    expect(await pendingPhotoCount(database)).toBe(0);
  });
});

describe('an audit waits for its photographs before it is finished', () => {
  it('holds an audit while a photo is still queued, and lets it go once the photo is dead-lettered', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    const other = await auditWithZone();
    await captureLocalEvidence(database, {
      auditId,
      auditZoneId,
      kind: 'WALK_BY_PHOTO',
      classification: 'NONCONFORMITY',
      ...PHOTO,
    });

    expect(await auditsAwaitingPhotos(database)).toEqual(new Set([auditId]));
    expect((await auditsAwaitingPhotos(database)).has(other.auditId)).toBe(false);
    // Its Zone's `complete` waits too, or it overtakes the photo and is refused.
    expect(await zonesAwaitingPhotos(database)).toEqual(new Set([auditZoneId]));

    // A photo waiting for a person must not make the audit unfinishable.
    const media = (await listOutbox(database)).find((row) => row.queue === 'media');
    await markDeadLetter(database, media!.id, { attempts: 8, lastError: 'unreadable file' });
    expect(await auditsAwaitingPhotos(database)).toEqual(new Set());
    expect(await zonesAwaitingPhotos(database)).toEqual(new Set());
  });
});

describe('the selfie, watched rather than blocking (owner, 2026-10-24)', () => {
  it('goes out ahead of every other photograph', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    await captureLocalEvidence(database, { auditId, auditZoneId, kind: 'WALK_BY_PHOTO', ...PHOTO });
    const selfie = await captureLocalEvidence(database, { auditId, kind: 'AUDITOR_SELFIE', ...PHOTO });

    const media = (await listOutbox(database)).filter((row) => row.queue === 'media');
    expect(media.sort((a, b) => a.priority - b.priority)[0]!.entityId).toBe(selfie);
  });

  it('is PENDING on its way, FAILED once dead-lettered, CONFIRMED on the server', async () => {
    const { auditId } = await auditWithZone();
    const selfie = await captureLocalEvidence(database, { auditId, kind: 'AUDITOR_SELFIE', ...PHOTO });
    expect((await selfieStatuses(database)).get(auditId)).toBe('PENDING');

    const media = (await listOutbox(database)).find((row) => row.entityId === selfie)!;
    await markDeadLetter(database, media.id, { attempts: 8, lastError: 'file missing' });
    expect((await selfieStatuses(database)).get(auditId)).toBe('FAILED');

    await markEvidenceSynced(database, selfie);
    expect((await selfieStatuses(database)).get(auditId)).toBe('CONFIRMED');
  });

  it('retakes a failed selfie into the same audit, and the audit waits for the retake', async () => {
    const { auditId } = await auditWithZone();
    const failed = await captureLocalEvidence(database, { auditId, kind: 'AUDITOR_SELFIE', ...PHOTO });
    const media = (await listOutbox(database)).find((row) => row.entityId === failed)!;
    await markDeadLetter(database, media.id, { attempts: 8, lastError: 'file missing' });

    const retaken = await retakeLocalSelfie(database, auditId, { ...PHOTO, localFileUri: 'file:///selfie-2.jpg' });

    // The failed one is withdrawn with its queue rows; only the retake uploads.
    expect((await getLocalEvidence(database, failed))[0]!.deletedAt).not.toBeNull();
    const queued = (await listOutbox(database)).filter((row) => row.queue === 'media').map((row) => row.entityId);
    expect(queued).toEqual([retaken]);
    expect((await selfieStatuses(database)).get(auditId)).toBe('PENDING');
    // Its finish is held for the retake, like any photo still on its way.
    expect(await auditsAwaitingPhotos(database)).toEqual(new Set([auditId]));
  });

  it('says nothing about an audit with no selfie on this phone', async () => {
    const { auditId } = await auditWithZone();
    expect((await selfieStatuses(database)).has(auditId)).toBe(false);
  });
});

describe('a Zone completion held before its Zone arrived (2026-10-18)', () => {
  it('goes once more, with the audit’s refused finish behind it, and not for ever', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    await enqueue(database, 'audit_zone', auditZoneId, 'complete', { auditId });
    await enqueue(database, 'audit', auditId, 'complete', {});
    const rows = await listOutbox(database);
    const zoneDone = rows.find((row) => row.entityType === 'audit_zone' && row.operation === 'complete')!;
    const auditDone = rows.find((row) => row.entityType === 'audit' && row.operation === 'complete')!;

    // What the phone that ran the bug holds: the Zone's complete settled as held, the
    // audit's finish dead-lettered for the Zone it could not find.
    const hold = () => markSettled(database, zoneDone.id, 'Held for review: SCOPE_REVOKED');
    await hold();
    await markDeadLetter(database, auditDone.id, { attempts: 8, lastError: 'all Zones completed' });

    expect(await requeueHeldZoneCompletions(database)).toBe(1);
    const after = await listOutbox(database);
    expect(after.find((row) => row.id === zoneDone.id)!.state).toBe('PENDING');
    expect(after.find((row) => row.id === auditDone.id)!.state).toBe('PENDING');

    // Held again for a real reason, it stops after a few tries and is left for a person.
    await hold();
    expect(await requeueHeldZoneCompletions(database)).toBe(1);
    await hold();
    expect(await requeueHeldZoneCompletions(database)).toBe(1);
    await hold();
    expect(await requeueHeldZoneCompletions(database)).toBe(0);
  });

  it('leaves a held Zone completion alone once its audit has finished', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    await enqueue(database, 'audit_zone', auditZoneId, 'complete', { auditId });
    const zoneDone = (await listOutbox(database)).find((row) => row.entityType === 'audit_zone')!;
    await markSettled(database, zoneDone.id, 'Held for review: SCOPE_REVOKED');

    expect(await requeueHeldZoneCompletions(database)).toBe(0);
  });
});

describe('photos stuck after every automatic try', () => {
  it('are counted as photos, apart from other stuck items, until Retry re-queues them', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    const stuck = await captureLocalEvidence(database, { auditId, auditZoneId, kind: 'WALK_BY_PHOTO', ...PHOTO });
    await captureLocalEvidence(database, { auditId, auditZoneId, kind: 'WALK_BY_PHOTO', ...PHOTO });
    const rows = await listOutbox(database);
    const media = rows.find((row) => row.entityId === stuck && row.queue === 'media')!;
    const zone = rows.find((row) => row.entityType === 'audit_zone')!;
    await markDeadLetter(database, media.id, { attempts: 8, lastError: 'timeout' });
    await markDeadLetter(database, zone.id, { attempts: 8, lastError: 'timeout' });

    expect(await readSyncStatus(database)).toMatchObject({ deadLettered: 2, deadLetteredPhotos: 1 });

    expect(await resetDeadLetters(database)).toBe(2);
    expect(await readSyncStatus(database)).toMatchObject({ deadLettered: 0, deadLetteredPhotos: 0 });
  });
});

describe('R-72 — the auditee', () => {
  it('sends the name with the Zone, keeps the photo out of the Zone and its limit, and starts nothing', async () => {
    const auditId = await createLocalAudit(database, { unitId: UNIT, auditType: 'WALK_BY', checklistVersionId: null });
    const auditZoneId = await addLocalZone(database, {
      auditId,
      zoneNumber: 1,
      sequenceNo: 1,
      checklistVersionId: null,
      auditeeName: '  Ravi Kumar ',
    });
    const photoId = await captureLocalEvidence(database, { auditId, auditZoneId, kind: 'AUDITEE_PHOTO', ...PHOTO });

    const [zone] = await getLocalAuditZone(database, auditZoneId);
    expect(zone).toMatchObject({ auditeeName: 'Ravi Kumar', status: 'DRAFT' });
    const upsert = (await listOutbox(database)).find((item) => item.entityType === 'audit_zone');
    expect(JSON.parse(upsert!.payload)).toMatchObject({ auditeeName: 'Ravi Kumar' });

    // Not a walk-by photo: the §7.2 gate still wants one, and the list does not show it.
    expect(await zoneHasLocalEvidence(database, auditZoneId)).toBe(false);
    expect(await listLocalEvidenceForZone(database, auditZoneId)).toEqual([]);
    expect((await getLocalAuditeePhoto(database, auditZoneId))?.id).toBe(photoId);

    // A later edit that does not touch the auditee keeps it in the coalesced upsert.
    await editLocalZone(database, { auditZoneId, zoneDescription: 'Press line' });
    const edited = (await listOutbox(database)).find((item) => item.entityType === 'audit_zone');
    expect(JSON.parse(edited!.payload)).toMatchObject({ auditeeName: 'Ravi Kumar' });
  });
});

describe('a photo of a Zone the server held (Zone lock, staging 2026-11-26)', () => {
  it('is held with its Zone, not dead-lettered behind a "check the connection" popup', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    await captureLocalEvidence(database, { auditId, auditZoneId, kind: 'WALK_BY_PHOTO', ...PHOTO });

    const notFound = Object.assign(new Error('No such audit Zone on this audit'), { status: 404 });
    const transport = {
      pushBatch: async (request: SyncBatchRequest) => ({
        batchId: request.batchId,
        serverTime: new Date().toISOString(),
        replayed: false,
        results: request.items.map((item) => ({
          outboxId: item.outboxId,
          entityId: item.entityId,
          status: item.entityType === 'audit_zone' ? ('CONFLICT' as const) : ('ACCEPTED' as const),
          reason: 'VALIDATION_FAILED',
        })),
      }),
      uploadIntent: async () => {
        throw notFound;
      },
    } as unknown as SyncTransport;

    await runSync(database, transport, { deviceId: 'device' });

    const status = await readSyncStatus(database);
    expect(status.deadLetteredPhotos).toBe(0);
    expect(status.deadLettered).toBe(0);
  });

  it('still dead-letters a 404 for a Zone that was not held', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    await captureLocalEvidence(database, { auditId, auditZoneId, kind: 'WALK_BY_PHOTO', ...PHOTO });

    const transport = {
      pushBatch: async (request: SyncBatchRequest) => ({
        batchId: request.batchId,
        serverTime: new Date().toISOString(),
        replayed: false,
        results: request.items.map((item) => ({
          outboxId: item.outboxId,
          entityId: item.entityId,
          status: 'ACCEPTED' as const,
        })),
      }),
      uploadIntent: async () => {
        throw Object.assign(new Error('No such audit'), { status: 404 });
      },
    } as unknown as SyncTransport;

    await runSync(database, transport, { deviceId: 'device' });

    expect((await readSyncStatus(database)).deadLetteredPhotos).toBe(1);
  });
});

describe('a photo of a held Zone that dead-lettered before 0c7f996 (staging 2026-11-26)', () => {
  it('is settled with its Zone on the next sync, so the popup stops coming back at sign-in', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    await captureLocalEvidence(database, { auditId, auditZoneId, kind: 'WALK_BY_PHOTO', ...PHOTO });

    const transport = {
      pushBatch: async (request: SyncBatchRequest) => ({
        batchId: request.batchId,
        serverTime: new Date().toISOString(),
        replayed: false,
        results: request.items.map((item) => ({
          outboxId: item.outboxId,
          entityId: item.entityId,
          status: item.entityType === 'audit_zone' ? ('CONFLICT' as const) : ('ACCEPTED' as const),
          reason: 'VALIDATION_FAILED',
        })),
      }),
      // The old bundle: the upload never ran, the photo was already dead.
      uploadIntent: async () => {
        throw new Error('not reached');
      },
    } as unknown as SyncTransport;

    // The Zone is held; the photo is dead-lettered as the old bundle left it.
    const media = await database.select().from(outbox).where(eq(outbox.entityType, 'evidence'));
    for (const row of media) await markDeadLetter(database, row.id, { attempts: 1, lastError: 'No such audit Zone on this audit' });
    await runSync(database, transport, { deviceId: 'device' });
    expect((await readSyncStatus(database)).deadLetteredPhotos).toBe(0);
  });

  it('leaves a dead photo of a Zone that was not held for the auditor to see', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    await captureLocalEvidence(database, { auditId, auditZoneId, kind: 'WALK_BY_PHOTO', ...PHOTO });
    const media = await database.select().from(outbox).where(eq(outbox.entityType, 'evidence'));
    for (const row of media) await markDeadLetter(database, row.id, { attempts: 1, lastError: 'boom' });
    const transport = {
      pushBatch: async (request: SyncBatchRequest) => ({
        batchId: request.batchId,
        serverTime: new Date().toISOString(),
        replayed: false,
        results: request.items.map((item) => ({ outboxId: item.outboxId, entityId: item.entityId, status: 'ACCEPTED' as const })),
      }),
    } as unknown as SyncTransport;
    await runSync(database, transport, { deviceId: 'device' });
    expect((await readSyncStatus(database)).deadLetteredPhotos).toBe(1);
  });
});

describe('a photo of an audit that was cancelled (staging 2026-12-03)', () => {
  const accepted = {
    pushBatch: async (request: SyncBatchRequest) => ({
      batchId: request.batchId,
      serverTime: new Date().toISOString(),
      replayed: false,
      results: request.items.map((item) => ({ outboxId: item.outboxId, entityId: item.entityId, status: 'ACCEPTED' as const })),
    }),
  };

  it('is set aside, not dead-lettered behind a popup whose Retry is refused again', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    await captureLocalEvidence(database, { auditId, auditZoneId, kind: 'WALK_BY_PHOTO', ...PHOTO });
    const transport = {
      ...accepted,
      uploadIntent: async () => {
        throw Object.assign(new Error('This audit was cancelled'), { status: 409 });
      },
    } as unknown as SyncTransport;

    await runSync(database, transport, { deviceId: 'device' });

    const status = await readSyncStatus(database);
    expect(status.deadLetteredPhotos).toBe(0);
    expect(status.deadLettered).toBe(0);
    const [item] = await database.select().from(outbox).where(eq(outbox.entityType, 'evidence'));
    expect(item?.lastError).toBe('Not uploaded: its audit was cancelled');
  });

  it('already stuck from an earlier sync, is cleared on the next one', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    await captureLocalEvidence(database, { auditId, auditZoneId, kind: 'WALK_BY_PHOTO', ...PHOTO });
    const media = await database.select().from(outbox).where(eq(outbox.entityType, 'evidence'));
    for (const row of media) await markDeadLetter(database, row.id, { attempts: 1, lastError: 'This audit was cancelled' });

    await runSync(database, accepted as unknown as SyncTransport, { deviceId: 'device' });

    expect((await readSyncStatus(database)).deadLetteredPhotos).toBe(0);
  });

  it('still dead-letters any other refusal, so it stays in front of the auditor', async () => {
    const { auditId, auditZoneId } = await auditWithZone();
    await captureLocalEvidence(database, { auditId, auditZoneId, kind: 'WALK_BY_PHOTO', ...PHOTO });
    const transport = {
      ...accepted,
      uploadIntent: async () => {
        throw Object.assign(new Error('Another device is conducting this audit.'), { status: 409 });
      },
    } as unknown as SyncTransport;

    await runSync(database, transport, { deviceId: 'device' });

    expect((await readSyncStatus(database)).deadLetteredPhotos).toBe(1);
  });
});

describe('a 5S change its audit overtook, stuck before the server held such items (staging 2026-12-03)', () => {
  const accepted = {
    pushBatch: async (request: SyncBatchRequest) => ({
      batchId: request.batchId,
      serverTime: new Date().toISOString(),
      replayed: false,
      results: request.items.map((item) => ({ outboxId: item.outboxId, entityId: item.entityId, status: 'ACCEPTED' as const })),
    }),
  } as unknown as SyncTransport;

  async function stuckWith(lastError: string) {
    await auditWithZone();
    const rows = (await database.select().from(outbox)).filter((row) => row.entityType === 'audit' || row.entityType === 'audit_zone');
    for (const row of rows) await markDeadLetter(database, row.id, { attempts: 8, lastError });
    return rows.length;
  }

  it('is settled on the next sync, its reason kept, rather than "items need attention"', async () => {
    expect(await stuckWith('This audit was cancelled')).toBeGreaterThan(0);

    await runSync(database, accepted, { deviceId: 'device' });

    expect((await readSyncStatus(database)).deadLettered).toBe(0);
    const zone = (await database.select().from(outbox)).find((row) => row.entityType === 'audit_zone');
    expect(zone?.lastError).toBe('Held for review: This audit was cancelled');
  });

  it('settles one that had moved on to another stage too', async () => {
    await stuckWith('This had already moved on to another stage when it arrived, so the change no longer applied.');

    await runSync(database, accepted, { deviceId: 'device' });

    expect((await readSyncStatus(database)).deadLettered).toBe(0);
  });

  it('leaves any other refusal in front of the auditor', async () => {
    const n = await stuckWith('The server does not accept this item in the form the device sent it.');

    await runSync(database, accepted, { deviceId: 'device' });

    expect((await readSyncStatus(database)).deadLettered).toBe(n);
  });
});

describe('an item whose parent this phone will never send (staging 2026-12-03: "Saved on this device: 33 items")', () => {
  /** The server's answer for an answer whose Zone it never got: send the Zone first. */
  const waitForZone = (auditZoneId: string) =>
    ({
      pushBatch: async (request: SyncBatchRequest) => ({
        batchId: request.batchId,
        serverTime: new Date().toISOString(),
        replayed: false,
        results: request.items.map((item) =>
          item.entityType === 'question_response'
            ? { outboxId: item.outboxId, entityId: item.entityId, status: 'RETRY_AFTER_PARENT' as const, missingParent: `audit_zone:${auditZoneId}` }
            : { outboxId: item.outboxId, entityId: item.entityId, status: 'ACCEPTED' as const },
        ),
      }),
    }) as unknown as SyncTransport;

  async function answerInZone() {
    const { auditId, auditZoneId } = await auditWithZone();
    await saveLocalResponse(database, {
      auditZoneId,
      auditId,
      checklistQuestionId: 'q-01',
      section: 'S1_SORT',
      globalOrder: 1,
      value: 'SCORE_2',
    });
    const zone = (await database.select().from(outbox)).find((row) => row.entityType === 'audit_zone')!;
    return { auditZoneId, zone };
  }

  it('is held with its Zone when the Zone was held, not sent again at every sync', async () => {
    const { auditZoneId, zone } = await answerInZone();
    await markSettled(database, zone.id, 'Held for review: This audit was cancelled');

    await runSync(database, waitForZone(auditZoneId), { deviceId: 'device' });

    expect((await readSyncStatus(database)).pendingItems).toBe(0);
    const answer = (await database.select().from(outbox)).find((row) => row.entityType === 'question_response');
    expect(answer?.state).toBe('SYNCED');
    expect(answer?.lastError).toBe('Held for review with its Zone: This audit was cancelled');
  });

  it('still waits while the Zone may yet arrive', async () => {
    const { auditZoneId, zone } = await answerInZone();
    await markDeadLetter(database, zone.id, { attempts: 1, lastError: 'Server unavailable' });

    await runSync(database, waitForZone(auditZoneId), { deviceId: 'device' });

    const answer = (await database.select().from(outbox)).find((row) => row.entityType === 'question_response');
    expect(answer?.state).toBe('PENDING');
  });
});

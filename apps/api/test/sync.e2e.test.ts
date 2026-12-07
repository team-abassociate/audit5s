import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  API_BASE_PATH,
  type Audit,
  type AuditDetail,
  type AuditScoreSummary,
  type Device,
  type Page,
  type SyncBatchRequest,
  type SyncBatchResponse,
  type SyncConflict,
  type SyncConflictSummary,
  type SyncStatus,
} from '@audit5s/contracts';
import { S_SECTION_ORDER as ALL_SECTIONS } from '@audit5s/domain';
import { FIXTURE_PASSWORD, captureEvidence, loginFromDevice, startWorld, stopWorld, type TestWorld } from './harness';
import { RateLimitService } from '../src/common/rate-limit/rate-limit.service';

/** The fixture checklists are 1S–5S only; Safety is covered in checklist-import.e2e. */
const S_SECTION_ORDER = ALL_SECTIONS.filter((section) => section !== 'SAFETY');

/**
 * `POST /sync/batch` and everything around it (§8.11, §9.3, §9.5).
 *
 * The cases here are the ones PART 14's Phase 4 test row names: a duplicate batch creating
 * no duplicates, a 100-item batch with one invalid item accepting 99, a second device
 * conflicting and quarantining, clock-skew normalization, and the device-lock release.
 *
 * The acceptance row's own scenario — three Zones captured with the radio off, driven by
 * the *real* device sync engine — is `acceptance-phase4.e2e.test.ts`. This file tests the
 * server's half in isolation, so a failure in either says which half.
 */

let world: TestWorld;
const base = API_BASE_PATH;

const DEVICE_ID = '01930000-0000-7000-8000-00000000bc01';
const SECOND_DEVICE = '01930000-0000-7000-8000-00000000bc02';

let consultantToken: string;
/**
 * The second device's token, obtained **once**.
 *
 * §12.11 rate-limits per login ID, and a suite that signs in for every case trips its own
 * lockout — which is the control working, not a flake to retry around.
 */
let secondDeviceToken: string;
let versionId: string;
const questionIds: string[] = [];

beforeAll(async () => {
  world = await startWorld();
  consultantToken = await loginFromDevice(world, world.actors.CONSULTANT, DEVICE_ID);
  secondDeviceToken = await loginFromDevice(world, world.actors.CONSULTANT, SECOND_DEVICE);
  await seedChecklist();
}, 180_000);

afterAll(async () => {
  await stopWorld(world);
});

async function seedChecklist(): Promise<void> {
  const { rows: template } = await world.owner.query(
    `INSERT INTO checklist_template (code, name) VALUES ('SHOP_FLOOR', 'Shop Floor') RETURNING id`,
  );
  const { rows: version } = await world.owner.query(
    `INSERT INTO checklist_version (template_id, version_number, total_questions, content_hash)
     VALUES ($1, 1, 50, 'sync-v1') RETURNING id`,
    [template[0].id],
  );
  versionId = version[0].id as string;

  for (const [sectionIndex, section] of S_SECTION_ORDER.entries()) {
    for (let order = 1; order <= 10; order += 1) {
      const globalOrder = sectionIndex * 10 + order;
      const { rows } = await world.owner.query(
        `INSERT INTO checklist_question (version_id, section, order_in_section, global_order,
                                         text, allows_na)
         VALUES ($1, $2, $3, $4, $5, true) RETURNING id`,
        [versionId, section, order, globalOrder, `Question ${globalOrder}`],
      );
      questionIds.push(rows[0].id as string);
    }
  }

  await world.owner.query(
    `UPDATE checklist_version SET status = 'PUBLISHED', published_at = now() WHERE id = $1`,
    [versionId],
  );
}

let zoneCounter = 40;

/** An open assignment, which an `EXTERNAL_5S` audit links to when one exists (R-20). */
async function assign(): Promise<void> {
  const response = await world.request('POST', `${base}/audit-assignments`, {
    token: world.actors.SUPER_ADMIN.accessToken,
    body: {
      unitId: world.unitA,
      auditorUserId: world.actors.CONSULTANT.userId,
      auditType: 'EXTERNAL_5S',
    },
  });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
}

async function makeZone(): Promise<string> {
  zoneCounter += 1;
  const { rows } = await world.owner.query(
    `INSERT INTO zone (unit_id, code, name) VALUES ($1, $2, $3) RETURNING id`,
    [world.unitA, `Z-${zoneCounter}`, `Sync zone ${zoneCounter}`],
  );
  return rows[0].id as string;
}

async function push(
  items: SyncBatchRequest['items'],
  options: { token?: string; deviceId?: string; batchId?: string } = {},
): Promise<SyncBatchResponse> {
  const response = await world.request('POST', `${base}/sync/batch`, {
    token: options.token ?? consultantToken,
    headers: { 'x-device-id': options.deviceId ?? DEVICE_ID },
    body: {
      batchId: options.batchId ?? randomUUID(),
      deviceId: options.deviceId ?? DEVICE_ID,
      appVersion: '1.4.2',
      clientTime: new Date().toISOString(),
      items,
    },
  });
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body as SyncBatchResponse;
}

/** The outbox items a device would hold for one audit, one Zone and `answers` responses. */
function auditBatch(input: {
  auditId: string;
  auditZoneId: string;
  zoneId: string;
  answers: number;
  responseIds?: string[];
}): SyncBatchRequest['items'] {
  const now = new Date().toISOString();
  const items: SyncBatchRequest['items'] = [
    {
      outboxId: randomUUID(),
      entityType: 'audit',
      entityId: input.auditId,
      operation: 'upsert',
      payload: {
        auditType: 'EXTERNAL_5S',
        unitId: world.unitA,
        checklistVersionId: versionId,
        clientCreatedAt: now,
      },
    },
    {
      outboxId: randomUUID(),
      entityType: 'audit_zone',
      entityId: input.auditZoneId,
      operation: 'upsert',
      payload: {
        auditId: input.auditId,
        zoneId: input.zoneId,
        sequenceNo: 1,
        checklistVersionId: versionId,
      },
    },
  ];

  for (let index = 0; index < input.answers; index += 1) {
    items.push({
      outboxId: randomUUID(),
      entityType: 'question_response',
      entityId: input.responseIds?.[index] ?? randomUUID(),
      operation: 'upsert',
      payload: {
        auditZoneId: input.auditZoneId,
        checklistQuestionId: questionIds[index],
        value: index % 3 === 0 ? 'SCORE_1' : 'SCORE_2',
        answeredAt: now,
      },
    });
  }

  return items;
}

/** An audit created and started through the ordinary endpoints, selfie and all. */
async function startedAudit(
  as: { token: string; deviceId: string } = { token: consultantToken, deviceId: DEVICE_ID },
) {
  await assign();
  const zoneId = await makeZone();
  const auditId = randomUUID();
  const { token, deviceId } = as;

  await world.request('POST', `${base}/audits`, {
    token,
    body: {
      id: auditId,
      auditType: 'EXTERNAL_5S',
      unitId: world.unitA,
      checklistVersionId: versionId,
      deviceId,
    },
  });
  await captureEvidence(world, {
    token,
    evidenceId: randomUUID(),
    auditId,
    kind: 'AUDITOR_SELFIE',
    deviceId,
  });
  const started = await world.request('POST', `${base}/audits/${auditId}/start`, {
    token,
    body: { deviceId },
  });
  expect(started.status, JSON.stringify(started.body)).toBe(200);

  const auditZoneId = randomUUID();
  await world.request('PUT', `${base}/audits/${auditId}/zones/${auditZoneId}`, {
    token,
    body: { zoneId, sequenceNo: 1, checklistVersionId: versionId },
  });

  return { auditId, auditZoneId, zoneId };
}

describe('§9.3 — per-item results', () => {
  it('applies a whole audit in one batch, in topological order', async () => {
    await assign();
    const zoneId = await makeZone();
    const auditId = randomUUID();
    const auditZoneId = randomUUID();

    // Deliberately shuffled: the responses come first in the array, and the server sorts.
    const items = auditBatch({ auditId, auditZoneId, zoneId, answers: 5 });
    const shuffled = [...items.slice(2), items[1]!, items[0]!];

    const response = await push(shuffled);

    expect(response.results).toHaveLength(7);
    expect(
      response.results.filter((r) => r.status !== 'ACCEPTED'),
      JSON.stringify(response.results, null, 2),
    ).toEqual([]);

    const detail = await world.request('GET', `${base}/audits/${auditId}`, {
      token: consultantToken,
    });
    expect(detail.status).toBe(200);
    expect((detail.body as { zones: Array<{ responses: unknown[] }> }).zones[0]!.responses)
      .toHaveLength(5);
  });

  it('accepts 99 of a 100-item batch when one item is malformed', async () => {
    await assign();
    const zoneId = await makeZone();
    const auditId = randomUUID();
    const auditZoneId = randomUUID();

    // Two Zones of the same audit: the checklist has fifty questions, so a hundred-item
    // batch is one audit, two Zones and ninety-six answers rather than ninety-seven
    // answers to a fifty-question sheet.
    const secondZoneId = await makeZone();
    const secondAuditZoneId = randomUUID();

    const items = auditBatch({ auditId, auditZoneId, zoneId, answers: 48 });
    items.push({
      outboxId: randomUUID(),
      entityType: 'audit_zone',
      entityId: secondAuditZoneId,
      operation: 'upsert',
      payload: {
        auditId,
        zoneId: secondZoneId,
        sequenceNo: 2,
        checklistVersionId: versionId,
      },
    });
    for (let index = 0; index < 48; index += 1) {
      items.push({
        outboxId: randomUUID(),
        entityType: 'question_response',
        entityId: randomUUID(),
        operation: 'upsert',
        payload: {
          auditZoneId: secondAuditZoneId,
          checklistQuestionId: questionIds[index],
          value: 'SCORE_2',
          answeredAt: new Date().toISOString(),
        },
      });
    }
    expect(items).toHaveLength(99);

    // The poisoned item: a value outside the enum. §9.3's whole point is that this must
    // not cost the other ninety-nine — "that is how a field team loses a day's work".
    items.push({
      outboxId: randomUUID(),
      entityType: 'question_response',
      entityId: randomUUID(),
      operation: 'upsert',
      payload: {
        auditZoneId,
        checklistQuestionId: questionIds[49],
        value: 'SCORE_9',
        answeredAt: new Date().toISOString(),
      },
    });

    const response = await push(items);

    const accepted = response.results.filter((r) => r.status === 'ACCEPTED');
    const rejected = response.results.filter((r) => r.status === 'REJECTED');
    expect(accepted).toHaveLength(99);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.errors?.join(' ')).toMatch(/value/i);

    // And the malformed one is quarantined rather than dropped — §9.5 lists
    // VALIDATION_FAILED precisely so a client bug costs a diagnosis, not field work.
    expect(rejected[0]!.conflictId).toBeTruthy();
    const conflict = await world.request(
      'GET',
      `${base}/sync-conflicts/${rejected[0]!.conflictId}`,
      { token: world.actors.SUPER_ADMIN.accessToken },
    );
    expect(conflict.status).toBe(200);
    expect((conflict.body as SyncConflict).incomingPayload).toMatchObject({ value: 'SCORE_9' });

    // 0020: the refusal is kept on the row, not only in the container log. Without this a
    // Super Admin reads "Could not be applied" over a payload that looks well formed
    // and has no way to tell which rule refused it.
    expect((conflict.body as SyncConflict).detail).toMatch(/value/i);
  });

  it('asks a Zone’s completion to wait for its Zone, rather than holding it as not found', async () => {
    // 2026-10-18: the Zone's upsert was being refused, its complete was held as "not found",
    // and a held item is settled on the phone — so it never came back when the Zone did.
    const { auditId } = await startedAudit();
    const notYetHere = randomUUID();

    const response = await push([
      {
        outboxId: randomUUID(),
        entityType: 'audit_zone',
        entityId: notYetHere,
        operation: 'complete',
        payload: { auditId, completedAt: new Date().toISOString() },
      },
    ]);

    expect(response.results[0]).toMatchObject({
      status: 'RETRY_AFTER_PARENT',
      missingParent: `audit_zone:${notYetHere}`,
    });
    const { rows } = await world.owner.query(`SELECT count(*)::int AS n FROM sync_conflict WHERE entity_id = $1`, [notYetHere]);
    expect(rows[0].n).toBe(0);
  });

  it('holds a Zone another open audit has taken, so the phone settles its photos (staging 2026-11-26)', async () => {
    const { zoneId } = await startedAudit();
    await assign();
    const auditZoneId = randomUUID();
    const [auditItem, zoneItem] = auditBatch({ auditId: randomUUID(), auditZoneId, zoneId, answers: 0 });

    const response = await push([auditItem!, zoneItem!]);

    const zone = response.results.find((result) => result.entityId === auditZoneId);
    expect(zone, JSON.stringify(response.results)).toMatchObject({ status: 'CONFLICT', resolution: 'QUARANTINED' });
    const { rows } = await world.owner.query(`SELECT count(*)::int AS n FROM sync_conflict WHERE entity_id = $1`, [auditZoneId]);
    expect(rows[0].n).toBe(1);
  });

  it('holds a change to an audit cancelled meanwhile, so the phone does not dead-letter it (staging 2026-12-03)', async () => {
    const { auditId, auditZoneId, zoneId } = await startedAudit();
    const cancelled = await world.request('POST', `${base}/audits/${auditId}/cancel`, {
      token: world.actors.SUPER_ADMIN.accessToken,
      body: { reason: 'Plant shutdown' },
    });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);

    const response = await push([
      {
        outboxId: randomUUID(),
        entityType: 'audit_zone',
        entityId: auditZoneId,
        operation: 'upsert',
        payload: { auditId, zoneId, sequenceNo: 1, checklistVersionId: versionId },
      },
    ]);

    expect(response.results[0], JSON.stringify(response.results)).toMatchObject({
      status: 'CONFLICT',
      resolution: 'QUARANTINED',
    });
    const { rows } = await world.owner.query(`SELECT detail FROM sync_conflict WHERE entity_id = $1`, [auditZoneId]);
    expect(rows.map((row) => row.detail)).toHaveLength(1);
  });

  it('answers RETRY_AFTER_PARENT for a child whose parent is not there yet', async () => {
    const orphanZoneId = randomUUID();

    const response = await push([
      {
        outboxId: randomUUID(),
        entityType: 'question_response',
        entityId: randomUUID(),
        operation: 'upsert',
        payload: {
          auditZoneId: orphanZoneId,
          checklistQuestionId: questionIds[0],
          value: 'SCORE_2',
          answeredAt: new Date().toISOString(),
        },
      },
    ]);

    expect(response.results[0]).toMatchObject({
      status: 'RETRY_AFTER_PARENT',
      missingParent: `audit_zone:${orphanZoneId}`,
    });

    // Nothing was quarantined: a torn queue is transient, and marking it failed would
    // burn an attempt on work that will apply perfectly well next cycle.
    const conflicts = await world.request('GET', `${base}/sync-conflicts?limit=200`, {
      token: world.actors.SUPER_ADMIN.accessToken,
    });
    const forZone = (conflicts.body as Page<SyncConflict>).data.filter(
      (conflict) => conflict.entityId === orphanZoneId,
    );
    expect(forZone).toHaveLength(0);
  });

  it('asks a commit that overtook its own upload to wait, and quarantines nothing', async () => {
    const { auditId } = await startedAudit();
    const evidenceId = randomUUID();

    // The intent is issued; the PUT never happens — a phone that lost its signal between
    // the two, or whose photograph is still going up.
    const intent = await world.request('POST', `${base}/evidence/upload-intent`, {
      token: consultantToken,
      headers: { 'x-device-id': DEVICE_ID },
      body: {
        id: evidenceId,
        kind: 'AUDITOR_SELFIE',
        auditId,
        contentType: 'image/jpeg',
        byteSize: 1024,
        checksumSha256: 'a'.repeat(64),
        capturedAt: new Date().toISOString(),
        isLiveCapture: true,
      },
    });
    expect(intent.status, JSON.stringify(intent.body)).toBe(201);

    const response = await push([
      {
        outboxId: randomUUID(),
        entityType: 'evidence',
        entityId: evidenceId,
        operation: 'commit',
        payload: { checksumSha256: 'a'.repeat(64) },
      },
    ]);

    expect(response.results[0]).toMatchObject({
      status: 'RETRY_AFTER_PARENT',
      missingParent: `evidence_object:${evidenceId}`,
    });

    const conflicts = await world.request('GET', `${base}/sync-conflicts?limit=200`, {
      token: world.actors.SUPER_ADMIN.accessToken,
    });
    const forEvidence = (conflicts.body as Page<SyncConflict>).data.filter(
      (conflict) => conflict.entityId === evidenceId,
    );
    expect(forEvidence).toHaveLength(0);
  });

  it('holds an offline pause and completion until the selfie arrives, then applies them', async () => {
    await assign();
    const zoneId = await makeZone();
    const auditId = randomUUID();
    const auditZoneId = randomUUID();

    // The audit and its Zone reach the server; the selfie is still in the media queue.
    const structure = await push(auditBatch({ auditId, auditZoneId, zoneId, answers: 0 }));
    expect(structure.results.every((result) => result.status === 'ACCEPTED')).toBe(true);

    const lifecycle = (): SyncBatchRequest['items'] => [
      {
        outboxId: randomUUID(),
        entityType: 'audit',
        entityId: auditId,
        operation: 'pause',
        payload: { reason: 'Aborted by auditor', resumeAuditZoneId: auditZoneId },
      },
    ];

    const early = await push(lifecycle());
    expect(early.results[0]).toMatchObject({
      status: 'RETRY_AFTER_PARENT',
      missingParent: `evidence:auditor_selfie:${auditId}`,
    });

    const conflicts = await world.request('GET', `${base}/sync-conflicts?limit=200`, {
      token: world.actors.SUPER_ADMIN.accessToken,
    });
    expect(
      (conflicts.body as Page<SyncConflict>).data.filter((c) => c.entityId === auditId),
    ).toHaveLength(0);

    await captureEvidence(world, {
      token: consultantToken,
      evidenceId: randomUUID(),
      auditId,
      kind: 'AUDITOR_SELFIE',
      deviceId: DEVICE_ID,
    });

    const late = await push(lifecycle());
    expect(late.results[0]!.status).toBe('ACCEPTED');
  });
});

describe('§9.3 — a duplicated batch creates nothing extra', () => {
  it('returns the stored verdicts for a replayed batchId and writes no second row', async () => {
    await assign();
    const zoneId = await makeZone();
    const auditId = randomUUID();
    const auditZoneId = randomUUID();
    const batchId = randomUUID();

    const items = auditBatch({ auditId, auditZoneId, zoneId, answers: 10 });

    const first = await push(items, { batchId });
    expect(first.replayed).toBe(false);

    const second = await push(items, { batchId });
    expect(second.replayed).toBe(true);
    expect(second.results).toEqual(first.results);

    const { rows } = await world.owner.query(
      `SELECT
         (SELECT COUNT(*)::int FROM audit WHERE id = $1) AS audits,
         (SELECT COUNT(*)::int FROM audit_zone WHERE audit_id = $1) AS zones,
         (SELECT COUNT(*)::int FROM question_response WHERE audit_id = $1) AS responses,
         (SELECT COUNT(*)::int FROM device_sync_record WHERE batch_id = $2) AS batches`,
      [auditId, batchId],
    );
    expect(rows[0]).toEqual({ audits: 1, zones: 1, responses: 10, batches: 1 });
  });

  it('creates nothing extra when the same items arrive under a *different* batch id', async () => {
    await assign();
    const zoneId = await makeZone();
    const auditId = randomUUID();
    const auditZoneId = randomUUID();
    const responseIds = Array.from({ length: 6 }, () => randomUUID());

    const items = auditBatch({ auditId, auditZoneId, zoneId, answers: 6, responseIds });

    await push(items);
    // A device that lost the response and rebuilt its batch: same work, new batch id.
    const again = await push(
      items.map((item) => ({ ...item, outboxId: randomUUID() })),
    );

    expect(again.replayed).toBe(false);
    // Accepted, not refused — the *rows* are idempotent even when the batch is not.
    expect(again.results.every((r) => r.status === 'ACCEPTED' || r.status === 'DUPLICATE')).toBe(
      true,
    );

    const { rows } = await world.owner.query(
      `SELECT COUNT(*)::int AS count FROM question_response WHERE audit_id = $1`,
      [auditId],
    );
    expect(rows[0].count).toBe(6);
  });
});

describe('§9.5 Layer 1 — one device owns an audit', () => {
  it('quarantines a second device’s push with DEVICE_NOT_OWNER, payload intact', async () => {
    const { auditZoneId } = await startedAudit();

    const response = await push(
      [
        {
          outboxId: randomUUID(),
          entityType: 'question_response',
          entityId: randomUUID(),
          operation: 'upsert',
          payload: {
            auditZoneId,
            checklistQuestionId: questionIds[0],
            value: 'SCORE_1',
            remark: 'Rack B unlabelled',
            answeredAt: new Date().toISOString(),
          },
        },
      ],
      { token: secondDeviceToken, deviceId: SECOND_DEVICE },
    );

    expect(response.results[0]).toMatchObject({
      status: 'CONFLICT',
      reason: 'DEVICE_NOT_OWNER',
      resolution: 'QUARANTINED',
    });

    const conflict = await world.request(
      'GET',
      `${base}/sync-conflicts/${response.results[0]!.conflictId}`,
      { token: world.actors.SUPER_ADMIN.accessToken },
    );
    // The full payload, which is the single most important property of the design: the
    // second device's work is not lost, it is held.
    expect((conflict.body as SyncConflict).incomingPayload).toMatchObject({
      value: 'SCORE_1',
      remark: 'Rack B unlabelled',
    });
  });

  it('force-releases the lock so a replacement device can take over (D7)', async () => {
    const { auditId } = await startedAudit();

    const before = await world.request('GET', `${base}/audits/${auditId}`, {
      token: consultantToken,
    });
    expect((before.body as Audit).owningDeviceId).toBe(DEVICE_ID);

    const released = await world.request('POST', `${base}/audits/${auditId}/release-device`, {
      token: world.actors.SUPER_ADMIN.accessToken,
      body: { reason: 'Phone lost on the shop floor' },
    });
    expect(released.status, JSON.stringify(released.body)).toBe(200);
    expect((released.body as Audit).owningDeviceId).toBeNull();
    // Nothing else moved: a release is not a cancellation.
    expect((released.body as Audit).status).toBe('IN_PROGRESS');

    const { rows } = await world.owner.query(
      `SELECT action, after FROM audit_log WHERE resource_id = $1 AND action = 'audit.device_released'`,
      [auditId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].after).toMatchObject({ reason: 'Phone lost on the shop floor' });

    // The replacement claims it — which is the whole point of the release, and would not
    // work if `start` refused an IN_PROGRESS audit whose lock is free.
    const claimed = await world.request('POST', `${base}/audits/${auditId}/start`, {
      token: secondDeviceToken,
      headers: { 'x-device-id': SECOND_DEVICE },
      body: { deviceId: SECOND_DEVICE },
    });
    expect(claimed.status, JSON.stringify(claimed.body)).toBe(200);
    expect((claimed.body as Audit).owningDeviceId).toBe(SECOND_DEVICE);
  });

  describe('R-92 — an open audit follows its auditor to another device', () => {
    const COORD_PHONE_A = '01930000-0000-7000-8000-00000000bc11';
    const COORD_PHONE_B = '01930000-0000-7000-8000-00000000bc12';
    const OLD_PHONE = '01930000-0000-7000-8000-00000000bc13';

    it('lets a Coordinator continue a paused audit on another phone, straight across', async () => {
      const onA = await loginFromDevice(world, world.actors.COORDINATOR, COORD_PHONE_A);
      const onB = await loginFromDevice(world, world.actors.COORDINATOR, COORD_PHONE_B);
      const { auditId } = await startedAudit({ token: onA, deviceId: COORD_PHONE_A });
      await world.request('POST', `${base}/audits/${auditId}/pause`, {
        token: onA,
        body: { reason: 'Called away' },
      });

      // Before R-92 this was the dead end: phone B could not resume it.
      const refused = await world.request('POST', `${base}/audits/${auditId}/resume`, {
        token: onB,
        body: { deviceId: COORD_PHONE_B },
      });
      expect((refused.body as { code: string }).code).toBe('DEVICE_NOT_OWNER');

      const moved = await world.request('POST', `${base}/audits/${auditId}/take-over`, {
        token: onB,
        body: { deviceId: COORD_PHONE_B },
      });
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      expect((moved.body as AuditDetail).owningDeviceId).toBe(COORD_PHONE_B);
      expect((moved.body as AuditDetail).status).toBe('PAUSED');
      expect((moved.body as AuditDetail).zones).toHaveLength(1);

      const resumed = await world.request('POST', `${base}/audits/${auditId}/resume`, {
        token: onB,
        body: { deviceId: COORD_PHONE_B },
      });
      expect(resumed.status, JSON.stringify(resumed.body)).toBe(200);

      // Still one writer: phone A has lost it.
      const stale = await world.request('POST', `${base}/audits/${auditId}/pause`, {
        token: onA,
        body: { reason: 'Back again' },
      });
      expect((stale.body as { code: string }).code).toBe('DEVICE_NOT_OWNER');

      const { rows } = await world.owner.query(
        `SELECT before, after FROM audit_log WHERE resource_id = $1 AND action = 'audit.device_taken_over'`,
        [auditId],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].before).toMatchObject({ owningDeviceId: COORD_PHONE_A });
      expect(rows[0].after).toMatchObject({ owningDeviceId: COORD_PHONE_B });
    });

    it('makes a Consultant sign out of the old phone first, then moves the audit', async () => {
      const onOld = await loginFromDevice(world, world.actors.CONSULTANT, OLD_PHONE);
      const { auditId } = await startedAudit({ token: onOld, deviceId: OLD_PHONE });

      const refused = await world.request('POST', `${base}/audits/${auditId}/take-over`, {
        token: secondDeviceToken,
        headers: { 'x-device-id': SECOND_DEVICE },
        body: { deviceId: SECOND_DEVICE },
      });
      expect(refused.status).toBe(409);
      expect((refused.body as { code: string }).code).toBe('DEVICE_STILL_SIGNED_IN');

      // The pop-up's button: sign the old phone out, from the new one.
      const signedOut = await world.request('POST', `${base}/devices/${OLD_PHONE}/revoke`, {
        token: secondDeviceToken,
        headers: { 'x-device-id': SECOND_DEVICE },
      });
      expect(signedOut.status, JSON.stringify(signedOut.body)).toBe(200);

      const moved = await world.request('POST', `${base}/audits/${auditId}/take-over`, {
        token: secondDeviceToken,
        headers: { 'x-device-id': SECOND_DEVICE },
        body: { deviceId: SECOND_DEVICE },
      });
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      expect((moved.body as AuditDetail).owningDeviceId).toBe(SECOND_DEVICE);
      expect((moved.body as AuditDetail).status).toBe('IN_PROGRESS');

      // Idempotent: asking again from the device that holds it changes nothing.
      const again = await world.request('POST', `${base}/audits/${auditId}/take-over`, {
        token: secondDeviceToken,
        headers: { 'x-device-id': SECOND_DEVICE },
        body: { deviceId: SECOND_DEVICE },
      });
      expect(again.status).toBe(200);
      const { rows } = await world.owner.query(
        `SELECT 1 FROM audit_log WHERE resource_id = $1 AND action = 'audit.device_taken_over'`,
        [auditId],
      );
      expect(rows).toHaveLength(1);
    });

    it('moves only the auditor’s own audit', async () => {
      const { auditId } = await startedAudit();
      const notTheirs = await world.request('POST', `${base}/audits/${auditId}/take-over`, {
        token: world.actors.SUPER_ADMIN.accessToken,
        body: { deviceId: SECOND_DEVICE },
      });
      expect(notTheirs.status).not.toBe(200);
      const after = await world.request('GET', `${base}/audits/${auditId}`, { token: consultantToken });
      expect((after.body as Audit).owningDeviceId).toBe(DEVICE_ID);
    });
  });

  it('releases a PAUSED audit’s lock after the grace period, and not before', async () => {
    const { auditId } = await startedAudit();
    await world.request('POST', `${base}/audits/${auditId}/pause`, {
      token: consultantToken,
      body: { reason: 'Shift ended' },
    });

    const { DeviceReleaseWorker } = await import('../src/modules/sync/device-release.worker');
    const worker = world.app.get(DeviceReleaseWorker);

    // Freshly paused: the auditor is at lunch, and their work is still theirs.
    await worker.sweep();
    const held = await world.request('GET', `${base}/audits/${auditId}`, {
      token: consultantToken,
    });
    expect((held.body as Audit).owningDeviceId).toBe(DEVICE_ID);

    // Paused two days ago: the phone is not coming back.
    await world.owner.query(
      `UPDATE audit SET paused_at = now() - interval '48 hours' WHERE id = $1`,
      [auditId],
    );
    const released = await worker.sweep();
    expect(released).toBeGreaterThanOrEqual(1);

    const after = await world.request('GET', `${base}/audits/${auditId}`, {
      token: consultantToken,
    });
    expect((after.body as Audit).owningDeviceId).toBeNull();
    expect((after.body as Audit).status).toBe('PAUSED');
  });
});

describe('§9.5 Layer 3 — the quarantine', () => {
  it('quarantines a late item for a completed audit, and accepts a byte-identical one', async () => {
    const { auditId, auditZoneId } = await startedAudit();

    // Answer all fifty and finish, through the ordinary endpoints.
    for (let index = 0; index < 50; index += 1) {
      await world.request('PUT', `${base}/audit-zones/${auditZoneId}/responses/${randomUUID()}`, {
        token: consultantToken,
        body: {
          checklistQuestionId: questionIds[index],
          value: 'SCORE_2',
          answeredAt: new Date().toISOString(),
        },
      });
    }
    await world.request('POST', `${base}/audits/${auditId}/zones/${auditZoneId}/complete`, {
      token: consultantToken,
      body: {},
    });
    await world.request('POST', `${base}/audits/${auditId}/complete`, {
      token: consultantToken,
      body: {},
    });

    const { rows } = await world.owner.query(
      `SELECT id FROM question_response WHERE audit_zone_id = $1 AND global_order = 1`,
      [auditZoneId],
    );
    const responseId = rows[0].id as string;

    // §9.5: byte-identical → DUPLICATE, accepted silently.
    const identical = await push([
      {
        outboxId: randomUUID(),
        entityType: 'question_response',
        entityId: responseId,
        operation: 'upsert',
        payload: {
          auditZoneId,
          checklistQuestionId: questionIds[0],
          value: 'SCORE_2',
          answeredAt: new Date().toISOString(),
        },
      },
    ]);
    expect(identical.results[0]!.status).toBe('DUPLICATE');

    // Different → quarantined, with both sides recorded.
    const different = await push([
      {
        outboxId: randomUUID(),
        entityType: 'question_response',
        entityId: responseId,
        operation: 'upsert',
        payload: {
          auditZoneId,
          checklistQuestionId: questionIds[0],
          value: 'SCORE_0',
          remark: 'Found worse on the second pass',
          answeredAt: new Date().toISOString(),
        },
      },
    ]);
    expect(different.results[0]).toMatchObject({
      status: 'CONFLICT',
      reason: 'AUDIT_ALREADY_COMPLETED',
    });

    const conflict = await world.request(
      'GET',
      `${base}/sync-conflicts/${different.results[0]!.conflictId}`,
      { token: world.actors.SUPER_ADMIN.accessToken },
    );
    const body = conflict.body as SyncConflict;
    expect(body.incomingPayload).toMatchObject({ value: 'SCORE_0' });
    expect(body.existingPayload).toMatchObject({ value: 'SCORE_2' });

    // A Super Admin applies it, and the override path writes the audit-log entry.
    const resolved = await world.request(
      'POST',
      `${base}/sync-conflicts/${body.id}/resolve`,
      {
        token: world.actors.SUPER_ADMIN.accessToken,
        body: { resolution: 'APPLY', note: 'Second pass is the correct reading' },
      },
    );
    expect(resolved.status, JSON.stringify(resolved.body)).toBe(200);

    const applied = await world.owner.query(
      `SELECT value FROM question_response WHERE id = $1`,
      [responseId],
    );
    expect(applied.rows[0].value).toBe('SCORE_0');

    const logged = await world.owner.query(
      `SELECT COUNT(*)::int AS count FROM audit_log
       WHERE resource_id = $1 AND action = 'audit.changed_after_completion'`,
      [auditId],
    );
    expect(logged.rows[0].count).toBeGreaterThanOrEqual(1);
  });

  it('keeps the payload when a conflict is discarded', async () => {
    const conflicts = await world.request('GET', `${base}/sync-conflicts?limit=200`, {
      token: world.actors.SUPER_ADMIN.accessToken,
    });
    const unresolved = (conflicts.body as Page<SyncConflict>).data[0];
    expect(unresolved).toBeTruthy();

    const resolved = await world.request(
      'POST',
      `${base}/sync-conflicts/${unresolved!.id}/resolve`,
      {
        token: world.actors.SUPER_ADMIN.accessToken,
        body: { resolution: 'DISCARD', note: 'Superseded by a later answer' },
      },
    );
    expect(resolved.status).toBe(200);

    // Discarding is a decision about what to act on, never about what to retain.
    const { rows } = await world.owner.query(
      `SELECT incoming_payload, resolution FROM sync_conflict WHERE id = $1`,
      [unresolved!.id],
    );
    expect(rows[0].resolution).toBe('DISCARD');
    expect(rows[0].incoming_payload).toEqual(unresolved!.incomingPayload);
  });

  it('refuses to resolve the same conflict twice', async () => {
    const conflicts = await world.request('GET', `${base}/sync-conflicts?resolved=true&limit=5`, {
      token: world.actors.SUPER_ADMIN.accessToken,
    });
    const already = (conflicts.body as Page<SyncConflict>).data[0];
    expect(already).toBeTruthy();

    const again = await world.request('POST', `${base}/sync-conflicts/${already!.id}/resolve`, {
      token: world.actors.SUPER_ADMIN.accessToken,
      body: { resolution: 'DISCARD', note: 'Trying again' },
    });
    expect(again.status).toBe(409);
    expect((again.body as { code: string }).code).toBe('CONFLICT_ALREADY_RESOLVED');
  });

  it('holds an item the database refused with a plain sentence, never the SQL (UX audit S1x)', async () => {
    const { auditZoneId } = await startedAudit();
    const marker = `h1-db-failure-${randomUUID()}`;
    const internals = /select|update|insert|\$1|params|failed query/i;

    // A genuine database failure, raised by PostgreSQL itself, for this one remark only:
    // Drizzle then throws its `Failed query: insert into … params: …` wrapper, which is
    // exactly what reached Sync Health before.
    await world.owner.query(`
      CREATE OR REPLACE FUNCTION h1_refuse_marked_remark() RETURNS trigger AS $$
      BEGIN
        IF NEW.remark = '${marker}' THEN
          RAISE EXCEPTION 'refused by the H1 test trigger';
        END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
    await world.owner.query(`
      CREATE TRIGGER h1_refuse_marked_remark BEFORE INSERT OR UPDATE ON question_response
      FOR EACH ROW EXECUTE FUNCTION h1_refuse_marked_remark()`);

    let response: SyncBatchResponse;
    try {
      response = await push([
        {
          outboxId: randomUUID(),
          entityType: 'question_response',
          entityId: randomUUID(),
          operation: 'upsert',
          payload: {
            auditZoneId,
            checklistQuestionId: questionIds[0],
            value: 'SCORE_2',
            remark: marker,
            answeredAt: new Date().toISOString(),
          },
        },
      ]);
    } finally {
      await world.owner.query(`DROP TRIGGER IF EXISTS h1_refuse_marked_remark ON question_response`);
      await world.owner.query(`DROP FUNCTION IF EXISTS h1_refuse_marked_remark()`);
    }

    const verdict = response.results[0]!;
    expect(verdict.status).toBe('REJECTED');
    expect(verdict.conflictId).toBeTruthy();
    expect(verdict.errors?.join(' ')).not.toMatch(internals);

    const conflict = await world.request('GET', `${base}/sync-conflicts/${verdict.conflictId}`, {
      token: world.actors.SUPER_ADMIN.accessToken,
    });
    expect(conflict.status).toBe(200);
    const held = conflict.body as SyncConflict;
    expect(held.reason).toBe('VALIDATION_FAILED');
    expect(held.detail).toMatch(/server/i);
    expect(held.detail).not.toMatch(internals);
    // The work itself is kept whole — sanitising the sentence never touches the payload.
    expect(held.incomingPayload).toMatchObject({ remark: marker });

    // Sanitised on write: the row itself carries the sentence, not the SQL.
    const { rows: stored } = await world.owner.query(
      `SELECT detail FROM sync_conflict WHERE id = $1`,
      [verdict.conflictId],
    );
    expect(stored[0].detail).not.toMatch(internals);

    // And on read: a row held before the fix kept the raw message, and it is replaced on
    // the way out rather than shown.
    await world.owner.query(`UPDATE sync_conflict SET detail = $2 WHERE id = $1`, [
      verdict.conflictId,
      'Failed query: update "evidence" set "byte_size" = $1 where "evidence"."id" = $2\nparams: 14850,01a0cd3a-147a-7591-9542-31e8ea911ab9',
    ]);
    const queue = await world.request('GET', `${base}/sync-conflicts?limit=200`, {
      token: world.actors.SUPER_ADMIN.accessToken,
    });
    const listed = (queue.body as Page<SyncConflict>).data.find((c) => c.id === verdict.conflictId);
    expect(listed?.detail).toMatch(/server/i);
    expect(listed?.detail).not.toMatch(internals);
  });

  it('shows a Consultant none of the queue, even their own payloads', async () => {
    const response = await world.request('GET', `${base}/sync-conflicts`, {
      token: consultantToken,
    });
    // PART 6.3 grants `sync_conflict:read` to SUPER_ADMIN alone.
    expect(response.status).toBe(403);
  });
});

describe('§9.5 — clock skew', () => {
  it('returns serverTime on every batch, so a skewed device can normalise', async () => {
    await assign();
    const zoneId = await makeZone();
    const auditId = randomUUID();
    const auditZoneId = randomUUID();

    const before = Date.now();
    const response = await push(auditBatch({ auditId, auditZoneId, zoneId, answers: 1 }));
    const after = Date.now();

    const serverTime = Date.parse(response.serverTime);
    expect(serverTime).toBeGreaterThanOrEqual(before - 1000);
    expect(serverTime).toBeLessThanOrEqual(after + 1000);
  });

  it('assigns completion times itself, whatever the device’s clock says (§9.5)', async () => {
    const { auditId, auditZoneId } = await startedAudit();

    for (let index = 0; index < 50; index += 1) {
      await world.request('PUT', `${base}/audit-zones/${auditZoneId}/responses/${randomUUID()}`, {
        token: consultantToken,
        body: {
          checklistQuestionId: questionIds[index],
          value: 'SCORE_2',
          // A device whose clock is a year fast.
          answeredAt: new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString(),
        },
      });
    }

    await world.request('POST', `${base}/audits/${auditId}/zones/${auditZoneId}/complete`, {
      token: consultantToken,
      body: {},
    });
    const completed = await world.request('POST', `${base}/audits/${auditId}/complete`, {
      token: consultantToken,
      body: {},
    });

    // "Business timestamps (`completed_at`) are **server-assigned**; device clocks order
    // events only." A year-fast phone must not date an audit into next year.
    const completedAt = Date.parse((completed.body as Audit).completedAt!);
    expect(completedAt).toBeLessThan(Date.now() + 60_000);
  });
});

describe('GET /sync/status (§8.11)', () => {
  it('reports the locks this device holds and the work awaiting attention', async () => {
    const { auditId } = await startedAudit();

    const response = await world.request('GET', `${base}/sync/status`, {
      token: consultantToken,
      headers: { 'x-device-id': DEVICE_ID },
    });
    expect(response.status, JSON.stringify(response.body)).toBe(200);

    const status = response.body as SyncStatus;
    expect(status.deviceId).toBe(DEVICE_ID);
    expect(status.ownedAudits.map((audit) => audit.auditId)).toContain(auditId);
    expect(status.batchesLast24h).toBeGreaterThan(0);
    expect(status.lastBatchAt).not.toBeNull();
    expect(status.unresolvedConflictCount).toBeGreaterThanOrEqual(0);
  });

  it('counts evidence whose object never arrived — §9.4’s orphan_metadata', async () => {
    const { auditId, auditZoneId } = await startedAudit();

    await captureEvidence(world, {
      token: consultantToken,
      evidenceId: randomUUID(),
      auditId,
      auditZoneId,
      kind: 'WALK_BY_PHOTO',
      deviceId: DEVICE_ID,
      skipCommit: true,
    });

    const response = await world.request('GET', `${base}/sync/status`, {
      token: consultantToken,
      headers: { 'x-device-id': DEVICE_ID },
    });
    expect((response.body as SyncStatus).awaitingUploadCount).toBeGreaterThanOrEqual(1);
  });
});

describe('devices (§8.11)', () => {
  it('registers a device idempotently and lists it', async () => {
    const deviceId = randomUUID();

    const first = await world.request('POST', `${base}/devices/register`, {
      token: consultantToken,
      body: {
        deviceId,
        platform: 'android',
        model: 'Pixel 8',
        osVersion: '15',
        appVersion: '1.4.2',
        pushToken: 'fcm-token-abc',
      },
    });
    expect(first.status, JSON.stringify(first.body)).toBe(200);

    const second = await world.request('POST', `${base}/devices/register`, {
      token: consultantToken,
      body: { deviceId, platform: 'android', model: 'Pixel 8', appVersion: '1.4.3' },
    });
    expect(second.status).toBe(200);
    expect((second.body as Device).appVersion).toBe('1.4.3');

    const listed = await world.request('GET', `${base}/devices`, { token: consultantToken });
    expect((listed.body as Page<Device>).data.map((d) => d.id)).toContain(deviceId);
  });

  it('refuses to adopt a device registered to another user, without saying it exists', async () => {
    const deviceId = randomUUID();
    await world.request('POST', `${base}/devices/register`, {
      token: consultantToken,
      body: { deviceId, platform: 'android' },
    });

    const stolen = await world.request('POST', `${base}/devices/register`, {
      token: world.actors.ZONE_LEADER.accessToken,
      body: { deviceId, platform: 'android' },
    });
    // 404 rather than 409: AZ-3 says an out-of-scope read must not reveal that the row
    // exists, and a device id is client-generated — a conflict here would make the route
    // an oracle for which ids are taken.
    expect(stolen.status).toBe(404);

    // And the original owner still holds it, untouched.
    const mine = await world.request('GET', `${base}/devices/${deviceId}`, {
      token: consultantToken,
    });
    expect(mine.status).toBe(200);
    expect((mine.body as Device).userId).toBe(world.actors.CONSULTANT.userId);
  });

  it('revokes a device and its sessions, and refuses to re-register it', async () => {
    const deviceId = randomUUID();
    await world.request('POST', `${base}/devices/register`, {
      token: consultantToken,
      body: { deviceId, platform: 'android' },
    });

    const revoked = await world.request('POST', `${base}/devices/${deviceId}/revoke`, {
      token: world.actors.SUPER_ADMIN.accessToken,
    });
    expect(revoked.status, JSON.stringify(revoked.body)).toBe(200);
    expect((revoked.body as Device).revokedAt).not.toBeNull();

    // Re-registering must not un-revoke it, or revocation would be one restart away from
    // meaningless.
    const again = await world.request('POST', `${base}/devices/register`, {
      token: consultantToken,
      body: { deviceId, platform: 'android' },
    });
    expect(again.status).toBe(403);
    expect((again.body as { code: string }).code).toBe('DEVICE_REVOKED');
  });

  it('lets a Super Admin restore a revoked phone, and nobody else', async () => {
    const deviceId = randomUUID();
    await world.request('POST', `${base}/devices/register`, {
      token: consultantToken,
      body: { deviceId, platform: 'android' },
    });
    await world.request('POST', `${base}/devices/${deviceId}/revoke`, {
      token: world.actors.SUPER_ADMIN.accessToken,
    });

    const refused = await world.request('POST', `${base}/devices/${deviceId}/restore`, {
      token: consultantToken,
    });
    expect([403, 404]).toContain(refused.status);

    const restored = await world.request('POST', `${base}/devices/${deviceId}/restore`, {
      token: world.actors.SUPER_ADMIN.accessToken,
    });
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    expect((restored.body as Device).revokedAt).toBeNull();

    // The phone is usable again.
    world.app.get(RateLimitService).reset();
    const back = await world.request('POST', `${base}/auth/login`, {
      body: {
        loginId: world.actors.CONSULTANT.loginId,
        password: FIXTURE_PASSWORD,
        deviceId,
        platform: 'android',
      },
    });
    expect(back.status, JSON.stringify(back.body)).toBe(200);

    const { rows } = await world.owner.query(
      `SELECT action FROM audit_log WHERE resource_id = $1 ORDER BY occurred_at`,
      [deviceId],
    );
    expect(rows.map((row) => row.action)).toEqual(['device.revoked', 'device.restored']);
  });

  it('shows a Consultant only their own devices', async () => {
    const listed = await world.request('GET', `${base}/devices?limit=200`, {
      token: consultantToken,
    });
    const mine = (listed.body as Page<Device>).data;
    expect(mine.length).toBeGreaterThan(0);
    // Phones they are on — and of the people on each, only themselves: who else shares a
    // handset is a Super Admin's to see.
    expect(
      mine.every(
        (device) =>
          device.people.length === 1 && device.people[0]!.userId === world.actors.CONSULTANT.userId,
      ),
    ).toBe(true);
  });

  it('takes only yourself off a shared phone when a field user revokes it (0025)', async () => {
    const shared = randomUUID();
    // §12.11 counts every sign-in per login ID; this suite has already spent some.
    world.app.get(RateLimitService).reset();
    const consultant = await loginFromDevice(world, world.actors.CONSULTANT, shared);
    const leader = await loginFromDevice(world, world.actors.ZONE_LEADER, shared);

    const left = await world.request('POST', `${base}/devices/${shared}/revoke`, {
      token: consultant,
    });
    expect(left.status, JSON.stringify(left.body)).toBe(200);
    // The phone itself is not revoked…
    expect((left.body as Device).revokedAt).toBeNull();

    // …so the colleague still holding it carries on.
    const status = await world.request('GET', `${base}/devices/${shared}`, { token: leader });
    expect(status.status).toBe(200);

    const { rows } = await world.owner.query(
      `SELECT user_id, revoked_at FROM device_user WHERE device_id = $1`,
      [shared],
    );
    const byUser = new Map(rows.map((row) => [row.user_id, row.revoked_at]));
    expect(byUser.get(world.actors.CONSULTANT.userId)).not.toBeNull();
    expect(byUser.get(world.actors.ZONE_LEADER.userId)).toBeNull();
  });
});

/**
 * The auditor's "abort this Zone" (0030, 0031), as the phone sends it: `audit_zone:withdraw`
 * in a sync batch. The Zone leaves the audit — out of the score, out of the finish guard,
 * its lock released — and nothing it recorded is deleted.
 */
describe('withdrawing an unfinished Zone', () => {
  function withdrawItem(auditId: string, auditZoneId: string): SyncBatchRequest['items'][number] {
    return {
      outboxId: randomUUID(),
      entityType: 'audit_zone',
      entityId: auditZoneId,
      operation: 'withdraw',
      payload: { auditId, reason: 'Wrong Zone', withdrawnAt: new Date().toISOString() },
    };
  }

  async function detail(auditId: string) {
    const response = await world.request('GET', `${base}/audits/${auditId}`, { token: consultantToken });
    expect(response.status).toBe(200);
    return response.body as {
      totals: { maxScore: number };
      zones: Array<{ id: string; status: string; withdrawReason?: string | null; responses: unknown[] }>;
    };
  }

  it('takes the Zone out of the audit and its score, keeps its answers, and frees the Zone', async () => {
    const { auditId, auditZoneId, zoneId } = await startedAudit();
    const answers = auditBatch({ auditId, auditZoneId, zoneId, answers: 5 }).slice(2);
    await push(answers);

    const result = await push([withdrawItem(auditId, auditZoneId)]);
    expect(result.results[0]?.status, JSON.stringify(result.results)).toBe('ACCEPTED');

    const after = await detail(auditId);
    const zone = after.zones.find((candidate) => candidate.id === auditZoneId)!;
    expect(zone.status).toBe('WITHDRAWN');
    expect(zone.withdrawReason).toBe('Wrong Zone');
    // A-1: nothing is deleted.
    expect(zone.responses).toHaveLength(5);

    // The Scores screen still opens, without the Zone that left the audit.
    const summary = await world.request('GET', `${base}/audits/${auditId}/summary`, { token: consultantToken });
    expect(summary.status, JSON.stringify(summary.body)).toBe(200);
    expect((summary.body as AuditScoreSummary).zones.map((one) => one.auditZoneId)).not.toContain(auditZoneId);

    // R-29's lock is released on the same write.
    const { rows } = await world.owner.query('SELECT audit_open FROM audit_zone WHERE id = $1', [
      auditZoneId,
    ]);
    expect(rows[0].audit_open).toBe(false);

    // A retried withdrawal is not an error.
    const again = await push([withdrawItem(auditId, auditZoneId)]);
    expect(['ACCEPTED', 'DUPLICATE']).toContain(again.results[0]?.status);
  });

  it('finishes the audit on the Zones left, scored without the withdrawn one', async () => {
    const { auditId, auditZoneId: kept, zoneId } = await startedAudit();
    const abandoned = randomUUID();
    const otherZoneId = await makeZone();

    // Zone A: every question answered, then finished.
    await push(auditBatch({ auditId, auditZoneId: kept, zoneId, answers: 50 }).slice(2));
    await push([
      {
        outboxId: randomUUID(),
        entityType: 'audit_zone',
        entityId: kept,
        operation: 'complete',
        payload: { auditId },
      },
    ]);
    const keptScore = (await detail(auditId)).totals.maxScore;
    expect(keptScore).toBeGreaterThan(0);

    // Zone B: started, half answered, then withdrawn.
    await push([
      {
        outboxId: randomUUID(),
        entityType: 'audit_zone',
        entityId: abandoned,
        operation: 'upsert',
        payload: { auditId, zoneId: otherZoneId, sequenceNo: 2, checklistVersionId: versionId },
      },
      ...auditBatch({ auditId, auditZoneId: abandoned, zoneId: otherZoneId, answers: 20 }).slice(2),
      withdrawItem(auditId, abandoned),
    ]);

    // Zone B no longer stands between the audit and Finish, and adds nothing to its score.
    const finish = await world.request('POST', `${base}/audits/${auditId}/complete`, {
      token: consultantToken,
      body: {},
    });
    expect(finish.status, JSON.stringify(finish.body)).toBe(200);
    expect((await detail(auditId)).totals.maxScore).toBe(keptScore);
  });

  it('lets the same Zone be started again in the same audit, and refuses answers to the withdrawn one', async () => {
    const { auditId, auditZoneId, zoneId } = await startedAudit();
    await push([withdrawItem(auditId, auditZoneId)]);

    const restarted = randomUUID();
    const response = await world.request('PUT', `${base}/audits/${auditId}/zones/${restarted}`, {
      token: consultantToken,
      body: { zoneId, sequenceNo: 2, checklistVersionId: versionId },
    });
    expect(response.status, JSON.stringify(response.body)).toBe(200);

    const late = await world.request(
      'PUT',
      `${base}/audit-zones/${auditZoneId}/responses/${randomUUID()}`,
      {
        token: consultantToken,
        body: {
          checklistQuestionId: questionIds[0],
          value: 'SCORE_2',
          answeredAt: new Date().toISOString(),
        },
      },
    );
    expect(late.status).toBe(409);
  });

  it('does not count a withdrawn Zone as the one Zone an audit needs to finish', async () => {
    const { auditId, auditZoneId } = await startedAudit();
    await push([withdrawItem(auditId, auditZoneId)]);

    // The only Zone is withdrawn, so the audit has none to finish with (§7.1: ≥1 Zone).
    const finish = await world.request('POST', `${base}/audits/${auditId}/complete`, {
      token: consultantToken,
      body: {},
    });
    expect(finish.status).toBe(409);

    // And the withdrawn Zone is still on record.
    const { rows } = await world.owner.query(
      `SELECT count(*)::int AS n FROM audit_zone WHERE audit_id = $1 AND status = 'WITHDRAWN'`,
      [auditId],
    );
    expect(rows[0].n).toBe(1);
  });
});

describe('D11 — uploads in the Activity log, and the held queue filtered (S15d)', () => {
  type Entry = { action: string; resourceId: string | null; unitId: string | null; after: Record<string, unknown> | null };
  const sa = () => world.actors.SUPER_ADMIN.accessToken;

  async function logFor(action: string, resourceId: string): Promise<Entry[]> {
    const response = await world.request('GET', `${base}/audit-logs?action=${action}&limit=200`, { token: sa() });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return (response.body as Page<Entry>).data.filter((entry) => entry.resourceId === resourceId);
  }

  it('writes one entry per upload that saved something, none for a replay or a batch still waiting', async () => {
    await assign();
    const zoneId = await makeZone();
    const auditId = randomUUID();
    const batchId = randomUUID();
    const items = auditBatch({ auditId, auditZoneId: randomUUID(), zoneId, answers: 3 });

    await push(items, { batchId });
    await push(items, { batchId }); // an HTTP retry of the same batch

    const entries = await logFor('sync.batch_received', batchId);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.unitId).toBe(world.unitA);
    expect(entries[0]!.after).toMatchObject({
      batchId,
      appVersion: '1.4.2',
      items: 5,
      applied: 5,
      held: 0,
      waiting: 0,
      photos: 0,
      auditIds: [auditId],
    });

    // Every item waiting on a parent: nothing arrived that a reviewer could act on.
    const waitingBatch = randomUUID();
    await push(
      [
        {
          outboxId: randomUUID(),
          entityType: 'question_response',
          entityId: randomUUID(),
          operation: 'upsert',
          payload: {
            auditZoneId: randomUUID(),
            checklistQuestionId: questionIds[0],
            value: 'SCORE_2',
            answeredAt: new Date().toISOString(),
          },
        },
      ],
      { batchId: waitingBatch },
    );
    expect(await logFor('sync.batch_received', waitingBatch)).toHaveLength(0);
  });

  it('logs a held item with its Zone and audit, and the queue names the Unit, audit and Zone (F4)', async () => {
    const { auditId, auditZoneId, zoneId } = await startedAudit();
    const { rows } = await world.owner.query(`SELECT code, name FROM zone WHERE id = $1`, [zoneId]);
    const zoneLabel = `Zone ${Number(String(rows[0].code).slice(2))} — ${rows[0].name}`;

    const response = await push(
      [
        {
          outboxId: randomUUID(),
          entityType: 'question_response',
          entityId: randomUUID(),
          operation: 'upsert',
          payload: {
            auditZoneId,
            checklistQuestionId: questionIds[0],
            value: 'SCORE_1',
            answeredAt: new Date().toISOString(),
          },
        },
      ],
      { token: secondDeviceToken, deviceId: SECOND_DEVICE },
    );
    const conflictId = response.results[0]!.conflictId!;

    const held = await logFor('sync.item_held', conflictId);
    expect(held).toHaveLength(1);
    expect(held[0]!.unitId).toBe(world.unitA);
    expect(held[0]!.after).toMatchObject({
      entityType: 'question_response',
      reason: 'DEVICE_NOT_OWNER',
      auditId,
      zoneLabel,
    });

    const conflict = (await world.request('GET', `${base}/sync-conflicts/${conflictId}`, { token: sa() }))
      .body as SyncConflict;
    expect(conflict).toMatchObject({ unitId: world.unitA, unitName: 'Unit A', auditId, zoneLabel });

    // Server filters (S3x): person, Unit and reason each narrow; a non-match finds nothing.
    const ids = async (query: string) =>
      (
        (await world.request('GET', `${base}/sync-conflicts?limit=200&${query}`, { token: sa() }))
          .body as Page<SyncConflict>
      ).data.map((c) => c.id);
    expect(
      await ids(`userId=${world.actors.CONSULTANT.userId}&unitId=${world.unitA}&reason=DEVICE_NOT_OWNER`),
    ).toContain(conflictId);
    expect(await ids(`unitId=${world.unitB}`)).not.toContain(conflictId);
    expect(await ids(`userId=${world.actors.ZONE_LEADER.userId}`)).not.toContain(conflictId);
    expect(await ids('reason=SCOPE_REVOKED')).not.toContain(conflictId);

    const bad = await world.request('GET', `${base}/sync-conflicts?unitId=pune`, { token: sa() });
    expect(bad.status).toBe(422);

    // The batch that held it is logged too, counted as held.
    const batch = (await logFor('sync.batch_received', response.batchId))[0];
    expect(batch?.after).toMatchObject({ applied: 0, held: 1, auditIds: [auditId] });

    // The Activity log's own filters narrow on the server.
    const byUnit = await world.request(
      'GET',
      `${base}/audit-logs?resourceType=sync_conflict&unitId=${world.unitB}&limit=200`,
      { token: sa() },
    );
    expect((byUnit.body as Page<Entry>).data.map((e) => e.resourceId)).not.toContain(conflictId);
    const byActor = await world.request(
      'GET',
      `${base}/audit-logs?actorUserId=${world.actors.CONSULTANT.userId}&resourceType=device_sync_record,sync_conflict&limit=200`,
      { token: sa() },
    );
    const actorIds = (byActor.body as Page<Entry>).data.map((e) => e.resourceId);
    expect(actorIds).toContain(conflictId);
    expect(actorIds).toContain(response.batchId);
  });

  it('summarises the whole queue on the server, under the same filters as the list (CA10)', async () => {
    const list = async (query: string) =>
      (
        (await world.request('GET', `${base}/sync-conflicts?limit=200&${query}`, { token: sa() }))
          .body as Page<SyncConflict>
      ).data;
    const summary = async (query: string) => {
      const response = await world.request('GET', `${base}/sync-conflicts/summary?${query}`, { token: sa() });
      expect(response.status, JSON.stringify(response.body)).toBe(200);
      return response.body as SyncConflictSummary;
    };
    for (const query of ['resolved=false', 'resolved=true', `unitId=${world.unitA}`, `unitId=${world.unitB}`, 'reason=DEVICE_NOT_OWNER']) {
      const rows = await list(query);
      const totals = await summary(query);
      expect(totals.count, query).toBe(rows.length);
      expect(totals.oldestAt, query).toBe(rows.length ? rows.map((r) => r.createdAt).sort()[0] : null);
      const perDevice = new Map<string, number>();
      for (const row of rows) if (row.deviceId) perDevice.set(row.deviceId, (perDevice.get(row.deviceId) ?? 0) + 1);
      expect(new Map(totals.byDevice.map((d) => [d.deviceId, d.count])), query).toEqual(perDevice);
    }
    expect((await summary('resolved=false')).count).toBeGreaterThan(0);
    expect((await world.request('GET', `${base}/sync-conflicts/summary?unitId=pune`, { token: sa() })).status).toBe(422);
  });

  it('refuses the filtered log and queue to every role but a Super Admin', async () => {
    const queue = `${base}/sync-conflicts?unitId=${world.unitA}&userId=${world.actors.CONSULTANT.userId}`;
    const summary = `${base}/sync-conflicts/summary?unitId=${world.unitA}`;
    const log = `${base}/audit-logs?action=sync.item_held&unitId=${world.unitA}`;
    for (const role of ['CONSULTANT', 'COORDINATOR', 'ZONE_LEADER'] as const) {
      const token = world.actors[role].accessToken;
      expect((await world.request('GET', queue, { token })).status, role).toBe(403);
      expect((await world.request('GET', summary, { token })).status, role).toBe(403);
      expect((await world.request('GET', log, { token })).status, role).toBe(403);
    }
    expect((await world.request('GET', queue, { token: sa() })).status).toBe(200);
    expect((await world.request('GET', summary, { token: sa() })).status).toBe(200);
    expect((await world.request('GET', log, { token: sa() })).status).toBe(200);
  });
});

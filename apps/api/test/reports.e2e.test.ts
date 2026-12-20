import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  API_BASE_PATH,
  HEADER_IDEMPOTENCY_KEY,
  type Audit,
  type AuditAssignment,
  type AuditScoreSummary,
  type Page,
  type ReportAccessToken,
  type ReportPayload,
  type ReportSnapshot,
} from '@audit5s/contracts';
import { Client } from 'pg';
import { APP_URL, FIXTURE_PASSWORD, loginFromDevice, startWorld, stopWorld, type TestWorld } from './harness';
import { completedWalkBy, makeZone } from './corrective-fixtures';

/**
 * Reports (§8.9, PART 10), through the real endpoints.
 *
 * The properties this suite exists to pin are the ones PART 14's Phase 7 row names and the
 * ones that are expensive to discover late:
 *
 *   * **Regeneration creates v2 and leaves v1 byte-identical** (RS-1). Not "usually" — the
 *     database refuses the alternative, and that refusal is asserted directly.
 *   * **A summary over a Zone subset uses only those Zones.** A Unit-wide figure filtered
 *     after the fact is a different number, and §10.3 says so explicitly.
 *   * **A Consultant gets 403 on `/reports/generate`** (N5) — from the absent permission,
 *     not from a scope.
 *
 * The render itself is not exercised here: `worker-report` is a separate process and the
 * API returns 202. `report-render.e2e.test.ts` covers the renderer against a fixed payload.
 */

let world: TestWorld;
const base = API_BASE_PATH;

const CONSULTANT_DEVICE = '01930000-0000-7000-8000-00000007e001';

let superAdmin: string;
let consultantToken: string;
let coordinator: string;
let leader: string;

beforeAll(async () => {
  world = await startWorld();
  superAdmin = world.actors.SUPER_ADMIN.accessToken;
  coordinator = world.actors.COORDINATOR.accessToken;
  leader = world.actors.ZONE_LEADER.accessToken;
  consultantToken = await loginFromDevice(world, world.actors.CONSULTANT, CONSULTANT_DEVICE);
}, 180_000);

afterAll(async () => {
  await stopWorld(world);
});

/** A completed walk-by Zone with two findings and one good photo — a report's raw material. */
async function completedZone(options: { nonconformities?: number; good?: number } = {}) {
  return completedWalkBy(world, {
    token: consultantToken,
    deviceId: CONSULTANT_DEVICE,
    unitId: world.unitA,
    zoneLeaderUserId: world.actors.ZONE_LEADER.userId,
    nonconformities: options.nonconformities ?? 2,
    good: options.good ?? 1,
  });
}

function generate(token: string, body: unknown, key = randomUUID()) {
  return world.request('POST', `${base}/reports/generate`, {
    token,
    headers: { [HEADER_IDEMPOTENCY_KEY]: key },
    body,
  });
}

describe('POST /reports/generate', () => {
  it('freezes a payload, returns 202 QUEUED, and mints a link per open finding', async () => {
    const { auditZoneId } = await completedZone();

    const response = await generate(superAdmin, { kind: 'INITIAL_ZONE', auditZoneId });
    expect(response.status, JSON.stringify(response.body)).toBe(202);

    const snapshot = response.body as ReportSnapshot;
    expect(snapshot.status).toBe('QUEUED');
    expect(snapshot.version).toBe(1);
    expect(snapshot.kind).toBe('INITIAL_ZONE');
    expect(snapshot.supersedesSnapshotId).toBeNull();
    // Never a PDF on the request path (STACK.md §5): the object arrives with the render.
    expect(snapshot.pdfObjectKey).toBeNull();

    // F6: the Activity log names the Zone and the audit, not only "version 1".
    const log = await world.request('GET', `${base}/audit-logs?action=report.generated&resourceId=${snapshot.id}`, {
      token: superAdmin,
    });
    expect((log.body as { data: Array<{ after: unknown }> }).data[0]?.after).toEqual({
      kind: 'INITIAL_ZONE',
      version: 1,
      auditId: snapshot.auditId,
      zoneLabel: snapshot.subject.zoneLabel,
    });
    expect(snapshot.subject.zoneLabel).toBeTruthy();

    const tokens = await world.request('GET', `${base}/reports/${snapshot.id}/tokens`, {
      token: superAdmin,
    });
    expect(tokens.status).toBe(200);
    // One per nonconformity, none verified yet.
    expect((tokens.body as ReportAccessToken[]).length).toBe(2);
    for (const minted of tokens.body as ReportAccessToken[]) {
      expect(minted.purpose).toBe('CORRECTIVE_ACTION');
      expect(minted.active).toBe(true);
      expect(minted.correctiveActionId).not.toBeNull();
      // The secret is not in the response and cannot be: only its hash is stored.
      expect(JSON.stringify(minted)).not.toContain('tokenHash');
    }
  }, 120_000);

  it('freezes the link into the payload, so the PDF can print a button (R-14)', async () => {
    const { auditZoneId } = await completedZone();
    const snapshot = (await generate(superAdmin, { kind: 'INITIAL_ZONE', auditZoneId }))
      .body as ReportSnapshot;

    const payload = (
      await world.request('GET', `${base}/reports/${snapshot.id}/payload`, { token: superAdmin })
    ).body as ReportPayload;

    const zone = payload.zones[0]!;
    expect(zone.nonconformities.length).toBe(2);
    for (const item of zone.nonconformities) {
      expect(item.correctiveActionUrl).toMatch(/\/ca\/[A-Za-z0-9_-]{40,}$/);
    }
    // And the palette travels with the report, so December's reopen looks like March's.
    expect(payload.bands.length).toBe(4);
    expect(payload.bands[0]!.label).toBe('Outstanding');
    expect(payload.brand.ink).toBe('#601A16');
  }, 120_000);

  it('refuses an audit that is not completed', async () => {
    const auditId = randomUUID();
    await world.request('POST', `${base}/audits`, {
      token: consultantToken,
      headers: { 'x-device-id': CONSULTANT_DEVICE },
      body: {
        id: auditId,
        auditType: 'WALK_BY',
        unitId: world.unitA,
        deviceId: CONSULTANT_DEVICE,
      },
    });
    const zoneId = await makeZone(world, world.unitA, null);
    const auditZoneId = randomUUID();
    await world.request('PUT', `${base}/audits/${auditId}/zones/${auditZoneId}`, {
      token: consultantToken,
      headers: { 'x-device-id': CONSULTANT_DEVICE },
      body: { zoneId, sequenceNo: 1, clientUpdatedAt: new Date().toISOString() },
    });

    const response = await generate(superAdmin, { kind: 'INITIAL_ZONE', auditZoneId });
    expect(response.status).toBe(409);
    expect((response.body as { detail: string }).detail).toMatch(/not completed/i);
  }, 120_000);

  /** N5/C4, and the reason it is a 403: the role holds no cell at all, so scope never runs. */
  it('refuses a Consultant with 403 from the absent permission, not 404 from a scope', async () => {
    const { auditZoneId } = await completedZone();
    const response = await generate(consultantToken, { kind: 'INITIAL_ZONE', auditZoneId });

    expect(response.status).toBe(403);
    expect((response.body as { code: string }).code).toBe('FORBIDDEN');
  }, 120_000);

  it('gives a Consultant the score summary instead — a read model, not a report (N6)', async () => {
    const { auditId } = await completedZone();
    const response = await world.request('GET', `${base}/audits/${auditId}/summary`, {
      token: consultantToken,
    });

    expect(response.status).toBe(200);
    const summary = response.body as AuditScoreSummary;
    // A walk-by is not scored (§2.7): the summary says so rather than reporting zero.
    expect(summary.scored).toBe(false);
    expect(summary.audit.totals.scorePercentage).toBeNull();
  }, 120_000);
});

describe('versioning and regeneration (RS-1)', () => {
  it('creates v2, chains it to v1, and leaves v1 exactly as it was issued', async () => {
    const { auditZoneId } = await completedZone();
    const v1 = (await generate(superAdmin, { kind: 'INITIAL_ZONE', auditZoneId }))
      .body as ReportSnapshot;

    // Pretend the worker finished v1, so there is something to be immutable about.
    await world.owner.query(
      `UPDATE report_snapshot
          SET status = 'READY', pdf_object_key = $2, pdf_checksum_sha256 = $3, page_count = 4
        WHERE id = $1`,
      [v1.id, `report/${world.unitA}/${v1.id}/v1.pdf`, 'a'.repeat(64)],
    );

    const before = await snapshotRow(v1.id);

    const v2 = (
      await world.request('POST', `${base}/reports/${v1.id}/regenerate`, { token: superAdmin })
    ).body as ReportSnapshot;

    expect(v2.version).toBe(2);
    expect(v2.supersedesSnapshotId).toBe(v1.id);
    expect(v2.id).not.toBe(v1.id);
    // "Version 1 is untouched and remains downloadable" (§10.3-B).
    expect(await snapshotRow(v1.id)).toEqual(before);

    const history = (
      await world.request('GET', `${base}/reports?auditZoneId=${auditZoneId}`, {
        token: superAdmin,
      })
    ).body as Page<ReportSnapshot>;
    expect(history.data.map((row) => row.version).sort()).toEqual([1, 2]);
  }, 120_000);

  it('prints a chosen audit date, keeps it on regenerate, and leaves the audit alone (R-96)', async () => {
    const { auditZoneId } = await completedZone();
    const auditDates = async () =>
      (
        await world.owner.query(
          `SELECT a.started_at, a.completed_at, az.completed_at AS zone_completed_at
             FROM audit_zone az JOIN audit a ON a.id = az.audit_id WHERE az.id = $1`,
          [auditZoneId],
        )
      ).rows;
    const before = await auditDates();
    const regenerate = async (id: string, body?: unknown) =>
      (await world.request('POST', `${base}/reports/${id}/regenerate`, { token: superAdmin, body }))
        .body as ReportSnapshot;

    const real = (await generate(superAdmin, { kind: 'INITIAL_ZONE', auditZoneId })).body as ReportSnapshot;
    const dated = await regenerate(real.id, { reportDate: '2026-01-15' });
    // Another date is another document, so it does not join the one still queued.
    expect(dated.id).not.toBe(real.id);
    expect(dated.subject).toEqual({ ...real.subject, reportDate: '2026-01-15' });

    await world.owner.query(`UPDATE report_snapshot SET status = 'FAILED', failed_reason = 'test' WHERE id = ANY($1)`, [
      [real.id, dated.id],
    ]);
    const kept = await regenerate(dated.id);
    expect(kept.subject.reportDate).toBe('2026-01-15');
    const cleared = await regenerate(kept.id, { reportDate: null });
    expect(cleared.subject.reportDate).toBeUndefined();

    const future = await generate(superAdmin, { kind: 'INITIAL_ZONE', auditZoneId, reportDate: '2999-01-01' });
    expect(future.status).toBe(422);
    expect(await auditDates()).toEqual(before);
  }, 120_000);

  it('refuses at the database to rewrite a READY snapshot, whatever the code does', async () => {
    const { auditZoneId } = await completedZone();
    const snapshot = (await generate(superAdmin, { kind: 'INITIAL_ZONE', auditZoneId }))
      .body as ReportSnapshot;

    await world.owner.query(
      `UPDATE report_snapshot SET status = 'READY', pdf_object_key = $2,
              pdf_checksum_sha256 = $3 WHERE id = $1`,
      [snapshot.id, 'report/x/y/v1.pdf', 'b'.repeat(64)],
    );

    // RS-1 is a trigger, not a convention the worker happens to follow.
    await expect(
      world.owner.query(`UPDATE report_snapshot SET payload = '{}'::jsonb WHERE id = $1`, [
        snapshot.id,
      ]),
    ).rejects.toThrow(/READY and immutable|RS-1/);

    await expect(
      world.owner.query(`DELETE FROM report_snapshot WHERE id = $1`, [snapshot.id]),
    ).rejects.toThrow();
  }, 120_000);

  it('refuses to rewrite a queued snapshot’s payload, at any status', async () => {
    const { auditZoneId } = await completedZone();
    const snapshot = (await generate(superAdmin, { kind: 'INITIAL_ZONE', auditZoneId }))
      .body as ReportSnapshot;

    await expect(
      world.owner.query(`UPDATE report_snapshot SET version = 99 WHERE id = $1`, [snapshot.id]),
    ).rejects.toThrow(/never change|RS-1/);

    // The worker's own write-back is still permitted: QUEUED → RENDERING → READY.
    await world.owner.query(`UPDATE report_snapshot SET status = 'RENDERING' WHERE id = $1`, [
      snapshot.id,
    ]);
  }, 120_000);
});

describe('MULTI_ZONE_SUMMARY aggregates over the selection only (§10.3-C)', () => {
  it('includes exactly the Zones asked for, not every Zone of the Unit', async () => {
    const first = await completedZone({ nonconformities: 1, good: 1 });
    const second = await completedZone({ nonconformities: 1, good: 1 });
    const excluded = await completedZone({ nonconformities: 1, good: 1 });

    const response = await generate(superAdmin, {
      kind: 'MULTI_ZONE_SUMMARY',
      unitId: world.unitA,
      selectedZoneIds: [first.zoneId, second.zoneId],
    });
    expect(response.status).toBe(202);
    const snapshot = response.body as ReportSnapshot;
    expect(snapshot.selectedZoneIds).toEqual([first.zoneId, second.zoneId]);

    const payload = (
      await world.request('GET', `${base}/reports/${snapshot.id}/payload`, { token: superAdmin })
    ).body as ReportPayload;

    expect(payload.zones.length).toBe(2);
    const includedIds = payload.zones.map((zone) => zone.auditZoneId);
    expect(includedIds).toContain(first.auditZoneId);
    expect(includedIds).toContain(second.auditZoneId);
    // The whole point: a Unit-wide figure filtered afterwards is not this number.
    expect(includedIds).not.toContain(excluded.auditZoneId);
    expect(payload.audit).toBeNull();
  }, 180_000);

  /*
   * The Super Admin's month: several audits of one Unit, and a summary of *some* Zones of
   * *some* of them — Zones 1 and 2 from audit 1, Zone 3 from audit 2 — chosen one audited
   * Zone at a time rather than "the latest of every Zone".
   */
  it('summarises exactly the audited Zones chosen, across audits, and regenerates the same', async () => {
    const fromFirst = await completedZone({ nonconformities: 1, good: 1 });
    const fromSecond = await completedZone({ nonconformities: 1, good: 1 });
    const leftOut = await completedZone({ nonconformities: 1, good: 1 });
    expect(new Set([fromFirst.auditId, fromSecond.auditId, leftOut.auditId]).size).toBe(3);

    const response = await generate(superAdmin, {
      kind: 'MULTI_ZONE_SUMMARY',
      unitId: world.unitA,
      selectedAuditZoneIds: [fromFirst.auditZoneId, fromSecond.auditZoneId],
    });
    expect(response.status, JSON.stringify(response.body)).toBe(202);
    const snapshot = response.body as ReportSnapshot;
    expect(snapshot.selectedAuditZoneIds).toEqual([fromFirst.auditZoneId, fromSecond.auditZoneId]);
    expect(snapshot.selectedZoneIds).toBeNull();

    const payload = (
      await world.request('GET', `${base}/reports/${snapshot.id}/payload`, { token: superAdmin })
    ).body as ReportPayload;
    expect(payload.zones.map((zone) => zone.auditZoneId).sort()).toEqual(
      [fromFirst.auditZoneId, fromSecond.auditZoneId].sort(),
    );

    // A regeneration is the same selection, not whatever is latest by then.
    const again = await world.request('POST', `${base}/reports/${snapshot.id}/regenerate`, {
      token: superAdmin,
      headers: { [HEADER_IDEMPOTENCY_KEY]: randomUUID() },
    });
    expect(again.status, JSON.stringify(again.body)).toBe(202);
    expect((again.body as ReportSnapshot).selectedAuditZoneIds).toEqual(
      snapshot.selectedAuditZoneIds,
    );
    expect(leftOut.auditZoneId).not.toBe(fromFirst.auditZoneId);
  }, 180_000);

  it('refuses a chosen audited Zone that is not a finished Zone of this Unit', async () => {
    const finished = await completedZone({ nonconformities: 1 });
    const response = await generate(superAdmin, {
      kind: 'MULTI_ZONE_SUMMARY',
      unitId: world.unitA,
      selectedAuditZoneIds: [finished.auditZoneId, randomUUID()],
    });

    expect(response.status).toBe(422);
    expect(JSON.stringify(response.body)).toMatch(/1 of the chosen Zones is not/);
  }, 120_000);

  it('refuses a selection with no completed audit rather than issuing an empty report', async () => {
    const emptyZone = await makeZone(world, world.unitA, null);
    const response = await generate(superAdmin, {
      kind: 'MULTI_ZONE_SUMMARY',
      unitId: world.unitA,
      selectedZoneIds: [emptyZone],
    });

    expect(response.status).toBe(422);
    expect(JSON.stringify(response.body)).toMatch(/No completed audit/i);
  }, 120_000);
});

/**
 * Two Consultants, one Unit, one day — the product owner's case: "the zones audited by
 * consultant A and consultant B should be displayed together... it should be one audit".
 *
 * The Summary Report is already the answer, and this pins it. `MULTI_ZONE_SUMMARY` is
 * scoped to a **Unit and a Zone selection**, never to an audit: `resolveLatestAuditZones`
 * takes the latest completed `audit_zone` per Zone in the Unit without looking at which
 * audit or which auditor it belongs to. So the two Consultants' work arrives in one
 * document, under one Unit heading, with one set of totals.
 *
 * R-29 keeps them off each other's Zones while they work; this is the other half — what
 * happens when the work is read back.
 */
describe('a Unit audited by two Consultants reads back as one summary', () => {
  /** A second Consultant, with their own phone, in the same Unit. */
  async function secondConsultant(): Promise<{ token: string; userId: string; name: string }> {
    const argon2 = await import('argon2');
    const { ARGON2_OPTIONS } = await import('../src/modules/auth/password.service');
    const name = 'Bhavna Consult';
    const loginId = 'BH7007';
    const { rows } = await world.owner.query(
      `INSERT INTO "user" (login_id, full_name, phone_e164, role, password_hash,
                           must_reset_password, status)
       VALUES ($1, $2, '+919000007007', 'CONSULTANT', $3, false, 'ACTIVE') RETURNING id`,
      [loginId, name, await argon2.hash(FIXTURE_PASSWORD, ARGON2_OPTIONS)],
    );
    const userId = rows[0].id as string;
    await world.owner.query(
      `INSERT INTO unit_membership (user_id, unit_id, role, assigned_by_user_id)
       VALUES ($1, $2, 'CONSULTANT', $1)`,
      [userId, world.unitA],
    );
    const token = await loginFromDevice(
      world,
      { role: 'CONSULTANT', userId, loginId, accessToken: '', refreshToken: '', unitId: world.unitA },
      '01930000-0000-7000-8000-00000007e002',
    );
    return { token, userId, name };
  }

  it('puts both auditors’ Zones in one document, under both their names', async () => {
    const other = await secondConsultant();

    // Consultant A takes one Zone; Consultant B takes another, in the same Unit.
    const byA = await completedZone({ nonconformities: 1, good: 1 });
    const byB = await completedWalkBy(world, {
      token: other.token,
      deviceId: '01930000-0000-7000-8000-00000007e002',
      unitId: world.unitA,
      zoneLeaderUserId: world.actors.ZONE_LEADER.userId,
      nonconformities: 1,
      good: 1,
    });

    // Two separate audits on the record — which is what they are.
    expect(byA.auditId).not.toBe(byB.auditId);

    const response = await generate(superAdmin, {
      kind: 'MULTI_ZONE_SUMMARY',
      unitId: world.unitA,
      selectedZoneIds: [byA.zoneId, byB.zoneId],
    });
    expect(response.status, JSON.stringify(response.body)).toBe(202);
    const snapshot = response.body as ReportSnapshot;

    const payload = (
      await world.request('GET', `${base}/reports/${snapshot.id}/payload`, { token: superAdmin })
    ).body as ReportPayload;

    // One document, both Zones.
    expect(payload.zones.map((zone) => zone.auditZoneId).sort()).toEqual(
      [byA.auditZoneId, byB.auditZoneId].sort(),
    );
    expect(new Set(payload.zones.map((zone) => zone.auditId)).size).toBe(2);

    // Both Consultants named — this is the "two different IDs of the respective
    // consultants" the product owner asked for, and the Summary Report prints it as
    // "Auditor name: A, B".
    expect(payload.auditorNames).toContain('Cara Consult');
    expect(payload.auditorNames).toContain(other.name);

    // No single-audit block: the document does not pick one of them and drop the other.
    expect(payload.audit).toBeNull();

    // One Unit heading and one set of totals over the whole selection.
    expect(payload.unit.id).toBe(world.unitA);
    expect(payload.totals).toBeDefined();
  }, 240_000);
});

describe('reading and downloading', () => {
  it('lets a Zone Leader read their own Unit’s report', async () => {
    const { auditZoneId } = await completedZone();
    const snapshot = (await generate(superAdmin, { kind: 'INITIAL_ZONE', auditZoneId }))
      .body as ReportSnapshot;

    const response = await world.request('GET', `${base}/reports/${snapshot.id}`, { token: leader });
    expect(response.status).toBe(200);
  }, 120_000);

  it('refuses a Coordinator every report, their own Unit’s included (R-39)', async () => {
    const { auditZoneId } = await completedZone();
    const snapshot = (await generate(superAdmin, { kind: 'INITIAL_ZONE', auditZoneId }))
      .body as ReportSnapshot;

    for (const path of [
      `${base}/reports`,
      `${base}/reports/${snapshot.id}`,
      `${base}/reports/${snapshot.id}/payload`,
      `${base}/reports/${snapshot.id}/download-url`,
    ]) {
      const response = await world.request('GET', path, { token: coordinator });
      expect(response.status, path).toBe(403);
    }

    // Behind the guard, the database agrees (0039): the row is invisible to the role, and
    // still visible to the Unit's Zone Leader through the same policy.
    const visibleTo = async (actor: 'COORDINATOR' | 'ZONE_LEADER') => {
      const app = new Client({ connectionString: APP_URL });
      await app.connect();
      try {
        await app.query('BEGIN');
        await app.query(`SELECT set_config('app.actor_id', $1, true)`, [world.actors[actor].userId]);
        await app.query(`SELECT set_config('app.actor_role', $1, true)`, [actor]);
        const result = await app.query(`SELECT 1 FROM report_snapshot WHERE id = $1`, [snapshot.id]);
        await app.query('ROLLBACK');
        return result.rowCount;
      } finally {
        await app.end();
      }
    };
    expect(await visibleTo('COORDINATOR')).toBe(0);
    expect(await visibleTo('ZONE_LEADER')).toBe(1);
  }, 120_000);

  it('hides another Unit’s report behind a 404, never a 403 (AZ-3)', async () => {
    const { auditZoneId } = await completedZone();
    const snapshot = (await generate(superAdmin, { kind: 'INITIAL_ZONE', auditZoneId }))
      .body as ReportSnapshot;

    // Move it to Unit B; the Zone Leader of Unit A must not learn that it exists.
    await world.owner.query(`UPDATE report_snapshot SET unit_id = $2 WHERE id = $1`, [
      snapshot.id,
      world.unitB,
    ]);

    const response = await world.request('GET', `${base}/reports/${snapshot.id}`, {
      token: leader,
    });
    expect(response.status).toBe(404);
  }, 120_000);

  it('refuses a download while the report is still rendering, and says why', async () => {
    const { auditZoneId } = await completedZone();
    const snapshot = (await generate(superAdmin, { kind: 'INITIAL_ZONE', auditZoneId }))
      .body as ReportSnapshot;

    const response = await world.request('GET', `${base}/reports/${snapshot.id}/download-url`, {
      token: superAdmin,
    });
    expect(response.status).toBe(409);
    expect((response.body as { detail: string }).detail).toMatch(/still rendering/i);
  }, 120_000);

  it('mints a short-TTL presigned GET once the report is READY (§12.6)', async () => {
    const { auditZoneId } = await completedZone();
    const snapshot = (await generate(superAdmin, { kind: 'INITIAL_ZONE', auditZoneId }))
      .body as ReportSnapshot;

    await world.owner.query(
      `UPDATE report_snapshot SET status = 'READY', pdf_object_key = $2,
              pdf_checksum_sha256 = $3 WHERE id = $1`,
      [snapshot.id, `report/${world.unitA}/${snapshot.id}/v1.pdf`, 'c'.repeat(64)],
    );

    const response = await world.request('GET', `${base}/reports/${snapshot.id}/download-url`, {
      token: superAdmin,
    });
    expect(response.status).toBe(200);
    const download = response.body as { url: string; expiresIn: number; checksumSha256: string };
    expect(download.url).toContain('http');
    expect(download.expiresIn).toBeLessThanOrEqual(300);
    expect(download.checksumSha256).toBe('c'.repeat(64));
    // Saved under what it is, not under the storage key's `v1.pdf`.
    expect((response.body as { fileName: string }).fileName).toMatch(/ - Initial - .+ - v1\.pdf$/);
  }, 120_000);
});

describe('POST /reports/preview', () => {
  it('returns HTML without writing a snapshot or minting a link', async () => {
    const { auditZoneId } = await completedZone();
    const before = await countSnapshots();
    const beforeTokens = await countTokens();

    const response = await world.request('POST', `${base}/reports/preview`, {
      token: superAdmin,
      headers: { [HEADER_IDEMPOTENCY_KEY]: randomUUID() },
      body: { kind: 'INITIAL_ZONE', auditZoneId },
    });

    expect(response.status).toBe(200);
    expect(String(response.body)).toContain('LEAN 5S — ZONE REPORT');
    expect(await countSnapshots()).toBe(before);
    // A preview that issued live links would be a way to issue links without a report.
    expect(await countTokens()).toBe(beforeTokens);
  }, 120_000);
});

async function snapshotRow(id: string) {
  const { rows } = await world.owner.query(
    `SELECT payload, version, kind, pdf_object_key, pdf_checksum_sha256, page_count, generated_at
       FROM report_snapshot WHERE id = $1`,
    [id],
  );
  return rows[0];
}

async function countSnapshots(): Promise<number> {
  const { rows } = await world.owner.query(`SELECT count(*)::int AS n FROM report_snapshot`);
  return rows[0].n as number;
}

async function countTokens(): Promise<number> {
  const { rows } = await world.owner.query(`SELECT count(*)::int AS n FROM report_access_token`);
  return rows[0].n as number;
}

/**
 * One audit of a Unit, assigned to several Consultants at once (0029). Each gets their own
 * assignment and conducts their own audit on their own phone; the assignments share a
 * group, and the combined summary is built from that group's Zones — not from whatever was
 * audited in the Unit before or since.
 */
describe('a team audit: several Consultants on one assignment', () => {
  const OTHER_DEVICE = '01930000-0000-7000-8000-00000007e003';

  async function anotherConsultant(): Promise<{ token: string; userId: string; name: string }> {
    const argon2 = await import('argon2');
    const { ARGON2_OPTIONS } = await import('../src/modules/auth/password.service');
    const name = 'Dev Teammate';
    const loginId = 'DV7008';
    const { rows } = await world.owner.query(
      `INSERT INTO "user" (login_id, full_name, phone_e164, role, password_hash,
                           must_reset_password, status)
       VALUES ($1, $2, '+919000007008', 'CONSULTANT', $3, false, 'ACTIVE') RETURNING id`,
      [loginId, name, await argon2.hash(FIXTURE_PASSWORD, ARGON2_OPTIONS)],
    );
    const userId = rows[0].id as string;
    const token = await loginFromDevice(
      world,
      { role: 'CONSULTANT', userId, loginId, accessToken: '', refreshToken: '', unitId: world.unitA },
      OTHER_DEVICE,
    );
    return { token, userId, name };
  }

  function assign(body: unknown) {
    return world.request('POST', `${base}/audit-assignments`, {
      token: superAdmin,
      headers: { [HEADER_IDEMPOTENCY_KEY]: randomUUID() },
      body,
    });
  }

  it('refuses the whole team when one member cannot audit, and creates nobody', async () => {
    const before = await world.owner.query('SELECT count(*)::int AS n FROM audit_assignment');
    const response = await assign({
      unitId: world.unitA,
      auditorUserId: world.actors.CONSULTANT.userId,
      auditType: 'WALK_BY',
      // A Coordinator does not conduct audits.
      coAuditorUserIds: [world.actors.COORDINATOR.userId],
    });
    expect(response.status).toBe(422);
    const after = await world.owner.query('SELECT count(*)::int AS n FROM audit_assignment');
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });

  it('assigns each auditor, groups them, and summarises exactly the team’s Zones', async () => {
    const other = await anotherConsultant();

    const created = await assign({
      unitId: world.unitA,
      auditorUserId: world.actors.CONSULTANT.userId,
      auditType: 'WALK_BY',
      coAuditorUserIds: [other.userId],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const lead = created.body as AuditAssignment;
    expect(lead.auditorUserId).toBe(world.actors.CONSULTANT.userId);
    expect(lead.groupId).not.toBeNull();

    const team = (
      await world.request('GET', `${base}/audit-assignments?groupId=${lead.groupId}`, { token: superAdmin })
    ).body as Page<AuditAssignment>;
    expect(team.data.map((row) => row.auditorUserId).sort()).toEqual(
      [world.actors.CONSULTANT.userId, other.userId].sort(),
    );
    const mine = team.data.find((row) => row.auditorUserId === other.userId)!;

    // A Zone of the Unit audited earlier, outside the team: the summary must not take it.
    const outside = await completedZone({ nonconformities: 0, good: 1 });

    const byLead = await completedWalkBy(world, {
      token: consultantToken,
      deviceId: CONSULTANT_DEVICE,
      unitId: world.unitA,
      zoneLeaderUserId: world.actors.ZONE_LEADER.userId,
      nonconformities: 1,
      good: 1,
      assignmentId: lead.id,
    });
    const byOther = await completedWalkBy(world, {
      token: other.token,
      deviceId: OTHER_DEVICE,
      unitId: world.unitA,
      zoneLeaderUserId: world.actors.ZONE_LEADER.userId,
      nonconformities: 1,
      good: 1,
      assignmentId: mine.id,
    });

    // The board carries the group on each share, so the web can show them together.
    const board = (await world.request('GET', `${base}/audits?limit=200`, { token: superAdmin }))
      .body as Page<Audit>;
    for (const id of [byLead.auditId, byOther.auditId]) {
      expect(board.data.find((audit) => audit.id === id)?.assignmentGroupId).toBe(lead.groupId);
    }
    expect(board.data.find((audit) => audit.id === outside.auditId)?.assignmentGroupId).toBeNull();

    const response = await generate(superAdmin, {
      kind: 'MULTI_ZONE_SUMMARY',
      unitId: world.unitA,
      selectedZoneIds: [outside.zoneId, byLead.zoneId, byOther.zoneId],
      assignmentGroupId: lead.groupId,
    });
    expect(response.status, JSON.stringify(response.body)).toBe(202);
    const snapshot = response.body as ReportSnapshot;
    expect(snapshot.assignmentGroupId).toBe(lead.groupId);

    const zonesOf = async (snapshotId: string) =>
      (
        (await world.request('GET', `${base}/reports/${snapshotId}/payload`, { token: superAdmin }))
          .body as ReportPayload
      ).zones.map((zone) => zone.auditZoneId).sort();

    const expected = [byLead.auditZoneId, byOther.auditZoneId].sort();
    expect(await zonesOf(snapshot.id)).toEqual(expected);

    // A regeneration is the same combined audit, not the Unit's latest Zones.
    const again = await world.request('POST', `${base}/reports/${snapshot.id}/regenerate`, {
      token: superAdmin,
      headers: { [HEADER_IDEMPOTENCY_KEY]: randomUUID() },
    });
    expect(again.status, JSON.stringify(again.body)).toBe(202);
    expect((again.body as ReportSnapshot).assignmentGroupId).toBe(lead.groupId);
    expect(await zonesOf((again.body as ReportSnapshot).id)).toEqual(expected);
  }, 180_000);
});

describe('a second press, cancel, and remove (0035)', () => {
  function post(path: string, token = superAdmin) {
    return world.request('POST', `${base}/reports/${path}`, {
      token,
      headers: { [HEADER_IDEMPOTENCY_KEY]: randomUUID() },
    });
  }

  async function listed(auditZoneId: string): Promise<string[]> {
    const page = (
      await world.request('GET', `${base}/reports?auditZoneId=${auditZoneId}`, { token: superAdmin })
    ).body as Page<ReportSnapshot>;
    return page.data.map((row) => row.id);
  }

  async function markReady(snapshotId: string) {
    await world.owner.query(
      `UPDATE report_snapshot SET status = 'READY', pdf_object_key = $2,
              pdf_checksum_sha256 = $3, page_count = 2 WHERE id = $1`,
      [snapshotId, `report/${world.unitA}/${snapshotId}/v1.pdf`, 'c'.repeat(64)],
    );
  }

  it('joins a second Generate of the same report to the one still queued', async () => {
    const { auditZoneId } = await completedZone();
    const first = (await generate(superAdmin, { kind: 'INITIAL_ZONE', auditZoneId }))
      .body as ReportSnapshot;
    const second = await generate(superAdmin, { kind: 'INITIAL_ZONE', auditZoneId });

    expect(second.status, JSON.stringify(second.body)).toBe(202);
    expect((second.body as ReportSnapshot).id).toBe(first.id);
    expect(await listed(auditZoneId)).toEqual([first.id]);
  }, 120_000);

  it('joins a summary of the same Zones ticked in a different order, not a different one', async () => {
    const a = await completedZone({ nonconformities: 1 });
    const b = await completedZone({ nonconformities: 1 });
    const summary = (ids: string[]) =>
      generate(superAdmin, { kind: 'MULTI_ZONE_SUMMARY', unitId: world.unitA, selectedAuditZoneIds: ids });

    const first = (await summary([a.auditZoneId, b.auditZoneId])).body as ReportSnapshot;
    const reordered = (await summary([b.auditZoneId, a.auditZoneId])).body as ReportSnapshot;
    const narrower = (await summary([a.auditZoneId])).body as ReportSnapshot;

    expect(reordered.id).toBe(first.id);
    expect(narrower.id).not.toBe(first.id);
  }, 180_000);

  it('cancels a queued report, hides it, and lets the next Generate queue afresh', async () => {
    const { auditZoneId } = await completedZone();
    const queued = (await generate(superAdmin, { kind: 'INITIAL_ZONE', auditZoneId }))
      .body as ReportSnapshot;

    const cancelled = await post(`${queued.id}/cancel`);
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect((cancelled.body as ReportSnapshot).status).toBe('CANCELLED');
    expect((cancelled.body as ReportSnapshot).withdrawnAt).not.toBeNull();
    // A second press finds what it asked for.
    expect((await post(`${queued.id}/cancel`)).status).toBe(200);

    expect(await listed(auditZoneId)).toEqual([]);
    expect((await world.request('GET', `${base}/reports/${queued.id}/download-url`, { token: superAdmin })).status).toBe(409);

    const next = (await generate(superAdmin, { kind: 'INITIAL_ZONE', auditZoneId })).body as ReportSnapshot;
    expect(next.id).not.toBe(queued.id);
    expect(next.status).toBe('QUEUED');

    // Final at the database: a cancelled report never renders.
    await expect(
      world.owner.query(`UPDATE report_snapshot SET status = 'RENDERING' WHERE id = $1`, [queued.id]),
    ).rejects.toThrow(/final/);
  }, 120_000);

  it('refuses to cancel a rendered report, and to remove a queued one', async () => {
    const { auditZoneId } = await completedZone();
    const snapshot = (await generate(superAdmin, { kind: 'INITIAL_ZONE', auditZoneId }))
      .body as ReportSnapshot;

    expect((await post(`${snapshot.id}/remove`)).status).toBe(409);
    await markReady(snapshot.id);
    expect((await post(`${snapshot.id}/cancel`)).status).toBe(409);
  }, 120_000);

  it('removes a READY report: hidden, no object, the record and checksum kept', async () => {
    const { auditZoneId } = await completedZone();
    const snapshot = (await generate(superAdmin, { kind: 'INITIAL_ZONE', auditZoneId }))
      .body as ReportSnapshot;
    await markReady(snapshot.id);

    const removed = await post(`${snapshot.id}/remove`);
    expect(removed.status, JSON.stringify(removed.body)).toBe(200);
    const body = removed.body as ReportSnapshot;
    expect(body.status).toBe('REMOVED');
    expect(body.pdfObjectKey).toBeNull();
    expect(body.pdfChecksumSha256).toBe('c'.repeat(64));

    expect(await listed(auditZoneId)).toEqual([]);
    expect((await world.request('GET', `${base}/reports/${snapshot.id}/download-url`, { token: superAdmin })).status).toBe(409);

    const logged = await world.owner.query(
      `SELECT action FROM audit_log WHERE resource_id = $1 AND action = 'report.removed'`,
      [snapshot.id],
    );
    expect(logged.rowCount).toBe(1);

    // Still never a DELETE, and REMOVED is final.
    await expect(
      world.owner.query(`DELETE FROM report_snapshot WHERE id = $1`, [snapshot.id]),
    ).rejects.toThrow();
    await expect(
      world.owner.query(`UPDATE report_snapshot SET status = 'READY' WHERE id = $1`, [snapshot.id]),
    ).rejects.toThrow(/final/);
  }, 120_000);

  it('allows READY → REMOVED only with nothing else changed (RS-1 carve-out)', async () => {
    const { auditZoneId } = await completedZone();
    const snapshot = (await generate(superAdmin, { kind: 'INITIAL_ZONE', auditZoneId }))
      .body as ReportSnapshot;
    await markReady(snapshot.id);

    await expect(
      world.owner.query(
        `UPDATE report_snapshot SET status = 'REMOVED', pdf_object_key = NULL, withdrawn_at = now(),
                withdrawn_by_user_id = $2, pdf_checksum_sha256 = $3 WHERE id = $1`,
        [snapshot.id, world.actors.SUPER_ADMIN.userId, 'd'.repeat(64)],
      ),
    ).rejects.toThrow(/READY and immutable/);
    await expect(
      world.owner.query(`UPDATE report_snapshot SET status = 'FAILED', failed_reason = 'x' WHERE id = $1`, [
        snapshot.id,
      ]),
    ).rejects.toThrow(/READY and immutable/);
  }, 120_000);

  it('keeps cancel and remove to the Super Admin', async () => {
    const { auditZoneId } = await completedZone();
    const snapshot = (await generate(superAdmin, { kind: 'INITIAL_ZONE', auditZoneId }))
      .body as ReportSnapshot;
    expect((await post(`${snapshot.id}/cancel`, coordinator)).status).toBe(403);
    expect((await post(`${snapshot.id}/remove`, leader)).status).toBe(403);
  }, 120_000);
});

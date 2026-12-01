import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { v7 as uuidv7 } from 'uuid';
import type { KaizenDashboard, KaizenDetail, KaizenExport, Page, Kaizen, SyncBatchResponse } from '@audit5s/contracts';
import { ObjectStorage } from '../src/infrastructure/storage/object-storage';
import { KaizenExportWorker } from '../src/modules/kaizens/kaizen-export.worker';
import { KaizenPhotoWorker } from '../src/modules/kaizens/kaizen-photo.worker';
import { NotificationWorker } from '../src/modules/notifications/notification.worker';
import { drainNotifications, forgetQueuedNotifications } from './corrective-fixtures';
import {
  TINY_JPEG,
  loginFromDevice,
  makeActor,
  sha256Hex,
  startWorld,
  stopWorld,
  type TestActor,
  type TestWorld,
} from './harness';

/**
 * Kaizen (R-48, plans/kaizen-module.md §4.2, §4.5): the authorization block for every role,
 * cross-Unit and cross-author IDOR, idempotency on every write, and the review transaction.
 */

const base = '/api/v1/kaizens';
let world: TestWorld;
/** A second Zone Leader of Unit A: same Unit, not the author. */
let otherLeader: TestActor;

const COMPLETE_SHEET = {
  machine: 'Press 4',
  lineArea: 'Line B',
  implementedOn: '2026-10-01',
  teamMembers: 'Asha, Ravi',
  theme: 'Cut changeover time',
  problem5w1h: 'Die change takes 40 minutes',
  countermeasure: 'Quick-release clamps',
  horizontalDeployment: true,
  benefits: 'Twenty minutes a shift',
  rootCause4m: 'Method',
  ideaBy: 'Asha',
  implementedBy: 'Ravi',
  annualSaving: 108000,
  wastes: ['WAITING_TIME', 'MOTION'],
  parameters: ['PRODUCTIVITY'],
};

beforeAll(async () => {
  world = await startWorld();
  otherLeader = await makeActor(world.owner, world.request, 'ZONE_LEADER', 'Omi Other', '+919000000106', world.unitA);
});

afterAll(async () => {
  await stopWorld(world);
});

const as = (actor: TestActor) => actor.accessToken;

async function create(actor: TestActor, body: Record<string, unknown> = {}, zoneId = world.zoneA) {
  const id = (body.id as string | undefined) ?? uuidv7();
  return world.request('POST', base, { token: as(actor), body: { id, zoneId, ...body } });
}

async function draft(actor: TestActor, zoneId = world.zoneA, sheet: Record<string, unknown> = COMPLETE_SHEET) {
  const response = await create(actor, sheet, zoneId);
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body as KaizenDetail;
}

async function submit(actor: TestActor, kaizenId: string, submissionId = randomUUID()) {
  return world.request('POST', `${base}/${kaizenId}/submit`, { token: as(actor), body: { submissionId } });
}

async function review(actor: TestActor, kaizenId: string, body: Record<string, unknown>, key = randomUUID()) {
  return world.request('POST', `${base}/${kaizenId}/review`, {
    token: as(actor),
    headers: { 'idempotency-key': key },
    body,
  });
}

async function submitted(actor: TestActor, zoneId = world.zoneA) {
  const kaizen = await draft(actor, zoneId);
  expect((await submit(actor, kaizen.id)).status).toBe(200);
  return kaizen;
}

async function reviewCount(kaizenId: string): Promise<number> {
  const { rows } = await world.owner.query('SELECT count(*)::int AS n FROM kaizen_review WHERE kaizen_id = $1', [kaizenId]);
  return rows[0].n as number;
}

describe('a DRAFT and its number', () => {
  it('is numbered by the database, KZ-{zone}-{count per Unit}, and a replay keeps it', async () => {
    const id = uuidv7();
    const first = await create(world.actors.ZONE_LEADER, { id, machine: 'Lathe' });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const kaizen = first.body as KaizenDetail;
    expect(kaizen.kaizenNo).toMatch(/^KZ-Z01-\d{3}$/);
    expect(kaizen.status).toBe('DRAFT');
    expect(kaizen.authorName).toBe('Zoe Leader');

    const replay = await create(world.actors.ZONE_LEADER, { id, machine: 'Lathe 2' });
    expect(replay.status).toBe(201);
    expect((replay.body as KaizenDetail).kaizenNo).toBe(kaizen.kaizenNo);
    expect((replay.body as KaizenDetail).machine).toBe('Lathe 2');

    const next = await draft(world.actors.ZONE_LEADER);
    expect(Number(next.kaizenNo.slice(-3))).toBe(Number(kaizen.kaizenNo.slice(-3)) + 1);
  });

  it('takes copies of a new draft that arrive together as replays, not conflicts', async () => {
    const id = uuidv7();
    const copies = await Promise.all(
      [1, 2, 3, 4].map((n) => create(world.actors.ZONE_LEADER, { id, machine: `Lathe ${n}` })),
    );
    expect(copies.map((copy) => copy.status)).toEqual([201, 201, 201, 201]);
    expect(new Set(copies.map((copy) => (copy.body as KaizenDetail).kaizenNo)).size).toBe(1);
  });

  it('refuses an id that is somebody else’s, without saying whose', async () => {
    const mine = await draft(world.actors.ZONE_LEADER);
    const theirs = await create(otherLeader, { id: mine.id });
    expect(theirs.status).toBe(409);
    const outside = await create(world.outOfScopeActor, { id: mine.id }, world.zoneB);
    expect(outside.status).toBe(409);
  });

  it('follows a new Zone while editable, renumbered, and never into another Unit (R-88)', async () => {
    const kaizen = await draft(world.actors.ZONE_LEADER);
    const { rows } = await world.owner.query(
      `INSERT INTO zone (unit_id, code, name) VALUES ($1, 'Z-09', 'Paint') RETURNING id`,
      [world.unitA],
    );
    const moved = await create(world.actors.ZONE_LEADER, { id: kaizen.id }, rows[0].id as string);
    expect(moved.status).toBe(201);
    const seq = kaizen.kaizenNo.split('-').at(-1);
    expect((moved.body as KaizenDetail).kaizenNo).toBe(`KZ-Z09-${seq}`);
    expect((await create(world.actors.ZONE_LEADER, { id: kaizen.id }, world.zoneB)).status).toBe(404);
  });

  it('may be filed by department alone, and a submit needs a Zone or a department (R-88)', async () => {
    const unitId = world.unitA;
    const id = uuidv7();
    const made = await world.request('POST', base, {
      token: as(world.actors.ZONE_LEADER),
      body: { id, unitId, zoneId: null, ...COMPLETE_SHEET },
    });
    expect(made.status).toBe(201);
    expect((made.body as KaizenDetail).zoneCode).toBeNull();
    expect((made.body as KaizenDetail).kaizenNo).toMatch(/^KZ-\d{3,}$/);

    const refused = await world.request('POST', `${base}/${id}/submit`, {
      token: as(world.actors.ZONE_LEADER),
      body: { submissionId: uuidv7() },
    });
    expect(refused.status).toBe(422);

    await world.request('POST', base, {
      token: as(world.actors.ZONE_LEADER),
      body: { id, unitId, zoneId: null, ...COMPLETE_SHEET, department: 'Maintenance' },
    });
    const done = await world.request('POST', `${base}/${id}/submit`, {
      token: as(world.actors.ZONE_LEADER),
      body: { submissionId: uuidv7() },
    });
    expect(done.status).toBe(200);
    expect((done.body as KaizenDetail).departmentLabel).toBe('Maintenance');
  });

  it('refuses a Zone-less Kaizen with no Unit, or in a Unit out of scope', async () => {
    const send = (body: Record<string, unknown>) =>
      world.request('POST', base, { token: as(world.actors.ZONE_LEADER), body: { id: uuidv7(), ...body } });
    expect((await send({ department: 'Stores' })).status).toBe(422);
    expect((await send({ department: 'Stores', unitId: world.unitB })).status).toBe(404);
  });

  it("approves a Coordinator's own Kaizen on submit: no one reviews it (R-88)", async () => {
    const kaizen = await draft(world.actors.COORDINATOR);
    const done = await world.request('POST', `${base}/${kaizen.id}/submit`, {
      token: as(world.actors.COORDINATOR),
      body: { submissionId: uuidv7() },
    });
    expect(done.status).toBe(200);
    const body = done.body as KaizenDetail;
    expect(body.status).toBe('APPROVED');
    expect(body.approvedAt).not.toBeNull();
    expect(body.reviews.map((review) => review.decision)).toEqual(['APPROVED']);
  });
});

describe('authorization: who reaches what (PART 6, owner 2026-10-07)', () => {
  let inA: KaizenDetail;
  let inB: KaizenDetail;

  beforeAll(async () => {
    inA = await submitted(world.actors.ZONE_LEADER);
    inB = await submitted(world.outOfScopeActor, world.zoneB);
  });

  it.each([
    ['SUPER_ADMIN', 200, 200],
    ['CONSULTANT', 200, 404],
    ['COORDINATOR', 200, 404],
    ['ZONE_LEADER', 200, 404],
  ] as const)('%s reads one Kaizen: own Unit %i, other Unit %i', async (role, inScope, outOfScope) => {
    const token = as(world.actors[role]);
    expect((await world.request('GET', `${base}/${inA.id}`, { token })).status).toBe(inScope);
    expect((await world.request('GET', `${base}/${inB.id}`, { token })).status).toBe(outOfScope);
  });

  it('a Zone Leader sees only their own Kaizens, not a colleague’s in the same Unit', async () => {
    expect((await world.request('GET', `${base}/${inA.id}`, { token: as(otherLeader) })).status).toBe(404);
    const list = await world.request('GET', base, { token: as(otherLeader) });
    expect((list.body as Page<Kaizen>).data.map((k) => k.id)).not.toContain(inA.id);

    const theirs = await world.request('GET', base, { token: as(world.actors.ZONE_LEADER) });
    const ids = (theirs.body as Page<Kaizen>).data.map((k) => k.id);
    expect(ids).toContain(inA.id);
    expect((theirs.body as Page<Kaizen>).data.every((k) => k.authorUserId === world.actors.ZONE_LEADER.userId)).toBe(true);
  });

  it('lists are scoped: a Coordinator sees their Unit and never the other', async () => {
    const list = await world.request('GET', `${base}?limit=200`, { token: as(world.actors.COORDINATOR) });
    const kaizens = (list.body as Page<Kaizen>).data;
    expect(kaizens.map((k) => k.id)).toContain(inA.id);
    expect(kaizens.every((k) => k.unitId === world.unitA)).toBe(true);
    // A unitId filter narrows; it never widens (AZ-2).
    const widened = await world.request('GET', `${base}?unitId=${world.unitB}`, { token: as(world.actors.COORDINATOR) });
    expect((widened.body as Page<Kaizen>).data).toEqual([]);
  });

  it('a Zone Leader, Coordinator, Consultant or Super Admin creates, and only in their own Unit', async () => {
    expect((await create(world.actors.COORDINATOR)).status).toBe(201);
    expect((await create(world.actors.COORDINATOR, {}, world.zoneB)).status).toBe(404);
    // R-95: a Consultant granted Kaizen files in a Unit they are assigned to (Unit A), not another.
    expect((await create(world.actors.CONSULTANT)).status).toBe(201);
    expect((await create(world.actors.CONSULTANT, {}, world.zoneB)).status).toBe(404);
    expect((await create(world.actors.ZONE_LEADER, {}, world.zoneB)).status).toBe(404);
    expect((await create(world.actors.SUPER_ADMIN, {}, world.zoneB)).status).toBe(201);
  });

  it('only the author edits, submits or adds a photo; anyone else reads it as absent', async () => {
    const kaizen = await draft(world.actors.ZONE_LEADER);
    // R-88: a Coordinator holds `kaizen:create` now, so is refused as a non-author, like a Super Admin.
    // R-95: a Consultant holds `kaizen:create` now too, so is refused as a non-author.
    for (const actor of [otherLeader, world.outOfScopeActor, world.actors.SUPER_ADMIN, world.actors.COORDINATOR, world.actors.CONSULTANT]) {
      const token = as(actor);
      expect((await world.request('PATCH', `${base}/${kaizen.id}`, { token, body: { machine: 'X' } })).status).toBe(404);
      expect((await submit(actor, kaizen.id)).status).toBe(404);
      expect((await photoIntent(actor, kaizen.id)).status).toBe(404);
    }
    // Nobody's attempt changed it.
    const after = await world.request('GET', `${base}/${kaizen.id}`, { token: as(world.actors.ZONE_LEADER) });
    expect((after.body as KaizenDetail).machine).toBe(kaizen.machine);
    expect((after.body as KaizenDetail).status).toBe('DRAFT');
  });

  it('only a Coordinator of the Unit (or Super Admin) reviews', async () => {
    const approve = { decision: 'APPROVED' };
    expect((await review(world.actors.ZONE_LEADER, inA.id, approve)).status).toBe(403);
    expect((await review(world.actors.CONSULTANT, inA.id, approve)).status).toBe(403);
    expect((await review(world.actors.COORDINATOR, inB.id, approve)).status).toBe(404);
    expect((await review(world.actors.SUPER_ADMIN, inB.id, approve)).status).toBe(200);
  });

  it('the dashboard counts only what the actor may read', async () => {
    const leader = await world.request('GET', `${base}/dashboard`, { token: as(otherLeader) });
    expect(leader.status).toBe(200);
    expect((leader.body as KaizenDashboard).kpi.submitted).toBe(0);
    const coordinator = await world.request('GET', `${base}/dashboard?unitId=${world.unitB}`, {
      token: as(world.actors.COORDINATOR),
    });
    expect((coordinator.body as KaizenDashboard).kpi.submitted).toBe(0);
  });
});

describe('Kaizen switched off (R-71)', () => {
  it('closes Kaizen, holds its sync items, and leaves 5S alone', async () => {
    const { CONFIG } = await import('../src/config/env');
    const config = world.app.get(CONFIG) as { KAIZEN_ENABLED: boolean };
    const deviceId = randomUUID();
    const token = await loginFromDevice(world, world.actors.ZONE_LEADER, deviceId);
    config.KAIZEN_ENABLED = false;
    try {
      const refused = await world.request('GET', base, { token: as(world.actors.SUPER_ADMIN) });
      expect(refused.status).toBe(403);
      expect(JSON.stringify(refused.body)).toContain('Kaizen is switched off');
      const me = await world.request('GET', '/api/v1/auth/me', { token: as(world.actors.SUPER_ADMIN) });
      expect((me.body as { user: { kaizenAccess: boolean } }).user.kaizenAccess).toBe(false);
      expect((await world.request('GET', '/api/v1/zones', { token: as(world.actors.SUPER_ADMIN) })).status).toBe(200);

      const kaizenId = uuidv7();
      const item = { outboxId: randomUUID(), entityType: 'kaizen', entityId: kaizenId, operation: 'upsert', payload: { zoneId: world.zoneA } };
      const held = await world.request('POST', '/api/v1/sync/batch', {
        token,
        headers: { 'x-device-id': deviceId },
        body: { batchId: randomUUID(), deviceId, items: [item] },
      });
      expect(held.status).toBe(200);
      expect((held.body as SyncBatchResponse).results).toMatchObject([
        { status: 'RETRY_AFTER_PARENT', missingParent: 'kaizen:switched-off' },
      ]);
      expect((await world.owner.query('SELECT 1 FROM kaizen WHERE id = $1', [kaizenId])).rowCount).toBe(0);
    } finally {
      config.KAIZEN_ENABLED = true;
    }
    expect((await world.request('GET', base, { token: as(world.actors.SUPER_ADMIN) })).status).toBe(200);
  });
});

describe('Kaizen access is the Super Admin’s to grant (0052)', () => {
  it('without it a role that holds Kaizen is refused; only a Super Admin grants or revokes it', async () => {
    const leader = await makeActor(world.owner, world.request, 'ZONE_LEADER', 'Nia Noaccess', '+919000000107', world.unitA);
    const users = '/api/v1/users';
    const setAccess = (actor: TestActor, kaizenAccess: boolean) =>
      world.request('PATCH', `${users}/${leader.userId}`, { token: as(actor), body: { kaizenAccess } });

    expect((await setAccess(world.actors.SUPER_ADMIN, false)).status).toBe(200);
    const refused = await world.request('GET', base, { token: as(leader) });
    expect(refused.status).toBe(403);
    expect(JSON.stringify(refused.body)).toContain('You need access to this feature');
    expect((await create(leader)).status).toBe(403);
    const me = await world.request('GET', '/api/v1/auth/me', { token: as(leader) });
    expect((me.body as { user: { kaizenAccess: boolean } }).user.kaizenAccess).toBe(false);

    expect((await setAccess(world.actors.SUPER_ADMIN, true)).status).toBe(200);
    expect((await world.request('GET', base, { token: as(leader) })).status).toBe(200);
  });

  it('a Coordinator who holds Kaizen grants it to their Unit’s Zone Leaders, and nobody else (R-57)', async () => {
    const leader = await makeActor(world.owner, world.request, 'ZONE_LEADER', 'Ved Viacoord', '+919000000108', world.unitA);
    const coordinator = world.actors.COORDINATOR;
    const patch = (actor: TestActor, userId: string, kaizenAccess: boolean) =>
      world.request('PATCH', `/api/v1/users/${userId}`, { token: as(actor), body: { kaizenAccess } });

    expect((await patch(coordinator, leader.userId, false)).status).toBe(200);
    expect((await world.request('GET', base, { token: as(leader) })).status).toBe(403);
    expect((await patch(coordinator, leader.userId, true)).status).toBe(200);
    expect((await world.request('GET', base, { token: as(leader) })).status).toBe(200);

    // Not a Consultant, not themselves, not another Unit's leader.
    // R-64: a Coordinator cannot see the Unit's Consultant at all, so it reads as absent.
    expect((await patch(coordinator, world.actors.CONSULTANT.userId, true)).status).toBe(404);
    expect((await patch(coordinator, coordinator.userId, true)).status).toBe(403);
    expect((await patch(coordinator, world.outOfScopeUserId, true)).status).not.toBe(200);

    // Without Kaizen themselves, a Coordinator gives none of it away.
    expect((await patch(world.actors.SUPER_ADMIN, coordinator.userId, false)).status).toBe(200);
    expect((await patch(coordinator, leader.userId, false)).status).toBe(403);
    expect((await patch(world.actors.SUPER_ADMIN, coordinator.userId, true)).status).toBe(200);
  });
});

describe('the author’s moves', () => {
  it('a sheet missing required steps is not submittable, and says which', async () => {
    const kaizen = await draft(world.actors.ZONE_LEADER, world.zoneA, { machine: 'Press' });
    const response = await submit(world.actors.ZONE_LEADER, kaizen.id);
    expect(response.status).toBe(422);
    const fields = (response.body as { errors: Array<{ field: string }> }).errors.map((e) => e.field);
    expect(fields).toContain('theme');
    expect(fields).not.toContain('machine');
  });

  it('a submission is idempotent on its id, and freezes the sheet', async () => {
    const kaizen = await draft(world.actors.ZONE_LEADER);
    const submissionId = randomUUID();
    const first = await submit(world.actors.ZONE_LEADER, kaizen.id, submissionId);
    expect(first.status).toBe(200);
    expect((first.body as KaizenDetail).status).toBe('SUBMITTED');
    const replay = await submit(world.actors.ZONE_LEADER, kaizen.id, submissionId);
    expect(replay.status).toBe(200);
    expect((replay.body as KaizenDetail).submittedAt).toBe((first.body as KaizenDetail).submittedAt);

    expect((await submit(world.actors.ZONE_LEADER, kaizen.id)).status).toBe(409);
    const edit = await world.request('PATCH', `${base}/${kaizen.id}`, {
      token: as(world.actors.ZONE_LEADER),
      body: { machine: 'Changed' },
    });
    expect(edit.status).toBe(409);
    // A late copy of the create that says what the sheet says is a replay, not a conflict.
    expect((await create(world.actors.ZONE_LEADER, { id: kaizen.id, ...COMPLETE_SHEET })).status).toBe(201);
    expect((await create(world.actors.ZONE_LEADER, { id: kaizen.id, machine: 'Other' })).status).toBe(409);
  });

  it('moves at once never answer 500: submit vs edit, a retried submit, submit vs discard, two photos for one box', async () => {
    const leader = world.actors.ZONE_LEADER;
    const token = as(leader);
    for (let i = 0; i < 3; i++) {
      // An edit that empties a required field, racing the submit: one of them goes first.
      const a = await draft(leader);
      const [s, p] = await Promise.all([
        submit(leader, a.id),
        world.request('PATCH', `${base}/${a.id}`, { token, body: { theme: null } }),
      ]);
      expect([s.status, p.status].every((x) => [200, 409, 422].includes(x)), JSON.stringify([s.body, p.body])).toBe(true);

      // The same submission twice at once is a replay, never "is DRAFT".
      const b = await draft(leader);
      const sid = randomUUID();
      const same = await Promise.all([submit(leader, b.id, sid), submit(leader, b.id, sid)]);
      expect(same.map((r) => r.status)).toEqual([200, 200]);

      const c = await draft(leader);
      const [s2, d] = await Promise.all([
        submit(leader, c.id),
        world.request('POST', `${base}/${c.id}/discard`, { token, headers: { 'idempotency-key': randomUUID() } }),
      ]);
      // Whichever lands first wins; the other is told why.
      expect([[200, 409], [409, 204]]).toContainEqual([s2.status, d.status]);

      const e = await draft(leader);
      const photos = await Promise.all([1, 2, 3].map(() => photoIntent(leader, e.id, randomUUID())));
      expect(photos.map((r) => r.status)).toEqual([201, 201, 201]);
    }
  });

  it('keeps the savings calculator’s lines and working as sent, and a late copy of them is a replay (0068)', async () => {
    const savingCalc = {
      lines: [{ type: 'manpower', values: { t: '2', tUnit: 'hr', ops: 2, wage: 800, shift: 12, days: 26, inv: 0 } }],
      working: 'Saving 1 – Manpower / labour time saved (Soft saving)\n   Per year = Rs 6,933.33 × 12 = Rs 83,200',
    };
    const kaizen = await draft(world.actors.ZONE_LEADER, world.zoneA, { ...COMPLETE_SHEET, annualSaving: 83200, savingCalc });
    expect(kaizen.savingCalc).toEqual(savingCalc);
    expect((await submit(world.actors.ZONE_LEADER, kaizen.id)).status).toBe(200);
    // Postgres hands the jsonb back in its own key order; the replay still matches.
    const replay = await create(world.actors.ZONE_LEADER, { id: kaizen.id, ...COMPLETE_SHEET, annualSaving: 83200, savingCalc });
    expect(replay.status).toBe(201);
    expect((await create(world.actors.ZONE_LEADER, { id: kaizen.id, ...COMPLETE_SHEET, annualSaving: 83200, savingCalc: null })).status).toBe(409);
    expect((await create(world.actors.ZONE_LEADER, { savingCalc: { lines: [{ type: 'nope', values: {} }], working: '' } })).status).toBe(422);
  });
});

describe('the review transaction', () => {
  it('send back needs a reason; resubmit keeps the first submission time; approve is final', async () => {
    const kaizen = await submitted(world.actors.ZONE_LEADER);
    const coordinator = world.actors.COORDINATOR;

    expect((await review(coordinator, kaizen.id, { decision: 'SENT_BACK' })).status).toBe(422);
    expect((await review(coordinator, kaizen.id, { decision: 'REJECTED', comment: '  ' })).status).toBe(422);

    const sentBack = await review(coordinator, kaizen.id, { decision: 'SENT_BACK', comment: 'Add the after photo' });
    expect(sentBack.status, JSON.stringify(sentBack.body)).toBe(200);
    const back = sentBack.body as KaizenDetail;
    expect(back.status).toBe('SENT_BACK');
    expect(back.latestReview).toMatchObject({ decision: 'SENT_BACK', comment: 'Add the after photo', reviewerName: 'Cole Coord' });

    // The author reworks and resubmits.
    const edited = await world.request('PATCH', `${base}/${kaizen.id}`, {
      token: as(world.actors.ZONE_LEADER),
      body: { benefits: 'Thirty minutes a shift' },
    });
    expect(edited.status).toBe(200);
    const again = await submit(world.actors.ZONE_LEADER, kaizen.id);
    expect(again.status).toBe(200);
    expect((again.body as KaizenDetail).submittedAt).toBe(back.submittedAt);

    const approved = await review(coordinator, kaizen.id, { decision: 'APPROVED' });
    expect(approved.status).toBe(200);
    const detail = approved.body as KaizenDetail;
    expect(detail.status).toBe('APPROVED');
    expect(detail.reviews.map((r) => r.decision)).toEqual(['SENT_BACK', 'APPROVED']);

    expect((await review(coordinator, kaizen.id, { decision: 'REJECTED', comment: 'No' })).status).toBe(409);

    // Each move left its audit-log entry; the review rows and the log agree.
    const { rows } = await world.owner.query(
      `SELECT action FROM audit_log WHERE resource_type = 'kaizen' AND resource_id = $1 ORDER BY id`,
      [kaizen.id],
    );
    expect(rows.map((r) => r.action)).toEqual([
      'kaizen.created',
      'kaizen.submitted',
      'kaizen.sent_back',
      'kaizen.submitted',
      'kaizen.approved',
    ]);
  });

  it('needs an Idempotency-Key, and a retried decision is recorded once', async () => {
    const kaizen = await submitted(world.actors.ZONE_LEADER);
    const missing = await world.request('POST', `${base}/${kaizen.id}/review`, {
      token: as(world.actors.COORDINATOR),
      body: { decision: 'APPROVED' },
    });
    expect(missing.status).toBe(422);

    const key = randomUUID();
    expect((await review(world.actors.COORDINATOR, kaizen.id, { decision: 'APPROVED' }, key)).status).toBe(200);
    expect((await review(world.actors.COORDINATOR, kaizen.id, { decision: 'APPROVED' }, key)).status).toBe(200);
    expect(await reviewCount(kaizen.id)).toBe(1);
  });

  it('two reviewers at once: one decides, the other is told, and one review row exists', async () => {
    const kaizen = await submitted(world.actors.ZONE_LEADER);
    const results = await Promise.all([
      review(world.actors.COORDINATOR, kaizen.id, { decision: 'APPROVED' }),
      review(world.actors.SUPER_ADMIN, kaizen.id, { decision: 'REJECTED', comment: 'Duplicate' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await reviewCount(kaizen.id)).toBe(1);
  });

  it('the database refuses a decision with no review behind it', async () => {
    const kaizen = await submitted(world.actors.ZONE_LEADER);
    await expect(world.owner.query(`UPDATE kaizen SET status = 'APPROVED' WHERE id = $1`, [kaizen.id])).rejects.toThrow(
      /needs its review/,
    );
  });
});

describe('photos ride the evidence pipeline', () => {
  it('intent → PUT → commit; the detail carries a short-lived view URL; a submitted Kaizen takes no new photo', async () => {
    const kaizen = await draft(world.actors.ZONE_LEADER);
    const photoId = randomUUID();
    const intent = await photoIntent(world.actors.ZONE_LEADER, kaizen.id, photoId);
    expect(intent.status, JSON.stringify(intent.body)).toBe(201);
    const { uploadUrl, objectKey } = intent.body as { uploadUrl: string; objectKey: string };
    expect(objectKey).toBe(`kaizen/${world.unitA}/${kaizen.id}/${photoId}.jpg`);
    // Idempotent on the photo id.
    expect(((await photoIntent(world.actors.ZONE_LEADER, kaizen.id, photoId)).body as { alreadyExists: boolean }).alreadyExists).toBe(true);

    const early = await commit(world.actors.ZONE_LEADER, kaizen.id, photoId);
    expect(early.status).toBe(409);
    expect((early.body as { code: string }).code).toBe('EVIDENCE_NOT_UPLOADED');

    const put = await world.app.inject({
      method: 'PUT',
      url: uploadUrl.replace(/^https?:\/\/[^/]+/, ''),
      headers: { 'content-type': 'image/jpeg' },
      payload: TINY_JPEG,
    });
    expect(put.statusCode).toBe(200);
    expect((await commit(world.actors.ZONE_LEADER, kaizen.id, photoId, 'f'.repeat(64))).status).toBe(409);
    expect((await commit(world.actors.ZONE_LEADER, kaizen.id, photoId)).status).toBe(200);
    expect((await commit(world.actors.ZONE_LEADER, kaizen.id, photoId)).status).toBe(200);

    const detail = (await world.request('GET', `${base}/${kaizen.id}`, { token: as(world.actors.COORDINATOR) }))
      .body as KaizenDetail;
    expect(detail.beforePhoto?.id).toBe(photoId);
    expect(detail.beforePhoto?.viewUrl).toBeTruthy();
    const list = (await world.request('GET', base, { token: as(world.actors.ZONE_LEADER) })).body as Page<Kaizen>;
    expect(list.data.find((k) => k.id === kaizen.id)?.beforePhoto?.viewUrl).toBeNull();

    expect((await submit(world.actors.ZONE_LEADER, kaizen.id)).status).toBe(200);
    expect((await photoIntent(world.actors.ZONE_LEADER, kaizen.id)).status).toBe(409);
    const remove = await world.request('DELETE', `${base}/${kaizen.id}/photos/${photoId}`, {
      token: as(world.actors.ZONE_LEADER),
    });
    expect(remove.status).toBe(409);
  });

  it('a second photo for the same box replaces the first', async () => {
    const kaizen = await draft(world.actors.ZONE_LEADER);
    const first = randomUUID();
    const second = randomUUID();
    expect((await photoIntent(world.actors.ZONE_LEADER, kaizen.id, first)).status).toBe(201);
    expect((await photoIntent(world.actors.ZONE_LEADER, kaizen.id, second)).status).toBe(201);
    const { rows } = await world.owner.query(
      'SELECT id FROM kaizen_photo WHERE kaizen_id = $1 AND deleted_at IS NULL',
      [kaizen.id],
    );
    expect(rows.map((r) => r.id)).toEqual([second]);
  });
});

describe('the EXIF strip (§12.8), in worker-general', () => {
  it('removes metadata from what is stored, records the new checksum, and runs once', async () => {
    // A comment segment spliced after SOI: what a modified capture path would leave behind.
    const note = Buffer.from('Shot on a modified build');
    const dirty = Buffer.concat([
      TINY_JPEG.subarray(0, 2),
      Buffer.from([0xff, 0xfe, (note.length + 2) >> 8, (note.length + 2) & 0xff]),
      note,
      TINY_JPEG.subarray(2),
    ]);
    const kaizen = await draft(world.actors.ZONE_LEADER);
    const photoId = randomUUID();
    const intent = await world.request('POST', `${base}/${kaizen.id}/photos/upload-intent`, {
      token: as(world.actors.ZONE_LEADER),
      body: {
        id: photoId,
        kaizenId: kaizen.id,
        kind: 'AFTER',
        contentType: 'image/jpeg',
        byteSize: dirty.byteLength,
        checksumSha256: sha256Hex(dirty),
        capturedAt: new Date().toISOString(),
        isLiveCapture: true,
      },
    });
    const { objectKey } = intent.body as { objectKey: string };
    const storage = world.app.get(ObjectStorage);
    await storage.put(objectKey, dirty, 'image/jpeg');
    expect((await commit(world.actors.ZONE_LEADER, kaizen.id, photoId, sha256Hex(dirty))).status).toBe(200);

    const worker = world.app.get(KaizenPhotoWorker);
    await worker.handle({ photoId, userId: world.actors.ZONE_LEADER.userId });
    const stored = await storage.get(objectKey);
    expect(stored.includes(note)).toBe(false);
    const { rows } = await world.owner.query('SELECT stored_checksum_sha256 FROM kaizen_photo WHERE id = $1', [photoId]);
    expect(rows[0].stored_checksum_sha256).toBe(sha256Hex(stored));

    await worker.handle({ photoId, userId: world.actors.ZONE_LEADER.userId });
    expect(sha256Hex(await storage.get(objectKey))).toBe(sha256Hex(stored));
  });
});

describe('the Kaizen Sheet export (§4.6): a PDF, printed by worker-report', () => {
  let inA: KaizenDetail;
  let inB: KaizenDetail;

  beforeAll(async () => {
    inA = await submitted(world.actors.ZONE_LEADER);
    inB = await submitted(world.outOfScopeActor, world.zoneB);
  });

  const requestExport = (actor: TestActor, kaizenId: string) =>
    world.request('POST', `${base}/${kaizenId}/export`, { token: as(actor) });
  const exportStatus = (actor: TestActor, kaizenId: string, exportId: string) =>
    world.request('GET', `${base}/${kaizenId}/export/${exportId}`, { token: as(actor) });

  it.each([
    ['SUPER_ADMIN', 202, 202],
    ['CONSULTANT', 202, 404],
    ['COORDINATOR', 202, 404],
    ['ZONE_LEADER', 202, 404],
  ] as const)('%s exports: own Unit %i, other Unit %i', async (role, inScope, outOfScope) => {
    expect((await requestExport(world.actors[role], inA.id)).status).toBe(inScope);
    expect((await requestExport(world.actors[role], inB.id)).status).toBe(outOfScope);
  });

  it('a colleague Zone Leader cannot export another’s Kaizen', async () => {
    expect((await requestExport(otherLeader, inA.id)).status).toBe(404);
  });

  it('QUEUED → printed → READY with a short-lived download of a PDF; the id is bound to its Kaizen', async () => {
    const queued = await requestExport(world.actors.COORDINATOR, inA.id);
    const job = queued.body as KaizenExport;
    expect(job.status).toBe('QUEUED');
    expect(job.fileName).toMatch(/ - Zone \d+ .+ - \d{2} \w+ \d{4}\.pdf$/);
    expect(job.downloadUrl).toBeNull();
    expect((await exportStatus(world.actors.COORDINATOR, inA.id, job.exportId)).body).toMatchObject({ status: 'QUEUED' });

    // Another Kaizen's path, or an id nobody issued, reads as absent.
    const other = await draft(world.actors.ZONE_LEADER);
    expect((await exportStatus(world.actors.COORDINATOR, other.id, job.exportId)).status).toBe(404);
    expect((await exportStatus(world.actors.COORDINATOR, inA.id, randomUUID())).status).toBe(404);

    await world.app.get(KaizenExportWorker).handle({
      kaizenId: inA.id,
      exportId: job.exportId,
      userId: world.actors.COORDINATOR.userId,
    });

    const ready = (await exportStatus(world.actors.ZONE_LEADER, inA.id, job.exportId)).body as KaizenExport;
    expect(ready.status).toBe('READY');
    expect(ready.expiresIn).toBeLessThanOrEqual(300);
    const download = await world.app.inject({ method: 'GET', url: ready.downloadUrl!.replace(/^https?:\/\/[^/]+/, '') });
    expect(download.statusCode).toBe(200);
    expect(download.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    // Out of scope, a READY export is as absent as its Kaizen.
    expect((await exportStatus(world.outOfScopeActor, inA.id, job.exportId)).status).toBe(404);
  });
});

describe('discarding a draft (R-49, owner 2026-10-10)', () => {
  function discard(actor: TestActor, kaizenId: string, key: string | null = randomUUID()) {
    return world.request('POST', `${base}/${kaizenId}/discard`, {
      token: as(actor),
      ...(key ? { headers: { 'idempotency-key': key } } : {}),
    });
  }

  async function logged(kaizenId: string): Promise<number> {
    const { rows } = await world.owner.query(
      `SELECT count(*)::int AS n FROM audit_log WHERE resource_id = $1 AND action = 'kaizen.discarded'`,
      [kaizenId],
    );
    return rows[0].n as number;
  }

  it('the author deletes their draft: it leaves every list and read, once, and a retry is a no-op', async () => {
    const leader = world.actors.ZONE_LEADER;
    const kaizen = await draft(leader);
    expect((await discard(leader, kaizen.id, null)).status).toBe(422);

    expect((await discard(leader, kaizen.id)).status).toBe(204);
    expect((await discard(leader, kaizen.id)).status).toBe(204);
    expect(await logged(kaizen.id)).toBe(1);

    for (const actor of [leader, world.actors.COORDINATOR, world.actors.SUPER_ADMIN]) {
      expect((await world.request('GET', `${base}/${kaizen.id}`, { token: as(actor) })).status).toBe(404);
      const list = await world.request('GET', `${base}?limit=100`, { token: as(actor) });
      expect((list.body as Page<Kaizen>).data.map((k) => k.id)).not.toContain(kaizen.id);
    }
    // The row stays: nothing is hard-deleted.
    const { rows } = await world.owner.query('SELECT discarded_at FROM kaizen WHERE id = $1', [kaizen.id]);
    expect(rows[0].discarded_at).not.toBeNull();

    expect((await world.request('PATCH', `${base}/${kaizen.id}`, { token: as(leader), body: { machine: 'X' } })).status).toBe(409);
    expect((await submit(leader, kaizen.id)).status).toBe(409);
    expect((await photoIntent(leader, kaizen.id)).status).toBe(409);
  });

  it('only the author, and only a DRAFT', async () => {
    const kaizen = await draft(world.actors.ZONE_LEADER);
    expect((await discard(otherLeader, kaizen.id)).status).toBe(404);
    expect((await discard(world.actors.COORDINATOR, kaizen.id)).status).toBe(404);
    expect((await discard(world.actors.CONSULTANT, kaizen.id)).status).toBe(404);

    const sent = await submitted(world.actors.ZONE_LEADER);
    expect((await discard(world.actors.ZONE_LEADER, sent.id)).status).toBe(409);
    expect(await logged(sent.id)).toBe(0);
  });

  it('over sync: created and discarded in one batch, and an edit arriving later changes nothing', async () => {
    const deviceId = randomUUID();
    const token = await loginFromDevice(world, world.actors.ZONE_LEADER, deviceId);
    const kaizenId = uuidv7();
    const upsert = (machine: string) => ({
      outboxId: randomUUID(),
      entityType: 'kaizen',
      entityId: kaizenId,
      operation: 'upsert',
      payload: { zoneId: world.zoneA, machine },
    });
    const push = async (items: unknown[]) => {
      const response = await world.request('POST', '/api/v1/sync/batch', {
        token,
        headers: { 'x-device-id': deviceId },
        body: { batchId: randomUUID(), deviceId, items },
      });
      expect(response.status, JSON.stringify(response.body)).toBe(200);
      return (response.body as SyncBatchResponse).results.map((r) => r.status);
    };

    // Out of order on purpose: the server sorts the discard after the upsert.
    const discardItem = { outboxId: randomUUID(), entityType: 'kaizen', entityId: kaizenId, operation: 'discard', payload: {} };
    expect(await push([discardItem, upsert('Press 4')])).toEqual(['ACCEPTED', 'ACCEPTED']);
    expect(await push([upsert('Press 9')])).toEqual(['ACCEPTED']);

    const { rows } = await world.owner.query('SELECT machine, discarded_at FROM kaizen WHERE id = $1', [kaizenId]);
    expect(rows[0]).toMatchObject({ machine: 'Press 4' });
    expect(rows[0].discarded_at).not.toBeNull();
  });
});

describe('sync: the outbox reaches the same service', () => {
  it('a Kaizen drafted, photographed and submitted offline lands in one batch, and a replay creates nothing', async () => {
    const deviceId = randomUUID();
    const token = await loginFromDevice(world, world.actors.ZONE_LEADER, deviceId);
    const kaizenId = uuidv7();
    const photoId = randomUUID();
    const submissionId = randomUUID();
    const items = [
      // Out of order on purpose: the server sorts.
      {
        outboxId: randomUUID(),
        entityType: 'kaizen_submission',
        entityId: submissionId,
        operation: 'submit',
        payload: { kaizenId },
      },
      {
        outboxId: randomUUID(),
        entityType: 'kaizen_photo',
        entityId: photoId,
        operation: 'upsert',
        payload: {
          kaizenId,
          kind: 'AFTER',
          contentType: 'image/jpeg',
          byteSize: TINY_JPEG.byteLength,
          checksumSha256: sha256Hex(TINY_JPEG),
          capturedAt: new Date().toISOString(),
          isLiveCapture: false,
        },
      },
      {
        outboxId: randomUUID(),
        entityType: 'kaizen',
        entityId: kaizenId,
        operation: 'upsert',
        payload: { zoneId: world.zoneA, ...COMPLETE_SHEET },
      },
    ];
    const push = async (batchId: string) => {
      const response = await world.request('POST', '/api/v1/sync/batch', {
        token,
        headers: { 'x-device-id': deviceId },
        body: { batchId, deviceId, items },
      });
      expect(response.status, JSON.stringify(response.body)).toBe(200);
      return response.body as SyncBatchResponse;
    };

    const batchId = randomUUID();
    const result = await push(batchId);
    expect(result.results.map((r) => r.status)).toEqual(['ACCEPTED', 'ACCEPTED', 'ACCEPTED']);

    const detail = (await world.request('GET', `${base}/${kaizenId}`, { token })).body as KaizenDetail;
    expect(detail.status).toBe('SUBMITTED');
    expect(detail.kaizenNo).toMatch(/^KZ-Z01-/);
    expect(detail.afterPhoto?.id).toBe(photoId);

    expect((await push(batchId)).replayed).toBe(true);
    // The same items in a fresh batch (a device that lost the response) change nothing.
    expect((await push(randomUUID())).results.every((r) => r.status === 'ACCEPTED')).toBe(true);
    const { rows } = await world.owner.query(
      `SELECT count(*)::int AS n FROM audit_log WHERE resource_id = $1 AND action = 'kaizen.submitted'`,
      [kaizenId],
    );
    expect(rows[0].n).toBe(1);
  });

  it('a submission whose Kaizen has not arrived waits for it', async () => {
    const deviceId = randomUUID();
    const token = await loginFromDevice(world, world.actors.ZONE_LEADER, deviceId);
    const response = await world.request('POST', '/api/v1/sync/batch', {
      token,
      headers: { 'x-device-id': deviceId },
      body: {
        batchId: randomUUID(),
        deviceId,
        items: [
          {
            outboxId: randomUUID(),
            entityType: 'kaizen_submission',
            entityId: randomUUID(),
            operation: 'submit',
            payload: { kaizenId: uuidv7() },
          },
        ],
      },
    });
    expect((response.body as SyncBatchResponse).results[0]?.status).toBe('RETRY_AFTER_PARENT');
  });
});

function photoIntent(actor: TestActor, kaizenId: string, id = randomUUID()) {
  return world.request('POST', `${base}/${kaizenId}/photos/upload-intent`, {
    token: as(actor),
    body: {
      id,
      kaizenId,
      kind: 'BEFORE',
      contentType: 'image/jpeg',
      byteSize: TINY_JPEG.byteLength,
      checksumSha256: sha256Hex(TINY_JPEG),
      capturedAt: new Date().toISOString(),
      isLiveCapture: false,
    },
  });
}

function commit(actor: TestActor, kaizenId: string, photoId: string, checksum = sha256Hex(TINY_JPEG)) {
  return world.request('POST', `${base}/${kaizenId}/photos/${photoId}/commit`, {
    token: as(actor),
    body: { checksumSha256: checksum },
  });
}

describe('follow-through (R-69): alerts, waiting, people, sustain checks, the register', () => {
  const seen = new Set<string>();

  async function told(userId: string, kaizenId: string) {
    await drainNotifications(world, world.app.get(NotificationWorker), seen);
    const { rows } = await world.owner.query(
      `SELECT event_type, title, body FROM notification
        WHERE recipient_user_id = $1 AND resource_id = $2 ORDER BY created_at`,
      [userId, kaizenId],
    );
    return rows as Array<{ event_type: string; title: string; body: string }>;
  }

  /** Moves the approval back in time; the review row is append-only, so as its owner. */
  async function approvedDaysAgo(kaizenId: string, days: number) {
    await world.owner.query('ALTER TABLE kaizen_review DISABLE TRIGGER kaizen_review_append_only');
    try {
      await world.owner.query(
        `UPDATE kaizen_review SET created_at = now() - make_interval(days => $2) WHERE kaizen_id = $1`,
        [kaizenId, days],
      );
    } finally {
      await world.owner.query('ALTER TABLE kaizen_review ENABLE TRIGGER kaizen_review_append_only');
    }
  }

  async function check(actor: TestActor, kaizenId: string, body: Record<string, unknown>) {
    return world.request('POST', `${base}/${kaizenId}/sustain-checks`, {
      token: as(actor),
      headers: { 'idempotency-key': randomUUID() },
      body,
    });
  }

  beforeAll(async () => {
    await forgetQueuedNotifications(world);
  });

  it('a submission tells the Coordinator; a decision tells the author, with the reason', async () => {
    const kaizen = await submitted(world.actors.ZONE_LEADER);
    const toCoordinator = await told(world.actors.COORDINATOR.userId, kaizen.id);
    expect(toCoordinator.map((n) => n.event_type)).toEqual(['KAIZEN_SUBMITTED']);
    expect(toCoordinator[0]!.body).toContain(kaizen.kaizenNo);
    // Nobody is told of their own act, and a colleague is not told of someone else's Kaizen.
    expect(await told(world.actors.ZONE_LEADER.userId, kaizen.id)).toEqual([]);
    expect(await told(otherLeader.userId, kaizen.id)).toEqual([]);

    await review(world.actors.COORDINATOR, kaizen.id, { decision: 'SENT_BACK', comment: 'Add the cost' });
    const toAuthor = await told(world.actors.ZONE_LEADER.userId, kaizen.id);
    expect(toAuthor).toMatchObject([{ event_type: 'KAIZEN_REVIEWED', title: 'Kaizen sent back' }]);
    expect(toAuthor[0]!.body).toContain('Add the cost');
  });

  it('a Coordinator without Kaizen is not told (R-57)', async () => {
    await world.owner.query('UPDATE "user" SET kaizen_access = false WHERE id = $1', [world.actors.COORDINATOR.userId]);
    try {
      const kaizen = await submitted(world.actors.ZONE_LEADER);
      expect(await told(world.actors.COORDINATOR.userId, kaizen.id)).toEqual([]);
    } finally {
      await world.owner.query('UPDATE "user" SET kaizen_access = true WHERE id = $1', [world.actors.COORDINATOR.userId]);
    }
  });

  it('the dashboard counts participation, time to a decision and the longest wait', async () => {
    const response = await world.request('GET', `${base}/dashboard?unitId=${world.unitA}`, {
      token: as(world.actors.COORDINATOR),
    });
    expect(response.status).toBe(200);
    const { people, sustain } = response.body as KaizenDashboard;
    // Every Zone Leader holding Kaizen in Unit A, of whom only Zoe has submitted.
    const { rows } = await world.owner.query(
      `SELECT count(DISTINCT u.id)::int AS n FROM "user" u JOIN unit_membership m ON m.user_id = u.id
        WHERE m.unit_id = $1 AND m.status = 'ACTIVE' AND u.role = 'ZONE_LEADER' AND u.kaizen_access`,
      [world.unitA],
    );
    expect(people.leaders).toBe(rows[0].n);
    expect(people.leaders).toBeGreaterThan(1);
    expect(people.contributors).toBe(1);
    expect(people.participationPct).toBe(100 / people.leaders);
    expect(people.oldestWaitingDays).toBe(0);
    expect(people.avgDaysToDecision).toBe(0);
    expect(people.topContributors[0]).toMatchObject({ name: 'Zoe Leader' });
    expect(sustain).toMatchObject({ due: expect.any(Number) });
  });

  it('an approved Kaizen is checked at the mark that is due, once; not in place tells the author', async () => {
    const kaizen = await submitted(world.actors.ZONE_LEADER);
    await review(world.actors.COORDINATOR, kaizen.id, { decision: 'APPROVED' });

    // Not yet due.
    const fresh = (await world.request('GET', `${base}/${kaizen.id}`, { token: as(world.actors.COORDINATOR) })).body as KaizenDetail;
    expect(fresh.approvedAt).not.toBeNull();
    expect(fresh.nextSustainCheck).toMatchObject({ dayMark: 30, due: false });
    expect((await check(world.actors.COORDINATOR, kaizen.id, { dayMark: 30, inPlace: true })).status).toBe(409);

    // Day 65: the 60-day check is the one due, and it is on the Checks due list.
    await approvedDaysAgo(kaizen.id, 65);
    const due = (await world.request('GET', `${base}?sustainDue=true&limit=100`, { token: as(world.actors.COORDINATOR) }))
      .body as Page<Kaizen>;
    expect(due.data.map((k) => k.id)).toContain(kaizen.id);
    expect(due.data.find((k) => k.id === kaizen.id)!.nextSustainCheck).toMatchObject({ dayMark: 60, due: true });
    expect((await check(world.actors.COORDINATOR, kaizen.id, { dayMark: 30, inPlace: true })).status).toBe(409);

    // A reason is required when it is not in place; only the Coordinator records it.
    expect((await check(world.actors.COORDINATOR, kaizen.id, { dayMark: 60, inPlace: false })).status).toBe(422);
    expect((await check(world.actors.ZONE_LEADER, kaizen.id, { dayMark: 60, inPlace: true })).status).toBe(403);
    expect((await check(world.actors.CONSULTANT, kaizen.id, { dayMark: 60, inPlace: true })).status).toBe(403);
    const inB = await draft(world.outOfScopeActor, world.zoneB);
    expect((await check(world.actors.COORDINATOR, inB.id, { dayMark: 30, inPlace: true })).status).toBe(404);

    const recorded = await check(world.actors.COORDINATOR, kaizen.id, { dayMark: 60, inPlace: false, note: 'Clamps removed' });
    expect(recorded.status, JSON.stringify(recorded.body)).toBe(200);
    const after = recorded.body as KaizenDetail;
    expect(after.sustainChecks).toMatchObject([{ dayMark: 60, inPlace: false, note: 'Clamps removed', checkedByName: 'Cole Coord' }]);
    expect(after.nextSustainCheck).toMatchObject({ dayMark: 90, due: false });
    expect((await check(world.actors.COORDINATOR, kaizen.id, { dayMark: 60, inPlace: true })).status).toBe(409);

    const due2 = (await world.request('GET', `${base}?sustainDue=true&limit=100`, { token: as(world.actors.COORDINATOR) }))
      .body as Page<Kaizen>;
    expect(due2.data.map((k) => k.id)).not.toContain(kaizen.id);

    const toAuthor = await told(world.actors.ZONE_LEADER.userId, kaizen.id);
    expect(toAuthor.map((n) => n.event_type)).toEqual(['KAIZEN_REVIEWED', 'KAIZEN_NOT_SUSTAINED']);
    expect(toAuthor[1]!.body).toContain('60-day');

    // The author reads the check on their own Kaizen; the row cannot be changed.
    const mine = (await world.request('GET', `${base}/${kaizen.id}`, { token: as(world.actors.ZONE_LEADER) })).body as KaizenDetail;
    expect(mine.sustainChecks).toHaveLength(1);
    await expect(world.owner.query('UPDATE kaizen_sustain_check SET in_place = true WHERE kaizen_id = $1', [kaizen.id])).rejects.toThrow();
  });

  it('the register is an .xlsx of what the reader may see, without drafts', async () => {
    await draft(world.actors.ZONE_LEADER);
    // Bytes, so past the harness's JSON `request`.
    const response = await world.app.getHttpAdapter().getInstance().inject({
      method: 'GET',
      url: `${base}/register?unitId=${world.unitA}`,
      headers: { authorization: `Bearer ${as(world.actors.COORDINATOR)}` },
    });
    expect(response.statusCode).toBe(200);
    expect(String(response.headers['content-type'])).toContain('spreadsheetml');
    const ExcelJS = (await import('exceljs')).default;
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(response.rawPayload as never);
    const sheet = workbook.getWorksheet('Kaizen register')!;
    const statuses = sheet.getColumn(12).values.slice(2);
    expect(statuses.length).toBeGreaterThan(0);
    expect(statuses).not.toContain('Draft');
    const units = new Set(sheet.getColumn(2).values.slice(2));
    expect([...units]).toEqual([expect.any(String)]);

    expect((await world.request('GET', `${base}/register`, { token: as(world.actors.ZONE_LEADER) })).status).toBe(200);
  });
});

describe('the author takes a submitted Kaizen back to edit it (R-94, owner 2026-11-30)', () => {
  function reopen(actor: TestActor, kaizenId: string, key: string | null = randomUUID()) {
    return world.request('POST', `${base}/${kaizenId}/reopen`, {
      token: as(actor),
      ...(key ? { headers: { 'idempotency-key': key } } : {}),
    });
  }

  it('twice before review, editing and submitting again each time, and not a third time', async () => {
    const leader = world.actors.ZONE_LEADER;
    const kaizen = await submitted(leader);
    expect((await reopen(leader, kaizen.id, null)).status).toBe(422);
    const read = await world.request('GET', `${base}/${kaizen.id}`, { token: as(leader) });
    const firstSubmitted = (read.body as KaizenDetail).submittedAt;
    expect(firstSubmitted).not.toBeNull();

    for (const round of [1, 2]) {
      const response = await reopen(leader, kaizen.id);
      expect(response.status).toBe(200);
      expect(response.body as KaizenDetail).toMatchObject({ status: 'DRAFT', reopenCount: round });
      // a draft again: the author edits it, and the first submission date stays
      expect((response.body as KaizenDetail).submittedAt).toBe(firstSubmitted);
      const patched = await world.request('PATCH', `${base}/${kaizen.id}`, { token: as(leader), body: { machine: `Press ${round}` } });
      expect(patched.status).toBe(200);
      // filed once: it can be edited, not deleted
      const discard = await world.request('POST', `${base}/${kaizen.id}/discard`, {
        token: as(leader),
        headers: { 'idempotency-key': randomUUID() },
      });
      expect(discard.status).toBe(409);
      expect((await submit(leader, kaizen.id)).status).toBe(200);
    }
    expect((await reopen(leader, kaizen.id)).status).toBe(409);

    const { rows } = await world.owner.query(
      `SELECT count(*)::int AS n FROM audit_log WHERE resource_id = $1 AND action = 'kaizen.reopened'`,
      [kaizen.id],
    );
    expect(rows[0].n).toBe(2);
  });

  it('an approved one too: back to DRAFT, then reviewed and approved again, within the same two', async () => {
    const leader = world.actors.ZONE_LEADER;
    const kaizen = await submitted(leader);
    expect((await review(world.actors.COORDINATOR, kaizen.id, { decision: 'APPROVED' })).status).toBe(200);
    const approvedAt = async () =>
      ((await world.request('GET', `${base}/${kaizen.id}`, { token: as(leader) })).body as KaizenDetail).approvedAt;
    const firstApproval = await approvedAt();
    expect(firstApproval).not.toBeNull();

    const reopened = await reopen(leader, kaizen.id);
    expect(reopened.status).toBe(200);
    expect(reopened.body as KaizenDetail).toMatchObject({ status: 'DRAFT', reopenCount: 1, approvedAt: null });
    // its first approval stays in its history
    expect((reopened.body as KaizenDetail).reviews.map((r) => r.decision)).toEqual(['APPROVED']);

    expect((await submit(leader, kaizen.id)).status).toBe(200);
    expect((await review(world.actors.COORDINATOR, kaizen.id, { decision: 'APPROVED' })).status).toBe(200);
    // sustain checks count from the latest approval, not the first
    const secondApproval = await approvedAt();
    expect(secondApproval! > firstApproval!).toBe(true);
    expect((await reopen(leader, kaizen.id)).status).toBe(200);
    expect((await submit(leader, kaizen.id)).status).toBe(200);
    expect((await reopen(leader, kaizen.id)).status).toBe(409); // two in all
  });

  it('only the author, and not once rejected', async () => {
    const kaizen = await submitted(world.actors.ZONE_LEADER);
    expect((await reopen(otherLeader, kaizen.id)).status).toBe(404);
    expect((await reopen(world.actors.COORDINATOR, kaizen.id)).status).toBe(404);
    expect((await reopen(world.actors.CONSULTANT, kaizen.id)).status).toBe(404);

    const still = await draft(world.actors.ZONE_LEADER);
    expect((await reopen(world.actors.ZONE_LEADER, still.id)).status).toBe(409);

    expect(
      (await review(world.actors.COORDINATOR, kaizen.id, { decision: 'REJECTED', comment: 'Not a Kaizen' })).status,
    ).toBe(200);
    expect((await reopen(world.actors.ZONE_LEADER, kaizen.id)).status).toBe(409);
  });
});

describe('a Consultant granted Kaizen records one (R-95, owner 2026-12-01)', () => {
  it('files, submits and has it reviewed by the Unit\'s Coordinator, like a Zone Leader', async () => {
    const consultant = world.actors.CONSULTANT;
    const kaizen = await draft(consultant);
    expect(kaizen.unitId).toBe(world.unitA);
    expect((await submit(consultant, kaizen.id)).status).toBe(200);
    expect((await review(world.actors.COORDINATOR, kaizen.id, { decision: 'APPROVED' })).status).toBe(200);
    const read = await world.request('GET', `${base}/${kaizen.id}`, { token: as(consultant) });
    expect((read.body as KaizenDetail).status).toBe('APPROVED');
  });

  it('only with Kaizen access, which a Super Admin gives and a Coordinator cannot', async () => {
    const consultant = world.actors.CONSULTANT;
    const patch = (actor: TestActor, kaizenAccess: boolean) =>
      world.request('PATCH', `/api/v1/users/${consultant.userId}`, { token: as(actor), body: { kaizenAccess } });
    try {
      expect((await patch(world.actors.SUPER_ADMIN, false)).status).toBe(200);
      expect((await create(consultant)).status).toBe(403);
      // A Coordinator manages Zone Leaders only: a Consultant is not theirs to give it to.
      expect([403, 404, 422]).toContain((await patch(world.actors.COORDINATOR, true)).status);
      expect((await patch(world.actors.SUPER_ADMIN, true)).status).toBe(200);
      expect((await create(consultant)).status).toBe(201);
    } finally {
      await world.owner.query('UPDATE "user" SET kaizen_access = true WHERE id = $1', [consultant.userId]);
    }
  });
});

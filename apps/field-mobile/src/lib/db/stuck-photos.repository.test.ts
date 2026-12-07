import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { readSyncStatus } from '../sync/status';
import { addLocalKaizenPhoto, createLocalKaizen, getLocalKaizen } from './kaizen.repository';
import { createLocalDatabase, migrateLocalDatabase, type LocalDatabase } from './local-database';
import { createNodeExecutor } from './node-executor';
import { outbox } from './schema';
import { listStuckItems, listStuckPhotos, removeStuckPhoto, setAsideStuckItem } from './stuck-photos.repository';
import { FIXTURE_UNIT, FIXTURE_ZONE_A } from './test-fixtures';

/** Photos whose upload stopped: told with their reason, and removable by their owner (owner, 2026-11-30). */

let executor: ReturnType<typeof createNodeExecutor>;
let database: LocalDatabase;

beforeEach(async () => {
  executor = createNodeExecutor();
  await migrateLocalDatabase(executor);
  database = createLocalDatabase(executor);
});

afterEach(() => {
  executor.close();
});

async function stuckKaizenPhoto() {
  const kaizenId = await createLocalKaizen(database, {
    unitId: FIXTURE_UNIT,
    zone: { id: FIXTURE_ZONE_A, code: 'Z07', name: 'Press Shop' },
  });
  const photoId = await addLocalKaizenPhoto(database, {
    kaizenId,
    kind: 'BEFORE',
    localFileUri: 'file:///kaizen/BEFORE.jpg',
    byteSize: 1234,
    checksumSha256: 'a'.repeat(64),
    width: 1920,
    height: 1080,
    isLiveCapture: true,
  });
  // Every automatic attempt failed: the engine's DEAD_LETTER, with the server's reason.
  await database
    .update(outbox)
    .set({ state: 'DEAD_LETTER', attempts: 8, lastError: 'Kaizen KZ-1 is SUBMITTED: it cannot be changed now' })
    .where(eq(outbox.entityType, 'kaizen_photo'));
  return { kaizenId, photoId };
}

describe('stuck photos', () => {
  it('lists each stuck photo once, with where it was taken and why it stopped', async () => {
    const { photoId } = await stuckKaizenPhoto();
    const stuck = await listStuckPhotos(database);
    expect(stuck).toHaveLength(1);
    expect(stuck[0]).toMatchObject({
      entityType: 'kaizen_photo',
      entityId: photoId,
      place: 'Kaizen',
      reason: 'Kaizen KZ-1 is SUBMITTED: it cannot be changed now',
    });
    expect(stuck[0]!.capturedAt).not.toBeNull();
    expect((await readSyncStatus(database)).deadLetteredPhotos).toBe(1);
  });

  it('removes one on request: the bar clears, the photo leaves the Kaizen, and the reason is kept', async () => {
    const { kaizenId, photoId } = await stuckKaizenPhoto();
    await removeStuckPhoto(database, { entityType: 'kaizen_photo', entityId: photoId });

    expect(await listStuckPhotos(database)).toEqual([]);
    const status = await readSyncStatus(database);
    expect(status.deadLetteredPhotos).toBe(0);
    expect(status.dot).not.toBe('failed');
    expect((await getLocalKaizen(database, kaizenId))!.before).toBeNull();
    const rows = await database.select().from(outbox).where(eq(outbox.entityId, photoId));
    expect(rows.every((row) => row.state === 'SYNCED' && /Removed from this phone/.test(row.lastError ?? ''))).toBe(true);
  });
});

describe('other items the server refused (owner, 2026-12-03: "2 items need attention" said not which)', () => {
  it('lists each with what it is and why, leaves photos to their own list, and sets one aside', async () => {
    await stuckKaizenPhoto();
    const [kaizenRow] = (await database.select().from(outbox)).filter((row) => row.entityType === 'kaizen');
    expect(kaizenRow).toBeTruthy();
    await database
      .update(outbox)
      .set({ state: 'DEAD_LETTER', lastError: 'This audit was cancelled' })
      .where(eq(outbox.id, kaizenRow!.id));

    const items = await listStuckItems(database);
    expect(items).toEqual([
      expect.objectContaining({ outboxId: kaizenRow!.id, what: 'Kaizen', place: 'Press Shop', reason: 'This audit was cancelled' }),
    ]);

    await setAsideStuckItem(database, kaizenRow!.id);
    expect(await listStuckItems(database)).toEqual([]);
  });
});

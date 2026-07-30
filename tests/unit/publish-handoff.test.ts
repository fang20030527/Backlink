import { describe, expect, it } from 'vitest';
import type { BacklinkLibraryRecord } from '../../src/collection/models';
import type { BacklinkQueueRow } from '../../src/core/models';
import { PublishingHandoff } from '../../src/publish/handoff';

function record(
  patch: Partial<BacklinkLibraryRecord> = {},
): BacklinkLibraryRecord {
  return {
    id: 'library-1',
    collectionTaskId: 'collection-1',
    projectId: 'project-1',
    targetDomain: 'target.example',
    sourceUrl: 'https://blog.example/blog/guide/',
    sourceDomain: 'blog.example',
    linkType: 'text',
    activityStatus: 'active',
    newLostStatus: 'new',
    authorityScore: 18,
    followType: 'nofollow',
    rawMetrics: {},
    sourceIndex: 0,
    urlScore: 6,
    state: 'eligible',
    filterReason: '',
    dedupeWinnerId: '',
    pageTitle: 'Guide',
    commentAdapter: 'wordpress',
    latestCommentAt: '2026-01-01T00:00:00.000Z',
    linkPlacement: 'website_field',
    probedAt: '2026-07-30T00:00:00.000Z',
    createdAt: '2026-07-30T00:00:00.000Z',
    updatedAt: '2026-07-30T00:00:00.000Z',
    ...patch,
  };
}

describe('publishing handoff', () => {
  it('adds only eligible records and is idempotent by normalized URL', async () => {
    const rows = [
      record(),
      record({ id: 'ineligible-1', state: 'ineligible' }),
    ];
    const queueRows: BacklinkQueueRow[] = [];
    const handoff = new PublishingHandoff(
      {
        get: async (id) => rows.find((row) => row.id === id) ?? null,
        list: async () => rows,
        upsert: async () => undefined,
      },
      {
        list: async () => queueRows,
        upsert: async (added) => { queueRows.push(...added); },
      },
      () => new Date('2026-07-30T00:00:00.000Z'),
    );

    await expect(handoff.add(
      ['library-1', 'ineligible-1'],
      'project-1',
    )).rejects.toThrow('只能加入符合条件的外链');
    expect(queueRows).toEqual([]);

    await expect(handoff.add(['library-1'], 'project-1')).resolves.toBe(1);
    await expect(handoff.add(['library-1'], 'project-1')).resolves.toBe(0);
    expect(queueRows[0]).toMatchObject({
      libraryRecordId: 'library-1',
      collectionTaskId: 'collection-1',
      linkPlacement: 'website_field',
      sourceType: 'semrush',
      status: 'pending',
    });
  });

  it('rejects a record from another project', async () => {
    const other = record({ projectId: 'other-project' });
    const handoff = new PublishingHandoff(
      {
        get: async () => other,
        list: async () => [other],
        upsert: async () => undefined,
      },
      { list: async () => [], upsert: async () => undefined },
    );

    await expect(handoff.add([other.id], 'project-1'))
      .rejects.toThrow('外链记录不属于当前项目');
  });
});

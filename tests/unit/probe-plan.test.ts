import { describe, expect, it } from 'vitest';
import type {
  BacklinkLibraryRecord,
} from '../../src/collection/models';
import {
  buildProbeBatchPlan,
  dedupeAfterEligible,
  MAX_PROBES_PER_DOMAIN,
  MAX_PROBES_PER_TASK,
  prepareInitialProbeRecords,
  PROBE_BATCH_SIZE,
} from '../../src/collection/probe-plan';

const NOW = '2026-08-01T00:00:00.000Z';

function record(
  patch: Partial<BacklinkLibraryRecord> = {},
): BacklinkLibraryRecord {
  return {
    id: 'record-0',
    collectionTaskId: 'task-1',
    projectId: 'project-1',
    targetDomain: 'target.example',
    sourceUrl: 'https://same.example/blog/post-0/',
    sourceDomain: 'same.example',
    linkType: 'text',
    activityStatus: 'active',
    newLostStatus: 'new',
    authorityScore: 10,
    followType: 'nofollow',
    rawMetrics: {},
    sourceIndex: 0,
    urlScore: 0,
    state: 'awaiting_probe',
    filterReason: '',
    dedupeWinnerId: '',
    pageTitle: '',
    commentAdapter: '',
    latestCommentAt: '',
    linkPlacement: '',
    probedAt: '',
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    ...patch,
  };
}

describe('domain probe planning', () => {
  it('uses the approved fixed limits', () => {
    expect(MAX_PROBES_PER_DOMAIN).toBe(3);
    expect(MAX_PROBES_PER_TASK).toBe(100);
    expect(PROBE_BATCH_SIZE).toBe(5);
  });

  it('keeps only the top three candidates per exact hostname', () => {
    const rows = [0, 1, 2, 3].map((sourceIndex) => record({
      id: `record-${sourceIndex}`,
      sourceUrl: `https://same.example/blog/post-${sourceIndex}/`,
      sourceIndex,
    }));

    const updates = prepareInitialProbeRecords(
      rows,
      '2026-08-01T00:00:00.000Z',
    );

    expect(updates.map(({ state, filterReason, dedupeWinnerId }) => ({
      state,
      filterReason,
      dedupeWinnerId,
    }))).toEqual([
      { state: 'awaiting_probe', filterReason: '', dedupeWinnerId: '' },
      { state: 'awaiting_probe', filterReason: '', dedupeWinnerId: '' },
      { state: 'awaiting_probe', filterReason: '', dedupeWinnerId: '' },
      {
        state: 'filtered_out',
        filterReason: 'domain_probe_limit',
        dedupeWinnerId: '',
      },
    ]);
  });

  it('selects at most one pending candidate per hostname per batch', () => {
    const targetRows = [
      record({ id: 'same-1', sourceIndex: 0 }),
      record({
        id: 'same-2',
        sourceUrl: 'https://same.example/blog/post-1/',
        sourceIndex: 1,
      }),
      record({
        id: 'other-1',
        sourceDomain: 'other.example',
        sourceUrl: 'https://other.example/blog/post/',
        sourceIndex: 2,
      }),
    ];

    const plan = buildProbeBatchPlan(
      targetRows,
      targetRows,
      '2026-08-01T00:00:00.000Z',
    );

    expect(plan.candidates.map(({ id }) => id)).toEqual([
      'same-1',
      'other-1',
    ]);
    expect(plan.updates).toEqual([]);
  });

  it('schedules distinct URL hostnames independently', () => {
    const targetRows = [
      record({
        id: 'www',
        sourceDomain: 'same.example',
        sourceUrl: 'https://www.same.example/blog/post/',
      }),
      record({
        id: 'community',
        sourceDomain: 'same.example',
        sourceUrl: 'https://community.same.example/blog/post/',
      }),
    ];

    const plan = buildProbeBatchPlan(
      targetRows,
      targetRows,
      '2026-08-01T00:00:00.000Z',
    );

    expect(plan.candidates.map(({ id }) => id)).toEqual([
      'community',
      'www',
    ]);
  });

  it('limits a batch to five different hostnames', () => {
    const targetRows = Array.from({ length: 7 }, (_, index) => record({
      id: `record-${index}`,
      sourceDomain: `host-${index}.example`,
      sourceUrl: `https://host-${index}.example/blog/post/`,
      sourceIndex: index,
    }));

    const plan = buildProbeBatchPlan(targetRows, targetRows, NOW);

    expect(plan.candidates).toHaveLength(5);
    expect(new Set(plan.candidates.map(({ sourceUrl }) => (
      new URL(sourceUrl).hostname
    ))).size).toBe(5);
  });

  it('deduplicates only unprobed records after an eligible winner exists', () => {
    const winner = record({
      id: 'winner',
      state: 'eligible',
      probedAt: '2026-08-01T00:00:00.000Z',
    });
    const realFailure = record({
      id: 'failed',
      state: 'ineligible',
      filterReason: 'no_comment_form',
      probedAt: '2026-08-01T00:00:00.000Z',
    });
    const pending = record({ id: 'pending', sourceIndex: 2 });
    const deferred = record({
      id: 'deferred',
      state: 'filtered_out',
      filterReason: 'domain_probe_limit',
      sourceIndex: 3,
    });

    const updates = dedupeAfterEligible(
      [winner, realFailure, pending, deferred],
      winner,
      '2026-08-01T00:01:00.000Z',
    );

    expect(updates.map(({ id, filterReason, dedupeWinnerId }) => ({
      id,
      filterReason,
      dedupeWinnerId,
    }))).toEqual([
      {
        id: 'pending',
        filterReason: 'domain_deduplicated',
        dedupeWinnerId: 'winner',
      },
      {
        id: 'deferred',
        filterReason: 'domain_deduplicated',
        dedupeWinnerId: 'winner',
      },
    ]);
  });

  it('cleans an existing eligible domain before selecting a new page', () => {
    const winner = record({
      id: 'winner',
      state: 'eligible',
      probedAt: NOW,
    });
    const pending = record({
      id: 'pending',
      sourceUrl: 'https://same.example/blog/pending/',
      sourceIndex: 1,
    });

    const plan = buildProbeBatchPlan(
      [winner, pending],
      [winner, pending],
      '2026-08-01T00:01:00.000Z',
    );

    expect(plan.candidates).toEqual([]);
    expect(plan.updates).toEqual([
      expect.objectContaining({
        id: 'pending',
        state: 'filtered_out',
        filterReason: 'domain_deduplicated',
        dedupeWinnerId: 'winner',
        probedAt: '',
      }),
    ]);
  });

  it('does not schedule a fourth automatic probe for one hostname', () => {
    const probed = [0, 1, 2].map((index) => record({
      id: `probed-${index}`,
      sourceUrl: `https://same.example/blog/probed-${index}/`,
      sourceIndex: index,
      state: 'ineligible',
      filterReason: 'no_comment_form',
      probedAt: NOW,
    }));
    const pending = record({
      id: 'pending-fourth',
      sourceUrl: 'https://same.example/blog/pending-fourth/',
      sourceIndex: 3,
    });

    const plan = buildProbeBatchPlan(
      [...probed, pending],
      [...probed, pending],
      '2026-08-01T00:01:00.000Z',
    );

    expect(plan.candidates).toEqual([]);
    expect(plan.updates).toEqual([
      expect.objectContaining({
        id: 'pending-fourth',
        state: 'filtered_out',
        filterReason: 'domain_probe_limit',
        probedAt: '',
        dedupeWinnerId: '',
      }),
    ]);
  });

  it('defers pending candidates after one hundred real task probes', () => {
    const probed = Array.from({ length: 100 }, (_, index) => record({
      id: `probed-${index}`,
      sourceDomain: `probed-${index}.example`,
      sourceUrl: `https://probed-${index}.example/blog/post/`,
      state: 'ineligible',
      filterReason: 'no_comment_form',
      probedAt: '2026-08-01T00:00:00.000Z',
    }));
    const pending = record({
      id: 'pending',
      sourceDomain: 'pending.example',
      sourceUrl: 'https://pending.example/blog/post/',
    });

    const plan = buildProbeBatchPlan(
      [...probed, pending],
      [pending],
      '2026-08-01T00:01:00.000Z',
    );

    expect(plan.candidates).toEqual([]);
    expect(plan.updates).toEqual([
      expect.objectContaining({
        id: 'pending',
        state: 'filtered_out',
        filterReason: 'global_probe_limit',
        probedAt: '',
        dedupeWinnerId: '',
      }),
    ]);
  });

  it('does not select more candidates than the remaining task budget', () => {
    const probed = Array.from({ length: 98 }, (_, index) => record({
      id: `probed-${index}`,
      sourceDomain: `probed-${index}.example`,
      sourceUrl: `https://probed-${index}.example/blog/post/`,
      state: 'ineligible',
      filterReason: 'no_comment_form',
      probedAt: NOW,
    }));
    const pending = Array.from({ length: 5 }, (_, index) => record({
      id: `pending-${index}`,
      sourceDomain: `pending-${index}.example`,
      sourceUrl: `https://pending-${index}.example/blog/post/`,
      sourceIndex: index,
    }));

    const plan = buildProbeBatchPlan(
      [...probed, ...pending],
      pending,
      '2026-08-01T00:01:00.000Z',
    );

    expect(plan.candidates).toHaveLength(2);
    expect(plan.updates).toEqual([]);
  });

  it('spends the final task budget on an article slug before a generic route', () => {
    const probed = Array.from({ length: 99 }, (_, index) => record({
      id: `probed-${index}`,
      sourceDomain: `probed-${index}.example`,
      sourceUrl: `https://probed-${index}.example/blog/post/`,
      state: 'ineligible',
      filterReason: 'no_comment_form',
      probedAt: NOW,
    }));
    const prepared = prepareInitialProbeRecords([
      record({
        id: 'generic-route',
        sourceDomain: 'knows.sbs',
        sourceUrl: 'https://knows.sbs/domain/domain/part/94747/',
      }),
      record({
        id: 'article-slug',
        sourceDomain: 'selfup-skool.com',
        sourceUrl: 'https://selfup-skool.com/openfront-how-to-play/',
      }),
    ], NOW);

    const plan = buildProbeBatchPlan(
      [...probed, ...prepared],
      prepared,
      '2026-08-01T00:01:00.000Z',
    );

    expect(plan.candidates.map(({ id }) => id)).toEqual(['article-slug']);
  });
});

import { describe, expect, it } from 'vitest';
import type { QueueStatus } from '../../src/core/models';
import { assertTransition } from '../../src/workflow/transitions';

const statuses: QueueStatus[] = [
  'pending',
  'claimed',
  'processing',
  'filled',
  'submitting',
  'published',
  'pending_moderation',
  'comment_published_link_removed',
  'submission_unknown',
  'skipped',
  'failed',
];

describe('V2 queue transitions', () => {
  it('has no new transition into the historical submitting state', () => {
    for (const from of statuses.filter((status) => status !== 'submitting')) {
      expect(() => assertTransition(from, 'submitting')).toThrow();
    }
  });

  it('keeps interrupted historical submitting rows readable but never retryable', () => {
    expect(() => assertTransition('submitting', 'submission_unknown')).not.toThrow();
    expect(() => assertTransition('submitting', 'failed')).not.toThrow();
    expect(() => assertTransition('submitting', 'processing')).toThrow();
    expect(() => assertTransition('processing', 'filled')).not.toThrow();
    expect(() => assertTransition('processing', 'pending')).not.toThrow();
  });
});

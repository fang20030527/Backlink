import type { QueueStatus } from '../core/models';

const TRANSITIONS: Readonly<Record<QueueStatus, readonly QueueStatus[]>> = {
  pending: ['claimed'],
  claimed: ['processing', 'pending'],
  processing: ['pending', 'filled', 'skipped', 'failed'],
  filled: [
    'published',
    'pending_moderation',
    'comment_published_link_removed',
    'submission_unknown',
    'skipped',
    'failed',
  ],
  // Historical rows remain readable and can only be closed as unknown or
  // failed. V2 contains no transition into this state.
  submitting: ['submission_unknown', 'failed'],
  published: [],
  pending_moderation: [],
  comment_published_link_removed: [],
  submission_unknown: [],
  skipped: [],
  failed: [],
};

export function assertTransition(from: QueueStatus, to: QueueStatus): void {
  if (!TRANSITIONS[from].includes(to)) {
    throw new Error(`Invalid queue transition: ${from} -> ${to}`);
  }
}

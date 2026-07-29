import type { QueueStatus } from '../core/models';

const TRANSITIONS: Readonly<Record<QueueStatus, readonly QueueStatus[]>> = {
  pending: ['claimed'],
  claimed: ['processing', 'pending'],
  processing: ['filled', 'published', 'skipped', 'failed'],
  filled: ['published', 'skipped', 'failed'],
  published: [],
  skipped: [],
  failed: [],
};

export function assertTransition(from: QueueStatus, to: QueueStatus): void {
  if (!TRANSITIONS[from].includes(to)) {
    throw new Error(`Invalid queue transition: ${from} -> ${to}`);
  }
}

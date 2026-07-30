import type { CollectionTaskStatus } from './models';

const ALLOWED_TRANSITIONS: Record<
  CollectionTaskStatus,
  ReadonlySet<CollectionTaskStatus>
> = {
  draft: new Set(['collecting', 'stopped']),
  collecting: new Set([
    'paused',
    'probing',
    'completed',
    'needs_attention',
    'stopped',
    'failed',
  ]),
  paused: new Set(['collecting', 'probing', 'stopped']),
  probing: new Set([
    'collecting',
    'paused',
    'completed',
    'needs_attention',
    'stopped',
    'failed',
  ]),
  needs_attention: new Set(['collecting', 'probing', 'stopped', 'failed']),
  completed: new Set(),
  stopped: new Set(),
  failed: new Set(),
};

export function assertCollectionTransition(
  from: CollectionTaskStatus,
  to: CollectionTaskStatus,
): void {
  if (!ALLOWED_TRANSITIONS[from].has(to)) {
    throw new Error(`Illegal collection transition: ${from} -> ${to}`);
  }
}

import { describe, expect, it } from 'vitest';
import { CollectionCaptureInbox } from '../../src/collection/capture-inbox';

describe('collection capture inbox', () => {
  it('delivers a capture that arrived before the waiter', async () => {
    const inbox = new CollectionCaptureInbox();
    expect(inbox.resolve('session-1', { rows: [1] })).toBe(true);

    await expect(inbox.wait('session-1', 100))
      .resolves.toEqual({ rows: [1] });
  });

  it('resolves one waiter once and rejects concurrent waiters', async () => {
    const inbox = new CollectionCaptureInbox();
    const waiting = inbox.wait('session-1', 100);

    await expect(inbox.wait('session-1', 100))
      .rejects.toThrow('Capture session already has a waiter');
    expect(inbox.resolve('session-1', { rows: [] })).toBe(true);
    expect(inbox.resolve('session-1', { rows: [2] })).toBe(false);
    await expect(waiting).resolves.toEqual({ rows: [] });
  });

  it('times out without leaving a stale waiter', async () => {
    const inbox = new CollectionCaptureInbox();
    await expect(inbox.wait('session-1', 5))
      .rejects.toThrow('capture_timeout');
    expect(inbox.resolve('session-1', { rows: [] })).toBe(true);
  });
});

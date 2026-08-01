import { afterEach, describe, expect, it, vi } from 'vitest';
import { CandidateTabGateway } from '../../src/platform/candidate-tab';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('candidate tab gateway', () => {
  it('fails closed when a candidate redirects to an unauthorized origin', async () => {
    const contains = vi.fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    const executeScript = vi.fn();
    const remove = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('chrome', {
      permissions: { contains },
      tabs: {
        create: vi.fn().mockResolvedValue({
          id: 42,
          status: 'loading',
          url: 'https://source.example/post',
        }),
        get: vi.fn().mockResolvedValue({
          id: 42,
          status: 'complete',
          url: 'https://redirected.example/post',
        }),
        remove,
      },
      scripting: { executeScript },
    });

    await expect(new CandidateTabGateway().probe(
      'https://source.example/post',
      {
        allowBodyLinkFallback: false,
        requireRecentComment: true,
        maxCommentAgeYears: 2,
        now: '2026-08-01T00:00:00.000Z',
      },
    )).rejects.toThrow('candidate_permission_missing');

    expect(contains).toHaveBeenNthCalledWith(1, {
      origins: ['https://source.example/*'],
    });
    expect(contains).toHaveBeenNthCalledWith(2, {
      origins: ['https://redirected.example/*'],
    });
    expect(executeScript).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith(42);
  });
});

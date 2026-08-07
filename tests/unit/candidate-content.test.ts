import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('candidate content script', () => {
  it('installs its listener on HTTP pages without crypto.randomUUID', async () => {
    const addListener = vi.fn();
    const getRandomValues = vi.fn((bytes: Uint8Array) => {
      bytes.fill(0x2a);
      return bytes;
    });
    const defineContentScript = vi.fn((definition) => definition);
    vi.stubGlobal('chrome', {
      runtime: {
        onMessage: { addListener },
      },
    });
    vi.stubGlobal('crypto', { getRandomValues });
    vi.stubGlobal('defineContentScript', defineContentScript);

    const entrypoint = await import('../../entrypoints/candidate.content');
    const definition = entrypoint.default as unknown as { main(): void };

    expect(() => definition.main()).not.toThrow();
    expect(getRandomValues).toHaveBeenCalledOnce();
    expect(addListener).toHaveBeenCalledOnce();
  });
});

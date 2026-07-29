import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseCaptureBridgeMessage } from '../../src/capture/bridge';
import { installNetworkCapture } from '../../src/capture/patch-network';

const originalFetch = window.fetch;

afterEach(() => {
  window.fetch = originalFetch;
});

describe('isolated-world bridge validation', () => {
  it('accepts a bounded batch only from a supported provider origin', () => {
    const message = {
      source: 'backlink-workflow-capture',
      version: 1,
      channel: crypto.randomUUID(),
      provider: 'ahrefs',
      batch: [{
        url: 'https://blog.example/article/',
        sourceDomain: 'blog.example',
        sourceType: 'ahrefs',
      }],
    };

    expect(parseCaptureBridgeMessage(message, 'https://app.ahrefs.com')).toEqual(message);
    expect(parseCaptureBridgeMessage(message, 'https://attacker.example')).toBeNull();
  });
});

describe('MAIN-world network capture', () => {
  it('copies matching fetch JSON without consuming the page response', async () => {
    const nativeFetch = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ data: { backlinks: [] } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ));
    window.fetch = nativeFetch;
    const emit = vi.fn();
    const uninstall = installNetworkCapture({
      shouldInspect: () => true,
      emit,
      maxBytes: 1_024,
    });

    const pageResponse = await window.fetch(
      'https://app.ahrefs.com/v4/stGetFreeBacklinksList',
      { method: 'POST' },
    );
    await vi.waitFor(() => expect(emit).toHaveBeenCalledOnce());

    await expect(pageResponse.json()).resolves.toEqual({ data: { backlinks: [] } });
    expect(emit).toHaveBeenCalledWith({
      url: 'https://app.ahrefs.com/v4/stGetFreeBacklinksList',
      method: 'POST',
      json: { data: { backlinks: [] } },
    });

    uninstall();
    expect(window.fetch).toBe(nativeFetch);
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  installPersistentMirrorCaptureInMain,
  persistentCaptureEnvelope,
} from '../../src/platform/mirror-persistent-capture';

const MARKER = '__backlinkPersistentMirrorCaptureInstalled__';

afterEach(() => {
  delete (window as unknown as Record<string, unknown>)[MARKER];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('navigation-persistent mirror capture', () => {
  it('emits a raw Semrush payload without embedding a stale task session', async () => {
    const nativeFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      data: { rows: [{ source_url: 'https://example.com/post' }] },
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }));
    Object.defineProperty(window, 'fetch', {
      configurable: true,
      writable: true,
      value: nativeFetch,
    });
    const postMessage = vi.spyOn(window, 'postMessage');

    installPersistentMirrorCaptureInMain();
    await window.fetch(
      '/backlinks/webapi2?action=report&type=backlinks&target=openfront.io',
    );
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalled());

    expect(postMessage).toHaveBeenLastCalledWith({
      source: 'backlink-persistent-mirror-capture',
      type: 'MIRROR_CAPTURE_PAYLOAD',
      origin: window.location.origin,
      endpoint:
        `${window.location.origin}/backlinks/webapi2?action=report&type=backlinks&target=openfront.io`,
      json: {
        data: { rows: [{ source_url: 'https://example.com/post' }] },
      },
    }, window.location.origin);
  });

  it('emits a Semrush XHR payload when the response type is json', () => {
    const json = {
      data: { rows: [{ source_url: 'https://example.com/json-response' }] },
    };
    class JsonResponseXhr extends EventTarget {
      status = 200;
      responseType = 'json';
      response = json;

      get responseText(): string {
        throw new DOMException(
          'The object does not support the operation or argument.',
          'InvalidStateError',
        );
      }

      open(): void {}

      send(): void {
        this.dispatchEvent(new Event('loadend'));
      }
    }
    vi.stubGlobal(
      'XMLHttpRequest',
      JsonResponseXhr as unknown as typeof XMLHttpRequest,
    );
    const postMessage = vi.spyOn(window, 'postMessage');

    installPersistentMirrorCaptureInMain();
    const request = new XMLHttpRequest();
    request.open(
      'GET',
      '/analytics/backlinks/webapi2?action=report&type=backlinks&target=openfront.io',
    );
    request.send();

    expect(postMessage).toHaveBeenLastCalledWith({
      source: 'backlink-persistent-mirror-capture',
      type: 'MIRROR_CAPTURE_PAYLOAD',
      origin: window.location.origin,
      endpoint:
        `${window.location.origin}/analytics/backlinks/webapi2?action=report&type=backlinks&target=openfront.io`,
      json,
    }, window.location.origin);
  });

  it('ignores an empty JSON XHR payload', () => {
    class EmptyJsonResponseXhr extends EventTarget {
      status = 200;
      responseType = 'json';
      response = null;

      get responseText(): string {
        throw new DOMException(
          'The object does not support the operation or argument.',
          'InvalidStateError',
        );
      }

      open(): void {}

      send(): void {
        this.dispatchEvent(new Event('loadend'));
      }
    }
    vi.stubGlobal(
      'XMLHttpRequest',
      EmptyJsonResponseXhr as unknown as typeof XMLHttpRequest,
    );
    const postMessage = vi.spyOn(window, 'postMessage');

    installPersistentMirrorCaptureInMain();
    const request = new XMLHttpRequest();
    request.open(
      'GET',
      '/analytics/backlinks/webapi2?action=report&type=backlinks&target=openfront.io',
    );
    request.send();

    expect(postMessage).not.toHaveBeenCalled();
  });

  it('adds only the active same-origin task session in the isolated bridge', () => {
    const payload = {
      source: 'backlink-persistent-mirror-capture',
      type: 'MIRROR_CAPTURE_PAYLOAD',
      origin: 'https://mirror.example',
      endpoint:
        'https://mirror.example/backlinks/webapi2?action=report&type=backlinks&target=openfront.io',
      json: { data: { rows: [] } },
    };
    const session = {
      workTabId: 42,
      taskId: 'task-current',
      sessionId: 'session-current',
      origin: 'https://mirror.example',
      maxBytes: 5_000_000,
    };

    expect(persistentCaptureEnvelope(
      payload,
      session,
      'https://mirror.example',
    )).toEqual({
      type: 'MIRROR_CAPTURE',
      taskId: 'task-current',
      sessionId: 'session-current',
      origin: 'https://mirror.example',
      endpoint: payload.endpoint,
      json: payload.json,
    });
    expect(persistentCaptureEnvelope(
      payload,
      session,
      'https://attacker.example',
    )).toBeNull();
  });
});

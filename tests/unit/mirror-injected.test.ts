import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  installMirrorCaptureInMain,
  queryMirrorDomainInPage,
} from '../../src/platform/mirror-injected';

const MARKER = '__backlinkMirrorCaptureInstalled__';

afterEach(() => {
  delete (window as unknown as Record<string, unknown>)[MARKER];
  vi.restoreAllMocks();
});

describe('in-page mirror capture', () => {
  it('runs domain submission as a self-contained injected function', () => {
    document.body.innerHTML = `
      <form>
        <input name="target" aria-label="Domain">
        <button type="submit" aria-label="Search backlinks">Search</button>
      </form>
    `;
    const submit = vi.fn((event: Event) => event.preventDefault());
    document.querySelector('form')!.addEventListener('submit', submit);
    const injected = Function(
      `return (${queryMirrorDomainInPage.toString()})`,
    )() as typeof queryMirrorDomainInPage;

    expect(injected({
      domain: 'example.com',
      search: { strategy: 'css', value: '[name="target"]' },
      submit: {
        strategy: 'css',
        value: '[aria-label="Search backlinks"]',
      },
    })).toBe('submitted');
    expect(document.querySelector<HTMLInputElement>('[name="target"]')?.value)
      .toBe('example.com');
    expect(submit).toHaveBeenCalledOnce();
  });

  it('uses the latest task session after capture is reinstalled', async () => {
    const response = () => new Response(JSON.stringify({
      data: { rows: [] },
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
    const nativeFetch = vi.fn().mockImplementation(async () => response());
    Object.defineProperty(window, 'fetch', {
      configurable: true,
      writable: true,
      value: nativeFetch,
    });
    const postMessage = vi.spyOn(window, 'postMessage');

    installMirrorCaptureInMain({
      taskId: 'task-old',
      sessionId: 'session-old',
      origin: window.location.origin,
      maxBytes: 5_000_000,
    });
    installMirrorCaptureInMain({
      taskId: 'task-new',
      sessionId: 'session-new',
      origin: window.location.origin,
      maxBytes: 5_000_000,
    });

    await window.fetch('/backlinks/webapi2?target=example.com');
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalled());

    expect(postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        taskId: 'task-new',
        sessionId: 'session-new',
      }),
      window.location.origin,
    );
  });
});

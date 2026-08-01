import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  discoverMirrorLocatorsInPage,
  installMirrorCaptureInMain,
  pickMirrorLocatorInPage,
  queryMirrorDomainInPage,
} from '../../src/platform/mirror-injected';

const MARKER = '__backlinkMirrorCaptureInstalled__';

afterEach(() => {
  delete (window as unknown as Record<string, unknown>)[MARKER];
  vi.restoreAllMocks();
});

describe('in-page mirror capture', () => {
  it('picks an input that is identified only by its placeholder', async () => {
    document.body.innerHTML = '<input placeholder="输入域名或 URL">';
    const input = document.querySelector('input')!;

    const locatorPromise = pickMirrorLocatorInPage();
    input.dispatchEvent(new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
    }));

    await expect(locatorPromise).resolves.toEqual({
      strategy: 'css',
      value: '[placeholder="输入域名或 URL"]',
    });
  });

  it('anchors a repeated placeholder to a unique stable parent', async () => {
    document.body.innerHTML = `
      <section data-testid="primary-search">
        <input placeholder="输入域名或 URL">
      </section>
      <section data-testid="footer-search">
        <input placeholder="输入域名或 URL">
      </section>
    `;
    const input = document.querySelector(
      '[data-testid="primary-search"] input',
    )!;

    const locatorPromise = pickMirrorLocatorInPage();
    input.dispatchEvent(new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
    }));
    const locator = await locatorPromise;

    expect(locator?.strategy).toBe('css');
    expect(document.querySelector(locator?.value ?? '')).toBe(input);
  });

  it('rejects a repeated placeholder without a unique stable parent', async () => {
    document.body.innerHTML = `
      <section><input placeholder="输入域名或 URL"></section>
      <section><input placeholder="输入域名或 URL"></section>
    `;
    const input = document.querySelector('input')!;

    const locatorPromise = pickMirrorLocatorInPage();
    input.dispatchEvent(new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
    }));

    await expect(locatorPromise).resolves.toBeNull();
  });

  it('escapes quotes and backslashes in a placeholder locator', async () => {
    document.body.innerHTML = '';
    const input = document.createElement('input');
    input.setAttribute('placeholder', '域名 "A\\B"');
    document.body.append(input);

    const locatorPromise = pickMirrorLocatorInPage();
    input.dispatchEvent(new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
    }));
    const locator = await locatorPromise;

    expect(locator?.strategy).toBe('css');
    expect(document.querySelector(locator?.value ?? '')).toBe(input);
  });

  it('discovers the primary Semrush search controls among repeated forms', () => {
    document.body.innerHTML = `
      <section role="region" aria-label="反向链接分析标题">
        <div role="form" aria-label="报告设置" data-slot="primary">
          <div id="igc-ui-kit-r0-trigger" data-ui-name="Select.Trigger">
            <input
              role="combobox"
              data-ui-name="Input.Value"
              placeholder="输入域名或 URL"
            >
          </div>
          <button>分析</button>
        </div>
        <article>
          <div role="form" aria-label="报告设置" data-slot="article">
            <div id="igc-ui-kit-r1-trigger" data-ui-name="Select.Trigger">
              <input
                role="combobox"
                data-ui-name="Input.Value"
                placeholder="输入域名或 URL"
              >
            </div>
            <button>分析</button>
          </div>
        </article>
        <footer>
          <div role="form" aria-label="报告设置" data-slot="footer">
            <div id="igc-ui-kit-r2-trigger" data-ui-name="Select.Trigger">
              <input
                role="combobox"
                data-ui-name="Input.Value"
                placeholder="输入域名或 URL"
              >
            </div>
            <button>分析</button>
          </div>
        </footer>
      </section>
    `;
    const inputs = [
      ...document.querySelectorAll<HTMLInputElement>(
        '[placeholder="输入域名或 URL"]',
      ),
    ];
    vi.spyOn(inputs[0]!, 'getBoundingClientRect').mockReturnValue({
      width: 320,
      height: 40,
      top: 200,
      right: 520,
      bottom: 240,
      left: 200,
    } as DOMRect);
    for (const input of inputs.slice(1)) {
      vi.spyOn(input, 'getBoundingClientRect').mockReturnValue({
        width: 320,
        height: 40,
        top: 1200,
        right: 520,
        bottom: 1240,
        left: 200,
      } as DOMRect);
    }
    const primaryInput = document.querySelector(
      '[data-slot="primary"] input',
    );
    const primaryButton = document.querySelector(
      '[data-slot="primary"] button',
    );

    const locators = discoverMirrorLocatorsInPage();

    expect(locators.search?.strategy).toBe('css');
    expect(document.querySelector(locators.search?.value ?? ''))
      .toBe(primaryInput);
    expect(locators.submit?.strategy).toBe('css');
    expect(document.querySelector(locators.submit?.value ?? ''))
      .toBe(primaryButton);
  });

  it('prefers the Semrush global domain search over the report filter', () => {
    document.body.innerHTML = `
      <form id="snav-global-searchbar">
        <input
          role="combobox"
          data-ui-name="Input.Value"
          placeholder="输入您的任务、网站或关键词"
        >
        <button aria-label="搜索">搜索</button>
      </form>
      <div role="form" aria-label="筛选器">
        <input
          data-ui-name="Input.Value"
          placeholder="按标题或 URL 筛选"
        >
        <button aria-label="提交">提交</button>
      </div>
    `;
    const globalInput = document.querySelector(
      '#snav-global-searchbar input',
    );
    const globalButton = document.querySelector(
      '#snav-global-searchbar button',
    );

    const locators = discoverMirrorLocatorsInPage();

    expect(locators.search?.strategy).toBe('css');
    expect(document.querySelector(locators.search?.value ?? ''))
      .toBe(globalInput);
    expect(locators.submit?.strategy).toBe('css');
    expect(document.querySelector(locators.submit?.value ?? ''))
      .toBe(globalButton);
  });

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

  it('rejects a saved CSS search locator after it becomes ambiguous', () => {
    document.body.innerHTML = `
      <input name="target">
      <input name="target">
      <button data-testid="submit">分析</button>
    `;

    expect(queryMirrorDomainInPage({
      domain: 'openfront.io',
      search: { strategy: 'css', value: '[name="target"]' },
      submit: { strategy: 'css', value: '[data-testid="submit"]' },
    })).toBe('needs_search_locator');
    expect([
      ...document.querySelectorAll<HTMLInputElement>('[name="target"]'),
    ].every((input) => input.value === '')).toBe(true);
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

    await window.fetch(
      '/backlinks/webapi2?action=report&type=backlinks&target=example.com',
    );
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

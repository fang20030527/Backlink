import type { ElementLocator } from './mirror-locators';

export interface InjectedCaptureInput {
  taskId: string;
  sessionId: string;
  origin: string;
  maxBytes: number;
}

export function installMirrorCaptureInMain(
  input: InjectedCaptureInput,
): void {
  const isBacklinkListEndpoint = (endpoint: string) => {
    const url = new URL(endpoint, location.href);
    return (
      url.pathname.toLowerCase().includes('/backlinks/webapi2')
      && url.searchParams.get('action') === 'report'
      && url.searchParams.get('type') === 'backlinks'
    );
  };
  const marker = '__backlinkMirrorCaptureInstalled__';
  const markedWindow = window as unknown as Window & Record<string, unknown>;
  const installed = markedWindow[marker];
  if (
    installed
    && typeof installed === 'object'
    && Object.hasOwn(installed, 'input')
  ) {
    (installed as { input: InjectedCaptureInput }).input = input;
    return;
  }
  if (installed) return;
  const state = { input };
  markedWindow[marker] = state;

  const emitResponse = async (endpoint: string, response: Response) => {
    const current = state.input;
    if (
      !response.ok
      || !isBacklinkListEndpoint(endpoint)
    ) return;
    try {
      const text = await response.clone().text();
      if (new TextEncoder().encode(text).byteLength > current.maxBytes) return;
      window.postMessage({
        source: 'backlink-mirror-capture',
        type: 'MIRROR_CAPTURE',
        taskId: current.taskId,
        sessionId: current.sessionId,
        origin: current.origin,
        endpoint: new URL(endpoint, location.href).href,
        json: JSON.parse(text) as unknown,
      }, current.origin);
    } catch {
      // A non-JSON or unreadable response is ignored.
    }
  };

  const nativeFetch = window.fetch;
  window.fetch = async (...args) => {
    const response = await nativeFetch(...args);
    const endpoint = args[0] instanceof Request
      ? args[0].url
      : String(args[0]);
    void emitResponse(endpoint, response);
    return response;
  };

  const nativeOpen = XMLHttpRequest.prototype.open;
  const endpointKey = '__backlinkMirrorEndpoint__';
  XMLHttpRequest.prototype.open = function patchedOpen(
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ): void {
    (this as XMLHttpRequest & Record<string, unknown>)[endpointKey] = String(url);
    (nativeOpen as unknown as (...args: unknown[]) => void).apply(
      this,
      [method, url, ...rest],
    );
  };
  const nativeSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function patchedSend(
    body?: Document | XMLHttpRequestBodyInit | null,
  ): void {
    this.addEventListener('loadend', () => {
      const current = state.input;
      const endpoint = (
        this as XMLHttpRequest & Record<string, unknown>
      )[endpointKey];
      if (
        typeof endpoint !== 'string'
        || this.status < 200
        || this.status >= 300
        || !isBacklinkListEndpoint(endpoint)
      ) return;
      try {
        const text = typeof this.responseText === 'string'
          ? this.responseText
          : '';
        if (new TextEncoder().encode(text).byteLength > current.maxBytes) return;
        window.postMessage({
          source: 'backlink-mirror-capture',
          type: 'MIRROR_CAPTURE',
          taskId: current.taskId,
          sessionId: current.sessionId,
          origin: current.origin,
          endpoint: new URL(endpoint, location.href).href,
          json: JSON.parse(text) as unknown,
        }, current.origin);
      } catch {
        // A non-JSON or unreadable response is ignored.
      }
    }, { once: true });
    nativeSend.call(this, body);
  };
}

export function discoverMirrorLocatorsInPage(): {
  search: ElementLocator | null;
  submit: ElementLocator | null;
  next: ElementLocator | null;
} {
  const visible = (element: Element) => {
    if (!(element instanceof HTMLElement)) return false;
    return !(
      element.hidden
      || element.getAttribute('aria-hidden') === 'true'
      || element.getAttribute('aria-disabled') === 'true'
      || element.hasAttribute('disabled')
      || element.style.display === 'none'
      || element.style.visibility === 'hidden'
    );
  };
  const text = (element: Element) => [
    element.id,
    element.getAttribute('name'),
    element.getAttribute('aria-label'),
    element.getAttribute('placeholder'),
    element.getAttribute('title'),
    element.textContent,
  ].filter(Boolean).join(' ').toLowerCase();
  const ancestorText = (element: Element) => {
    const values: Array<string | null> = [];
    let ancestor = element.parentElement;
    for (let depth = 0; ancestor && depth < 12; depth += 1) {
      values.push(
        ancestor.id,
        ancestor.getAttribute('role'),
        ancestor.getAttribute('data-testid'),
        ancestor.getAttribute('data-test'),
        ancestor.getAttribute('data-ui-name'),
        ancestor.getAttribute('data-qa'),
        ancestor.getAttribute('aria-label'),
      );
      ancestor = ancestor.parentElement;
    }
    return values.filter(Boolean).join(' ').toLowerCase();
  };
  const viewportScore = (element: Element) => {
    const rect = element.getBoundingClientRect();
    return (
      rect.width > 0
      && rect.height > 0
      && rect.bottom > 0
      && rect.right > 0
      && rect.top < window.innerHeight
      && rect.left < window.innerWidth
    ) ? 6 : 0;
  };
  const best = <T extends Element>(
    elements: T[],
    scorer: (element: T) => number,
    minimum: number,
  ): T | null => {
    const ranked = elements.map((element) => ({
      element,
      score: scorer(element),
    })).sort((left, right) => right.score - left.score);
    const first = ranked[0];
    if (!first || first.score < minimum || ranked[1]?.score === first.score) {
      return null;
    }
    return first.element;
  };
  const locator = (element: Element | null): ElementLocator | null => {
    if (!element) return null;
    const escaped = (value: string) => (
      value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')
    );
    const attributes = [
      'id',
      'name',
      'data-testid',
      'data-test',
      'data-ui-name',
      'data-qa',
      'aria-label',
    ];
    const uniqueAttributeSelector = (
      candidate: Element,
    ): string | null => {
      for (const attribute of attributes) {
        const value = candidate.getAttribute(attribute);
        if (!value) continue;
        const selector = `[${attribute}="${escaped(value)}"]`;
        const matches = [...document.querySelectorAll(selector)];
        if (matches.length === 1 && matches[0] === candidate) return selector;
      }
      return null;
    };
    const direct = uniqueAttributeSelector(element);
    if (direct) return { strategy: 'css', value: direct };

    const placeholder = element.getAttribute('placeholder');
    if (placeholder) {
      const value = `[placeholder="${escaped(placeholder)}"]`;
      const matches = [...document.querySelectorAll(value)];
      if (matches.length === 1 && matches[0] === element) {
        return { strategy: 'css', value };
      }
    }

    let ancestor = element.parentElement;
    while (ancestor && ancestor !== document.body) {
      const anchor = uniqueAttributeSelector(ancestor);
      if (anchor) {
        const segments: string[] = [];
        let current: Element | null = element;
        while (current && current !== ancestor) {
          const parent: Element | null = current.parentElement;
          if (!parent) break;
          const tag = current.tagName.toLowerCase();
          const sameTag = [...parent.children].filter(
            (child) => child.tagName === current?.tagName,
          );
          segments.unshift(
            `${tag}:nth-of-type(${sameTag.indexOf(current) + 1})`,
          );
          current = parent;
        }
        if (current === ancestor) {
          const value = `${anchor} > ${segments.join(' > ')}`;
          const matches = [...document.querySelectorAll(value)];
          if (matches.length === 1 && matches[0] === element) {
            return { strategy: 'css', value };
          }
        }
      }
      ancestor = ancestor.parentElement;
    }

    const role = element.getAttribute('role')
      || (element.tagName === 'BUTTON' ? 'button' : '')
      || (element.tagName === 'A' ? 'link' : '');
    const content = element.textContent?.trim() ?? '';
    if (!role || !content) return null;
    const selector = role === 'button'
      ? '[role="button"],button'
      : role === 'link'
        ? '[role="link"],a'
        : `[role="${escaped(role)}"]`;
    const matches = [...document.querySelectorAll(selector)].filter(
      (candidate) => candidate.textContent?.trim() === content,
    );
    return matches.length === 1 && matches[0] === element
      ? { strategy: 'role_text', role, value: content }
      : null;
  };

  const inputs = [...document.querySelectorAll<HTMLInputElement>('input')]
    .filter((input) => (
      visible(input)
      && !['hidden', 'email', 'password', 'checkbox', 'radio']
        .includes(input.type.toLowerCase())
    ));
  const search = best(inputs, (input) => {
    const content = text(input);
    const ancestors = ancestorText(input);
    return (
      (/(?:domain|target|website|网址|域名|网站)/.test(content) ? 8 : 0)
      + (/(?:url|search|查询|搜索)/.test(content) ? 4 : 0)
      + (/(?:backlink|反向链接)/.test(ancestors) ? 4 : 0)
      + (/(?:global.?search|searchbar|全局搜索)/.test(ancestors) ? 6 : 0)
      - (/(?:filter|筛选)/.test(ancestors) ? 8 : 0)
      + (/(?:primary|main|主要|标题)/.test(ancestors) ? 2 : 0)
      + viewportScore(input)
      + (input.getAttribute('role') === 'combobox' ? 2 : 0)
      + (input.type === 'search' ? 3 : 0)
      + (input.form ? 2 : 0)
    );
  }, 4);
  const submitScope = search?.form
    ?? search?.closest('form,[role="form"]')
    ?? document;
  const submit = best([
    ...submitScope.querySelectorAll<HTMLElement>(
      'button, input[type="submit"], [role="button"]',
    ),
  ].filter(visible), (element) => {
    const content = text(element);
    return (
      (/(?:search|submit|query|查询|搜索|分析)/.test(content) ? 7 : 0)
      + (
        element instanceof HTMLButtonElement && element.type === 'submit'
          ? 3
          : 0
      )
      + (
        element instanceof HTMLInputElement && element.type === 'submit'
          ? 3
          : 0
      )
    );
  }, 3);
  const next = best([
    ...document.querySelectorAll<HTMLElement>(
      'button, a, [role="button"], [role="link"]',
    ),
  ].filter(visible), (element) => {
    const content = text(element).trim();
    return (
      (/(?:next|下一页|后页)/.test(content) ? 8 : 0)
      + (/(?:^|\s)(?:›|»)(?:\s|$)/.test(content) ? 5 : 0)
      + (element.getAttribute('rel') === 'next' ? 8 : 0)
    );
  }, 5);
  return {
    search: locator(search),
    submit: locator(submit),
    next: locator(next),
  };
}

export function installMirrorBridgeInIsolated(
  input: Pick<InjectedCaptureInput, 'taskId' | 'sessionId' | 'origin'>,
): void {
  window.addEventListener('message', (event) => {
    if (
      event.source !== window
      || event.origin !== input.origin
      || !event.data
      || typeof event.data !== 'object'
    ) return;
    const data = event.data as Record<string, unknown>;
    if (
      data.source !== 'backlink-mirror-capture'
      || data.type !== 'MIRROR_CAPTURE'
      || data.taskId !== input.taskId
      || data.sessionId !== input.sessionId
      || data.origin !== input.origin
      || typeof data.endpoint !== 'string'
    ) return;
    void chrome.runtime.sendMessage({
      type: 'MIRROR_CAPTURE',
      taskId: input.taskId,
      sessionId: input.sessionId,
      origin: input.origin,
      endpoint: data.endpoint,
      json: data.json,
    }).catch(() => undefined);
  });
}

export function queryMirrorDomainInPage(input: {
  domain: string;
  search: ElementLocator | null;
  submit: ElementLocator | null;
}): 'submitted' | 'needs_search_locator' | 'needs_submit_locator' {
  const resolveLocator = (locator: ElementLocator | null): Element | null => {
    if (!locator) return null;
    if (locator.strategy === 'css') {
      try {
        const matches = document.querySelectorAll(locator.value);
        return matches.length === 1 ? matches[0] ?? null : null;
      } catch {
        return null;
      }
    }
    const selector = locator.role === 'button'
      ? '[role="button"],button'
      : locator.role === 'link'
        ? '[role="link"],a'
        : `[role="${locator.role}"]`;
    return [...document.querySelectorAll(selector)].find((element) => (
      element.textContent?.trim() === locator.value
    )) ?? null;
  };
  const search = resolveLocator(input.search);
  if (!(search instanceof HTMLInputElement)) return 'needs_search_locator';
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )?.set;
  setter?.call(search, input.domain);
  search.dispatchEvent(new Event('input', { bubbles: true }));
  search.dispatchEvent(new Event('change', { bubbles: true }));
  const submit = resolveLocator(input.submit);
  if (submit instanceof HTMLElement) {
    submit.click();
    return 'submitted';
  }
  if (search.form) {
    search.form.requestSubmit();
    return 'submitted';
  }
  return 'needs_submit_locator';
}

export function clickNextPageInPage(
  locator: ElementLocator | null,
): 'clicked' | 'done' {
  const resolveLocator = (value: ElementLocator | null): Element | null => {
    if (!value) return null;
    if (value.strategy === 'css') {
      try {
        const matches = document.querySelectorAll(value.value);
        return matches.length === 1 ? matches[0] ?? null : null;
      } catch {
        return null;
      }
    }
    const selector = value.role === 'button'
      ? '[role="button"],button'
      : value.role === 'link'
        ? '[role="link"],a'
        : `[role="${value.role}"]`;
    return [...document.querySelectorAll(selector)].find((candidate) => (
      candidate.textContent?.trim() === value.value
    )) ?? null;
  };
  const element = resolveLocator(locator);
  if (
    !(element instanceof HTMLElement)
    || element.hasAttribute('disabled')
    || element.getAttribute('aria-disabled') === 'true'
  ) return 'done';
  element.click();
  return 'clicked';
}

export function pickMirrorLocatorInPage(): Promise<ElementLocator | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    Object.assign(overlay.style, {
      position: 'fixed',
      pointerEvents: 'none',
      border: '2px solid #2563eb',
      zIndex: '2147483647',
      display: 'none',
    });
    document.documentElement.append(overlay);

    const move = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const rect = target.getBoundingClientRect();
      Object.assign(overlay.style, {
        display: 'block',
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
      });
    };
    const cleanup = () => {
      document.removeEventListener('mousemove', move, true);
      document.removeEventListener('click', click, true);
      document.removeEventListener('keydown', keydown, true);
      overlay.remove();
    };
    const locatorFor = (element: Element): ElementLocator | null => {
      const escaped = (value: string) => (
        value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')
      );
      const attributes = [
        'id',
        'name',
        'data-testid',
        'data-test',
        'data-ui-name',
        'data-qa',
        'aria-label',
      ];
      const uniqueAttributeSelector = (
        candidate: Element,
      ): string | null => {
        for (const attribute of attributes) {
          const value = candidate.getAttribute(attribute);
          if (!value) continue;
          const selector = `[${attribute}="${escaped(value)}"]`;
          const matches = [...document.querySelectorAll(selector)];
          if (matches.length === 1 && matches[0] === candidate) {
            return selector;
          }
        }
        return null;
      };
      const direct = uniqueAttributeSelector(element);
      if (direct) return { strategy: 'css', value: direct };

      const placeholder = element.getAttribute('placeholder');
      if (placeholder) {
        const value = `[placeholder="${escaped(placeholder)}"]`;
        const matches = [...document.querySelectorAll(value)];
        if (matches.length === 1 && matches[0] === element) {
          return { strategy: 'css', value };
        }
      }

      let ancestor = element.parentElement;
      while (ancestor && ancestor !== document.body) {
        const anchor = uniqueAttributeSelector(ancestor);
        if (anchor) {
          const segments: string[] = [];
          let current: Element | null = element;
          while (current && current !== ancestor) {
            const parent: Element | null = current.parentElement;
            if (!parent) break;
            const tag = current.tagName.toLowerCase();
            const sameTag = [...parent.children].filter(
              (child) => child.tagName === current?.tagName,
            );
            segments.unshift(
              `${tag}:nth-of-type(${sameTag.indexOf(current) + 1})`,
            );
            current = parent;
          }
          if (current === ancestor) {
            const value = `${anchor} > ${segments.join(' > ')}`;
            const matches = [...document.querySelectorAll(value)];
            if (matches.length === 1 && matches[0] === element) {
              return { strategy: 'css', value };
            }
          }
        }
        ancestor = ancestor.parentElement;
      }

      const role = element.getAttribute('role')
        || (element.tagName === 'BUTTON' ? 'button' : '')
        || (element.tagName === 'A' ? 'link' : '');
      const text = element.textContent?.trim() ?? '';
      if (!role || !text) return null;
      const selector = role === 'button'
        ? '[role="button"],button'
        : role === 'link'
          ? '[role="link"],a'
          : `[role="${escaped(role)}"]`;
      const matches = [...document.querySelectorAll(selector)].filter(
        (candidate) => candidate.textContent?.trim() === text,
      );
      return matches.length === 1 && matches[0] === element
        ? { strategy: 'role_text', role, value: text }
        : null;
    };
    const click = (event: MouseEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      const target = event.target;
      const locator = target instanceof Element ? locatorFor(target) : null;
      cleanup();
      resolve(locator);
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      cleanup();
      resolve(null);
    };
    document.addEventListener('mousemove', move, true);
    document.addEventListener('click', click, true);
    document.addEventListener('keydown', keydown, true);
  });
}

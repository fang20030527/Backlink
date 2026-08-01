import { describe, expect, it } from 'vitest';
import {
  elementLocator,
  findNextPageControl,
  findSearchInput,
  findSubmitControl,
  locateElement,
  MirrorProfileStore,
} from '../../src/platform/mirror-locators';

class MemoryArea {
  values: Record<string, unknown> = {};

  async get(key: string): Promise<Record<string, unknown>> {
    return { [key]: this.values[key] };
  }

  async set(items: Record<string, unknown>): Promise<void> {
    Object.assign(this.values, items);
  }
}

describe('mirror locator discovery', () => {
  it('prefers a visible domain search input inside a form', () => {
    document.body.innerHTML = `
      <form>
        <input name="target" aria-label="Domain">
        <button>Search</button>
      </form>
      <input name="email">
    `;
    expect(findSearchInput(document)?.getAttribute('name')).toBe('target');
  });

  it('requires manual selection for tied low-confidence candidates', () => {
    document.body.innerHTML = '<input><input>';
    expect(findSearchInput(document)).toBeNull();
  });

  it('finds a semantic enabled next-page control', () => {
    document.body.innerHTML = `
      <button disabled>Next</button>
      <a aria-label="下一页" href="?page=2">›</a>
    `;
    expect(findNextPageControl(document)?.getAttribute('aria-label'))
      .toBe('下一页');
  });

  it('scopes submit discovery to an ARIA form around the search input', () => {
    document.body.innerHTML = `
      <div role="form" aria-label="报告设置">
        <input placeholder="输入域名或 URL">
        <button>分析</button>
      </div>
      <div role="form" aria-label="报告设置">
        <input placeholder="输入域名或 URL">
        <button>分析</button>
      </div>
    `;
    const search = document.querySelector('input')!;

    expect(findSubmitControl(document, search))
      .toBe(document.querySelector('button'));
  });

  it('generates stable locators without nth-child paths', () => {
    document.body.innerHTML = `
      <form data-testid="domain-form">
        <input name="target" aria-label="Domain">
      </form>
    `;
    const input = document.querySelector('input')!;
    const locator = elementLocator(input);

    expect(JSON.stringify(locator)).not.toContain('nth-child');
    expect(locateElement(document, locator)).toBe(input);
  });

  it('uses a unique placeholder and resolves it back to the selected input', () => {
    document.body.innerHTML = '<input placeholder="输入域名或 URL">';
    const input = document.querySelector('input')!;
    const locator = elementLocator(input);

    expect(locator).toEqual({
      strategy: 'css',
      value: '[placeholder="输入域名或 URL"]',
    });
    expect(locateElement(document, locator)).toBe(input);
  });

  it('anchors repeated placeholders to a unique stable parent', () => {
    document.body.innerHTML = `
      <section data-ui-name="primary-search">
        <div><input placeholder="输入域名或 URL"></div>
      </section>
      <section data-ui-name="footer-search">
        <div><input placeholder="输入域名或 URL"></div>
      </section>
    `;
    const input = document.querySelector(
      '[data-ui-name="primary-search"] input',
    )!;
    const locator = elementLocator(input);

    expect(locator.strategy).toBe('css');
    expect(locateElement(document, locator)).toBe(input);
  });

  it('rejects repeated placeholders without a unique stable parent', () => {
    document.body.innerHTML = `
      <section><input placeholder="输入域名或 URL"></section>
      <section><input placeholder="输入域名或 URL"></section>
    `;

    expect(() => elementLocator(document.querySelector('input')!))
      .toThrow('无法为所选元素生成稳定定位器');
  });

  it('escapes quotes and backslashes and still resolves the exact element', () => {
    document.body.innerHTML = '';
    const input = document.createElement('input');
    input.setAttribute('placeholder', '域名 "A\\B"');
    document.body.append(input);

    const locator = elementLocator(input);

    expect(locateElement(document, locator)).toBe(input);
  });

  it('rejects a stored CSS locator after it becomes ambiguous', () => {
    document.body.innerHTML = `
      <input name="target">
      <input name="target">
    `;

    expect(locateElement(document, {
      strategy: 'css',
      value: '[name="target"]',
    })).toBeNull();
  });

  it('stores profiles separately by mirror Origin', async () => {
    const store = new MirrorProfileStore(new MemoryArea());
    await store.save({
      origin: 'https://one.example',
      searchInputLocator: { strategy: 'css', value: '[name="target"]' },
      submitLocator: null,
      nextPageLocator: null,
      updatedAt: '2026-07-30T00:00:00.000Z',
    });

    await expect(store.get('https://one.example')).resolves.toMatchObject({
      origin: 'https://one.example',
    });
    await expect(store.get('https://two.example')).resolves.toBeNull();
  });
});

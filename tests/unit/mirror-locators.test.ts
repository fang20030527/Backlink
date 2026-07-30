import { describe, expect, it } from 'vitest';
import {
  elementLocator,
  findNextPageControl,
  findSearchInput,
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

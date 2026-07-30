const MIRROR_PROFILES_KEY = 'mirrorProfiles';

export type MirrorLocatorKind = 'search' | 'submit' | 'next';

export type ElementLocator =
  | { strategy: 'css'; value: string }
  | { strategy: 'role_text'; value: string; role: string };

export interface MirrorProfile {
  origin: string;
  searchInputLocator: ElementLocator | null;
  submitLocator: ElementLocator | null;
  nextPageLocator: ElementLocator | null;
  updatedAt: string;
}

export interface ProfileStorageArea {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

function isLocator(value: unknown): value is ElementLocator {
  if (!value || typeof value !== 'object') return false;
  const locator = value as Partial<ElementLocator>;
  return (
    (locator.strategy === 'css' && typeof locator.value === 'string')
    || (
      locator.strategy === 'role_text'
      && typeof locator.value === 'string'
      && typeof locator.role === 'string'
    )
  );
}

function isProfile(value: unknown): value is MirrorProfile {
  if (!value || typeof value !== 'object') return false;
  const profile = value as Partial<MirrorProfile>;
  return (
    typeof profile.origin === 'string'
    && typeof profile.updatedAt === 'string'
    && (
      profile.searchInputLocator === null
      || isLocator(profile.searchInputLocator)
    )
    && (profile.submitLocator === null || isLocator(profile.submitLocator))
    && (profile.nextPageLocator === null || isLocator(profile.nextPageLocator))
  );
}

export class MirrorProfileStore {
  constructor(private readonly area: ProfileStorageArea) {}

  async get(origin: string): Promise<MirrorProfile | null> {
    const stored = await this.area.get(MIRROR_PROFILES_KEY);
    const profiles = stored[MIRROR_PROFILES_KEY];
    if (!profiles || typeof profiles !== 'object') return null;
    const profile = (profiles as Record<string, unknown>)[origin];
    return isProfile(profile) ? profile : null;
  }

  async save(profile: MirrorProfile): Promise<void> {
    const stored = await this.area.get(MIRROR_PROFILES_KEY);
    const current = stored[MIRROR_PROFILES_KEY];
    const profiles = (
      current && typeof current === 'object'
        ? current
        : {}
    ) as Record<string, unknown>;
    await this.area.set({
      [MIRROR_PROFILES_KEY]: {
        ...profiles,
        [profile.origin]: profile,
      },
    });
  }

  async clear(origin: string): Promise<void> {
    const stored = await this.area.get(MIRROR_PROFILES_KEY);
    const current = stored[MIRROR_PROFILES_KEY];
    if (!current || typeof current !== 'object') return;
    const profiles = { ...(current as Record<string, unknown>) };
    delete profiles[origin];
    await this.area.set({ [MIRROR_PROFILES_KEY]: profiles });
  }
}

function isVisible(element: Element): boolean {
  if (!(element instanceof HTMLElement)) return false;
  if (
    element.hidden
    || element.getAttribute('aria-hidden') === 'true'
    || element.style.display === 'none'
    || element.style.visibility === 'hidden'
  ) return false;
  return !('disabled' in element && element.disabled === true);
}

function searchableText(element: Element): string {
  return [
    element.id,
    element.getAttribute('name'),
    element.getAttribute('aria-label'),
    element.getAttribute('placeholder'),
    element.getAttribute('title'),
    element.textContent,
  ].filter(Boolean).join(' ').toLowerCase();
}

function bestUnique<T extends Element>(
  candidates: T[],
  score: (element: T) => number,
  minimum: number,
): T | null {
  const ranked = candidates.map((element) => ({
    element,
    score: score(element),
  })).sort((left, right) => right.score - left.score);
  const best = ranked[0];
  if (!best || best.score < minimum) return null;
  if (ranked[1]?.score === best.score) return null;
  return best.element;
}

export function findSearchInput(root: ParentNode): HTMLInputElement | null {
  const inputs = [...root.querySelectorAll('input')].filter((input) => (
    isVisible(input)
    && !['hidden', 'email', 'password', 'checkbox', 'radio'].includes(
      input.type.toLowerCase(),
    )
  ));
  return bestUnique(inputs, (input) => {
    const text = searchableText(input);
    let score = 0;
    if (/(?:domain|target|website|网址|域名)/.test(text)) score += 8;
    if (/(?:url|search|查询|搜索)/.test(text)) score += 4;
    if (input.type === 'search') score += 3;
    if (input.form) score += 2;
    return score;
  }, 4);
}

export function findSubmitControl(
  root: ParentNode,
  searchInput?: HTMLInputElement | null,
): HTMLElement | null {
  const scope = searchInput?.form ?? root;
  const controls = [
    ...scope.querySelectorAll<HTMLElement>(
      'button, input[type="submit"], [role="button"]',
    ),
  ].filter(isVisible);
  return bestUnique(controls, (element) => {
    const text = searchableText(element);
    let score = 0;
    if (/(?:search|submit|query|查询|搜索|分析)/.test(text)) score += 7;
    if (
      element instanceof HTMLButtonElement
      && (element.type === 'submit' || !element.type)
    ) score += 3;
    if (element instanceof HTMLInputElement && element.type === 'submit') {
      score += 3;
    }
    return score;
  }, 3);
}

export function findNextPageControl(root: ParentNode): HTMLElement | null {
  const controls = [
    ...root.querySelectorAll<HTMLElement>(
      'button, a, [role="button"], [role="link"]',
    ),
  ].filter(isVisible);
  return bestUnique(controls, (element) => {
    const text = searchableText(element).trim();
    let score = 0;
    if (/(?:next|下一页|后页)/.test(text)) score += 8;
    if (/(?:^|\s)(?:›|»)(?:\s|$)/.test(text)) score += 5;
    if (element.getAttribute('rel') === 'next') score += 8;
    return score;
  }, 5);
}

function attributeSelector(name: string, value: string): string {
  const escaped = value.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
  return `[${name}="${escaped}"]`;
}

export function elementLocator(element: Element): ElementLocator {
  for (const attribute of ['id', 'name', 'data-testid', 'data-test']) {
    const value = element.getAttribute(attribute);
    if (value) return { strategy: 'css', value: attributeSelector(attribute, value) };
  }
  const ariaLabel = element.getAttribute('aria-label');
  if (ariaLabel) {
    return {
      strategy: 'css',
      value: attributeSelector('aria-label', ariaLabel),
    };
  }
  const role = element.getAttribute('role')
    || (element instanceof HTMLButtonElement ? 'button' : '')
    || (element instanceof HTMLAnchorElement ? 'link' : '');
  const text = element.textContent?.trim() ?? '';
  if (role && text) return { strategy: 'role_text', role, value: text };
  throw new Error('无法为所选元素生成稳定定位器');
}

export function locateElement(
  root: ParentNode,
  locator: ElementLocator,
): Element | null {
  if (locator.strategy === 'css') {
    try {
      return root.querySelector(locator.value);
    } catch {
      return null;
    }
  }
  return [...root.querySelectorAll(`[role="${locator.role}"],${(
    locator.role === 'button'
      ? 'button'
      : locator.role === 'link'
        ? 'a'
        : '[data-never-match]'
  )}`)].find((element) => (
    element.textContent?.trim() === locator.value
  )) ?? null;
}

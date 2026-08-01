import type { MirrorCaptureEnvelope } from '../capture/contracts';
import { matchesSemrushBacklinkEndpoint } from '../collection/semrush-response';
import {
  clickNextPageInPage,
  discoverMirrorLocatorsInPage,
  pickMirrorLocatorInPage,
  queryMirrorDomainInPage,
} from './mirror-injected';
import type {
  ElementLocator,
  MirrorLocatorKind,
  MirrorProfile,
} from './mirror-locators';
import {
  MirrorProfileStore,
} from './mirror-locators';
import {
  MirrorSessionStore,
  type ActiveCollectionSession,
} from './mirror-session-store';

export interface MirrorChromeApi {
  tabs: {
    get(tabId: number): Promise<{
      id?: number;
      url?: string;
      title?: string;
    }>;
    reload(tabId: number): Promise<void>;
    update(
      tabId: number,
      updateProperties: { url: string },
    ): Promise<unknown>;
  };
  permissions: {
    contains(permissions: { origins: string[] }): Promise<boolean>;
  };
  scripting: {
    getRegisteredContentScripts(
      filter?: { ids?: string[] },
    ): Promise<Array<{ id: string }>>;
    registerContentScripts(scripts: Array<{
      id: string;
      js: string[];
      matches: string[];
      persistAcrossSessions: boolean;
      runAt: 'document_start';
      world: 'ISOLATED' | 'MAIN';
    }>): Promise<void>;
    unregisterContentScripts(filter: { ids: string[] }): Promise<void>;
    executeScript<Args extends unknown[], T>(
      injection: chrome.scripting.ScriptInjection<Args, T>,
    ): Promise<Array<{ result?: T }>>;
  };
}

export interface MirrorMessageSender {
  tab?: {
    id?: number | undefined;
    url?: string | undefined;
  } | undefined;
  frameId?: number | undefined;
}

export interface StartMirrorCaptureInput {
  tabId: number;
  taskId: string;
  sessionId: string;
  origin: string;
  maxBytes: number;
}

const CAPTURE_MAIN_SCRIPT_ID = 'backlink-mirror-capture-main';
const CAPTURE_BRIDGE_SCRIPT_ID = 'backlink-mirror-capture-bridge';
const CAPTURE_MAIN_SCRIPT = 'content-scripts/mirror-capture-main.js';
const CAPTURE_BRIDGE_SCRIPT = 'content-scripts/mirror-capture-bridge.js';

function httpOrigin(rawUrl: string | undefined): string {
  if (!rawUrl) throw new Error('当前标签页没有可授权地址');
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('请选择 HTTP 或 HTTPS 镜像页面');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('请选择 HTTP 或 HTTPS 镜像页面');
  }
  return url.origin;
}

function defaultProfile(origin: string): MirrorProfile {
  return {
    origin,
    searchInputLocator: null,
    submitLocator: null,
    nextPageLocator: null,
    updatedAt: new Date().toISOString(),
  };
}

export class ChromeMirrorTabDriver {
  constructor(
    private readonly chromeApi: MirrorChromeApi,
    private readonly sessions: MirrorSessionStore,
    private readonly profiles: MirrorProfileStore,
  ) {}

  async select(
    tabId: number,
  ): Promise<{ tabId: number; origin: string; title: string }> {
    const tab = await this.chromeApi.tabs.get(tabId);
    const origin = httpOrigin(tab.url);
    const granted = await this.chromeApi.permissions.contains({
      origins: [`${origin}/*`],
    });
    if (!granted) throw new Error('请先授权当前镜像站点');
    return { tabId, origin, title: tab.title ?? origin };
  }

  async startCapture(input: StartMirrorCaptureInput): Promise<void> {
    const selected = await this.select(input.tabId);
    if (selected.origin !== input.origin) {
      throw new Error('镜像标签页地址已改变，请重新选择');
    }
    const session: ActiveCollectionSession = {
      workTabId: input.tabId,
      taskId: input.taskId,
      sessionId: input.sessionId,
      origin: input.origin,
      maxBytes: input.maxBytes,
    };
    await this.sessions.set(session);
    await this.registerPersistentCaptureScripts(input.origin);
    await this.chromeApi.scripting.executeScript({
      target: { tabId: input.tabId, frameIds: [0] },
      world: 'ISOLATED',
      files: [CAPTURE_BRIDGE_SCRIPT],
    });
    await this.chromeApi.scripting.executeScript({
      target: { tabId: input.tabId, frameIds: [0] },
      world: 'MAIN',
      files: [CAPTURE_MAIN_SCRIPT],
    });
  }

  private async registerPersistentCaptureScripts(origin: string): Promise<void> {
    const ids = [CAPTURE_MAIN_SCRIPT_ID, CAPTURE_BRIDGE_SCRIPT_ID];
    const existing = await this.chromeApi.scripting
      .getRegisteredContentScripts({ ids });
    if (existing.length > 0) {
      await this.chromeApi.scripting.unregisterContentScripts({
        ids: existing.map(({ id }) => id),
      });
    }
    await this.chromeApi.scripting.registerContentScripts([
      {
        id: CAPTURE_MAIN_SCRIPT_ID,
        js: [CAPTURE_MAIN_SCRIPT],
        matches: [`${origin}/*`],
        persistAcrossSessions: false,
        runAt: 'document_start',
        world: 'MAIN',
      },
      {
        id: CAPTURE_BRIDGE_SCRIPT_ID,
        js: [CAPTURE_BRIDGE_SCRIPT],
        matches: [`${origin}/*`],
        persistAcrossSessions: false,
        runAt: 'document_start',
        world: 'ISOLATED',
      },
    ]);
  }

  async queryDomain(tabId: number, domain: string): Promise<void> {
    const { origin } = await this.select(tabId);
    const tab = await this.chromeApi.tabs.get(tabId);
    if (tab.url) {
      const current = new URL(tab.url);
      const currentTarget = current.searchParams.get('q')
        ?.trim().toLowerCase().replace(/\.+$/, '');
      const requestedTarget = domain.trim().toLowerCase().replace(/\.+$/, '');
      if (
        current.origin === origin
        && current.pathname.toLowerCase()
          .includes('/analytics/backlinks/backlinks/')
        && currentTarget === requestedTarget
      ) {
        if (current.searchParams.get('page') !== '1') {
          current.searchParams.set('page', '1');
          await this.chromeApi.tabs.update(tabId, {
            url: current.href,
          });
          return;
        }
        await this.chromeApi.tabs.reload(tabId);
        return;
      }
    }
    let profile = await this.ensureProfile(tabId, origin);
    let result = await this.runDomainQuery(tabId, domain, profile);
    if (
      result === 'needs_search_locator'
      || result === 'needs_submit_locator'
    ) {
      profile = await this.refreshProfile(tabId, origin);
      result = await this.runDomainQuery(tabId, domain, profile);
    }
    if (result === 'needs_search_locator') {
      throw new Error('需要重新选择域名搜索框');
    }
    if (result === 'needs_submit_locator') {
      throw new Error('需要重新选择查询按钮');
    }
  }

  private async runDomainQuery(
    tabId: number,
    domain: string,
    profile: MirrorProfile,
  ): Promise<
    'submitted' | 'needs_search_locator' | 'needs_submit_locator'
  > {
    const results = await this.chromeApi.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      world: 'ISOLATED',
      func: queryMirrorDomainInPage,
      args: [{
        domain,
        search: profile?.searchInputLocator ?? null,
        submit: profile?.submitLocator ?? null,
      }],
    });
    return results[0]?.result ?? 'needs_search_locator';
  }

  async nextPage(tabId: number): Promise<'clicked' | 'done'> {
    const { origin } = await this.select(tabId);
    let profile = await this.ensureProfile(tabId, origin);
    if (!profile.nextPageLocator) {
      profile = await this.refreshProfile(tabId, origin);
    }
    const results = await this.chromeApi.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      world: 'ISOLATED',
      func: clickNextPageInPage,
      args: [profile?.nextPageLocator ?? null],
    });
    return results[0]?.result === 'clicked' ? 'clicked' : 'done';
  }

  async pickLocator(
    tabId: number,
    kind: MirrorLocatorKind,
  ): Promise<void> {
    const { origin } = await this.select(tabId);
    const results = await this.chromeApi.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      world: 'ISOLATED',
      func: pickMirrorLocatorInPage,
      args: [],
    });
    const locator = results[0]?.result as ElementLocator | null | undefined;
    if (!locator) throw new Error('未选择镜像页面元素');
    const current = await this.profiles.get(origin) ?? defaultProfile(origin);
    await this.profiles.save({
      ...current,
      searchInputLocator: kind === 'search'
        ? locator
        : current.searchInputLocator,
      submitLocator: kind === 'submit' ? locator : current.submitLocator,
      nextPageLocator: kind === 'next' ? locator : current.nextPageLocator,
      updatedAt: new Date().toISOString(),
    });
  }

  async validateCapture(
    message: MirrorCaptureEnvelope,
    sender: MirrorMessageSender,
  ): Promise<boolean> {
    const session = await this.sessions.get();
    if (
      !session
      || sender.frameId !== 0
      || sender.tab?.id !== session.workTabId
      || message.taskId !== session.taskId
      || message.sessionId !== session.sessionId
      || message.origin !== session.origin
      || !matchesSemrushBacklinkEndpoint(message.endpoint)
    ) return false;
    try {
      if (httpOrigin(sender.tab.url) !== session.origin) return false;
      if (httpOrigin(message.endpoint) !== session.origin) return false;
      const bytes = new TextEncoder().encode(JSON.stringify(message.json)).byteLength;
      return bytes <= session.maxBytes && bytes <= 5_000_000;
    } catch {
      return false;
    }
  }

  profile(origin: string): Promise<MirrorProfile | null> {
    return this.profiles.get(origin);
  }

  resetProfile(origin: string): Promise<void> {
    return this.profiles.clear(origin);
  }

  private async ensureProfile(
    tabId: number,
    origin: string,
  ): Promise<MirrorProfile> {
    const existing = await this.profiles.get(origin);
    if (existing?.searchInputLocator && existing.submitLocator) {
      return existing;
    }
    const results = await this.chromeApi.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      world: 'ISOLATED',
      func: discoverMirrorLocatorsInPage,
      args: [],
    });
    const discovered = results[0]?.result;
    const profile = {
      ...(existing ?? defaultProfile(origin)),
      searchInputLocator: existing?.searchInputLocator
        ?? discovered?.search
        ?? null,
      submitLocator: existing?.submitLocator ?? discovered?.submit ?? null,
      nextPageLocator: existing?.nextPageLocator ?? discovered?.next ?? null,
      updatedAt: new Date().toISOString(),
    };
    await this.profiles.save(profile);
    return profile;
  }

  private async refreshProfile(
    tabId: number,
    origin: string,
  ): Promise<MirrorProfile> {
    const results = await this.chromeApi.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      world: 'ISOLATED',
      func: discoverMirrorLocatorsInPage,
      args: [],
    });
    const discovered = results[0]?.result;
    const profile: MirrorProfile = {
      origin,
      searchInputLocator: discovered?.search ?? null,
      submitLocator: discovered?.submit ?? null,
      nextPageLocator: discovered?.next ?? null,
      updatedAt: new Date().toISOString(),
    };
    await this.profiles.save(profile);
    return profile;
  }
}

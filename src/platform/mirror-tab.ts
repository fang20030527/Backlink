import type { MirrorCaptureEnvelope } from '../capture/contracts';
import { matchesSemrushBacklinkEndpoint } from '../collection/semrush-response';
import {
  clickNextPageInPage,
  discoverMirrorLocatorsInPage,
  installMirrorBridgeInIsolated,
  installMirrorCaptureInMain,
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
  };
  permissions: {
    contains(permissions: { origins: string[] }): Promise<boolean>;
  };
  scripting: {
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
    await this.chromeApi.scripting.executeScript({
      target: { tabId: input.tabId, frameIds: [0] },
      world: 'ISOLATED',
      func: installMirrorBridgeInIsolated,
      args: [{
        taskId: input.taskId,
        sessionId: input.sessionId,
        origin: input.origin,
      }],
    });
    await this.chromeApi.scripting.executeScript({
      target: { tabId: input.tabId, frameIds: [0] },
      world: 'MAIN',
      func: installMirrorCaptureInMain,
      args: [{
        taskId: input.taskId,
        sessionId: input.sessionId,
        origin: input.origin,
        maxBytes: input.maxBytes,
      }],
    });
  }

  async queryDomain(tabId: number, domain: string): Promise<void> {
    const { origin } = await this.select(tabId);
    const profile = await this.ensureProfile(tabId, origin);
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
    const result = results[0]?.result;
    if (result === 'needs_search_locator') {
      throw new Error('需要重新选择域名搜索框');
    }
    if (result === 'needs_submit_locator') {
      throw new Error('需要重新选择查询按钮');
    }
  }

  async nextPage(tabId: number): Promise<'clicked' | 'done'> {
    const { origin } = await this.select(tabId);
    const profile = await this.ensureProfile(tabId, origin);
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
    if (existing) return existing;
    const results = await this.chromeApi.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      world: 'ISOLATED',
      func: discoverMirrorLocatorsInPage,
      args: [],
    });
    const discovered = results[0]?.result;
    const profile = {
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

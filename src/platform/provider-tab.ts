import type {
  OpenDomainResult,
  ProviderTabDriver,
} from '../discovery/provider-tab';
import type { DiscoveryProvider } from '../core/models';

const providerUrl = (domain: string, provider: DiscoveryProvider): string => (
  provider === 'ahrefs'
    ? `https://app.ahrefs.com/site-explorer/backlinks/v7/exact/live?target=${encodeURIComponent(domain)}`
    : `https://www.semrush.com/analytics/backlinks/backlinks/?q=${encodeURIComponent(domain)}`
);

async function waitForTab(tabId: number): Promise<chrome.tabs.Tab> {
  const initial = await chrome.tabs.get(tabId);
  if (initial.status === 'complete') return initial;
  return new Promise((resolve) => {
    const listener = (
      updatedId: number,
      changeInfo: chrome.tabs.TabChangeInfo,
      tab: chrome.tabs.Tab,
    ) => {
      if (updatedId !== tabId || changeInfo.status !== 'complete') return;
      chrome.tabs.onUpdated.removeListener(listener);
      resolve(tab);
    };
    chrome.tabs.onUpdated.addListener(listener);
  });
}

export class ChromeProviderTab implements ProviderTabDriver {
  private tabId: number | null = null;

  async openDomain(
    domain: string,
    provider: DiscoveryProvider,
  ): Promise<OpenDomainResult> {
    const url = providerUrl(domain, provider);
    const tab = this.tabId === null
      ? await chrome.tabs.create({ url, active: false })
      : await chrome.tabs.update(this.tabId, { url, active: false });
    if (!tab || tab.id === undefined) {
      return { ok: false, skipReason: 'page_error' };
    }
    this.tabId = tab.id;
    const loaded = await waitForTab(tab.id);
    if (/login|signin|auth/i.test(loaded.url ?? '')) {
      return { ok: false, skipReason: 'login_required' };
    }
    return { ok: true };
  }

  async clickNextPage(): Promise<'clicked' | 'done' | 'login_required'> {
    if (this.tabId === null) return 'done';
    const tab = await chrome.tabs.get(this.tabId);
    if (/login|signin|auth/i.test(tab.url ?? '')) return 'login_required';
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: this.tabId },
      func: () => {
        const candidates = [...document.querySelectorAll<HTMLElement>(
          'button, a[role="button"], a[rel="next"]',
        )];
        const next = candidates.find((element) => {
          const label = [
            element.textContent,
            element.getAttribute('aria-label'),
            element.getAttribute('title'),
            element.getAttribute('rel'),
          ].join(' ');
          const disabled = element.matches(':disabled, [aria-disabled="true"]');
          return !disabled && /(^|\s)(next|下一页)(\s|$)/i.test(label);
        });
        next?.click();
        return Boolean(next);
      },
    });
    return result?.result ? 'clicked' : 'done';
  }
}

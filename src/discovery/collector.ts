import type { CapturedBacklink } from '../capture/contracts';
import { stableId } from '../core/ids';
import type {
  BacklinkQueueRow,
  DiscoveredDomainRow,
  DiscoveryProvider,
} from '../core/models';
import type { ProviderTabDriver } from './provider-tab';

export type { ProviderTabDriver } from './provider-tab';

export interface QueueSink {
  upsert(rows: BacklinkQueueRow[]): Promise<void>;
}

export interface DiscoveredDomainQueue {
  claimNext(instanceId: string, now: Date): Promise<DiscoveredDomainRow | null>;
  complete(
    id: string,
    status: 'processed' | 'skipped',
    skipReason?: string,
    now?: Date,
  ): Promise<unknown>;
}

interface CollectorOptions {
  queue: QueueSink;
  domains: DiscoveredDomainQueue | null;
  providerTab: ProviderTabDriver | null;
  projectId: string;
  provider: DiscoveryProvider;
  instanceId: string;
  maxRows: number;
  maxPages: number;
  clock: () => Date;
}

export class Collector {
  private readonly seenUrls = new Set<string>();
  private acceptedRows = 0;
  private capturedPages = 0;
  private activeDomain: DiscoveredDomainRow | null = null;

  constructor(private readonly options: CollectorOptions) {}

  stats(): { acceptedRows: number; capturedPages: number } {
    return {
      acceptedRows: this.acceptedRows,
      capturedPages: this.capturedPages,
    };
  }

  shouldContinue(): boolean {
    return (
      this.acceptedRows < this.options.maxRows
      && this.capturedPages < this.options.maxPages
    );
  }

  async acceptBatch(batch: CapturedBacklink[]): Promise<void> {
    const remaining = Math.max(0, this.options.maxRows - this.acceptedRows);
    const accepted = batch
      .filter(({ url }) => {
        if (this.seenUrls.has(url)) return false;
        this.seenUrls.add(url);
        return true;
      })
      .slice(0, remaining);

    const now = this.options.clock();
    const rows = await Promise.all(
      accepted.map((backlink) => this.toQueueRow(backlink, now)),
    );
    if (rows.length > 0) {
      await this.options.queue.upsert(rows);
    }
    this.acceptedRows += rows.length;
    this.capturedPages += 1;

    if (this.activeDomain && this.options.domains) {
      await this.options.domains.complete(
        this.activeDomain.id,
        'processed',
        '',
        now,
      );
      this.activeDomain = null;
    }
  }

  async processNextDiscoveredDomain(): Promise<boolean> {
    const { domains, providerTab } = this.options;
    if (!domains || !providerTab) return false;

    const now = this.options.clock();
    const domain = await domains.claimNext(this.options.instanceId, now);
    if (!domain) return false;

    const result = await providerTab.openDomain(
      domain.domain,
      domain.sourceProvider,
    );
    if (!result.ok) {
      await domains.complete(
        domain.id,
        'skipped',
        result.skipReason ?? 'page_error',
        now,
      );
      return true;
    }

    this.activeDomain = domain;
    return true;
  }

  async advancePage(): Promise<boolean> {
    const providerTab = this.options.providerTab;
    if (!providerTab || !this.shouldContinue()) return false;
    const result = await providerTab.clickNextPage();
    if (result === 'login_required' && this.activeDomain && this.options.domains) {
      await this.options.domains.complete(
        this.activeDomain.id,
        'skipped',
        'login_required',
        this.options.clock(),
      );
      this.activeDomain = null;
    }
    return result === 'clicked';
  }

  private async toQueueRow(
    backlink: CapturedBacklink,
    now: Date,
  ): Promise<BacklinkQueueRow> {
    const recursive = this.activeDomain !== null;
    return {
      id: await stableId([this.options.projectId, backlink.url]),
      projectId: this.options.projectId,
      url: backlink.url,
      sourceDomain: backlink.sourceDomain,
      sourceType: recursive ? 'recursive' : backlink.sourceType,
      referrerUrl: this.activeDomain?.sourceUrl ?? '',
      pageType: 'unknown',
      status: 'pending',
      skipReason: '',
      claimedBy: '',
      leaseUntil: '',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
  }
}

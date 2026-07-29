import type { DiscoveryProvider } from '../core/models';

export interface OpenDomainResult {
  ok: boolean;
  skipReason?: string;
}

export interface ProviderTabDriver {
  openDomain(
    domain: string,
    provider: DiscoveryProvider,
  ): Promise<OpenDomainResult>;
  clickNextPage(): Promise<'clicked' | 'done' | 'login_required'>;
}

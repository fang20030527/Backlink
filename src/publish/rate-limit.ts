export interface RateLimitStore {
  get(key: string): Promise<number>;
  set(key: string, value: number): Promise<void>;
}

export interface RateLimitDelays {
  globalDelayMs: number;
  perDomainDelayMs: number;
}

type Sleep = (milliseconds: number) => Promise<void>;

const defaultSleep: Sleep = (milliseconds) => (
  new Promise((resolve) => setTimeout(resolve, milliseconds))
);

export class RateLimiter {
  constructor(
    private readonly store: RateLimitStore,
    private readonly sleep: Sleep = defaultSleep,
  ) {}

  async reserve(
    domain: string,
    now: Date,
    delays: RateLimitDelays,
  ): Promise<void> {
    const globalKey = 'global';
    const domainKey = `domain:${domain}`;
    const [lastGlobal, lastDomain] = await Promise.all([
      this.store.get(globalKey),
      this.store.get(domainKey),
    ]);
    const earliest = Math.max(
      now.getTime(),
      lastGlobal + delays.globalDelayMs,
      lastDomain + delays.perDomainDelayMs,
    );
    const waitMs = earliest - now.getTime();
    if (waitMs > 0) await this.sleep(waitMs);
    await Promise.all([
      this.store.set(globalKey, earliest),
      this.store.set(domainKey, earliest),
    ]);
  }
}

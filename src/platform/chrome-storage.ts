import type { DiagnosticEvent } from '../core/models';
import type { DiagnosticStorage } from './diagnostics';
import type { RateLimitStore } from '../publish/rate-limit';

const DIAGNOSTICS_KEY = 'diagnosticEvents';
const RATE_LIMITS_KEY = 'publishRateLimits';

export class ChromeDiagnosticStorage implements DiagnosticStorage {
  async get(): Promise<DiagnosticEvent[]> {
    const result = await chrome.storage.local.get(DIAGNOSTICS_KEY);
    return (result[DIAGNOSTICS_KEY] as DiagnosticEvent[] | undefined) ?? [];
  }

  async set(events: DiagnosticEvent[]): Promise<void> {
    await chrome.storage.local.set({ [DIAGNOSTICS_KEY]: events });
  }
}

export class ChromeRateLimitStore implements RateLimitStore {
  async get(key: string): Promise<number> {
    const result = await chrome.storage.local.get(RATE_LIMITS_KEY);
    const values = (result[RATE_LIMITS_KEY] as Record<string, number> | undefined)
      ?? {};
    return values[key] ?? 0;
  }

  async set(key: string, value: number): Promise<void> {
    const result = await chrome.storage.local.get(RATE_LIMITS_KEY);
    const values = (result[RATE_LIMITS_KEY] as Record<string, number> | undefined)
      ?? {};
    await chrome.storage.local.set({
      [RATE_LIMITS_KEY]: { ...values, [key]: value },
    });
  }
}

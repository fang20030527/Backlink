import type { DiagnosticEvent } from '../core/models';

export interface DiagnosticStorage {
  get(): Promise<DiagnosticEvent[]>;
  set(events: DiagnosticEvent[]): Promise<void>;
}

function redactValue(key: string, value: unknown): string | number | boolean | null {
  if (/authorization|api.?key|token|secret/i.test(key)) return '[REDACTED]';
  if (typeof value === 'string') {
    return value.replace(
      /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
      '[REDACTED_EMAIL]',
    );
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return value;
  }
  return JSON.stringify(value).replace(
    /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
    '[REDACTED_EMAIL]',
  );
}

export class DiagnosticLog {
  constructor(
    private readonly storage: DiagnosticStorage,
    private readonly limit = 500,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async add(
    level: DiagnosticEvent['level'],
    code: string,
    details: Record<string, unknown>,
  ): Promise<void> {
    const redacted = Object.fromEntries(
      Object.entries(details).map(([key, value]) => [
        key,
        redactValue(key, value),
      ]),
    );
    const events = await this.storage.get();
    events.push({
      at: this.clock().toISOString(),
      level,
      code,
      details: redacted,
    });
    await this.storage.set(events.slice(-this.limit));
  }

  list(): Promise<DiagnosticEvent[]> {
    return this.storage.get();
  }
}

import type { DiagnosticEvent } from '../core/models';
import type { DiagnosticStorage } from './diagnostics';

const DIAGNOSTICS_KEY = 'diagnosticEvents';

export class ChromeDiagnosticStorage implements DiagnosticStorage {
  async get(): Promise<DiagnosticEvent[]> {
    const result = await chrome.storage.local.get(DIAGNOSTICS_KEY);
    return (result[DIAGNOSTICS_KEY] as DiagnosticEvent[] | undefined) ?? [];
  }

  async set(events: DiagnosticEvent[]): Promise<void> {
    await chrome.storage.local.set({ [DIAGNOSTICS_KEY]: events });
  }
}

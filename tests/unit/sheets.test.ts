import { describe, expect, it, vi } from 'vitest';
import type { BacklinkQueueRow } from '../../src/core/models';
import { GoogleSheetsApi } from '../../src/sheets/client';
import {
  DiscoveredDomainRepository,
  PublishedLogRepository,
  QueueRepository,
} from '../../src/sheets/repositories';
import {
  ensureSchema,
  SHEET_HEADERS,
  type SheetsApi,
  type SpreadsheetInfo,
} from '../../src/sheets/schema';

class MemorySheetsApi implements SheetsApi {
  readonly createdTitles: string[] = [];
  readonly writes: Array<{ range: string; values: string[][] }> = [];
  readonly metadata = new Map<string, string>();
  readonly tables = new Map<string, string[][]>();

  constructor(readonly titles: string[] = []) {}

  async getSpreadsheet(): Promise<SpreadsheetInfo> {
    return {
      sheets: this.titles.map((title, index) => ({ sheetId: index + 1, title })),
    };
  }

  async addSheet(_spreadsheetId: string, title: string): Promise<void> {
    this.titles.push(title);
    this.createdTitles.push(title);
  }

  async writeValues(
    _spreadsheetId: string,
    range: string,
    values: string[][],
  ): Promise<void> {
    this.writes.push({ range, values });
    const [title, cells] = range.split('!');
    const rowMatch = cells?.match(/^A(\d+)(?::[A-Z]+(\d+))?$/);
    if (!title || !rowMatch || rowMatch[1] === '1') return;

    const rowIndex = Number(rowMatch[1]) - 2;
    const rows = this.tables.get(title) ?? [];
    rows[rowIndex] = structuredClone(values[0] ?? []);
    this.tables.set(title, rows);
  }

  async readValues(_spreadsheetId: string, range: string): Promise<string[][]> {
    return structuredClone(this.tables.get(range.split('!')[0]!) ?? []);
  }

  async appendValues(
    _spreadsheetId: string,
    range: string,
    values: string[][],
  ): Promise<void> {
    const title = range.split('!')[0]!;
    const rows = this.tables.get(title) ?? [];
    rows.push(...structuredClone(values));
    this.tables.set(title, rows);
  }

  async setDeveloperMetadata(
    _spreadsheetId: string,
    key: string,
    value: string,
  ): Promise<void> {
    this.metadata.set(key, value);
  }
}

describe('Google Sheets schema', () => {
  it('creates exactly the missing approved sheets, headers, and schema version', async () => {
    const api = new MemorySheetsApi(['backlink_queue']);

    await ensureSchema(api, 'sheet-1');

    expect(api.createdTitles).toEqual(['published_log', 'discovered_domains']);
    expect(api.writes).toEqual(
      Object.entries(SHEET_HEADERS).map(([title, headers]) => ({
        range: `${title}!A1`,
        values: [[...headers]],
      })),
    );
    expect(api.metadata.get('schema_version')).toBe('1');
  });
});

describe('Google Sheets HTTP adapter', () => {
  it('reads value rows through the Sheets v4 endpoint', async () => {
    const client = {
      request: vi.fn().mockResolvedValue(new Response(JSON.stringify({
        values: [['queue-1', 'project-1']],
      }), { status: 200 })),
    };
    const api = new GoogleSheetsApi(client);

    await expect(
      api.readValues('sheet-1', 'backlink_queue!A2:M'),
    ).resolves.toEqual([['queue-1', 'project-1']]);
    expect(client.request).toHaveBeenCalledWith(
      '/v4/spreadsheets/sheet-1/values/backlink_queue!A2%3AM',
    );
  });
});

const pendingRow: BacklinkQueueRow = {
  id: 'queue-1',
  projectId: 'project-1',
  url: 'https://blog.example/article/',
  sourceDomain: 'blog.example',
  sourceType: 'ahrefs',
  referrerUrl: 'https://app.ahrefs.com/backlinks',
  pageType: 'unknown',
  status: 'pending',
  skipReason: '',
  claimedBy: '',
  leaseUntil: '',
  createdAt: '2026-07-29T00:00:00.000Z',
  updatedAt: '2026-07-29T00:00:00.000Z',
};

describe('queue leases', () => {
  it('claims a pending row and confirms ownership by rereading it', async () => {
    const api = new MemorySheetsApi(['backlink_queue']);
    const repository = new QueueRepository(api, 'sheet-1');
    await repository.upsert([pendingRow]);

    const claimed = await repository.claimNext(
      'worker-a',
      new Date('2026-07-29T01:00:00.000Z'),
    );

    expect(claimed).toMatchObject({
      id: 'queue-1',
      status: 'claimed',
      claimedBy: 'worker-a',
      leaseUntil: '2026-07-29T01:05:00.000Z',
    });
  });

  it('does not reset a terminal row when the same URL is captured again', async () => {
    const api = new MemorySheetsApi(['backlink_queue']);
    const repository = new QueueRepository(api, 'sheet-1');
    await repository.upsert([{
      ...pendingRow,
      status: 'published',
      updatedAt: '2026-07-29T02:00:00.000Z',
    }]);

    await repository.upsert([pendingRow]);

    expect(await repository.list()).toEqual([
      expect.objectContaining({
        id: 'queue-1',
        status: 'published',
        updatedAt: '2026-07-29T02:00:00.000Z',
      }),
    ]);
  });
});

describe('published logs', () => {
  it('appends immutable publishing attempts', async () => {
    const api = new MemorySheetsApi(['published_log']);
    const repository = new PublishedLogRepository(api, 'sheet-1');

    await repository.append({
      id: 'log-1',
      queueId: 'queue-1',
      projectId: 'project-1',
      url: 'https://blog.example/article/',
      mode: 'manual',
      comment: 'A relevant comment.',
      submittedAt: '2026-07-29T02:00:00.000Z',
      result: 'pending_moderation',
      resultUrl: '',
    });

    expect(api.tables.get('published_log')).toEqual([[
      'log-1',
      'queue-1',
      'project-1',
      'https://blog.example/article/',
      'manual',
      'A relevant comment.',
      '2026-07-29T02:00:00.000Z',
      'pending_moderation',
      '',
    ]]);
  });
});

describe('discovered domain leases', () => {
  it('upserts and leases a new domain', async () => {
    const api = new MemorySheetsApi(['discovered_domains']);
    const repository = new DiscoveredDomainRepository(api, 'sheet-1');
    await repository.upsert([{
      id: 'domain-1',
      projectId: 'project-1',
      domain: 'player.example',
      sourceUrl: 'https://blog.example/article/',
      sourceProvider: 'semrush',
      status: 'new',
      skipReason: '',
      claimedBy: '',
      leaseUntil: '',
      discoveredAt: '2026-07-29T02:00:00.000Z',
      updatedAt: '2026-07-29T02:00:00.000Z',
    }]);

    const claimed = await repository.claimNext(
      'worker-a',
      new Date('2026-07-29T03:00:00.000Z'),
    );

    expect(claimed).toMatchObject({
      id: 'domain-1',
      status: 'claimed',
      claimedBy: 'worker-a',
      leaseUntil: '2026-07-29T03:05:00.000Z',
    });
  });
});

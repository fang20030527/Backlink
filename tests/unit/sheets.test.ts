import { describe, expect, it, vi } from 'vitest';
import type { BacklinkQueueRow } from '../../src/core/models';
import type {
  BacklinkLibraryRecord,
  CollectionTask,
} from '../../src/collection/models';
import {
  decodeCollectionTask,
  decodeLibraryRow,
  encodeCollectionTask,
  encodeLibraryRow,
} from '../../src/sheets/codecs';
import {
  GoogleSheetsApi,
  GoogleSheetsClient,
} from '../../src/sheets/client';
import {
  BacklinkLibraryRepository,
  CollectionTaskRepository,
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
import type { WorkflowStores } from '../../src/storage/contracts';

class MemorySheetsApi implements SheetsApi {
  readonly createdTitles: string[] = [];
  readonly writes: Array<{ range: string; values: string[][] }> = [];
  readonly clears: string[] = [];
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

  async clearValues(_spreadsheetId: string, range: string): Promise<void> {
    this.clears.push(range);
    const [title, cells] = range.split('!');
    const rowMatch = cells?.match(/^A(\d+):[A-Z]+(\d+)$/);
    if (!title || !rowMatch || rowMatch[1] !== rowMatch[2]) return;
    const rows = this.tables.get(title) ?? [];
    rows[Number(rowMatch[1]) - 2] = [];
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
  it('satisfies the backend-neutral workflow store contracts', () => {
    const api = new MemorySheetsApi([
      'backlink_queue',
      'published_log',
      'discovered_domains',
    ]);
    const stores: WorkflowStores = {
      queue: new QueueRepository(api, 'sheet-1'),
      logs: new PublishedLogRepository(api, 'sheet-1'),
      domains: new DiscoveredDomainRepository(api, 'sheet-1'),
      collectionTasks: new CollectionTaskRepository(api, 'sheet-1'),
      library: new BacklinkLibraryRepository(api, 'sheet-1'),
    };

    expect(stores.queue).toBeInstanceOf(QueueRepository);
    expect(stores.logs).toBeInstanceOf(PublishedLogRepository);
    expect(stores.domains).toBeInstanceOf(DiscoveredDomainRepository);
    expect(stores.collectionTasks).toBeInstanceOf(CollectionTaskRepository);
    expect(stores.library).toBeInstanceOf(BacklinkLibraryRepository);
  });

  it('creates exactly the missing approved sheets, headers, and schema version', async () => {
    const api = new MemorySheetsApi(['backlink_queue']);

    await ensureSchema(api, 'sheet-1');

    expect(api.createdTitles).toEqual([
      'published_log',
      'discovered_domains',
      'collection_tasks',
      'backlink_library',
    ]);
    expect(api.writes).toEqual(
      Object.entries(SHEET_HEADERS).map(([title, headers]) => ({
        range: `${title}!A1`,
        values: [[...headers]],
      })),
    );
    expect(api.metadata.get('schema_version')).toBe('3');
  });
});

const collectionTask: CollectionTask = {
  id: 'collection-1',
  projectId: 'project-1',
  provider: 'semrush',
  targetDomains: ['one.example', 'two.example'],
  currentTargetIndex: 1,
  currentPage: 2,
  workOrigin: 'https://mirror.example',
  maxRows: 100,
  maxPages: 5,
  status: 'probing',
  resumeStatus: '',
  pauseReason: '',
  capturedCount: 10,
  filteredCount: 4,
  eligibleCount: 2,
  consecutiveEmptyPages: 0,
  createdAt: '2026-07-30T00:00:00.000Z',
  updatedAt: '2026-07-30T00:05:00.000Z',
};

const libraryRow: BacklinkLibraryRecord = {
  id: 'library-1',
  collectionTaskId: collectionTask.id,
  projectId: collectionTask.projectId,
  targetDomain: 'one.example',
  sourceUrl: 'https://blog.example/blog/guide/',
  sourceDomain: 'blog.example',
  linkType: 'text',
  activityStatus: 'active',
  newLostStatus: 'new',
  authorityScore: 18,
  followType: 'nofollow',
  rawMetrics: { anchor: 'Guide' },
  sourceIndex: 0,
  urlScore: 6,
  state: 'eligible',
  filterReason: '',
  dedupeWinnerId: '',
  pageTitle: 'Guide',
  commentAdapter: 'wordpress',
  latestCommentAt: '2026-01-01T00:00:00.000Z',
  linkPlacement: 'website_field',
  probedAt: '2026-07-30T00:04:00.000Z',
  createdAt: '2026-07-30T00:00:00.000Z',
  updatedAt: '2026-07-30T00:05:00.000Z',
};

describe('collection sheet codecs and repositories', () => {
  it('round-trips task and library codecs', () => {
    expect(decodeCollectionTask(encodeCollectionTask(collectionTask)))
      .toEqual(collectionTask);
    expect(decodeLibraryRow(encodeLibraryRow(libraryRow)))
      .toEqual(libraryRow);
  });

  it('names the sheet and row when JSON cells are malformed', () => {
    const cells = encodeCollectionTask(collectionTask);
    cells[3] = '{bad';
    expect(() => decodeCollectionTask(cells, 7)).toThrow(
      'collection_tasks 第 7 行',
    );
  });

  it('updates stable task and library IDs in place', async () => {
    const api = new MemorySheetsApi(['collection_tasks', 'backlink_library']);
    const tasks = new CollectionTaskRepository(api, 'sheet-1');
    const library = new BacklinkLibraryRepository(api, 'sheet-1');

    await tasks.save(collectionTask);
    await tasks.save({ ...collectionTask, status: 'completed' });
    await library.upsert([libraryRow]);
    await library.upsert([{ ...libraryRow, pageTitle: 'Updated' }]);

    await expect(tasks.get(collectionTask.id)).resolves.toMatchObject({
      status: 'completed',
    });
    await expect(library.get(libraryRow.id)).resolves.toMatchObject({
      pageTitle: 'Updated',
    });
    expect(await tasks.list('other-project')).toEqual([]);
  });

  it('clears only the matching collection task row', async () => {
    const api = new MemorySheetsApi(['collection_tasks']);
    const tasks = new CollectionTaskRepository(api, 'sheet-1');
    const otherTask = { ...collectionTask, id: 'collection-2' };
    await tasks.save(collectionTask);
    await tasks.save(otherTask);

    await tasks.remove(collectionTask.id);

    await expect(tasks.list()).resolves.toEqual([otherTask]);
    expect(api.clears).toEqual(['collection_tasks!A2:R2']);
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
      api.readValues('sheet-1', 'backlink_queue!A2:R'),
    ).resolves.toEqual([['queue-1', 'project-1']]);
    expect(client.request).toHaveBeenCalledWith(
      '/v4/spreadsheets/sheet-1/values/backlink_queue!A2%3AR',
    );
  });

  it('clears a value range through the Sheets v4 endpoint', async () => {
    const client = {
      request: vi.fn().mockResolvedValue(new Response(
        JSON.stringify({ clearedRange: 'collection_tasks!A2:R2' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )),
    };
    const api = new GoogleSheetsApi(client);

    await api.clearValues('sheet-1', 'collection_tasks!A2:R2');

    expect(client.request).toHaveBeenCalledWith(
      '/v4/spreadsheets/sheet-1/values/collection_tasks!A2%3AR2:clear',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      },
    );
  });

  it('explains an exhausted per-user rate limit without asking for OAuth', async () => {
    const client = {
      request: vi.fn().mockResolvedValue(new Response(JSON.stringify({
        error: {
          code: 429,
          message: 'Quota exceeded for quota metric Read requests per minute per user',
          status: 'RESOURCE_EXHAUSTED',
        },
      }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      })),
    };
    const api = new GoogleSheetsApi(client);

    await expect(api.readValues('sheet-1', 'backlink_queue!A2:R'))
      .rejects.toThrow(
        'Google Sheets 请求过于频繁，请等待约 1 分钟后重试',
      );
  });
});

describe('Google Sheets HTTP client', () => {
  it('backs off and retries a rate-limited request', async () => {
    const auth = {
      getToken: vi.fn().mockResolvedValue('token-1'),
      removeToken: vi.fn(),
    };
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response('', {
        status: 429,
        headers: { 'Retry-After': '2' },
      }))
      .mockResolvedValueOnce(new Response('', { status: 200 }));
    const sleep = vi.fn().mockResolvedValue(undefined);
    const client = new GoogleSheetsClient(auth, fetcher, sleep);

    await expect(client.request('/v4/spreadsheets/sheet-1'))
      .resolves.toMatchObject({ status: 200 });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(2_000);
  });

  it('returns the final 429 after bounded retries', async () => {
    const auth = {
      getToken: vi.fn().mockResolvedValue('token-1'),
      removeToken: vi.fn(),
    };
    const fetcher = vi.fn().mockResolvedValue(
      new Response('', { status: 429 }),
    );
    const sleep = vi.fn().mockResolvedValue(undefined);
    const client = new GoogleSheetsClient(auth, fetcher, sleep);

    await expect(client.request('/v4/spreadsheets/sheet-1'))
      .resolves.toMatchObject({ status: 429 });
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(sleep).toHaveBeenNthCalledWith(1, 1_000);
    expect(sleep).toHaveBeenNthCalledWith(2, 2_000);
    expect(sleep).toHaveBeenNthCalledWith(3, 4_000);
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
  libraryRecordId: '',
  collectionTaskId: '',
  linkPlacement: '',
  submissionAttemptId: '',
  submissionStartedAt: '',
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

  it('claims only the active project and enforces the transition owner', async () => {
    const api = new MemorySheetsApi(['backlink_queue']);
    const repository = new QueueRepository(api, 'sheet-1');
    await repository.upsert([
      { ...pendingRow, id: 'queue-other', projectId: 'project-other' },
      pendingRow,
    ]);

    const claimed = await repository.claimNext(
      'worker-a',
      new Date('2026-07-29T01:00:00.000Z'),
      'project-1',
    );

    expect(claimed?.id).toBe('queue-1');
    await expect(repository.transition(
      'queue-1',
      'claimed',
      'processing',
      { expectedClaimedBy: 'worker-b' },
    )).rejects.toThrow('owned by another worker');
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
    expect(api.tables.get('published_log')).toHaveLength(1);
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

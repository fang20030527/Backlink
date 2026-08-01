import ExcelJS from 'exceljs';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import type {
  BacklinkQueueRow,
  DiscoveredDomainRow,
  PublishedLogRow,
} from '../../src/core/models';
import type {
  BacklinkLibraryRecord,
  CollectionTask,
} from '../../src/collection/models';
import { EXTENSION_BUILD_ID } from '../../src/core/build';
import { LocalDatabase } from '../../src/local/database';
import {
  buildLocalExcelExport,
} from '../../src/local/excel-export';
import { createLocalWorkflowStores } from '../../src/local/repositories';

const queueRow: BacklinkQueueRow = {
  id: 'queue-1',
  projectId: 'project-1',
  url: 'https://blog.example/article/',
  sourceDomain: 'blog.example',
  sourceType: 'ahrefs',
  referrerUrl: 'https://app.ahrefs.com/backlinks',
  pageType: 'blog_comment',
  status: 'published',
  skipReason: '',
  claimedBy: 'worker-a',
  leaseUntil: '2026-07-30T08:05:00.000Z',
  libraryRecordId: '',
  collectionTaskId: '',
  linkPlacement: '',
  submissionAttemptId: 'attempt-1',
  submissionStartedAt: '2026-07-30T08:01:30.000Z',
  createdAt: '2026-07-30T08:00:00.000Z',
  updatedAt: '2026-07-30T08:02:00.000Z',
};

const publishedRow: PublishedLogRow = {
  id: 'log-1',
  queueId: queueRow.id,
  projectId: queueRow.projectId,
  url: queueRow.url,
  mode: 'manual',
  comment: 'A relevant comment.',
  submittedAt: '2026-07-30T08:02:00.000Z',
  result: 'pending_moderation',
  resultUrl: '',
};

const domainRow: DiscoveredDomainRow = {
  id: 'domain-1',
  projectId: queueRow.projectId,
  domain: 'next.example',
  sourceUrl: queueRow.url,
  sourceProvider: 'ahrefs',
  status: 'new',
  skipReason: '',
  claimedBy: '',
  leaseUntil: '',
  discoveredAt: '2026-07-30T08:02:00.000Z',
  updatedAt: '2026-07-30T08:02:00.000Z',
};

const collectionTask: CollectionTask = {
  id: 'collection-1',
  buildId: EXTENSION_BUILD_ID,
  projectId: queueRow.projectId,
  provider: 'semrush',
  targetDomains: ['target.example'],
  currentTargetIndex: 0,
  currentPage: 1,
  workOrigin: 'https://mirror.example',
  maxRows: 100,
  maxPages: 5,
  status: 'completed',
  resumeStatus: '',
  pauseReason: '',
  capturedCount: 1,
  filteredCount: 0,
  eligibleCount: 1,
  consecutiveEmptyPages: 0,
  createdAt: '2026-07-30T08:00:00.000Z',
  updatedAt: '2026-07-30T08:02:00.000Z',
};

const libraryRow: BacklinkLibraryRecord = {
  id: 'library-1',
  collectionTaskId: collectionTask.id,
  projectId: queueRow.projectId,
  targetDomain: 'target.example',
  sourceUrl: queueRow.url,
  sourceDomain: queueRow.sourceDomain,
  linkType: 'text',
  activityStatus: 'active',
  newLostStatus: 'new',
  authorityScore: 18,
  followType: 'nofollow',
  rawMetrics: { last_seen: '2026-07-30', anchor: 'Guide' },
  sourceIndex: 0,
  urlScore: 6,
  state: 'eligible',
  filterReason: '',
  dedupeWinnerId: '',
  pageTitle: 'Guide',
  commentAdapter: 'wordpress',
  latestCommentAt: '2026-01-01T00:00:00.000Z',
  linkPlacement: 'website_field',
  probedAt: '2026-07-30T08:02:00.000Z',
  createdAt: '2026-07-30T08:00:00.000Z',
  updatedAt: '2026-07-30T08:02:00.000Z',
};

describe('local Excel export', () => {
  it('generates five Chinese worksheets with local data', async () => {
    const database = new LocalDatabase(new IDBFactory());
    const stores = createLocalWorkflowStores(database);
    await stores.queue.upsert([queueRow]);
    await stores.logs.append(publishedRow);
    await stores.domains.upsert([domainRow]);
    await stores.collectionTasks.save(collectionTask);
    await stores.library.upsert([libraryRow]);

    const result = await buildLocalExcelExport(
      database,
      new Date(2026, 6, 30, 9, 5, 0),
    );
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(result.bytes);

    expect(result.filename).toBe(
      '博客评论外链数据-2026-07-30-0905.xlsx',
    );
    expect(workbook.worksheets.map(({ name }) => name)).toEqual([
      '外链任务',
      '发布记录',
      '发现域名',
      '采集任务',
      '外链库',
    ]);
    expect(workbook.getWorksheet('外链任务')?.getRow(1).values).toEqual([
      undefined,
      '任务ID',
      '项目ID',
      '目标网址',
      '来源域名',
      '来源类型',
      '引荐网址',
      '页面类型',
      '状态',
      '跳过原因',
      '认领实例',
      '认领到期时间',
      '外链库记录ID',
      '采集任务ID',
      '链接位置',
      '提交尝试ID',
      '提交开始时间',
      '创建时间',
      '更新时间',
    ]);
    expect(workbook.getWorksheet('外链任务')?.getCell('A2').value)
      .toBe('queue-1');
    expect(workbook.getWorksheet('发布记录')?.getCell('F2').value)
      .toBe('A relevant comment.');
    expect(workbook.getWorksheet('发现域名')?.getCell('C2').value)
      .toBe('next.example');
    expect(workbook.getWorksheet('采集任务')?.getCell('A2').value)
      .toBe('collection-1');
    expect(workbook.getWorksheet('采集任务')?.getCell('B2').value)
      .toBe(EXTENSION_BUILD_ID);
    expect(workbook.getWorksheet('外链库')?.getCell('A2').value)
      .toBe('library-1');
    expect(
      (workbook.getWorksheet('外链库')?.getRow(2).values as unknown[]).join(' '),
    )
      .toContain('{"anchor":"Guide","last_seen":"2026-07-30"}');
  });

  it('keeps all worksheet headers when local data is empty', async () => {
    const database = new LocalDatabase(new IDBFactory());

    const result = await buildLocalExcelExport(database);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(result.bytes);

    expect(workbook.worksheets).toHaveLength(5);
    for (const worksheet of workbook.worksheets) {
      expect(worksheet.rowCount).toBe(1);
    }
  });
});

import ExcelJS from 'exceljs';
import type { LocalDatabase, LocalDataSnapshot } from './database';

const WORKSHEETS = [
  {
    name: '外链任务',
    source: 'queue',
    columns: [
      ['id', '任务ID'],
      ['projectId', '项目ID'],
      ['url', '目标网址'],
      ['sourceDomain', '来源域名'],
      ['sourceType', '来源类型'],
      ['referrerUrl', '引荐网址'],
      ['pageType', '页面类型'],
      ['status', '状态'],
      ['skipReason', '跳过原因'],
      ['claimedBy', '认领实例'],
      ['leaseUntil', '认领到期时间'],
      ['createdAt', '创建时间'],
      ['updatedAt', '更新时间'],
    ],
  },
  {
    name: '发布记录',
    source: 'published',
    columns: [
      ['id', '记录ID'],
      ['queueId', '任务ID'],
      ['projectId', '项目ID'],
      ['url', '目标网址'],
      ['mode', '发布模式'],
      ['comment', '评论内容'],
      ['submittedAt', '提交时间'],
      ['result', '发布结果'],
      ['resultUrl', '结果网址'],
    ],
  },
  {
    name: '发现域名',
    source: 'domains',
    columns: [
      ['id', '记录ID'],
      ['projectId', '项目ID'],
      ['domain', '域名'],
      ['sourceUrl', '来源网址'],
      ['sourceProvider', '来源平台'],
      ['status', '状态'],
      ['skipReason', '跳过原因'],
      ['claimedBy', '认领实例'],
      ['leaseUntil', '认领到期时间'],
      ['discoveredAt', '发现时间'],
      ['updatedAt', '更新时间'],
    ],
  },
] as const;

function twoDigits(value: number): string {
  return String(value).padStart(2, '0');
}

export function localExcelFilename(now: Date): string {
  const date = [
    now.getFullYear(),
    twoDigits(now.getMonth() + 1),
    twoDigits(now.getDate()),
  ].join('-');
  const time = `${twoDigits(now.getHours())}${twoDigits(now.getMinutes())}`;
  return `博客评论外链数据-${date}-${time}.xlsx`;
}

function rowsFor(
  snapshot: LocalDataSnapshot,
  source: (typeof WORKSHEETS)[number]['source'],
): Array<Record<string, string>> {
  return snapshot[source] as unknown as Array<Record<string, string>>;
}

function addWorksheet(
  workbook: ExcelJS.Workbook,
  definition: (typeof WORKSHEETS)[number],
  snapshot: LocalDataSnapshot,
): void {
  const worksheet = workbook.addWorksheet(definition.name);
  worksheet.columns = definition.columns.map(([key, header]) => ({
    key,
    header,
    width: key === 'comment' || key === 'url' || key.endsWith('Url')
      ? 42
      : 20,
  }));
  for (const row of rowsFor(snapshot, definition.source)) {
    worksheet.addRow(Object.fromEntries(
      definition.columns.map(([key]) => [key, row[key] ?? '']),
    ));
  }
  worksheet.views = [{ state: 'frozen', ySplit: 1 }];
  worksheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: definition.columns.length },
  };
  worksheet.getRow(1).font = { bold: true };
}

export async function buildLocalExcelExport(
  database: LocalDatabase,
  now = new Date(),
): Promise<{ filename: string; bytes: ArrayBuffer }> {
  const snapshot = await database.snapshot();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = '博客评论外链工作流插件';
  workbook.created = now;
  for (const definition of WORKSHEETS) {
    addWorksheet(workbook, definition, snapshot);
  }
  const buffer = await workbook.xlsx.writeBuffer();
  return {
    filename: localExcelFilename(now),
    bytes: buffer as ArrayBuffer,
  };
}

export async function downloadLocalExcel(
  database: LocalDatabase,
): Promise<void> {
  const result = await buildLocalExcelExport(database);
  const objectUrl = URL.createObjectURL(new Blob([
    result.bytes,
  ], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }));
  const anchor = document.createElement('a');
  try {
    anchor.href = objectUrl;
    anchor.download = result.filename;
    document.body.append(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    URL.revokeObjectURL(objectUrl);
  }
}

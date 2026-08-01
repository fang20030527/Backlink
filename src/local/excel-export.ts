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
      ['libraryRecordId', '外链库记录ID'],
      ['collectionTaskId', '采集任务ID'],
      ['linkPlacement', '链接位置'],
      ['submissionAttemptId', '提交尝试ID'],
      ['submissionStartedAt', '提交开始时间'],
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
  {
    name: '采集任务',
    source: 'collectionTasks',
    columns: [
      ['id', '采集任务ID'],
      ['buildId', '构建标识'],
      ['projectId', '项目ID'],
      ['provider', '采集平台'],
      ['targetDomains', '目标域名'],
      ['currentTargetIndex', '当前目标序号'],
      ['currentPage', '当前页'],
      ['workOrigin', '工作站点'],
      ['maxRows', '最大记录数'],
      ['maxPages', '最大页数'],
      ['status', '状态'],
      ['resumeStatus', '恢复状态'],
      ['pauseReason', '暂停原因'],
      ['capturedCount', '采集数量'],
      ['filteredCount', '过滤数量'],
      ['eligibleCount', '符合条件数量'],
      ['consecutiveEmptyPages', '连续空页数'],
      ['createdAt', '创建时间'],
      ['updatedAt', '更新时间'],
    ],
  },
  {
    name: '外链库',
    source: 'library',
    columns: [
      ['id', '记录ID'],
      ['collectionTaskId', '采集任务ID'],
      ['projectId', '项目ID'],
      ['targetDomain', '目标域名'],
      ['sourceUrl', '来源网址'],
      ['sourceDomain', '来源域名'],
      ['linkType', '链接类型'],
      ['activityStatus', '活跃状态'],
      ['newLostStatus', '新建丢失状态'],
      ['authorityScore', '权威评分'],
      ['followType', 'Follow类型'],
      ['rawMetrics', '原始指标'],
      ['sourceIndex', '来源序号'],
      ['urlScore', '网址评分'],
      ['state', '状态'],
      ['filterReason', '过滤原因'],
      ['dedupeWinnerId', '去重胜出记录ID'],
      ['pageTitle', '页面标题'],
      ['commentAdapter', '评论适配器'],
      ['latestCommentAt', '最新评论时间'],
      ['linkPlacement', '链接位置'],
      ['probedAt', '检测时间'],
      ['createdAt', '创建时间'],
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

function stableJson(
  value: Record<string, string | number | boolean | null>,
): string {
  return JSON.stringify(Object.fromEntries(
    Object.entries(value).sort(([left], [right]) => left.localeCompare(right)),
  ));
}

function exportValue(key: string, value: unknown): unknown {
  if (key === 'targetDomains' && Array.isArray(value)) {
    return JSON.stringify(value);
  }
  if (key === 'rawMetrics' && value && typeof value === 'object') {
    return stableJson(
      value as Record<string, string | number | boolean | null>,
    );
  }
  return value ?? '';
}

function rowsFor(
  snapshot: LocalDataSnapshot,
  source: (typeof WORKSHEETS)[number]['source'],
): Array<Record<string, unknown>> {
  return snapshot[source] as unknown as Array<Record<string, unknown>>;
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
      definition.columns.map(([key]) => [
        key,
        exportValue(key, row[key]),
      ]),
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

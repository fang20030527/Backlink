import type {
  BacklinkQueueRow,
  DiscoveredDomainRow,
  PublishedLogRow,
  QueueStatus,
} from '../core/models';
import type {
  BacklinkLibraryRecord,
  CollectionTask,
} from '../collection/models';

export function encodeQueueRow(row: BacklinkQueueRow): string[] {
  return [
    row.id,
    row.projectId,
    row.url,
    row.sourceDomain,
    row.sourceType,
    row.referrerUrl,
    row.pageType,
    row.status,
    row.skipReason,
    row.claimedBy,
    row.leaseUntil,
    row.createdAt,
    row.updatedAt,
    row.libraryRecordId,
    row.collectionTaskId,
    row.linkPlacement,
    row.submissionAttemptId ?? '',
    row.submissionStartedAt ?? '',
  ];
}

function parseNumber(cells: string[], index: number): number {
  const parsed = Number(cells[index] ?? '');
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseJson<T>(
  value: string,
  sheet: 'collection_tasks' | 'backlink_library',
  rowNumber: number,
  field: string,
  validate: (parsed: unknown) => parsed is T,
): T {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!validate(parsed)) throw new Error('unexpected shape');
    return parsed;
  } catch {
    throw new Error(`${sheet} 第 ${rowNumber} 行的 ${field} 不是有效 JSON`);
  }
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isRawMetrics(
  value: unknown,
): value is Record<string, string | number | boolean | null> {
  return (
    typeof value === 'object'
    && value !== null
    && !Array.isArray(value)
    && Object.values(value).every((item) => (
      item === null
      || typeof item === 'string'
      || typeof item === 'number'
      || typeof item === 'boolean'
    ))
  );
}

export function encodeCollectionTask(task: CollectionTask): string[] {
  return [
    task.id,
    task.projectId,
    task.provider,
    JSON.stringify(task.targetDomains),
    String(task.currentTargetIndex),
    String(task.currentPage),
    task.workOrigin,
    String(task.maxRows),
    String(task.maxPages),
    task.status,
    task.resumeStatus,
    task.pauseReason,
    String(task.capturedCount),
    String(task.filteredCount),
    String(task.eligibleCount),
    String(task.consecutiveEmptyPages),
    task.createdAt,
    task.updatedAt,
  ];
}

export function decodeCollectionTask(
  cells: string[],
  rowNumber = 0,
): CollectionTask {
  const value = (index: number) => cells[index] ?? '';
  return {
    id: value(0),
    projectId: value(1),
    provider: value(2) as CollectionTask['provider'],
    targetDomains: parseJson(
      value(3),
      'collection_tasks',
      rowNumber,
      'target_domains',
      isStringArray,
    ),
    currentTargetIndex: parseNumber(cells, 4),
    currentPage: parseNumber(cells, 5),
    workOrigin: value(6),
    maxRows: parseNumber(cells, 7),
    maxPages: parseNumber(cells, 8),
    status: value(9) as CollectionTask['status'],
    resumeStatus: value(10) as CollectionTask['resumeStatus'],
    pauseReason: value(11),
    capturedCount: parseNumber(cells, 12),
    filteredCount: parseNumber(cells, 13),
    eligibleCount: parseNumber(cells, 14),
    consecutiveEmptyPages: parseNumber(cells, 15),
    createdAt: value(16),
    updatedAt: value(17),
  };
}

function stableRawMetrics(
  metrics: BacklinkLibraryRecord['rawMetrics'],
): string {
  return JSON.stringify(Object.fromEntries(
    Object.entries(metrics).sort(([left], [right]) => (
      left.localeCompare(right)
    )),
  ));
}

export function encodeLibraryRow(row: BacklinkLibraryRecord): string[] {
  return [
    row.id,
    row.collectionTaskId,
    row.projectId,
    row.targetDomain,
    row.sourceUrl,
    row.sourceDomain,
    row.linkType,
    row.activityStatus,
    row.newLostStatus,
    row.authorityScore === null ? '' : String(row.authorityScore),
    row.followType,
    stableRawMetrics(row.rawMetrics),
    String(row.sourceIndex),
    String(row.urlScore),
    row.state,
    row.filterReason,
    row.dedupeWinnerId,
    row.pageTitle,
    row.commentAdapter,
    row.latestCommentAt,
    row.linkPlacement,
    row.probedAt,
    row.createdAt,
    row.updatedAt,
  ];
}

export function decodeLibraryRow(
  cells: string[],
  rowNumber = 0,
): BacklinkLibraryRecord {
  const value = (index: number) => cells[index] ?? '';
  return {
    id: value(0),
    collectionTaskId: value(1),
    projectId: value(2),
    targetDomain: value(3),
    sourceUrl: value(4),
    sourceDomain: value(5),
    linkType: value(6),
    activityStatus: value(7),
    newLostStatus: value(8),
    authorityScore: value(9) === '' ? null : parseNumber(cells, 9),
    followType: value(10),
    rawMetrics: parseJson(
      value(11),
      'backlink_library',
      rowNumber,
      'raw_metrics',
      isRawMetrics,
    ),
    sourceIndex: parseNumber(cells, 12),
    urlScore: parseNumber(cells, 13),
    state: value(14) as BacklinkLibraryRecord['state'],
    filterReason: value(15),
    dedupeWinnerId: value(16),
    pageTitle: value(17),
    commentAdapter: value(18) as BacklinkLibraryRecord['commentAdapter'],
    latestCommentAt: value(19),
    linkPlacement: value(20) as BacklinkLibraryRecord['linkPlacement'],
    probedAt: value(21),
    createdAt: value(22),
    updatedAt: value(23),
  };
}

export function decodeQueueRow(cells: string[]): BacklinkQueueRow {
  const value = (index: number) => cells[index] ?? '';
  return {
    id: value(0),
    projectId: value(1),
    url: value(2),
    sourceDomain: value(3),
    sourceType: value(4) as BacklinkQueueRow['sourceType'],
    referrerUrl: value(5),
    pageType: value(6) as BacklinkQueueRow['pageType'],
    status: value(7) as QueueStatus,
    skipReason: value(8) as BacklinkQueueRow['skipReason'],
    claimedBy: value(9),
    leaseUntil: value(10),
    libraryRecordId: value(13),
    collectionTaskId: value(14),
    linkPlacement: value(15) as BacklinkQueueRow['linkPlacement'],
    submissionAttemptId: value(16),
    submissionStartedAt: value(17),
    createdAt: value(11),
    updatedAt: value(12),
  };
}

export function encodePublishedLog(row: PublishedLogRow): string[] {
  return [
    row.id,
    row.queueId,
    row.projectId,
    row.url,
    row.mode,
    row.comment,
    row.submittedAt,
    row.result,
    row.resultUrl,
  ];
}

export function encodeDiscoveredDomain(row: DiscoveredDomainRow): string[] {
  return [
    row.id,
    row.projectId,
    row.domain,
    row.sourceUrl,
    row.sourceProvider,
    row.status,
    row.skipReason,
    row.claimedBy,
    row.leaseUntil,
    row.discoveredAt,
    row.updatedAt,
  ];
}

export function decodeDiscoveredDomain(
  cells: string[],
): DiscoveredDomainRow {
  const value = (index: number) => cells[index] ?? '';
  return {
    id: value(0),
    projectId: value(1),
    domain: value(2),
    sourceUrl: value(3),
    sourceProvider: value(4) as DiscoveredDomainRow['sourceProvider'],
    status: value(5) as DiscoveredDomainRow['status'],
    skipReason: value(6),
    claimedBy: value(7),
    leaseUntil: value(8),
    discoveredAt: value(9),
    updatedAt: value(10),
  };
}

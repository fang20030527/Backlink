import type {
  BacklinkQueueRow,
  DiscoveredDomainRow,
  PublishedLogRow,
  QueueStatus,
} from '../core/models';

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
  ];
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

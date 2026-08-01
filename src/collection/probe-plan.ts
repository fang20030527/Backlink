import type { BacklinkLibraryRecord } from './models';
import { rankDomainCandidates } from './url-ranking';

export const MAX_PROBES_PER_DOMAIN = 3;
export const MAX_PROBES_PER_TASK = 100;
export const PROBE_BATCH_SIZE = 5;

function sourceHostname(record: BacklinkLibraryRecord): string {
  try {
    return new URL(record.sourceUrl).hostname.toLowerCase().replace(/\.+$/, '');
  } catch {
    return record.sourceDomain.trim().toLowerCase().replace(/\.+$/, '');
  }
}

function activityPriority(record: BacklinkLibraryRecord): number {
  return record.activityStatus.toLowerCase() === 'active' ? 1 : 0;
}

function newPriority(record: BacklinkLibraryRecord): number {
  return record.newLostStatus.toLowerCase() === 'new' ? 1 : 0;
}

function comparePersistedRank(
  left: BacklinkLibraryRecord,
  right: BacklinkLibraryRecord,
): number {
  return (
    right.urlScore - left.urlScore
    || activityPriority(right) - activityPriority(left)
    || newPriority(right) - newPriority(left)
    || left.sourceIndex - right.sourceIndex
    || left.sourceUrl.localeCompare(right.sourceUrl)
    || left.id.localeCompare(right.id)
  );
}

function wasActuallyProbed(record: BacklinkLibraryRecord): boolean {
  return Boolean(record.probedAt);
}

function eligibleWinner(
  records: readonly BacklinkLibraryRecord[],
): BacklinkLibraryRecord | null {
  const eligible = records.filter(({ state }) => state === 'eligible');
  eligible.sort((left, right) => (
    left.probedAt.localeCompare(right.probedAt)
    || comparePersistedRank(left, right)
  ));
  return eligible[0] ?? null;
}

function overlayUpdates(
  records: readonly BacklinkLibraryRecord[],
  updates: readonly BacklinkLibraryRecord[],
): BacklinkLibraryRecord[] {
  const byId = new Map(updates.map((record) => [record.id, record]));
  return records.map((record) => byId.get(record.id) ?? record);
}

export function prepareInitialProbeRecords(
  candidates: readonly BacklinkLibraryRecord[],
  now: string,
): BacklinkLibraryRecord[] {
  const updates: BacklinkLibraryRecord[] = [];
  for (const ranked of rankDomainCandidates(candidates).values()) {
    ranked.forEach((candidate, index) => {
      const withinLimit = index < MAX_PROBES_PER_DOMAIN;
      updates.push({
        ...candidate.row,
        urlScore: candidate.score,
        state: withinLimit ? 'awaiting_probe' : 'filtered_out',
        filterReason: withinLimit ? '' : 'domain_probe_limit',
        dedupeWinnerId: '',
        updatedAt: now,
      });
    });
  }
  return updates;
}

export interface ProbeBatchPlan {
  candidates: BacklinkLibraryRecord[];
  updates: BacklinkLibraryRecord[];
}

export function dedupeAfterEligible(
  currentTargetRecords: readonly BacklinkLibraryRecord[],
  winner: BacklinkLibraryRecord,
  now: string,
): BacklinkLibraryRecord[] {
  const hostname = sourceHostname(winner);
  return currentTargetRecords
    .filter((record) => (
      record.id !== winner.id
      && sourceHostname(record) === hostname
      && !record.probedAt
      && (
        record.state === 'awaiting_probe'
        || (
          record.state === 'filtered_out'
          && ['domain_probe_limit', 'global_probe_limit']
            .includes(record.filterReason)
        )
      )
    ))
    .map((record) => ({
      ...record,
      state: 'filtered_out',
      filterReason: 'domain_deduplicated',
      dedupeWinnerId: winner.id,
      updatedAt: now,
    }));
}

export function buildProbeBatchPlan(
  taskRecords: readonly BacklinkLibraryRecord[],
  currentTargetRecords: readonly BacklinkLibraryRecord[],
  now: string,
): ProbeBatchPlan {
  const groups = new Map<string, BacklinkLibraryRecord[]>();
  for (const record of currentTargetRecords) {
    const hostname = sourceHostname(record);
    if (!hostname) continue;
    const group = groups.get(hostname) ?? [];
    group.push(record);
    groups.set(hostname, group);
  }

  const updates: BacklinkLibraryRecord[] = [];
  for (const group of groups.values()) {
    const winner = eligibleWinner(group);
    if (winner) updates.push(...dedupeAfterEligible(group, winner, now));
  }

  let effectiveRecords = overlayUpdates(currentTargetRecords, updates);
  const effectiveGroupsByHostname = new Map<
    string,
    BacklinkLibraryRecord[]
  >();
  for (const record of effectiveRecords) {
    const hostname = sourceHostname(record);
    if (!hostname) continue;
    const group = effectiveGroupsByHostname.get(hostname) ?? [];
    group.push(record);
    effectiveGroupsByHostname.set(hostname, group);
  }
  for (const group of effectiveGroupsByHostname.values()) {
    if (group.some(({ state }) => state === 'eligible')) continue;
    if (group.filter(wasActuallyProbed).length < MAX_PROBES_PER_DOMAIN) {
      continue;
    }
    for (const record of group) {
      if (record.state !== 'awaiting_probe') continue;
      updates.push({
        ...record,
        state: 'filtered_out',
        filterReason: 'domain_probe_limit',
        dedupeWinnerId: '',
        updatedAt: now,
      });
    }
  }
  effectiveRecords = overlayUpdates(currentTargetRecords, updates);

  const probedCount = taskRecords.filter(wasActuallyProbed).length;
  const remainingBudget = Math.max(0, MAX_PROBES_PER_TASK - probedCount);
  if (remainingBudget === 0) {
    for (const record of effectiveRecords) {
      if (record.state !== 'awaiting_probe') continue;
      updates.push({
        ...record,
        state: 'filtered_out',
        filterReason: 'global_probe_limit',
        dedupeWinnerId: '',
        updatedAt: now,
      });
    }
    return { candidates: [], updates };
  }

  const effectiveGroups = new Map<string, BacklinkLibraryRecord[]>();
  for (const record of effectiveRecords) {
    const hostname = sourceHostname(record);
    if (!hostname) continue;
    const group = effectiveGroups.get(hostname) ?? [];
    group.push(record);
    effectiveGroups.set(hostname, group);
  }

  const selected: BacklinkLibraryRecord[] = [];
  for (const group of effectiveGroups.values()) {
    if (group.some(({ state }) => state === 'eligible')) continue;
    const pending = group
      .filter(({ state }) => state === 'awaiting_probe')
      .sort(comparePersistedRank);
    const candidate = pending[0];
    if (candidate) selected.push(candidate);
  }
  selected.sort((left, right) => (
    comparePersistedRank(left, right)
    || sourceHostname(left).localeCompare(sourceHostname(right))
  ));

  return {
    candidates: selected.slice(
      0,
      Math.min(PROBE_BATCH_SIZE, remainingBudget),
    ),
    updates,
  };
}

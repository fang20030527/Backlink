import type {
  CollectionTask,
  CollectionTaskStatus,
} from '../collection/models';

const STATUS_LABELS: Record<CollectionTaskStatus, string> = {
  draft: '待开始',
  collecting: '采集中',
  paused: '已暂停',
  probing: '页面检测中',
  completed: '已完成',
  needs_attention: '需要处理',
  stopped: '已停止',
  failed: '失败',
};

export function collectionStatusLabel(status: CollectionTaskStatus): string {
  return STATUS_LABELS[status];
}

export function collectionTaskOptionLabel(task: CollectionTask): string {
  const createdAt = task.createdAt.slice(0, 16).replace('T', ' ');
  const shortId = task.id.slice(-6);
  return [
    task.targetDomains.join(', '),
    collectionStatusLabel(task.status),
    `捕获 ${task.capturedCount}`,
    createdAt,
    shortId,
  ].join(' · ');
}

export function collectionTaskProgressLabel(
  task: CollectionTask,
  storedCount: number | null,
): string {
  const lastProcessedPage = task.status === 'completed'
    ? Math.max(1, task.currentPage - 1)
    : task.currentPage;
  return [
    `已处理第 ${lastProcessedPage.toLocaleString()} 页`,
    `响应行 ${task.capturedCount.toLocaleString()}`,
    `入库 ${storedCount === null ? '—' : storedCount.toLocaleString()}`
      + ` / ${task.maxRows.toLocaleString()}`,
    `过滤 ${task.filteredCount.toLocaleString()}`,
    `符合 ${task.eligibleCount.toLocaleString()}`,
  ].join(' · ');
}

import type { BacklinkQueueRow } from '../core/models';
import type { LocalDatabase } from '../local/database';
import type { SettingsStore } from './settings';
import type { WorkflowService } from './workflow-service';

export interface PublishingSnapshot {
  running: boolean;
  rows: BacklinkQueueRow[];
  currentTask: { id: string; phase: string; url: string } | null;
  metrics: {
    pending: number;
    skipped: number;
    published: number;
    pendingModeration: number;
    unknown: number;
    linkRemoved: number;
    failed: number;
  };
}

function phaseFor(row: BacklinkQueueRow): string {
  return row.status === 'submitting'
    ? '等待并验证提交结果'
    : '分析并生成评论';
}

export class PublishingController {
  constructor(private readonly options: {
    settings: SettingsStore;
    workflow: Pick<
      WorkflowService,
      'wake' | 'queueRows' | 'addLibraryRecordsToQueue'
    >;
    localDatabase: Pick<LocalDatabase, 'verify'>;
  }) {}

  async start(): Promise<void> {
    const app = await this.options.settings.getAppSettings();
    if (app.storageMode === 'google') {
      if (!app.googleConnected || !app.spreadsheetId) {
        throw new Error('请先连接 Google 并设置 Spreadsheet ID');
      }
    } else {
      await this.options.localDatabase.verify();
    }
    if (!app.activeProjectId) throw new Error('请先创建并选择项目');
    if (!app.aiApiKey) throw new Error('请先保存 AI API Key');
    await this.options.settings.saveAppSettings({ publishingRunning: true });
    void this.options.workflow.wake();
  }

  async pause(): Promise<void> {
    await this.options.settings.saveAppSettings({ publishingRunning: false });
  }

  async queueLibraryRecords(
    ids: string[],
    projectId?: string,
  ): Promise<number> {
    return this.options.workflow.addLibraryRecordsToQueue(ids, projectId);
  }

  async snapshot(
    running: boolean,
    prefetchedRows?: BacklinkQueueRow[],
  ): Promise<PublishingSnapshot> {
    const rows = prefetchedRows ?? await this.options.workflow.queueRows();
    const current = rows.find(({ status }) => (
      status === 'claimed'
      || status === 'processing'
      || status === 'submitting'
    )) ?? null;
    return {
      running,
      rows,
      currentTask: current
        ? { id: current.id, phase: phaseFor(current), url: current.url }
        : null,
      metrics: {
        pending: rows.filter(({ status }) => status === 'pending').length,
        skipped: rows.filter(({ status }) => status === 'skipped').length,
        published: rows.filter(({ status }) => status === 'published').length,
        pendingModeration: rows.filter(({ status }) => (
          status === 'pending_moderation'
        )).length,
        unknown: rows.filter(({ status }) => (
          status === 'submission_unknown'
        )).length,
        linkRemoved: rows.filter(({ status }) => (
          status === 'comment_published_link_removed'
        )).length,
        failed: rows.filter(({ status }) => status === 'failed').length,
      },
    };
  }
}

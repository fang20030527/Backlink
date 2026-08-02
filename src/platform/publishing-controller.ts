import type { BacklinkQueueRow } from '../core/models';
import { isCompleteProjectProfile } from '../projects/profile';
import type { LocalDatabase } from '../local/database';
import type { SettingsStore } from './settings';
import type { WorkflowService } from './workflow-service';
import {
  pageRows,
  type PageQuery,
  type PagedResult,
} from '../ui/paging';

export interface PublishingSnapshot {
  rows: BacklinkQueueRow[];
  running: boolean;
  currentTask: { id: string; phase: string; url: string } | null;
  metrics: PublishingMetrics;
}

export interface PublishingMetrics {
  pending: number;
  skipped: number;
  published: number;
  pendingModeration: number;
  unknown: number;
  linkRemoved: number;
  failed: number;
}

export interface PublishingOverview {
  running: boolean;
  currentTask: { id: string; phase: string; url: string } | null;
  metrics: PublishingMetrics;
}

export type PublishingPageResult = PagedResult<BacklinkQueueRow>;

function phaseFor(row: BacklinkQueueRow): string {
  return row.status === 'submitting'
    ? '历史提交状态待安全恢复'
    : '分析并生成待审核评论';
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
    const project = await this.options.settings.getProjectRecord(app.activeProjectId);
    if (!isCompleteProjectProfile(project)) throw new Error('project_incomplete');
    if (!app.aiApiKey) throw new Error('ai_not_configured');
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

  async page(query: PageQuery): Promise<PublishingPageResult> {
    return pageRows(await this.options.workflow.queueRows(), query);
  }

  async snapshot(
    running: boolean,
    prefetchedRows?: BacklinkQueueRow[],
  ): Promise<PublishingSnapshot> {
    const rows = prefetchedRows ?? await this.options.workflow.queueRows();
    return {
      ...this.overviewFrom(running, rows),
      rows,
    };
  }

  async overview(
    running: boolean,
    prefetchedRows?: BacklinkQueueRow[],
  ): Promise<PublishingOverview> {
    const rows = prefetchedRows ?? await this.options.workflow.queueRows();
    return this.overviewFrom(running, rows);
  }

  private overviewFrom(
    running: boolean,
    rows: BacklinkQueueRow[],
  ): PublishingOverview {
    const current = rows.find(({ status }) => (
      status === 'claimed'
      || status === 'processing'
      || status === 'submitting'
    )) ?? null;
    return {
      running,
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

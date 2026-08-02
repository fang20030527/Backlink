export const SHEET_HEADERS = {
  backlink_queue: [
    'id',
    'project_id',
    'url',
    'source_domain',
    'source_type',
    'referrer_url',
    'page_type',
    'status',
    'skip_reason',
    'claimed_by',
    'lease_until',
    'created_at',
    'updated_at',
    'library_record_id',
    'collection_task_id',
    'link_placement',
    'submission_attempt_id',
    'submission_started_at',
  ],
  published_log: [
    'id',
    'queue_id',
    'project_id',
    'url',
    'mode',
    'comment',
    'submitted_at',
    'result',
    'result_url',
  ],
  discovered_domains: [
    'id',
    'project_id',
    'domain',
    'source_url',
    'source_provider',
    'status',
    'skip_reason',
    'claimed_by',
    'lease_until',
    'discovered_at',
    'updated_at',
  ],
  collection_tasks: [
    'id',
    'project_id',
    'provider',
    'target_domains',
    'current_target_index',
    'current_page',
    'work_origin',
    'max_rows',
    'max_pages',
    'status',
    'resume_status',
    'pause_reason',
    'captured_count',
    'filtered_count',
    'eligible_count',
    'consecutive_empty_pages',
    'created_at',
    'updated_at',
  ],
  backlink_library: [
    'id',
    'collection_task_id',
    'project_id',
    'target_domain',
    'source_url',
    'source_domain',
    'link_type',
    'activity_status',
    'new_lost_status',
    'authority_score',
    'follow_type',
    'raw_metrics',
    'source_index',
    'url_score',
    'state',
    'filter_reason',
    'dedupe_winner_id',
    'page_title',
    'comment_adapter',
    'latest_comment_at',
    'link_placement',
    'probed_at',
    'created_at',
    'updated_at',
  ],
} as const;

export type SheetTitle = keyof typeof SHEET_HEADERS;

export interface SpreadsheetInfo {
  sheets: Array<{ sheetId: number; title: string }>;
}

export interface SheetsApi {
  getSpreadsheet(spreadsheetId: string): Promise<SpreadsheetInfo>;
  addSheet(spreadsheetId: string, title: string): Promise<void>;
  readValues(spreadsheetId: string, range: string): Promise<string[][]>;
  writeValues(
    spreadsheetId: string,
    range: string,
    values: string[][],
  ): Promise<void>;
  appendValues(
    spreadsheetId: string,
    range: string,
    values: string[][],
  ): Promise<void>;
  clearValues(spreadsheetId: string, range: string): Promise<void>;
  setDeveloperMetadata(
    spreadsheetId: string,
    key: string,
    value: string,
  ): Promise<void>;
}

export async function ensureSchema(
  api: SheetsApi,
  spreadsheetId: string,
): Promise<void> {
  const spreadsheet = await api.getSpreadsheet(spreadsheetId);
  const existing = new Set(spreadsheet.sheets.map((sheet) => sheet.title));

  for (const [title, headers] of Object.entries(SHEET_HEADERS)) {
    if (!existing.has(title)) {
      await api.addSheet(spreadsheetId, title);
    }
    await api.writeValues(spreadsheetId, `${title}!A1`, [[...headers]]);
  }

  await api.setDeveloperMetadata(spreadsheetId, 'schema_version', '3');
}

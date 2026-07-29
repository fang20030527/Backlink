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

  await api.setDeveloperMetadata(spreadsheetId, 'schema_version', '1');
}

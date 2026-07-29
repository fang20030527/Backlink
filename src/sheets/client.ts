export interface GoogleTokenProvider {
  getToken(interactive: boolean): Promise<string>;
  removeToken(token: string): Promise<void>;
}

export interface AuthenticatedHttpClient {
  request(path: string, init?: RequestInit): Promise<Response>;
}

export class GoogleSheetsClient {
  constructor(
    private readonly auth: GoogleTokenProvider,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    let token = await this.auth.getToken(false);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${token}`);

      const response = await this.fetcher(`https://sheets.googleapis.com${path}`, {
        ...init,
        headers,
      });

      if (response.status !== 401 || attempt === 1) {
        return response;
      }

      await this.auth.removeToken(token);
      token = await this.auth.getToken(true);
    }

    throw new Error('Google Sheets authentication retry exhausted');
  }
}

interface ValuesResponse {
  values?: string[][];
}

export class GoogleSheetsApi {
  constructor(private readonly client: AuthenticatedHttpClient) {}

  async getSpreadsheet(spreadsheetId: string) {
    const data = await this.json<{
      sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
    }>(`/v4/spreadsheets/${spreadsheetId}?includeGridData=false`);
    return {
      sheets: (data.sheets ?? []).flatMap(({ properties }) => (
        properties?.sheetId !== undefined && properties.title
          ? [{ sheetId: properties.sheetId, title: properties.title }]
          : []
      )),
    };
  }

  async addSheet(spreadsheetId: string, title: string): Promise<void> {
    await this.batchUpdate(spreadsheetId, [{
      addSheet: { properties: { title } },
    }]);
  }

  async readValues(spreadsheetId: string, range: string): Promise<string[][]> {
    const data = await this.json<ValuesResponse>(
      `/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(range)}`,
    );
    return data.values ?? [];
  }

  async writeValues(
    spreadsheetId: string,
    range: string,
    values: string[][],
  ): Promise<void> {
    await this.json(
      `/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(range)}`
      + '?valueInputOption=RAW',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ range, majorDimension: 'ROWS', values }),
      },
    );
  }

  async appendValues(
    spreadsheetId: string,
    range: string,
    values: string[][],
  ): Promise<void> {
    await this.json(
      `/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(range)}:append`
      + '?valueInputOption=RAW&insertDataOption=INSERT_ROWS',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ range, majorDimension: 'ROWS', values }),
      },
    );
  }

  async setDeveloperMetadata(
    spreadsheetId: string,
    key: string,
    value: string,
  ): Promise<void> {
    await this.batchUpdate(spreadsheetId, [{
      createDeveloperMetadata: {
        developerMetadata: {
          metadataKey: key,
          metadataValue: value,
          visibility: 'DOCUMENT',
          location: { spreadsheet: true },
        },
      },
    }]);
  }

  private async batchUpdate(
    spreadsheetId: string,
    requests: unknown[],
  ): Promise<void> {
    await this.json(`/v4/spreadsheets/${spreadsheetId}:batchUpdate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests }),
    });
  }

  private async json<T = unknown>(
    path: string,
    init?: RequestInit,
  ): Promise<T> {
    const response = init
      ? await this.client.request(path, init)
      : await this.client.request(path);
    if (!response.ok) {
      throw new Error(`Google Sheets request failed: ${response.status}`);
    }
    if (response.status === 204) return undefined as T;
    return response.json() as Promise<T>;
  }
}

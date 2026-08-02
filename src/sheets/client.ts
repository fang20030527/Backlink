export interface GoogleTokenProvider {
  getToken(interactive: boolean): Promise<string>;
  removeToken(token: string): Promise<void>;
}

export interface AuthenticatedHttpClient {
  request(path: string, init?: RequestInit): Promise<Response>;
}

type Sleep = (milliseconds: number) => Promise<void>;

const MAX_RATE_LIMIT_RETRIES = 3;

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function retryDelayMilliseconds(response: Response, retry: number): number {
  const retryAfter = response.headers.get('Retry-After');
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return seconds * 1_000;
    }
    const date = Date.parse(retryAfter);
    if (!Number.isNaN(date)) {
      return Math.max(0, date - Date.now());
    }
  }
  return 1_000 * (2 ** retry);
}

export class GoogleSheetsClient {
  constructor(
    private readonly auth: GoogleTokenProvider,
    private readonly fetcher: typeof fetch = (
      input,
      init,
    ) => globalThis.fetch(input, init),
    private readonly sleep: Sleep = defaultSleep,
  ) {}

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    let token = await this.auth.getToken(false);
    let authRetried = false;
    let rateLimitRetries = 0;

    while (true) {
      const response = await this.authorizedRequest(token, path, init);

      if (response.status === 401 && !authRetried) {
        await this.auth.removeToken(token);
        token = await this.auth.getToken(true);
        authRetried = true;
        continue;
      }

      if (
        response.status === 429
        && rateLimitRetries < MAX_RATE_LIMIT_RETRIES
      ) {
        await this.sleep(retryDelayMilliseconds(response, rateLimitRetries));
        rateLimitRetries += 1;
        continue;
      }

      return response;
    }
  }

  private authorizedRequest(
    token: string,
    path: string,
    init: RequestInit,
  ): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    return this.fetcher(`https://sheets.googleapis.com${path}`, {
      ...init,
      headers,
    });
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

  async clearValues(
    spreadsheetId: string,
    range: string,
  ): Promise<void> {
    await this.json(
      `/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(range)}:clear`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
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
      if (response.status === 429) {
        throw new Error(
          'Google Sheets 请求过于频繁，请等待约 1 分钟后重试',
        );
      }
      throw new Error(`Google Sheets request failed: ${response.status}`);
    }
    if (response.status === 204) return undefined as T;
    return response.json() as Promise<T>;
  }
}

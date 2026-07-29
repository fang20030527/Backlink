export interface GoogleTokenProvider {
  getToken(interactive: boolean): Promise<string>;
  removeToken(token: string): Promise<void>;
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

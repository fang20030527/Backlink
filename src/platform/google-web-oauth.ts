const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

export interface WebOAuthTokenStore {
  getValidToken(): Promise<string | undefined>;
  saveToken(token: string, expiresInSeconds: number): Promise<void>;
  removeToken(token: string): Promise<boolean>;
}

interface StorageArea {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}

interface StoredWebOAuthToken {
  token: string;
  expiresAt: number;
}

const TOKEN_STORAGE_KEY = 'googleWebOAuthToken';

function isStoredToken(value: unknown): value is StoredWebOAuthToken {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<StoredWebOAuthToken>;
  return typeof candidate.token === 'string'
    && typeof candidate.expiresAt === 'number';
}

export class ChromeWebOAuthTokenStore implements WebOAuthTokenStore {
  constructor(
    private readonly storage: StorageArea,
    private readonly now: () => number = Date.now,
  ) {}

  async getValidToken(): Promise<string | undefined> {
    const stored = (await this.storage.get(TOKEN_STORAGE_KEY))[TOKEN_STORAGE_KEY];
    if (!isStoredToken(stored)) return undefined;
    if (stored.expiresAt <= this.now()) {
      await this.storage.remove(TOKEN_STORAGE_KEY);
      return undefined;
    }
    return stored.token;
  }

  async saveToken(token: string, expiresInSeconds: number): Promise<void> {
    await this.storage.set({
      [TOKEN_STORAGE_KEY]: {
        token,
        expiresAt: this.now() + expiresInSeconds * 1_000,
      },
    });
  }

  async removeToken(token: string): Promise<boolean> {
    const stored = (await this.storage.get(TOKEN_STORAGE_KEY))[TOKEN_STORAGE_KEY];
    if (isStoredToken(stored) && stored.token === token) {
      await this.storage.remove(TOKEN_STORAGE_KEY);
      return true;
    }
    return false;
  }
}

export const emptyWebOAuthTokenStore: WebOAuthTokenStore = {
  async getValidToken() {
    return undefined;
  },
  async saveToken() {},
  async removeToken() {
    return false;
  },
};

export function buildGoogleWebOAuthUrl(
  clientId: string,
  redirectUrl: string,
  state: string,
): string {
  const url = new URL(GOOGLE_AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUrl,
    response_type: 'token',
    scope: GOOGLE_SHEETS_SCOPE,
    include_granted_scopes: 'true',
    state,
  }).toString();
  return url.toString();
}

export interface GoogleWebOAuthResult {
  token: string;
  expiresInSeconds: number;
}

export function parseGoogleWebOAuthResult(
  callbackUrl: string,
  expectedState: string,
): GoogleWebOAuthResult {
  const url = new URL(callbackUrl);
  const params = new URLSearchParams(url.hash.slice(1));
  if (params.get('state') !== expectedState) {
    throw new Error('Google Web 授权状态校验失败');
  }
  const token = params.get('access_token');
  if (!token) {
    throw new Error('Google Web 授权未返回访问令牌');
  }
  const expiresInSeconds = Number.parseInt(params.get('expires_in') ?? '', 10);
  if (!Number.isFinite(expiresInSeconds) || expiresInSeconds <= 0) {
    throw new Error('Google Web 授权未返回有效的令牌到期时间');
  }
  return { token, expiresInSeconds };
}

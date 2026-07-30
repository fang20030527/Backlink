import type { GoogleTokenProvider } from '../sheets/client';
import {
  buildGoogleWebOAuthUrl,
  ChromeWebOAuthTokenStore,
  emptyWebOAuthTokenStore,
  parseGoogleWebOAuthResult,
  type WebOAuthTokenStore,
} from './google-web-oauth';

export interface IdentityApi {
  getAuthToken(details: { interactive: boolean }): Promise<{ token?: string }>;
  removeCachedAuthToken(details: { token: string }): Promise<void>;
  launchWebAuthFlow(details: {
    url: string;
    interactive: boolean;
  }): Promise<string | undefined>;
  getRedirectURL(path?: string): string;
}

function isRejectedNativeCredentials(reason: unknown): boolean {
  const message = reason instanceof Error ? reason.message : String(reason);
  return /invalid credentials|credentials rejected by server/i.test(message);
}

function defaultWebClientId(): string {
  return typeof __GOOGLE_WEB_OAUTH_CLIENT_ID__ === 'string'
    ? __GOOGLE_WEB_OAUTH_CLIENT_ID__
    : '';
}

function defaultWebTokenStore(): WebOAuthTokenStore {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return emptyWebOAuthTokenStore;
  }
  return new ChromeWebOAuthTokenStore(chrome.storage.local);
}

function createOAuthState(): string {
  return crypto.randomUUID();
}

function googleAuthError(reason: unknown): Error {
  const message = reason instanceof Error ? reason.message : String(reason);
  if (/not approve|not granted|cancelled|canceled/i.test(message)) {
    return new Error('Google 授权已取消');
  }
  if (/invalid.*client|bad client id|oauth.*client/i.test(message)) {
    return new Error('OAuth Client ID 无效或未绑定当前扩展');
  }
  return new Error('Google 授权失败，请检查 OAuth 配置后重试');
}

export class GoogleAuth implements GoogleTokenProvider {
  constructor(
    private readonly identity: IdentityApi = chrome.identity,
    private readonly webClientId = defaultWebClientId(),
    private readonly webTokenStore: WebOAuthTokenStore = defaultWebTokenStore(),
    private readonly oauthStateFactory: () => string = createOAuthState,
  ) {}

  async getToken(interactive: boolean): Promise<string> {
    const cachedWebToken = await this.webTokenStore.getValidToken();
    if (cachedWebToken) {
      return cachedWebToken;
    }
    let result: { token?: string };
    try {
      result = await this.identity.getAuthToken({ interactive });
    } catch (reason) {
      if (isRejectedNativeCredentials(reason)) {
        if (interactive) {
          return this.getWebToken();
        }
        throw new Error(
          '当前浏览器需要 Web 授权，请点击“连接 Google”重新授权',
        );
      }
      throw googleAuthError(reason);
    }
    if (!result.token) {
      throw new Error('Google 授权未返回访问令牌');
    }
    return result.token;
  }

  async removeToken(token: string): Promise<void> {
    if (await this.webTokenStore.removeToken(token)) {
      return;
    }
    await this.identity.removeCachedAuthToken({ token });
  }

  private async getWebToken(): Promise<string> {
    if (!this.webClientId) {
      throw new Error('Google Web OAuth Client ID 尚未配置');
    }
    const state = this.oauthStateFactory();
    const redirectUrl = this.identity.getRedirectURL('google');
    const callbackUrl = await this.identity.launchWebAuthFlow({
      url: buildGoogleWebOAuthUrl(this.webClientId, redirectUrl, state),
      interactive: true,
    });
    if (!callbackUrl) {
      throw new Error('Google Web 授权已取消');
    }
    const result = parseGoogleWebOAuthResult(callbackUrl, state);
    await this.webTokenStore.saveToken(
      result.token,
      result.expiresInSeconds,
    );
    return result.token;
  }
}

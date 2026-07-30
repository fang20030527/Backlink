import type { GoogleTokenProvider } from '../sheets/client';

export interface IdentityApi {
  getAuthToken(details: { interactive: boolean }): Promise<{ token?: string }>;
  removeCachedAuthToken(details: { token: string }): Promise<void>;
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
  constructor(private readonly identity: IdentityApi = chrome.identity) {}

  async getToken(interactive: boolean): Promise<string> {
    let result: { token?: string };
    try {
      result = await this.identity.getAuthToken({ interactive });
    } catch (reason) {
      throw googleAuthError(reason);
    }
    if (!result.token) {
      throw new Error('Google 授权未返回访问令牌');
    }
    return result.token;
  }

  async removeToken(token: string): Promise<void> {
    await this.identity.removeCachedAuthToken({ token });
  }
}

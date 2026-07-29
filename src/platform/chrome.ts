import type { GoogleTokenProvider } from '../sheets/client';

export interface IdentityApi {
  getAuthToken(details: { interactive: boolean }): Promise<{ token?: string }>;
  removeCachedAuthToken(details: { token: string }): Promise<void>;
}

export class GoogleAuth implements GoogleTokenProvider {
  constructor(private readonly identity: IdentityApi = chrome.identity) {}

  async getToken(interactive: boolean): Promise<string> {
    const result = await this.identity.getAuthToken({ interactive });
    if (!result.token) {
      throw new Error('Google OAuth did not return a token');
    }
    return result.token;
  }

  async removeToken(token: string): Promise<void> {
    await this.identity.removeCachedAuthToken({ token });
  }
}

import { afterEach, describe, expect, it, vi } from 'vitest';
import { GoogleAuth, type IdentityApi } from '../../src/platform/chrome';
import {
  ChromeWebOAuthTokenStore,
  parseGoogleWebOAuthResult,
  type WebOAuthTokenStore,
} from '../../src/platform/google-web-oauth';
import {
  GoogleSheetsClient,
  type GoogleTokenProvider,
} from '../../src/sheets/client';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Google OAuth', () => {
  it('returns a token from Chrome Identity and removes cached tokens', async () => {
    const identity: IdentityApi = {
      getAuthToken: vi.fn().mockResolvedValue({ token: 'token-1' }),
      removeCachedAuthToken: vi.fn().mockResolvedValue(undefined),
      launchWebAuthFlow: vi.fn(),
      getRedirectURL: vi.fn().mockReturnValue('https://extension.chromiumapp.org/google'),
    };
    const auth = new GoogleAuth(identity);

    await expect(auth.getToken(false)).resolves.toBe('token-1');
    await auth.removeToken('token-1');

    expect(identity.getAuthToken).toHaveBeenCalledWith({ interactive: false });
    expect(identity.removeCachedAuthToken).toHaveBeenCalledWith({ token: 'token-1' });
  });

  it('reports a missing Chrome Identity token safely', async () => {
    const identity: IdentityApi = {
      getAuthToken: vi.fn().mockResolvedValue({}),
      removeCachedAuthToken: vi.fn(),
      launchWebAuthFlow: vi.fn(),
      getRedirectURL: vi.fn().mockReturnValue('https://extension.chromiumapp.org/google'),
    };

    await expect(new GoogleAuth(identity).getToken(true))
      .rejects.toThrow('Google 授权未返回访问令牌');
  });

  it.each([
    ['The user did not approve access.', 'Google 授权已取消'],
    [
      'Invalid OAuth2 Client ID',
      'OAuth Client ID 无效或未绑定当前扩展',
    ],
    [
      'Unexpected identity failure containing user@example.com',
      'Google 授权失败，请检查 OAuth 配置后重试',
    ],
  ])('normalizes Chrome Identity error %s', async (message, expected) => {
    const identity: IdentityApi = {
      getAuthToken: vi.fn().mockRejectedValue(new Error(message)),
      removeCachedAuthToken: vi.fn(),
      launchWebAuthFlow: vi.fn(),
      getRedirectURL: vi.fn().mockReturnValue('https://extension.chromiumapp.org/google'),
    };

    const result = new GoogleAuth(identity).getToken(true);
    await expect(result).rejects.toThrow(expected);
    await expect(result).rejects.not.toThrow('user@example.com');
  });

  it('falls back to Web OAuth after Tabbit rejects native credentials', async () => {
    const identity: IdentityApi = {
      getAuthToken: vi.fn().mockRejectedValue(
        new Error('OAuth2 request failed: Invalid credentials (credentials rejected by server).'),
      ),
      removeCachedAuthToken: vi.fn(),
      launchWebAuthFlow: vi.fn().mockResolvedValue(
        'https://extension.chromiumapp.org/google#access_token=web-token&expires_in=3600&state=test-state',
      ),
      getRedirectURL: vi.fn().mockReturnValue('https://extension.chromiumapp.org/google'),
    };
    const tokenStore: WebOAuthTokenStore = {
      getValidToken: vi.fn().mockResolvedValue(undefined),
      saveToken: vi.fn(),
      removeToken: vi.fn(),
    };

    await expect(
      new GoogleAuth(
        identity,
        'web-client.apps.googleusercontent.com',
        tokenStore,
        () => 'test-state',
      ).getToken(true),
    ).resolves.toBe('web-token');
    expect(identity.launchWebAuthFlow).toHaveBeenCalledOnce();
    expect(tokenStore.saveToken).toHaveBeenCalledWith('web-token', 3_600);
  });

  it('does not open Web OAuth from a non-interactive background request', async () => {
    const identity: IdentityApi = {
      getAuthToken: vi.fn().mockRejectedValue(
        new Error('OAuth2 request failed: Invalid credentials (credentials rejected by server).'),
      ),
      removeCachedAuthToken: vi.fn(),
      launchWebAuthFlow: vi.fn(),
      getRedirectURL: vi.fn(),
    };

    await expect(
      new GoogleAuth(identity, 'web-client.apps.googleusercontent.com').getToken(false),
    ).rejects.toThrow('请点击“连接 Google”重新授权');
    expect(identity.launchWebAuthFlow).not.toHaveBeenCalled();
  });

  it('reuses a valid Web OAuth token before calling native identity', async () => {
    const identity: IdentityApi = {
      getAuthToken: vi.fn(),
      removeCachedAuthToken: vi.fn(),
      launchWebAuthFlow: vi.fn(),
      getRedirectURL: vi.fn(),
    };
    const tokenStore: WebOAuthTokenStore = {
      getValidToken: vi.fn().mockResolvedValue('cached-web-token'),
      saveToken: vi.fn(),
      removeToken: vi.fn(),
    };

    await expect(
      new GoogleAuth(
        identity,
        'web-client.apps.googleusercontent.com',
        tokenStore,
      ).getToken(false),
    ).resolves.toBe('cached-web-token');
    expect(identity.getAuthToken).not.toHaveBeenCalled();
  });

  it('removes a cached Web OAuth token without using the native cache API', async () => {
    const identity: IdentityApi = {
      getAuthToken: vi.fn(),
      removeCachedAuthToken: vi.fn(),
      launchWebAuthFlow: vi.fn(),
      getRedirectURL: vi.fn(),
    };
    const tokenStore: WebOAuthTokenStore = {
      getValidToken: vi.fn(),
      saveToken: vi.fn(),
      removeToken: vi.fn().mockResolvedValue(true),
    };
    const auth = new GoogleAuth(
      identity,
      'web-client.apps.googleusercontent.com',
      tokenStore,
    );

    await auth.removeToken('cached-web-token');

    expect(tokenStore.removeToken).toHaveBeenCalledWith('cached-web-token');
    expect(identity.removeCachedAuthToken).not.toHaveBeenCalled();
  });
});

describe('Google Sheets authentication', () => {
  it('calls the default fetch implementation with the global context', async () => {
    const auth: GoogleTokenProvider = {
      getToken: vi.fn().mockResolvedValue('token-1'),
      removeToken: vi.fn(),
    };
    vi.stubGlobal('fetch', vi.fn(function (this: unknown) {
      if (this !== globalThis) throw new TypeError('Illegal invocation');
      return Promise.resolve(new Response('{}', { status: 200 }));
    }));

    await expect(new GoogleSheetsClient(auth).request('/v4/spreadsheets/sheet-1'))
      .resolves.toMatchObject({ status: 200 });
  });

  it('evicts a rejected token and retries once interactively', async () => {
    const auth: GoogleTokenProvider = {
      getToken: vi.fn()
        .mockResolvedValueOnce('token-1')
        .mockResolvedValueOnce('token-2'),
      removeToken: vi.fn().mockResolvedValue(undefined),
    };
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response('', { status: 401 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }));
    const client = new GoogleSheetsClient(auth, fetcher);

    const response = await client.request('/v4/spreadsheets/sheet-1');

    expect(response.status).toBe(200);
    expect(auth.removeToken).toHaveBeenCalledWith('token-1');
    expect(auth.getToken).toHaveBeenNthCalledWith(1, false);
    expect(auth.getToken).toHaveBeenNthCalledWith(2, true);
  });
});

describe('Google Web OAuth token storage', () => {
  it('clears an expired token instead of returning it', async () => {
    const storage = {
      get: vi.fn().mockResolvedValue({
        googleWebOAuthToken: {
          token: 'expired-web-token',
          expiresAt: 900,
        },
      }),
      set: vi.fn(),
      remove: vi.fn(),
    };
    const tokenStore = new ChromeWebOAuthTokenStore(storage, () => 1_000);

    await expect(tokenStore.getValidToken()).resolves.toBeUndefined();
    expect(storage.remove).toHaveBeenCalledWith('googleWebOAuthToken');
  });
});

describe('Google Web OAuth protocol', () => {
  it('rejects a callback from a different authorization state', () => {
    expect(() => parseGoogleWebOAuthResult(
      'https://extension.chromiumapp.org/google#access_token=web-token&expires_in=3600&state=received-state',
      'expected-state',
    )).toThrow('Google Web 授权状态校验失败');
  });
});

import { describe, expect, it, vi } from 'vitest';
import { GoogleAuth, type IdentityApi } from '../../src/platform/chrome';
import {
  GoogleSheetsClient,
  type GoogleTokenProvider,
} from '../../src/sheets/client';

describe('Google OAuth', () => {
  it('returns a token from Chrome Identity and removes cached tokens', async () => {
    const identity: IdentityApi = {
      getAuthToken: vi.fn().mockResolvedValue({ token: 'token-1' }),
      removeCachedAuthToken: vi.fn().mockResolvedValue(undefined),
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
    };

    const result = new GoogleAuth(identity).getToken(true);
    await expect(result).rejects.toThrow(expected);
    await expect(result).rejects.not.toThrow('user@example.com');
  });
});

describe('Google Sheets authentication', () => {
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

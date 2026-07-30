import { describe, expect, it } from 'vitest';
import { requireGoogleOAuthClientId } from '../../src/platform/oauth-build';

describe('Google OAuth build configuration', () => {
  it('requires a Client ID', () => {
    expect(() => requireGoogleOAuthClientId({}))
      .toThrow('GOOGLE_OAUTH_CLIENT_ID is required to build the extension');
  });

  it('rejects the test Client ID in a deliverable build', () => {
    expect(() => requireGoogleOAuthClientId({
      GOOGLE_OAUTH_CLIENT_ID: 'test.apps.googleusercontent.com',
    })).toThrow('Test Google OAuth Client ID is not allowed');
  });

  it('allows the test Client ID only with an explicit test flag', () => {
    expect(requireGoogleOAuthClientId({
      GOOGLE_OAUTH_CLIENT_ID: 'test.apps.googleusercontent.com',
      ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID: 'true',
    })).toBe('test.apps.googleusercontent.com');
  });

  it('returns a real Chrome Extension OAuth Client ID', () => {
    expect(requireGoogleOAuthClientId({
      GOOGLE_OAUTH_CLIENT_ID: '123-example.apps.googleusercontent.com',
    })).toBe('123-example.apps.googleusercontent.com');
  });
});

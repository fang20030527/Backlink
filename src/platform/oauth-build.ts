const TEST_CLIENT_ID = 'test.apps.googleusercontent.com';

interface OAuthBuildEnvironment {
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_WEB_OAUTH_CLIENT_ID?: string;
  ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID?: string;
}

export function requireGoogleOAuthClientId(
  env: OAuthBuildEnvironment,
): string {
  const clientId = env.GOOGLE_OAUTH_CLIENT_ID?.trim();
  if (!clientId) {
    throw new Error(
      'GOOGLE_OAUTH_CLIENT_ID is required to build the extension',
    );
  }
  if (
    clientId === TEST_CLIENT_ID
    && env.ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID !== 'true'
  ) {
    throw new Error(
      'Test Google OAuth Client ID is not allowed in a deliverable build',
    );
  }
  return clientId;
}

export function requireGoogleWebOAuthClientId(
  env: OAuthBuildEnvironment,
): string {
  const clientId = env.GOOGLE_WEB_OAUTH_CLIENT_ID?.trim();
  if (!clientId) {
    throw new Error(
      'GOOGLE_WEB_OAUTH_CLIENT_ID is required to build the extension',
    );
  }
  if (
    clientId === TEST_CLIENT_ID
    && env.ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID !== 'true'
  ) {
    throw new Error(
      'Test Google Web OAuth Client ID is not allowed in a deliverable build',
    );
  }
  return clientId;
}

export function oauthBuildOutputDirectory(
  env: OAuthBuildEnvironment,
): '.output' | '.output-test' {
  return env.ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID === 'true'
    ? '.output-test'
    : '.output';
}

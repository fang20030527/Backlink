import { defineConfig } from 'wxt';
import { existsSync } from 'node:fs';
import {
  oauthBuildOutputDirectory,
  requireGoogleOAuthClientId,
  requireGoogleWebOAuthClientId,
} from './src/platform/oauth-build';

if (existsSync('.env.local')) process.loadEnvFile('.env.local');

const googleOAuthClientId = requireGoogleOAuthClientId(process.env);
const googleWebOAuthClientId = requireGoogleWebOAuthClientId(process.env);
const testFixtureHost = process.env.ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID === 'true'
  ? ['http://127.0.0.1/*']
  : [];

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  outDir: oauthBuildOutputDirectory(process.env),
  vite: () => ({
    define: {
      __GOOGLE_WEB_OAUTH_CLIENT_ID__: JSON.stringify(googleWebOAuthClientId),
    },
  }),
  hooks: {
    'build:manifestGenerated': (_wxt, manifest) => {
      const runtimeOnly = new Set(['http://*/*', 'https://*/*']);
      manifest.host_permissions = manifest.host_permissions
        ?.filter((permission: string) => !runtimeOnly.has(permission));
    },
  },
  manifest: {
    name: 'Backlink Comment Workflow',
    permissions: ['sidePanel', 'scripting', 'tabs', 'storage', 'identity', 'alarms'],
    host_permissions: [
      'https://sheets.googleapis.com/*',
      ...testFixtureHost,
    ],
    optional_host_permissions: ['http://*/*', 'https://*/*'],
    oauth2: {
      client_id: googleOAuthClientId,
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    },
  },
});

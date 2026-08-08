import { defineConfig } from 'wxt';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  computeCollectionBuildFingerprint,
} from './build/collection-build-fingerprint';
import {
  oauthBuildOutputDirectory,
  requireGoogleOAuthClientId,
  requireGoogleWebOAuthClientId,
} from './src/platform/oauth-build';

if (existsSync('.env.local')) process.loadEnvFile('.env.local');

const projectRoot = fileURLToPath(new URL('.', import.meta.url));
const collectionBuildId = `collection-${
  computeCollectionBuildFingerprint(projectRoot)
}`;
const googleOAuthClientId = requireGoogleOAuthClientId(process.env);
const googleWebOAuthClientId = requireGoogleWebOAuthClientId(process.env);
const testFixtureHost = process.env.ALLOW_TEST_GOOGLE_OAUTH_CLIENT_ID === 'true'
  ? ['http://127.0.0.1/*', 'http://insecure.test/*']
  : [];

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  outDir: oauthBuildOutputDirectory(process.env),
  vite: () => ({
    define: {
      __COLLECTION_BUILD_ID__: JSON.stringify(collectionBuildId),
      __GOOGLE_WEB_OAUTH_CLIENT_ID__: JSON.stringify(googleWebOAuthClientId),
    },
  }),
  hooks: {
    'build:manifestGenerated': (_wxt, manifest) => {
      manifest.version_name = collectionBuildId;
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

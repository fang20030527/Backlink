import { defineConfig } from 'wxt';

const googleOAuthClientId = process.env.GOOGLE_OAUTH_CLIENT_ID;

if (!googleOAuthClientId) {
  throw new Error('GOOGLE_OAUTH_CLIENT_ID is required to build the extension');
}

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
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
      'https://app.ahrefs.com/*',
      'https://*.semrush.com/*',
      'https://sheets.googleapis.com/*',
    ],
    optional_host_permissions: ['http://*/*', 'https://*/*'],
    oauth2: {
      client_id: googleOAuthClientId,
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    },
  },
});

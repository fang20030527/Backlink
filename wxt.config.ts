import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'Backlink Comment Workflow',
    permissions: ['sidePanel', 'scripting', 'tabs', 'storage', 'identity', 'alarms'],
    host_permissions: [
      'https://app.ahrefs.com/*',
      'https://*.semrush.com/*',
      'https://sheets.googleapis.com/*',
    ],
    optional_host_permissions: ['http://*/*', 'https://*/*'],
  },
});

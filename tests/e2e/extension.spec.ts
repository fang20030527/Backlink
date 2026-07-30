import { chromium, expect, test, type BrowserContext } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const extensionPath = path.join(root, '.output-test/chrome-mv3');

async function launchExtension(): Promise<{
  context: BrowserContext;
  extensionId: string;
}> {
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: false,
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
    ],
  });
  let worker = context.serviceWorkers()[0];
  worker ??= await context.waitForEvent('serviceworker');
  return {
    context,
    extensionId: new URL(worker.url()).host,
  };
}

test('packages only approved required and optional permissions', async () => {
  const manifest = JSON.parse(await readFile(
    path.join(extensionPath, 'manifest.json'),
    'utf8',
  )) as {
    manifest_version: number;
    permissions: string[];
    host_permissions: string[];
    optional_host_permissions: string[];
  };
  expect(manifest.manifest_version).toBe(3);
  expect(manifest.host_permissions).toEqual([
    'https://app.ahrefs.com/*',
    'https://*.semrush.com/*',
    'https://sheets.googleapis.com/*',
  ]);
  expect(manifest.optional_host_permissions).toEqual([
    'http://*/*',
    'https://*/*',
  ]);
  expect(manifest.permissions).not.toContain('downloads');
});

test('loads the real Side Panel and captures provider fetch and XHR JSON', async () => {
  const { context, extensionId } = await launchExtension();
  try {
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await expect(panel.getByRole('button', { name: '运行' })).toBeVisible();
    await expect(panel.getByText('0', { exact: true }).first()).toBeVisible();

    const providerHtml = await readFile(
      path.join(root, 'tests/e2e/fixtures/provider.html'),
      'utf8',
    );
    const provider = await context.newPage();
    await provider.addInitScript(() => {
      const captured: unknown[] = [];
      Object.assign(window, { __capturedBatches: captured });
      window.addEventListener('message', (event) => {
        const value = event.data as { source?: string };
        if (value?.source === 'backlink-workflow-capture') captured.push(value);
      });
    });
    await provider.route('https://app.ahrefs.com/**', async (route) => {
      if (route.request().resourceType() === 'document') {
        await route.fulfill({ contentType: 'text/html', body: providerHtml });
        return;
      }
      const secondPage = route.request().url().includes('page-2');
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            backlinks: [{
              urlFrom: secondPage
                ? 'https://second.example/post/'
                : 'https://first.example/post/',
            }],
          },
        }),
      });
    });
    await provider.goto('https://app.ahrefs.com/domain/example/backlinks');
    await expect.poll(() => provider.evaluate(
      () => (window as typeof window & { __capturedBatches: unknown[] })
        .__capturedBatches.length,
    )).toBe(2);
  } finally {
    await context.close();
  }
});

test('runs local mode without a Google request', async () => {
  const { context, extensionId } = await launchExtension();
  let googleRequests = 0;
  context.on('request', (request) => {
    if (request.url().startsWith('https://sheets.googleapis.com/')) {
      googleRequests += 1;
    }
  });
  try {
    const worker = context.serviceWorkers()[0]!;
    await worker.evaluate(async () => {
      await chrome.storage.local.set({
        projects: [{
          id: 'project-local',
          name: 'Local project',
          siteUrl: 'https://project.example/',
          siteDescription: 'Test project',
          keywords: ['testing'],
          language: 'en',
          authorName: 'Alex',
          authorEmail: 'alex@example.com',
          commentStyle: 'Helpful',
          aiProvider: 'gemini',
          model: 'gemini-test',
          apiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
          publishMode: 'manual',
          allowlistedDomains: [],
          discoveryProvider: 'ahrefs',
          perDomainDelayMs: 60_000,
          globalDelayMs: 10_000,
        }],
        appSettings: {
          storageMode: 'local',
          spreadsheetId: '',
          activeProjectId: 'project-local',
          running: false,
          aiProvider: 'gemini',
          aiModel: 'gemini-test',
          aiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
          aiApiKey: 'e2e-local-key',
          maxRows: 1_000,
          maxPages: 20,
          googleConnected: false,
        },
      });
    });

    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    const result = await panel.evaluate(async () => chrome.runtime.sendMessage({
      type: 'UI_ACTION',
      action: 'resume',
    })) as { ok: boolean; error?: string };

    expect(result).toEqual({ ok: true });
    await expect(panel.getByText('请先连接 Google')).toHaveCount(0);
    await panel.getByRole('button', { name: '设置' }).click();
    await expect(panel.getByText('本地模式不会连接 Google API'))
      .toBeVisible();
    const downloadPromise = panel.waitForEvent('download');
    await panel.getByRole('button', { name: '导出 Excel' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(
      /^博客评论外链数据-\d{4}-\d{2}-\d{2}-\d{4}\.xlsx$/,
    );
    const downloadPath = await download.path();
    expect(downloadPath).not.toBeNull();
    expect((await readFile(downloadPath!)).byteLength).toBeGreaterThan(1_000);
    expect(googleRequests).toBe(0);
  } finally {
    await context.close();
  }
});

test('keeps the Side Panel actionable when Google authorization expires', async () => {
  const { context, extensionId } = await launchExtension();
  try {
    const worker = context.serviceWorkers()[0]!;
    await worker.evaluate(async () => {
      Object.defineProperty(chrome.identity, 'getAuthToken', {
        configurable: true,
        value: async () => {
          throw new Error('Invalid credentials (credentials rejected by server)');
        },
      });
      await chrome.storage.local.set({
        projects: [{
          id: 'project-expired-auth',
          name: 'Expired auth project',
          siteUrl: 'https://project.example/',
          siteDescription: 'Test project',
          keywords: ['testing'],
          language: 'en',
          authorName: 'Alex',
          authorEmail: 'alex@example.com',
          commentStyle: 'Helpful',
          aiProvider: 'gemini',
          model: 'gemini-test',
          apiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
          publishMode: 'manual',
          allowlistedDomains: [],
          discoveryProvider: 'ahrefs',
          perDomainDelayMs: 60_000,
          globalDelayMs: 10_000,
        }],
        appSettings: {
          spreadsheetId: 'sheet-expired-auth',
          activeProjectId: 'project-expired-auth',
          running: false,
          aiProvider: 'gemini',
          aiModel: 'gemini-test',
          aiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
          aiApiKey: '',
          maxRows: 1_000,
          maxPages: 20,
          googleConnected: true,
        },
      });
    });

    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);

    await expect(panel.getByRole('alert')).toContainText(
      '当前浏览器需要 Web 授权',
    );
    await expect(panel.getByRole('navigation', { name: '主导航' }))
      .toBeVisible();
    await expect(panel.getByRole('button', { name: '前往设置' }))
      .toBeVisible();
  } finally {
    await context.close();
  }
});

test('packaged candidate script fills WordPress fields without submitting', async () => {
  const browser = await chromium.launch({ channel: 'chromium' });
  const page = await browser.newPage();
  try {
    const fixture = await readFile(
      path.join(root, 'tests/e2e/fixtures/wordpress.html'),
      'utf8',
    );
    await page.setContent(fixture);
    await page.evaluate(() => {
      const listeners: Array<(message: unknown) => unknown> = [];
      Object.assign(window, { __candidateListeners: listeners });
      Object.defineProperty(window.chrome, 'runtime', {
        configurable: true,
        value: {
          id: 'fixture-extension',
          onMessage: { addListener: (listener: (message: unknown) => unknown) => {
            listeners.push(listener);
          } },
        },
      });
    });
    await page.addScriptTag({
      path: path.join(extensionPath, 'content-scripts/candidate.js'),
    });
    const analysis = await page.evaluate(async () => {
      const listener = (
        window as typeof window & {
          __candidateListeners: Array<(message: unknown) => unknown>;
        }
      ).__candidateListeners[0]!;
      return listener({ type: 'ANALYZE_CANDIDATE' });
    }) as { form: unknown };
    await page.evaluate(async ({ form }) => {
      const listener = (
        window as typeof window & {
          __candidateListeners: Array<(message: unknown) => unknown>;
        }
      ).__candidateListeners[0]!;
      await listener({
        type: 'FILL_COMMENT',
        form,
        values: {
          author: 'Alex',
          email: 'alex@example.com',
          website: 'https://project.example/',
          comment: 'Planning ahead also preserves options for the next move.',
        },
      });
    }, analysis);

    await expect(page.getByLabel('Website')).toHaveValue(
      'https://project.example/',
    );
    await expect(page.getByLabel('Comment')).not.toHaveValue('');
    await expect(page.locator('#commentform')).toHaveAttribute(
      'data-submitted',
      'false',
    );

    const results = await page.evaluate(async () => {
      const listener = (
        window as typeof window & {
          __candidateListeners: Array<(message: unknown) => unknown>;
        }
      ).__candidateListeners[0]!;
      const cases = Object.fromEntries([
        'login',
        'captcha',
        'consent',
        'no-website',
        'closed',
        'unknown',
        'moderation',
      ].map((name) => {
        const template = document.querySelector<HTMLTemplateElement>(
          `#case-${name}`,
        );
        return [name, template?.innerHTML ?? ''];
      }));
      const reasons: Record<string, unknown> = {};
      for (const name of [
        'login',
        'captcha',
        'consent',
        'no-website',
        'closed',
        'unknown',
      ]) {
        document.body.innerHTML = cases[name]!;
        reasons[name] = await listener({ type: 'ANALYZE_CANDIDATE' });
      }
      document.body.innerHTML = cases.moderation!;
      const signals = await listener({ type: 'SNAPSHOT_SUBMISSION_SIGNALS' });
      return { reasons, signals };
    }) as {
      reasons: Record<string, { skipReason: string }>;
      signals: { successText: string };
    };
    expect(results.reasons.login!.skipReason).toBe('login_required');
    expect(results.reasons.captcha!.skipReason).toBe('captcha');
    expect(results.reasons.consent!.skipReason).toBe('consent_required');
    expect(results.reasons['no-website']!.skipReason).toBe('no_website_field');
    expect(results.reasons.closed!.skipReason).toBe('comments_closed');
    expect(results.reasons.unknown!.skipReason).toBe('unsupported_form');
    expect(results.signals.successText).toContain('awaiting moderation');
  } finally {
    await browser.close();
  }
});

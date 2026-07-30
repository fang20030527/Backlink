import { chromium, expect, test, type BrowserContext } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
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

async function startFixtureServer(): Promise<{
  origin: string;
  close(): Promise<void>;
}> {
  const [mirrorHtml, candidateHtml] = await Promise.all([
    readFile(
      path.join(root, 'tests/e2e/fixtures/semrush-mirror.html'),
      'utf8',
    ),
    readFile(
      path.join(root, 'tests/e2e/fixtures/comment-no-website.html'),
      'utf8',
    ),
  ]);
  let origin = '';
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', origin);
    if (url.pathname === '/blog/semrush-mirror.html') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(mirrorHtml);
      return;
    }
    if (url.pathname === '/candidate/eligible-blog') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(candidateHtml);
      return;
    }
    if (url.pathname === '/backlinks/webapi2') {
      const target = url.searchParams.get('target');
      const rows = target === 'one.example' ? [
        {
          source_url: `${origin}/candidate/eligible-blog`,
          source_domain: 'eligible-blog.example',
          link_type: 'text',
          status: 'active',
          new_lost: 'new',
          authority_score: 18,
          nofollow: true,
        },
        {
          source_url: 'https://image.example/blog/photo/',
          source_domain: 'image.example',
          link_type: 'image',
          status: 'active',
          new_lost: 'new',
        },
        {
          source_url: 'https://inactive.example/blog/old/',
          source_domain: 'inactive.example',
          link_type: 'text',
          status: 'inactive',
          new_lost: 'new',
        },
        {
          source_url: 'https://lost.example/blog/lost/',
          source_domain: 'lost.example',
          link_type: 'text',
          status: 'active',
          new_lost: 'lost',
        },
        {
          source_url: 'https://best-casino.example/blog/spam/',
          source_domain: 'best-casino.example',
          link_type: 'text',
          status: 'active',
          new_lost: 'new',
        },
      ] : [];
      response.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
      });
      response.end(JSON.stringify({ data: { rows } }));
      return;
    }
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('Not found');
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Fixture server did not expose a TCP address');
  }
  origin = `http://127.0.0.1:${address.port}`;
  return {
    origin,
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    }),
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
    'https://sheets.googleapis.com/*',
    'http://127.0.0.1/*',
  ]);
  expect(manifest.optional_host_permissions).toEqual([
    'http://*/*',
    'https://*/*',
  ]);
  expect(manifest.permissions).not.toContain('downloads');
});

test('collects from a selected fake Semrush mirror before explicit queue handoff', async () => {
  test.setTimeout(60_000);
  const fixtureServer = await startFixtureServer();
  const { context, extensionId } = await launchExtension();
  try {
    const worker = context.serviceWorkers()[0]!;
    await worker.evaluate(async () => {
      await chrome.storage.local.set({
        projects: [{
          id: 'project-local',
          name: 'Local Semrush project',
          siteUrl: 'https://brand.example/',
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
          discoveryProvider: 'semrush',
          perDomainDelayMs: 0,
          globalDelayMs: 0,
          collectionMaxRows: 100,
          collectionMaxPages: 1,
          allowBodyLinkFallback: true,
          extraSpamDomainTokens: [],
        }],
        appSettings: {
          storageMode: 'local',
          spreadsheetId: '',
          activeProjectId: 'project-local',
          collectionRunning: false,
          publishingRunning: false,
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

    const mirror = await context.newPage();
    await mirror.goto(`${fixtureServer.origin}/blog/semrush-mirror.html`);
    const mirrorTabId = await worker.evaluate(async () => (
      await chrome.tabs.query({ url: 'http://127.0.0.1/*' })
    )[0]?.id, undefined);
    expect(mirrorTabId).toBeDefined();

    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await panel.evaluate((tabId) => {
      const originalQuery = chrome.tabs.query.bind(chrome.tabs);
      Object.defineProperty(chrome.tabs, 'query', {
        configurable: true,
        value: async (queryInfo: chrome.tabs.QueryInfo) => (
          queryInfo.active && queryInfo.currentWindow
            ? [await chrome.tabs.get(tabId)]
            : originalQuery(queryInfo)
        ),
      });
    }, mirrorTabId!);

    await expect(panel.getByRole('heading', { name: '外链采集' }))
      .toBeVisible();
    await panel.getByRole('button', { name: '选择当前标签页' }).click();
    await expect(panel.getByText('Local Semrush Mirror Fixture')).toBeVisible();
    await panel.getByLabel('目标域名').fill('one.example\ntwo.example');
    await panel.getByLabel('最多页数').fill('1');
    await panel.getByRole('button', { name: '开始采集' }).click();
    await expect(panel.getByText('采集中').first()).toBeVisible();
    await expect(mirror.locator('#result-status')).toContainText(
      'one.example',
      { timeout: 8_000 },
    );

    await expect.poll(async () => panel.evaluate(async () => {
        const response = await chrome.runtime.sendMessage({
          type: 'UI_ACTION',
          action: 'getSnapshot',
        });
        return response.data.collection.tasks.map(
          (task: { status: string }) => task.status,
        ).join(',');
      }), { timeout: 15_000 }).toBe('completed');
    await expect(panel.getByText('已完成')).toBeVisible({ timeout: 8_000 });
    const libraryRecords = await panel.evaluate(async () => {
      const response = await chrome.runtime.sendMessage({
        type: 'UI_ACTION',
        action: 'getSnapshot',
      });
      return response.data.library.records;
    });
    if (!libraryRecords.some(
      (record: { state: string }) => record.state === 'eligible',
    )) {
      throw new Error(`No eligible library record: ${JSON.stringify(
        libraryRecords,
      )}`);
    }
    await panel.getByRole('button', { name: '发布', exact: true }).click();
    await expect(panel.getByRole('button', { name: '开始发布' })).toBeVisible();
    await expect(panel.getByText('待处理').locator('..').getByText('0', {
      exact: true,
    })).toBeVisible();

    await panel.getByRole('button', { name: '外链库' }).click();
    await panel.getByRole('checkbox', { name: /eligible-blog\.example/ })
      .check();
    await panel.getByRole('button', { name: '加入发布队列' }).click();
    await expect(panel.getByRole('status')).toContainText('已处理 1 条记录');
    await panel.getByRole('button', { name: '发布', exact: true }).click();
    await expect(panel.getByText('待处理').locator('..').getByText('1', {
      exact: true,
    })).toBeVisible();

    await panel.getByRole('button', { name: '采集' }).click();
    await panel.evaluate(async (tabId) => {
      const created = await chrome.runtime.sendMessage({
        type: 'UI_ACTION',
        action: 'createCollection',
        payload: {
          projectId: 'project-local',
          targetDomainsText: 'closed-tab.example',
          maxRows: 100,
          maxPages: 1,
        },
      });
      if (!created.ok) throw new Error(created.error);
      const started = await chrome.runtime.sendMessage({
        type: 'UI_ACTION',
        action: 'startCollection',
        payload: { taskId: created.data, tabId },
      });
      if (!started.ok) throw new Error(started.error);
    }, mirrorTabId!);
    await mirror.close();
    await expect(panel.getByText('需要处理', { exact: true }))
      .toBeVisible({ timeout: 8_000 });
    await expect(panel.getByText('工作标签页已关闭')).toBeVisible();
  } finally {
    await context.close();
    await fixtureServer.close();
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
          discoveryProvider: 'semrush',
          perDomainDelayMs: 60_000,
          globalDelayMs: 10_000,
          collectionMaxRows: 1_000,
          collectionMaxPages: 20,
          allowBodyLinkFallback: true,
          extraSpamDomainTokens: [],
        }],
        appSettings: {
          storageMode: 'local',
          spreadsheetId: '',
          activeProjectId: 'project-local',
          collectionRunning: false,
          publishingRunning: false,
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
      action: 'startPublishing',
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
          discoveryProvider: 'semrush',
          perDomainDelayMs: 60_000,
          globalDelayMs: 10_000,
          collectionMaxRows: 1_000,
          collectionMaxPages: 20,
          allowBodyLinkFallback: true,
          extraSpamDomainTokens: [],
        }],
        appSettings: {
          storageMode: 'google',
          spreadsheetId: 'sheet-expired-auth',
          activeProjectId: 'project-expired-auth',
          collectionRunning: false,
          publishingRunning: false,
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

test('supports one body link and detects when the submitted link is removed', async () => {
  const browser = await chromium.launch({ channel: 'chromium' });
  const page = await browser.newPage();
  try {
    const [noWebsite, linkRemoved] = await Promise.all([
      readFile(
        path.join(root, 'tests/e2e/fixtures/comment-no-website.html'),
        'utf8',
      ),
      readFile(
        path.join(root, 'tests/e2e/fixtures/comment-link-removed.html'),
        'utf8',
      ),
    ]);
    await page.setContent(noWebsite);
    await page.evaluate(() => {
      const listeners: Array<(message: unknown) => unknown> = [];
      Object.assign(window, { __candidateListeners: listeners });
      Object.defineProperty(window.chrome, 'runtime', {
        configurable: true,
        value: {
          id: 'fixture-extension',
          onMessage: {
            addListener: (listener: (message: unknown) => unknown) => {
              listeners.push(listener);
            },
          },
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
      return listener({
        type: 'ANALYZE_CANDIDATE',
        policy: {
          allowBodyLinkFallback: true,
          requireRecentComment: true,
          maxCommentAgeYears: 2,
          now: '2026-07-30T00:00:00.000Z',
        },
      });
    }) as {
      publishable: boolean;
      linkPlacement: string;
      form: { selectors: { website: string | null } };
    };
    expect(analysis.publishable).toBe(true);
    expect(analysis.linkPlacement).toBe('body_link_fallback');
    expect(analysis.form.selectors.website).toBeNull();

    await page.setContent(linkRemoved);
    const signals = await page.evaluate(async () => {
      const listener = (
        window as typeof window & {
          __candidateListeners: Array<(message: unknown) => unknown>;
        }
      ).__candidateListeners[0]!;
      return listener({
        type: 'SNAPSHOT_SUBMISSION_SIGNALS',
        input: {
          submittedComment: (
            'A useful submitted comment with its outbound link removed.'
          ),
          expectedLinkUrl: 'https://brand.example/',
        },
      });
    }) as {
      successText: string;
      submittedCommentFound: boolean;
      submittedLinkFound: boolean;
    };
    expect(signals.successText).toContain('Comment published');
    expect(signals.submittedCommentFound).toBe(true);
    expect(signals.submittedLinkFound).toBe(false);
  } finally {
    await browser.close();
  }
});

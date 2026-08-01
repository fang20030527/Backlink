import {
  chromium,
  expect,
  test,
  type BrowserContext,
  type Page,
  type Worker,
} from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage } from 'node:http';
import path from 'node:path';
import type { BacklinkQueueRow, ProjectConfig } from '../../src/core/models';
import type { UiSnapshot } from '../../src/ui/api';

const root = process.cwd();
const extensionPath = path.join(root, '.output-test/chrome-mv3');
const DATABASE_NAME = 'blog-comment-backlink-workflow';
const DATABASE_VERSION = 2;
const DATABASE_STORES = [
  'backlink_queue',
  'published_log',
  'discovered_domains',
  'collection_tasks',
  'backlink_library',
] as const;

async function launchExtension(): Promise<{
  context: BrowserContext;
  extensionId: string;
  worker: Worker;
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
    worker,
  };
}

interface ControlledSubmission {
  fields: Record<string, string>;
}

interface FixtureServer {
  origin: string;
  submissions(caseName: string): ControlledSubmission[];
  crossOriginSubmissions(): number;
  close(): Promise<void>;
}

async function requestBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function plainText(value: string): string {
  return value
    .replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function controlledCandidateHtml(
  origin: string,
  caseName: string,
  actionUrl = `${origin}/submit/${caseName}`,
): string {
  if (caseName === 'login') {
    return '<!doctype html><html><body><form id="loginform"><input type="password"></form></body></html>';
  }
  if (caseName === 'captcha') {
    return '<!doctype html><html><body><div class="g-recaptcha" data-sitekey="fixture"></div></body></html>';
  }
  if (caseName === 'closed') {
    return '<!doctype html><html><body><p class="comments-closed">Comments are closed.</p></body></html>';
  }

  const isManual = caseName === 'manual';
  const isLowConfidence = caseName === 'low-confidence';
  const formId = isLowConfidence ? 'generic-comment-form' : 'commentform';
  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Controlled ${caseName} candidate</title></head>
  <body>
    <article>
      <h1>Controlled ${caseName} candidate</h1>
      <p>A deterministic article used only by the local extension test server.</p>
    </article>
    <section id="comments">
      <article class="comment" itemprop="comment">
        <time datetime="2026-07-20T00:00:00.000Z">July 20, 2026</time>
        <p class="comment-content" itemprop="commentText">
          An existing comment proves that this local article is active.
        </p>
      </article>
    </section>
    <form id="${formId}" action="${actionUrl}" method="post">
      <label>Name <input id="author" name="author" autocomplete="name"></label>
      <label>Email <input id="email" name="email" type="email" autocomplete="email"></label>
      ${isManual ? '<label>Website <input id="url" name="url" type="url"></label>' : ''}
      <label>Comment <textarea id="comment" name="comment"></textarea></label>
      <button id="submit" type="submit">Post Comment</button>
    </form>
  </body>
</html>`;
}

function resultPage(caseName: string, comment: string): string {
  if (caseName === 'published') {
    const encoded = Buffer.from(`
      <article class="comment" itemprop="comment">
        <p class="comment-content" itemprop="commentText">${comment}</p>
      </article>
    `).toString('base64');
    return `<!doctype html><html lang="en"><body>
      <p class="comment-form-success">Comment submitted.</p>
      <section id="comments"></section>
      <script>
        setTimeout(() => {
          document.querySelector('#comments').innerHTML = atob('${encoded}');
        }, 350);
      </script>
    </body></html>`;
  }
  if (caseName === 'link-removed') {
    return `<!doctype html><html lang="en"><body>
      <p class="comment-form-success">Comment published.</p>
      <article class="comment" itemprop="comment">
        <p class="comment-content" itemprop="commentText">${escapeHtml(plainText(comment))}</p>
      </article>
    </body></html>`;
  }
  if (caseName === 'pending') {
    return `<!doctype html><html lang="en"><body>
      <p class="comment-awaiting-moderation">Your comment is awaiting moderation.</p>
    </body></html>`;
  }
  if (caseName === 'failed') {
    return `<!doctype html><html lang="en"><body>
      <p role="alert">Duplicate comment detected.</p>
    </body></html>`;
  }
  return `<!doctype html><html lang="en"><body>
    <p class="comment-form-success">Comment submitted. Thank you.</p>
  </body></html>`;
}

async function listen(server: ReturnType<typeof createServer>): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Fixture server did not expose a TCP address');
  }
  return `http://127.0.0.1:${address.port}`;
}

async function closeServer(
  server: ReturnType<typeof createServer>,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
}

async function startFixtureServer(): Promise<FixtureServer> {
  const mirrorHtml = await readFile(
    path.join(root, 'tests/e2e/fixtures/semrush-mirror.html'),
    'utf8',
  );
  const received = new Map<string, ControlledSubmission[]>();
  let crossReceived = 0;
  let crossOrigin = '';
  const crossServer = createServer((request, response) => {
    void (async () => {
      const url = new URL(
        request.url ?? '/',
        crossOrigin || 'http://127.0.0.1',
      );
      if (request.method === 'POST') {
        crossReceived += 1;
        await requestBody(request);
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        response.end('<!doctype html><p>Unexpected cross-origin submission</p>');
        return;
      }
      if (url.pathname === '/redirected') {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        response.end(controlledCandidateHtml(
          crossOrigin,
          'redirected',
          `${crossOrigin}/submit/redirected`,
        ));
        return;
      }
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('Not found');
    })().catch((error) => {
      response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      response.end(error instanceof Error ? error.message : 'Fixture failure');
    });
  });
  crossOrigin = await listen(crossServer);

  let origin = '';
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', origin);
      if (request.method === 'GET' && url.pathname === '/blog/semrush-mirror.html') {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        response.end(mirrorHtml);
        return;
      }
      const controlledCandidate = url.pathname.match(
        /^\/candidate\/(manual|published|link-removed|pending|failed|timeout|low-confidence|login|captcha|closed|redirect-origin)$/,
      );
      if (request.method === 'GET' && controlledCandidate) {
        const caseName = controlledCandidate[1]!;
        if (caseName === 'redirect-origin') {
          response.writeHead(302, { location: `${crossOrigin}/redirected` });
          response.end();
          return;
        }
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        response.end(controlledCandidateHtml(origin, caseName));
        return;
      }
      if (request.method === 'POST' && url.pathname === '/ai/v1/chat/completions') {
        await requestBody(request);
        response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({
          choices: [{
            message: {
              content: 'The practical examples make this workflow easier to apply in a real project.',
            },
          }],
        }));
        return;
      }
      const submission = url.pathname.match(
        /^\/submit\/(manual|published|link-removed|pending|failed|timeout)$/,
      );
      if (request.method === 'POST' && submission) {
        const caseName = submission[1]!;
        const params = new URLSearchParams(await requestBody(request));
        const fields = Object.fromEntries(params.entries());
        const rows = received.get(caseName) ?? [];
        rows.push({ fields });
        received.set(caseName, rows);
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        response.end(resultPage(caseName, fields.comment ?? ''));
        return;
      }
      if (request.method === 'GET' && url.pathname === '/backlinks/webapi2') {
        const target = url.searchParams.get('target');
        const rows = target === 'one.example' ? [
          {
            source_url: `${origin}/candidate/published`,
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
    })().catch((error) => {
      response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      response.end(error instanceof Error ? error.message : 'Fixture failure');
    });
  });
  origin = await listen(server);

  return {
    origin,
    submissions: (caseName) => structuredClone(received.get(caseName) ?? []),
    crossOriginSubmissions: () => crossReceived,
    close: async () => {
      await Promise.all([closeServer(server), closeServer(crossServer)]);
    },
  };
}

function controlledProject(
  origin: string,
  publishMode: ProjectConfig['publishMode'],
): ProjectConfig {
  return {
    id: 'project-controlled',
    name: 'Test Brand',
    siteUrl: 'https://brand.example/',
    siteDescription: 'Controlled local publishing acceptance project',
    keywords: ['workflow'],
    language: 'en',
    authorName: 'Test Author',
    authorEmail: 'tester@example.invalid',
    commentStyle: 'Helpful',
    aiProvider: 'openai-compatible',
    model: 'controlled-test-model',
    apiBaseUrl: `${origin}/ai/v1`,
    publishMode,
    allowlistedDomains: publishMode === 'automatic' ? ['127.0.0.1'] : [],
    discoveryProvider: 'semrush',
    perDomainDelayMs: 1,
    globalDelayMs: 1,
    collectionMaxRows: 100,
    collectionMaxPages: 1,
    allowBodyLinkFallback: true,
    extraSpamDomainTokens: [],
  };
}

function controlledQueueRow(
  origin: string,
  caseName: string,
  status: BacklinkQueueRow['status'] = 'pending',
): BacklinkQueueRow {
  const isInterrupted = status === 'submitting';
  return {
    id: `queue-${caseName}`,
    projectId: 'project-controlled',
    url: `${origin}/candidate/${caseName}`,
    sourceDomain: '127.0.0.1',
    sourceType: 'semrush',
    referrerUrl: '',
    pageType: 'blog_comment',
    status,
    skipReason: '',
    claimedBy: isInterrupted ? 'expired-worker' : '',
    leaseUntil: isInterrupted ? '2026-07-01T00:00:00.000Z' : '',
    libraryRecordId: `library-${caseName}`,
    collectionTaskId: 'collection-controlled',
    linkPlacement: caseName === 'manual'
      ? 'website_field'
      : 'body_link_fallback',
    submissionAttemptId: isInterrupted ? 'attempt-interrupted' : '',
    submissionStartedAt: isInterrupted
      ? '2026-07-01T00:00:00.000Z'
      : '',
    createdAt: '2026-07-31T00:00:00.000Z',
    updatedAt: '2026-07-31T00:00:00.000Z',
  };
}

async function configureControlledLocalMode(
  worker: Worker,
  project: ProjectConfig,
  rows: BacklinkQueueRow[],
): Promise<void> {
  await worker.evaluate(async ({ project, rows, databaseName, databaseVersion, stores }) => {
    await chrome.storage.local.clear();
    await chrome.storage.local.set({
      projects: [project],
      appSettings: {
        storageMode: 'local',
        spreadsheetId: '',
        activeProjectId: project.id,
        collectionRunning: false,
        publishingRunning: false,
        aiProvider: project.aiProvider,
        aiModel: project.model,
        aiBaseUrl: project.apiBaseUrl,
        aiApiKey: 'controlled-local-test-key',
        maxRows: 1_000,
        maxPages: 20,
        googleConnected: false,
      },
    });

    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(databaseName, databaseVersion);
      request.onupgradeneeded = () => {
        for (const name of stores) {
          if (!request.result.objectStoreNames.contains(name)) {
            request.result.createObjectStore(name, { keyPath: 'id' });
          }
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(stores, 'readwrite');
      for (const name of stores) transaction.objectStore(name).clear();
      for (const row of rows) {
        transaction.objectStore('backlink_queue').put(row);
      }
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    database.close();
  }, {
    project,
    rows,
    databaseName: DATABASE_NAME,
    databaseVersion: DATABASE_VERSION,
    stores: [...DATABASE_STORES],
  });
}

async function uiAction<T>(
  panel: Page,
  action: string,
  payload?: unknown,
): Promise<T> {
  return panel.evaluate(async ({ action, payload }) => {
    const response = await chrome.runtime.sendMessage({
      type: 'UI_ACTION',
      action,
      payload,
    });
    if (!response?.ok) throw new Error(response?.error ?? `${action} failed`);
    return response.data;
  }, { action, payload });
}

function uiSnapshot(panel: Page): Promise<UiSnapshot> {
  return uiAction<UiSnapshot>(panel, 'getSnapshot');
}

async function queueStatuses(panel: Page): Promise<Record<string, string>> {
  const snapshot = await uiSnapshot(panel);
  return Object.fromEntries(snapshot.publishing.rows.map((row) => [
    row.id,
    row.status,
  ]));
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
  const { context, extensionId, worker } = await launchExtension();
  try {
    await configureControlledLocalMode(
      worker,
      controlledProject(fixtureServer.origin, 'automatic'),
      [],
    );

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
      const originalPermissionRequest = chrome.permissions.request.bind(
        chrome.permissions,
      );
      Object.defineProperty(chrome.tabs, 'query', {
        configurable: true,
        value: async (queryInfo: chrome.tabs.QueryInfo) => (
          queryInfo.active && queryInfo.currentWindow
            ? [await chrome.tabs.get(tabId)]
          : originalQuery(queryInfo)
        ),
      });
      Object.defineProperty(chrome.permissions, 'request', {
        configurable: true,
        value: async (permissions: chrome.permissions.Permissions) => (
          permissions.origins?.includes('http://*/*')
            ? true
            : originalPermissionRequest(permissions)
        ),
      });
    }, mirrorTabId!);

    await expect(panel.getByRole('heading', { name: '外链采集' })).toBeVisible();
    await panel.getByRole('button', { name: '选择当前标签页' }).click();
    await expect(panel.getByText('Local Semrush Mirror Fixture')).toBeVisible();
    await panel.getByLabel('目标域名').fill('one.example\ntwo.example');
    await panel.getByLabel('最多页数').fill('1');
    await panel.getByRole('button', { name: '开始采集' }).click();
    await expect(mirror.locator('#result-status')).toContainText(
      'example',
      { timeout: 8_000 },
    );

    await expect.poll(async () => (
      (await uiSnapshot(panel)).collection.tasks.map(({ status }) => status)
        .join(',')
    ), { timeout: 15_000 }).toBe('completed');

    const beforeHandoff = await uiSnapshot(panel);
    expect(beforeHandoff.library.records.some(({ state }) => (
      state === 'eligible'
    ))).toBe(true);
    expect(beforeHandoff.publishing.metrics.pending).toBe(0);

    await panel.getByRole('button', { name: '外链库' }).click();
    await panel.getByRole('checkbox', { name: /eligible-blog\.example/ }).check();
    await panel.getByRole('button', { name: '加入发布队列' }).click();
    await expect(panel.getByRole('status')).toContainText('已处理 1 条记录');
    expect((await uiSnapshot(panel)).publishing.metrics.pending).toBe(1);

    await panel.getByRole('button', { name: '发布', exact: true }).click();
    await panel.getByRole('button', { name: '开始发布' }).click();
    await expect.poll(async () => (
      (await uiSnapshot(panel)).publishing.rows.find((row) => (
        row.url === `${fixtureServer.origin}/candidate/published`
      ))?.status
    ), { timeout: 25_000 }).toBe('published');
    const submissions = fixtureServer.submissions('published');
    expect(submissions).toHaveLength(1);
    expect(submissions[0]?.fields.comment).toContain(
      '<a href="https://brand.example/">Test Brand</a>',
    );
    const publishedPage = context.pages().find((page) => (
      page.url().includes('/submit/published')
    ));
    expect(publishedPage).toBeDefined();
    await expect(publishedPage!.locator(
      '.comment-content a[href="https://brand.example/"]',
    )).toHaveCount(1);

    await uiAction<string>(panel, 'createCollection', {
      projectId: 'project-controlled',
      targetDomainsText: 'closed-tab.example',
      maxRows: 100,
      maxPages: 1,
    }).then(async (taskId) => {
      await uiAction(panel, 'startCollection', { taskId, tabId: mirrorTabId });
    });
    await mirror.close();
    await expect.poll(async () => (
      (await uiSnapshot(panel)).collection.tasks.some((task) => (
        task.status === 'needs_attention'
        && task.pauseReason === 'mirror_tab_closed'
      ))
    ), { timeout: 8_000 }).toBe(true);
  } finally {
    await context.close();
    await fixtureServer.close();
  }
});

test('runs local mode and exports Excel without a Google request', async () => {
  const { context, extensionId, worker } = await launchExtension();
  let googleRequests = 0;
  context.on('request', (request) => {
    if (request.url().startsWith('https://sheets.googleapis.com/')) {
      googleRequests += 1;
    }
  });
  try {
    await configureControlledLocalMode(
      worker,
      controlledProject('http://127.0.0.1:9', 'manual'),
      [],
    );
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);

    await uiAction(panel, 'startPublishing');
    await expect(panel.getByText('请先连接 Google')).toHaveCount(0);
    await panel.getByRole('button', { name: '设置' }).click();
    await expect(panel.getByText('本地模式不会连接 Google API')).toBeVisible();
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
  const { context, extensionId, worker } = await launchExtension();
  try {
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
    await expect(panel.getByRole('alert')).toContainText('当前浏览器需要 Web 授权');
    await expect(panel.getByRole('navigation', { name: '主导航' })).toBeVisible();
    await expect(panel.getByRole('button', { name: '前往设置' })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('packaged manual mode fills fields without sending an HTTP submission', async () => {
  test.setTimeout(60_000);
  const fixtureServer = await startFixtureServer();
  const { context, extensionId, worker } = await launchExtension();
  try {
    await configureControlledLocalMode(
      worker,
      controlledProject(fixtureServer.origin, 'manual'),
      [controlledQueueRow(fixtureServer.origin, 'manual')],
    );
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await panel.getByRole('button', { name: '发布', exact: true }).click();
    await panel.getByRole('button', { name: '开始发布' }).click();

    await expect.poll(async () => (
      (await queueStatuses(panel))['queue-manual']
    ), { timeout: 20_000 }).toBe('filled');

    await panel.getByRole('tab', { name: /待审核/ }).click();
    await panel.getByRole('button', { name: '填入页面' }).click();
    await expect(panel.getByRole('status')).toContainText('表单已填入');

    await expect.poll(() => context.pages().some((page) => (
      page.url() === `${fixtureServer.origin}/candidate/manual`
    )), { timeout: 8_000 }).toBe(true);
    const candidate = context.pages().find((page) => (
      page.url() === `${fixtureServer.origin}/candidate/manual`
    ))!;
    await expect(candidate.locator('#author')).toHaveValue('Test Author');
    await expect(candidate.locator('#email')).toHaveValue('tester@example.invalid');
    await expect(candidate.locator('#url')).toHaveValue('https://brand.example/');
    await expect(candidate.locator('#comment')).not.toHaveValue('');
    expect(fixtureServer.submissions('manual')).toHaveLength(0);
  } finally {
    await context.close();
    await fixtureServer.close();
  }
});

test('packaged automatic mode posts once and verifies final backlink outcomes', async () => {
  test.setTimeout(90_000);
  const fixtureServer = await startFixtureServer();
  const { context, extensionId, worker } = await launchExtension();
  try {
    const pendingCases = [
      'published',
      'link-removed',
      'pending',
      'failed',
      'timeout',
      'login',
      'captcha',
      'closed',
      'low-confidence',
      'redirect-origin',
    ];
    await configureControlledLocalMode(
      worker,
      controlledProject(fixtureServer.origin, 'automatic'),
      [
        ...pendingCases.map((caseName) => (
          controlledQueueRow(fixtureServer.origin, caseName)
        )),
        controlledQueueRow(fixtureServer.origin, 'interrupted', 'submitting'),
      ],
    );

    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await panel.getByRole('button', { name: '发布', exact: true }).click();
    await panel.getByRole('button', { name: '开始发布' }).click();

    const expected: Record<string, BacklinkQueueRow['status']> = {
      'queue-published': 'published',
      'queue-link-removed': 'comment_published_link_removed',
      'queue-pending': 'pending_moderation',
      'queue-failed': 'failed',
      'queue-timeout': 'submission_unknown',
      'queue-login': 'skipped',
      'queue-captcha': 'skipped',
      'queue-closed': 'skipped',
      'queue-low-confidence': 'failed',
      'queue-redirect-origin': 'failed',
      'queue-interrupted': 'submission_unknown',
    };
    await expect.poll(async () => {
      const statuses = await queueStatuses(panel);
      return Object.fromEntries(Object.keys(expected).map((id) => [
        id,
        statuses[id],
      ]));
    }, { timeout: 75_000 }).toEqual(expected);

    for (const caseName of [
      'published',
      'link-removed',
      'pending',
      'failed',
      'timeout',
    ]) {
      const submissions = fixtureServer.submissions(caseName);
      expect(submissions).toHaveLength(1);
      const fields = submissions[0]!.fields;
      expect(fields.author).toBe('Test Author');
      expect(fields.email).toBe('tester@example.invalid');
      expect(fields.url).toBeUndefined();
      expect(fields.comment).toBeDefined();
      expect(fields.comment!.match(/<a\b[^>]*href=/gi) ?? []).toHaveLength(1);
      expect(fields.comment).toContain(
        '<a href="https://brand.example/">Test Brand</a>',
      );
    }
    for (const caseName of [
      'login',
      'captcha',
      'closed',
      'low-confidence',
      'redirect-origin',
      'interrupted',
    ]) {
      expect(fixtureServer.submissions(caseName)).toHaveLength(0);
    }
    expect(fixtureServer.crossOriginSubmissions()).toBe(0);

    const publishedPage = context.pages().find((page) => (
      page.url().includes('/submit/published')
    ));
    expect(publishedPage).toBeDefined();
    await expect(publishedPage!.locator(
      '.comment-content a[href="https://brand.example/"]',
    )).toHaveCount(1);

    const removedPage = context.pages().find((page) => (
      page.url().includes('/submit/link-removed')
    ));
    expect(removedPage).toBeDefined();
    await expect(removedPage!.locator('.comment-content a[href]')).toHaveCount(0);

    await uiAction(panel, 'startPublishing');
    await panel.waitForTimeout(500);
    for (const caseName of [
      'published',
      'link-removed',
      'pending',
      'failed',
      'timeout',
    ]) {
      expect(fixtureServer.submissions(caseName)).toHaveLength(1);
    }
  } finally {
    await context.close();
    await fixtureServer.close();
  }
});

test('packaged automatic mode rejects a non-allowlisted origin before filling or posting', async () => {
  test.setTimeout(30_000);
  const fixtureServer = await startFixtureServer();
  const { context, extensionId, worker } = await launchExtension();
  try {
    await configureControlledLocalMode(
      worker,
      {
        ...controlledProject(fixtureServer.origin, 'automatic'),
        allowlistedDomains: ['safe.example'],
      },
      [controlledQueueRow(fixtureServer.origin, 'published')],
    );
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await uiAction(panel, 'startPublishing');

    await expect.poll(async () => (
      (await queueStatuses(panel))['queue-published']
    ), { timeout: 15_000 }).toBe('failed');
    expect(fixtureServer.submissions('published')).toHaveLength(0);
  } finally {
    await context.close();
    await fixtureServer.close();
  }
});

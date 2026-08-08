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
import type { BacklinkQueueRow } from '../../src/core/models';
import type {
  LibraryPageResult,
} from '../../src/platform/collection-controller';
import type { PublishingPageResult } from '../../src/platform/publishing-controller';
import type {
  PublishingWorkbenchSnapshot,
} from '../../src/platform/publishing-workbench-controller';
import type { UiOverviewSnapshot } from '../../src/ui/api';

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
      '--host-resolver-rules=MAP insecure.test 127.0.0.1',
      '--no-proxy-server',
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
  insecureOrigin: string;
  crossOrigin: string;
  submissions(caseName: string): ControlledSubmission[];
  totalSubmissions(): number;
  crossOriginSubmissions(): number;
  close(): Promise<void>;
}

interface ControlledProjectRecord extends Record<string, unknown> {
  id: string;
  apiBaseUrl: string;
}

interface ConfigureOptions {
  projects: ControlledProjectRecord[];
  activeProjectId: string;
  rows: BacklinkQueueRow[];
  aiBaseUrl: string;
}

async function requestBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function controlledCandidateHtml(
  origin: string,
  caseName: string,
  actionUrl = `${origin}/submit/${caseName}`,
): string {
  if (caseName === 'no-form') {
    return `<!doctype html>
      <html lang="en">
        <head><meta charset="utf-8"><title>Readable article without a form</title></head>
        <body>
          <article>
            <h1>Readable article without a form</h1>
            <p>A deterministic article about preserving future choices even when no comment form is available.</p>
          </article>
        </body>
      </html>`;
  }
  if (caseName === 'login') {
    return `<!doctype html><html lang="en"><body>
      <p class="must-log-in">You must log in to post a comment.</p>
      <form id="loginform"><input type="password"></form>
    </body></html>`;
  }
  if (caseName === 'closed') {
    return '<!doctype html><html lang="en"><body><p class="comments-closed">Comments are closed.</p></body></html>';
  }

  const hasWebsite = (
    caseName === 'manual'
    || caseName === 'unrelated-login'
    || caseName === 'captcha'
  );
  const unrelatedLogin = caseName === 'unrelated-login'
    ? '<form id="account-login"><input name="username"><input type="password"></form>'
    : '';
  const comments = caseName === 'captcha'
    ? ''
    : `<section id="comments">
      <article class="comment" itemprop="comment">
        <time datetime="2026-07-20T00:00:00.000Z">July 20, 2026</time>
        <p class="comment-content" itemprop="commentText">
          The example about checking the next move makes the trade-off easier to understand.
        </p>
      </article>
    </section>`;
  const captcha = caseName === 'captcha'
    ? '<span class="cf-turnstile cf-turnstile-comments" data-sitekey="fixture"></span>'
    : '';
  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Controlled ${caseName} candidate</title></head>
  <body>
    ${unrelatedLogin}
    <article>
      <h1>Controlled ${caseName} candidate</h1>
      <p>A deterministic article about preserving future choices in a puzzle workflow. It is served only by the local extension test fixture.</p>
    </article>
    ${comments}
    <form id="commentform" action="${actionUrl}" method="post">
      <label>Name <input id="author" name="author" autocomplete="name"></label>
      <label>Email <input id="email" name="email" type="email" autocomplete="email"></label>
      ${hasWebsite ? '<label>Website <input id="url" name="url" type="url"></label>' : ''}
      <label>Comment <textarea id="comment" name="comment"></textarea></label>
      ${captcha}
      <button id="submit" type="submit">Post Comment</button>
    </form>
  </body>
</html>`;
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
      const requestOrigin = `http://${request.headers.host ?? '127.0.0.1'}`;
      const url = new URL(request.url ?? '/', requestOrigin);
      if (request.method === 'POST') {
        crossReceived += 1;
        await requestBody(request);
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        response.end('<!doctype html><p>Unexpected cross-origin submission</p>');
        return;
      }
      if (url.pathname === '/redirected') {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        response.end(controlledCandidateHtml(requestOrigin, 'published'));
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
      const requestOrigin = `http://${request.headers.host ?? '127.0.0.1'}`;
      const url = new URL(request.url ?? '/', requestOrigin);
      if (request.method === 'GET' && url.pathname === '/blog/semrush-mirror.html') {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        response.end(mirrorHtml);
        return;
      }
      const controlledCandidate = url.pathname.match(
        /^\/candidate\/(manual|published|unrelated-login|login|captcha|closed|no-form|redirect-origin)$/,
      );
      if (request.method === 'GET' && controlledCandidate) {
        const caseName = controlledCandidate[1]!;
        if (caseName === 'redirect-origin') {
          response.writeHead(302, { location: `${crossOrigin}/redirected` });
          response.end();
          return;
        }
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        response.end(controlledCandidateHtml(requestOrigin, caseName));
        return;
      }
      if (request.method === 'POST' && url.pathname === '/ai/v1/chat/completions') {
        await requestBody(request);
        response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                comment: 'Preserving future move options is a practical way to avoid turning one short-term gain into several forced moves later.',
                translationZh: '保留未来的行动选择，是避免一次短期收益造成后续被迫行动的实用方法。',
                language: 'en',
              }),
            },
          }],
        }));
        return;
      }
      const submission = url.pathname.match(
        /^\/submit\/(manual|published|unrelated-login)$/,
      );
      if (request.method === 'POST' && submission) {
        const caseName = submission[1]!;
        const params = new URLSearchParams(await requestBody(request));
        const rows = received.get(caseName) ?? [];
        rows.push({ fields: Object.fromEntries(params.entries()) });
        received.set(caseName, rows);
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        response.end('<!doctype html><p class="comment-form-success">Unexpected test submission</p>');
        return;
      }
      if (request.method === 'GET' && url.pathname === '/backlinks/webapi2') {
        const target = url.searchParams.get('target');
        const rows = target === 'one.example' ? [
          {
            source_url: `${origin}/candidate/manual`,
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
    insecureOrigin: origin.replace('127.0.0.1', 'insecure.test'),
    crossOrigin,
    submissions: (caseName) => structuredClone(received.get(caseName) ?? []),
    totalSubmissions: () => [...received.values()].reduce(
      (total, rows) => total + rows.length,
      0,
    ),
    crossOriginSubmissions: () => crossReceived,
    close: async () => {
      await Promise.all([closeServer(server), closeServer(crossServer)]);
    },
  };
}

function v2Project(origin: string): ControlledProjectRecord {
  return {
    id: 'project-controlled',
    schemaVersion: 2,
    profileRevision: 1,
    title: 'Test Brand',
    url: 'https://brand.example/',
    description: 'Controlled local publishing acceptance project',
    anchorText: 'Independent Test Anchor',
    email: 'tester@example.invalid',
    name: 'Test Brand',
    siteUrl: 'https://brand.example/',
    siteDescription: 'Controlled local publishing acceptance project',
    authorName: 'Test Brand',
    authorEmail: 'tester@example.invalid',
    apiBaseUrl: `${origin}/ai/v1`,
  };
}

function legacyAutomaticProject(origin: string): ControlledProjectRecord {
  return {
    id: 'project-controlled',
    name: 'Test Brand',
    siteUrl: 'https://brand.example/',
    siteDescription: 'Controlled local legacy project',
    anchorText: 'Independent Test Anchor',
    authorName: 'Legacy Author Must Not Be Used',
    authorEmail: 'tester@example.invalid',
    publishMode: 'automatic',
    allowlistedDomains: ['127.0.0.1'],
    perDomainDelayMs: 1,
    globalDelayMs: 1,
    aiProvider: 'openai-compatible',
    model: 'legacy-project-model-must-not-be-used',
    apiBaseUrl: `${origin}/ai/v1`,
    collectionMaxRows: 100,
    collectionMaxPages: 1,
    allowBodyLinkFallback: true,
    extraSpamDomainTokens: [],
  };
}

function controlledQueueRow(
  candidateOrigin: string,
  caseName: string,
  status: BacklinkQueueRow['status'] = 'pending',
): BacklinkQueueRow {
  const interrupted = status === 'submitting';
  return {
    id: `queue-${caseName}`,
    projectId: 'project-controlled',
    url: `${candidateOrigin}/candidate/${caseName}`,
    sourceDomain: new URL(candidateOrigin).hostname,
    sourceType: 'semrush',
    referrerUrl: '',
    pageType: 'blog_comment',
    status,
    skipReason: '',
    claimedBy: interrupted ? 'expired-worker' : '',
    leaseUntil: interrupted ? '2026-07-01T00:00:00.000Z' : '',
    libraryRecordId: `library-${caseName}`,
    collectionTaskId: 'collection-controlled',
    linkPlacement: '',
    ...(interrupted ? {
      submissionAttemptId: 'attempt-interrupted',
      submissionStartedAt: '2026-07-01T00:00:00.000Z',
    } : {}),
    createdAt: '2026-07-31T00:00:00.000Z',
    updatedAt: '2026-07-31T00:00:00.000Z',
  };
}

async function configureControlledLocalMode(
  worker: Worker,
  options: ConfigureOptions,
): Promise<void> {
  await worker.evaluate(async ({
    projects,
    activeProjectId,
    rows,
    aiBaseUrl,
    databaseName,
    databaseVersion,
    stores,
  }) => {
    await chrome.storage.local.clear();
    await chrome.storage.local.set({
      projects,
      appSettings: {
        storageMode: 'local',
        spreadsheetId: '',
        activeProjectId,
        collectionRunning: false,
        publishingRunning: false,
        aiProvider: 'openai-compatible',
        aiModel: 'controlled-test-model',
        aiBaseUrl,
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
    ...options,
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

function overview(panel: Page): Promise<UiOverviewSnapshot> {
  return uiAction<UiOverviewSnapshot>(panel, 'getOverview');
}

function publishingPage(panel: Page): Promise<PublishingPageResult> {
  return uiAction<PublishingPageResult>(panel, 'getPublishingPage', {
    page: 0,
    pageSize: 100,
  });
}

function publishingWorkbench(
  panel: Page,
): Promise<PublishingWorkbenchSnapshot> {
  return uiAction<PublishingWorkbenchSnapshot>(
    panel,
    'getPublishingWorkbench',
  );
}

async function prepareGeneratedQueueSession(
  panel: Page,
): Promise<NonNullable<PublishingWorkbenchSnapshot['active']>> {
  const extracted = await uiAction<PublishingWorkbenchSnapshot>(
    panel,
    'prepareNextPublishingQueue',
  );
  if (!extracted.active) throw new Error('Publishing session was not extracted');
  const generated = await uiAction<PublishingWorkbenchSnapshot>(
    panel,
    'generatePublishingComment',
    { sessionId: extracted.active.id },
  );
  if (!generated.active) throw new Error('Publishing comment was not generated');
  return generated.active;
}

function libraryPage(panel: Page): Promise<LibraryPageResult> {
  return uiAction<LibraryPageResult>(panel, 'getLibraryPage', {
    page: 0,
    pageSize: 100,
    taskId: '',
    state: '',
    targetDomain: '',
    filterReason: '',
  });
}

async function queueStatuses(panel: Page): Promise<Record<string, string>> {
  return Object.fromEntries((await publishingPage(panel)).rows.map((row) => [
    row.id,
    row.status,
  ]));
}

async function waitForQueueStatus(
  panel: Page,
  queueId: string,
  status: BacklinkQueueRow['status'],
  timeout = 25_000,
): Promise<void> {
  await expect.poll(async () => (
    (await queueStatuses(panel))[queueId]
  ), { timeout }).toBe(status);
}

async function candidatePage(
  context: BrowserContext,
  expectedUrl: string,
): Promise<Page> {
  await expect.poll(() => context.pages().some((page) => (
    page.url() === expectedUrl
  )), { timeout: 10_000 }).toBe(true);
  const page = context.pages().find((candidate) => candidate.url() === expectedUrl);
  if (!page) throw new Error(`Candidate tab not found: ${expectedUrl}`);
  return page;
}

function expectNoCommentPost(server: FixtureServer): void {
  expect(server.totalSubmissions()).toBe(0);
  expect(server.crossOriginSubmissions()).toBe(0);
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
    'http://insecure.test/*',
  ]);
  expect(manifest.optional_host_permissions).toEqual([
    'http://*/*',
    'https://*/*',
  ]);
  expect(manifest.permissions).not.toContain('downloads');
});

test('runs the five-field collection-to-review-to-fill flow with zero comment POSTs', async () => {
  test.setTimeout(90_000);
  const fixtureServer = await startFixtureServer();
  const { context, extensionId, worker } = await launchExtension();
  try {
    await configureControlledLocalMode(worker, {
      projects: [],
      activeProjectId: '',
      rows: [],
      aiBaseUrl: `${fixtureServer.origin}/ai/v1`,
    });

    const mirror = await context.newPage();
    await mirror.goto(`${fixtureServer.origin}/blog/semrush-mirror.html`);
    const mirrorTabId = await worker.evaluate(async () => (
      await chrome.tabs.query({ url: 'http://127.0.0.1/*' })
    ).find((tab) => tab.url?.includes('/blog/semrush-mirror.html'))?.id, undefined);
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

    await panel.getByRole('button', { name: '项目' }).click();
    await panel.getByLabel('标题').fill('Arcade Atlas');
    await panel.getByLabel('URL').fill('https://brand.example/');
    await panel.getByLabel('描述').fill('Browser strategy games and puzzle guides.');
    await panel.getByLabel('锚文本').fill('arcade strategy guide');
    await panel.getByLabel('邮箱').fill('editor@example.invalid');
    expect(await panel.getByRole('textbox').count()).toBe(5);
    await panel.getByRole('button', { name: '保存项目' }).click();
    await expect.poll(async () => (await overview(panel)).projects.length).toBe(1);
    const project = (await overview(panel)).projects[0]!;
    expect(project).toMatchObject({
      title: 'Arcade Atlas',
      url: 'https://brand.example/',
      description: 'Browser strategy games and puzzle guides.',
      anchorText: 'arcade strategy guide',
      email: 'editor@example.invalid',
    });

    await panel.getByRole('button', { name: '采集' }).click();
    await panel.getByRole('button', { name: '选择当前标签页' }).click();
    await expect(panel.getByText('Local Semrush Mirror Fixture')).toBeVisible();
    await panel.getByLabel('目标域名').fill('one.example\ntwo.example');
    await panel.getByLabel('最多页数').fill('1');
    await panel.getByRole('button', { name: '开始采集' }).click();
    await expect(mirror.locator('#result-status')).toContainText('example', {
      timeout: 8_000,
    });

    await expect.poll(async () => (
      (await overview(panel)).collection.tasks.map(({ status }) => status).join(',')
    ), { timeout: 20_000 }).toBe('completed');

    const collectedLibrary = await libraryPage(panel);
    expect(collectedLibrary.total).toBeGreaterThan(0);
    expect(collectedLibrary.rows.some(({ state }) => state === 'eligible')).toBe(true);
    const beforeHandoff = await publishingPage(panel);
    expect(beforeHandoff.total).toBe(0);
    await panel.getByRole('button', { name: '外链库' }).click();
    const eligible = panel.getByRole('checkbox', { name: /eligible-blog\.example/ });
    await expect(eligible).toBeVisible();
    await eligible.check();
    await panel.getByRole('button', { name: '加入发布队列' }).click();
    await expect(panel.getByRole('status')).toContainText('已处理 1 条记录');
    await expect.poll(async () => (await publishingPage(panel)).total).toBe(1);

    await panel.getByRole('button', { name: '发布', exact: true }).click();
    const queueId = (await publishingPage(panel)).rows[0]!.id;
    await panel.getByRole('button', { name: '采集队列' }).click();
    await panel.getByRole('button', { name: '提取队列下一条' }).click();
    await expect(panel.getByLabel('页面正文')).toBeVisible();
    await panel.getByLabel('页面正文').fill(
      'Human-reviewed fixture text about preserving future choices in a puzzle workflow.',
    );
    await panel.getByRole('button', { name: '生成评论' }).click();
    await waitForQueueStatus(panel, queueId, 'filled');
    await expect(panel.getByLabel('中文译文')).toHaveValue(/保留未来/);
    expectNoCommentPost(fixtureServer);

    const edited = 'The explanation about preserving future choices makes the trade-off between immediate and later moves concrete.';
    await panel.getByLabel('原语言评论').fill(edited);
    await panel.getByRole('button', { name: '自动填充' }).click();
    await expect(panel.getByText('已填入，尚未提交', { exact: true }))
      .toBeVisible();

    const targetUrl = `${fixtureServer.origin}/candidate/manual`;
    const candidate = await candidatePage(context, targetUrl);
    await expect(candidate.locator('#author')).toHaveValue('Arcade Atlas');
    await expect(candidate.locator('#email')).toHaveValue('editor@example.invalid');
    await expect(candidate.locator('#url')).toHaveValue('https://brand.example/');
    await expect(candidate.locator('#comment')).toHaveValue(edited);
    expect(await candidate.locator('#comment').inputValue()).not.toContain('<a');
    await waitForQueueStatus(panel, queueId, 'filled');
    expect((await publishingWorkbench(panel)).active?.status).toBe('filled');
    expectNoCommentPost(fixtureServer);
  } finally {
    await context.close();
    await fixtureServer.close();
  }
});

test('fills a warned Turnstile zero-comments page from current-tab mode without submitting', async () => {
  test.setTimeout(60_000);
  const fixtureServer = await startFixtureServer();
  const { context, extensionId, worker } = await launchExtension();
  try {
    await configureControlledLocalMode(worker, {
      projects: [v2Project(fixtureServer.origin)],
      activeProjectId: 'project-controlled',
      rows: [],
      aiBaseUrl: `${fixtureServer.origin}/ai/v1`,
    });
    const candidate = await context.newPage();
    await candidate.goto(`${fixtureServer.origin}/candidate/captcha`);
    const candidateTabId = await worker.evaluate(async () => (
      await chrome.tabs.query({ url: 'http://127.0.0.1/*' })
    ).find((tab) => tab.url?.includes('/candidate/captcha'))?.id, undefined);
    expect(candidateTabId).toBeDefined();

    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await panel.evaluate((tabId) => {
      Object.defineProperty(chrome.tabs, 'query', {
        configurable: true,
        value: async () => [await chrome.tabs.get(tabId)],
      });
    }, candidateTabId!);
    await panel.getByRole('button', { name: '发布', exact: true }).click();
    await panel.getByRole('button', { name: '↻ 刷新当前网站' }).click();

    await expect(panel.getByText('CAPTCHA / Turnstile')).toBeVisible();
    await expect(panel.getByText('当前页面显示 0 条评论')).toBeVisible();
    await panel.getByRole('button', { name: '生成评论' }).click();
    await expect(panel.getByLabel('中文译文')).toHaveValue(/保留未来/);
    const reviewed =
      'The point about preserving future choices is especially relevant to this puzzle workflow.';
    await panel.getByLabel('原语言评论').fill(reviewed);
    await panel.getByRole('button', { name: '自动填充' }).click();

    await expect(candidate.locator('#author')).toHaveValue('Test Brand');
    await expect(candidate.locator('#email')).toHaveValue(
      'tester@example.invalid',
    );
    await expect(candidate.locator('#url')).toHaveValue(
      'https://brand.example/',
    );
    await expect(candidate.locator('#comment')).toHaveValue(reviewed);
    expectNoCommentPost(fixtureServer);
  } finally {
    await context.close();
    await fixtureServer.close();
  }
});

test('decoupled current-page publishing generates without a form and clears state before switching sites', async () => {
  test.setTimeout(60_000);
  const fixtureServer = await startFixtureServer();
  const { context, extensionId, worker } = await launchExtension();
  try {
    await configureControlledLocalMode(worker, {
      projects: [v2Project(fixtureServer.origin)],
      activeProjectId: 'project-controlled',
      rows: [],
      aiBaseUrl: `${fixtureServer.origin}/ai/v1`,
    });
    const candidate = await context.newPage();
    await candidate.goto(`${fixtureServer.origin}/candidate/no-form`);
    const candidateTabId = await worker.evaluate(async () => (
      await chrome.tabs.query({ url: 'http://127.0.0.1/*' })
    ).find((tab) => tab.url?.includes('/candidate/no-form'))?.id, undefined);
    expect(candidateTabId).toBeDefined();

    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await panel.evaluate((tabId) => {
      Object.defineProperty(chrome.tabs, 'query', {
        configurable: true,
        value: async () => [await chrome.tabs.get(tabId)],
      });
    }, candidateTabId!);
    await panel.getByRole('button', { name: '发布', exact: true }).click();
    expect(await panel.getByLabel('页面正文').count()).toBe(0);
    await panel.getByRole('button', { name: '↻ 刷新当前网站' }).click();

    await expect(panel.getByText('Readable article without a form', {
      exact: true,
    }))
      .toBeVisible();
    await expect(panel.getByLabel('页面正文'))
      .toHaveValue(/preserving future choices/);
    await expect(panel.getByText('自动填充暂不可用')).toBeVisible();
    await expect(panel.getByText(
      '未检测到评论表单；评论仍可生成并人工使用。',
    )).toBeVisible();
    await expect(panel.getByRole('button', { name: '自动填充' }))
      .toBeDisabled();
    await panel.getByRole('button', { name: '生成评论' }).click();
    await expect(panel.getByLabel('中文译文')).toHaveValue(/保留未来/);
    const previousComment = await panel.getByLabel('原语言评论').inputValue();
    expect(previousComment).not.toBe('');
    expectNoCommentPost(fixtureServer);

    await candidate.goto(`${fixtureServer.origin}/candidate/manual`);
    await panel.getByRole('button', { name: '↻ 刷新当前网站' }).click();
    await expect(panel.getByLabel('原语言评论')).toHaveValue('');
    await expect(panel.getByText('Controlled manual candidate', {
      exact: true,
    })).toBeVisible();
    await expect(panel.getByText('自动填充可用')).toBeVisible();

    await panel.getByRole('button', { name: '生成评论' }).click();
    await expect(panel.getByLabel('中文译文')).toHaveValue(/保留未来/);
    const reviewed =
      'The discussion of preserving future choices makes the puzzle trade-off concrete.';
    await panel.getByLabel('原语言评论').fill(reviewed);
    await panel.getByRole('button', { name: '自动填充' }).click();
    await expect(candidate.locator('#author')).toHaveValue('Test Brand');
    await expect(candidate.locator('#email')).toHaveValue(
      'tester@example.invalid',
    );
    await expect(candidate.locator('#url')).toHaveValue(
      'https://brand.example/',
    );
    await expect(candidate.locator('#comment')).toHaveValue(reviewed);
    expectNoCommentPost(fixtureServer);
  } finally {
    await context.close();
    await fixtureServer.close();
  }
});

test('recognizes readable content on an insecure HTTP Origin', async () => {
  test.setTimeout(40_000);
  const fixtureServer = await startFixtureServer();
  const { context, extensionId, worker } = await launchExtension();
  try {
    await configureControlledLocalMode(worker, {
      projects: [v2Project(fixtureServer.origin)],
      activeProjectId: 'project-controlled',
      rows: [],
      aiBaseUrl: `${fixtureServer.origin}/ai/v1`,
    });
    const candidate = await context.newPage();
    const candidateUrl = `${fixtureServer.insecureOrigin}/candidate/no-form`;
    await candidate.goto(candidateUrl);
    expect(await candidate.evaluate(() => ({
      isSecureContext,
      subtleType: typeof crypto.subtle,
    }))).toEqual({
      isSecureContext: false,
      subtleType: 'undefined',
    });
    const candidateTabId = await worker.evaluate(async () => (
      await chrome.tabs.query({ url: 'http://insecure.test/*' })
    ).find((tab) => tab.url?.includes('/candidate/no-form'))?.id, undefined);
    expect(candidateTabId).toBeDefined();

    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await panel.evaluate((tabId) => {
      Object.defineProperty(chrome.tabs, 'query', {
        configurable: true,
        value: async () => [await chrome.tabs.get(tabId)],
      });
    }, candidateTabId!);
    await panel.getByRole('button', { name: '发布', exact: true }).click();
    await panel.getByRole('button', { name: '↻ 刷新当前网站' }).click();

    await expect(panel.getByText('Readable article without a form', {
      exact: true,
    })).toBeVisible();
    await expect(panel.getByLabel('页面正文'))
      .toHaveValue(/preserving future choices/);
    await expect(panel.getByText('自动填充暂不可用')).toBeVisible();
  } finally {
    await context.close();
    await fixtureServer.close();
  }
});

test('keeps a readable no-form queue target available for generation', async () => {
  test.setTimeout(40_000);
  const fixtureServer = await startFixtureServer();
  const { context, extensionId, worker } = await launchExtension();
  try {
    await configureControlledLocalMode(worker, {
      projects: [v2Project(fixtureServer.origin)],
      activeProjectId: 'project-controlled',
      rows: [controlledQueueRow(fixtureServer.origin, 'no-form')],
      aiBaseUrl: `${fixtureServer.origin}/ai/v1`,
    });
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);

    const extracted = await uiAction<PublishingWorkbenchSnapshot>(
      panel,
      'prepareNextPublishingQueue',
    );
    expect(extracted.active).toMatchObject({
      sourceMode: 'queue',
      analysis: {
        title: 'Readable article without a form',
        publishable: false,
        skipReason: 'no_comment_form',
        form: null,
      },
    });
    const generated = await uiAction<PublishingWorkbenchSnapshot>(
      panel,
      'generatePublishingComment',
      { sessionId: extracted.active!.id },
    );
    expect(generated.active?.generated?.translationZh).toContain('保留未来');
    await waitForQueueStatus(panel, 'queue-no-form', 'filled');
    expectNoCommentPost(fixtureServer);
  } finally {
    await context.close();
    await fixtureServer.close();
  }
});

test('keeps a legacy automatic project review-only and renders one independent anchor at fill time', async () => {
  test.setTimeout(60_000);
  const fixtureServer = await startFixtureServer();
  const { context, extensionId, worker } = await launchExtension();
  try {
    await configureControlledLocalMode(worker, {
      projects: [legacyAutomaticProject(fixtureServer.origin)],
      activeProjectId: 'project-controlled',
      rows: [controlledQueueRow(fixtureServer.origin, 'published')],
      aiBaseUrl: `${fixtureServer.origin}/ai/v1`,
    });
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await panel.getByRole('button', { name: '发布', exact: true }).click();
    await panel.getByRole('button', { name: '采集队列' }).click();
    await panel.getByRole('button', { name: '提取队列下一条' }).click();
    await panel.getByRole('checkbox', {
      name: /在正文中加入一个锚链接/,
    }).check();
    await panel.getByRole('button', { name: '生成评论' }).click();
    await waitForQueueStatus(panel, 'queue-published', 'filled');
    expect(Object.values(await queueStatuses(panel))).not.toContain('submitting');
    expect(Object.values(await queueStatuses(panel))).not.toContain('published');
    expectNoCommentPost(fixtureServer);

    const edited = 'The discussion of future choices is useful because one move can constrain several later decisions.';
    await panel.getByLabel('原语言评论').fill(edited);
    await panel.getByRole('button', { name: '自动填充' }).click();
    await expect(panel.getByText('已填入，尚未提交', { exact: true }))
      .toBeVisible();

    const candidate = await candidatePage(
      context,
      `${fixtureServer.origin}/candidate/published`,
    );
    await expect(candidate.locator('#author')).toHaveValue('Test Brand');
    await expect(candidate.locator('#email')).toHaveValue('tester@example.invalid');
    const finalComment = await candidate.locator('#comment').inputValue();
    expect(finalComment.match(/<a\b[^>]*href=/giu) ?? []).toHaveLength(1);
    expect(finalComment).toContain(
      '<a href="https://brand.example/">Independent Test Anchor</a>',
    );
    expect(finalComment).not.toContain('Legacy Author Must Not Be Used');
    await waitForQueueStatus(panel, 'queue-published', 'filled');
    expectNoCommentPost(fixtureServer);
  } finally {
    await context.close();
    await fixtureServer.close();
  }
});

test('skips blocking gates but accepts an unrelated login form beside a public comment form', async () => {
  test.setTimeout(75_000);
  const fixtureServer = await startFixtureServer();
  const { context, extensionId, worker } = await launchExtension();
  try {
    await configureControlledLocalMode(worker, {
      projects: [v2Project(fixtureServer.origin)],
      activeProjectId: 'project-controlled',
      rows: ['login', 'captcha', 'closed', 'unrelated-login'].map((caseName) => (
        controlledQueueRow(fixtureServer.origin, caseName)
      )),
      aiBaseUrl: `${fixtureServer.origin}/ai/v1`,
    });
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await uiAction(panel, 'prepareNextPublishingQueue');
    const captchaSession = await uiAction<PublishingWorkbenchSnapshot>(
      panel,
      'prepareNextPublishingQueue',
    );
    expect(captchaSession.active?.analysis.warnings).toEqual(
      expect.arrayContaining(['captcha', 'no_comments']),
    );
    await uiAction(panel, 'generatePublishingComment', {
      sessionId: captchaSession.active!.id,
    });
    await uiAction(panel, 'prepareNextPublishingQueue');
    await prepareGeneratedQueueSession(panel);

    await expect.poll(async () => {
      const statuses = await queueStatuses(panel);
      return {
        login: statuses['queue-login'],
        captcha: statuses['queue-captcha'],
        closed: statuses['queue-closed'],
        unrelated: statuses['queue-unrelated-login'],
      };
    }, { timeout: 25_000 }).toEqual({
      login: 'skipped',
      captcha: 'filled',
      closed: 'skipped',
      unrelated: 'filled',
    });
    expectNoCommentPost(fixtureServer);
  } finally {
    await context.close();
    await fixtureServer.close();
  }
});

type StaleMutation =
  | 'reload'
  | 'query'
  | 'path'
  | 'article'
  | 'form'
  | 'field'
  | 'origin';

const staleMutations: Array<{ name: string; mutation: StaleMutation }> = [
  { name: 'document reload', mutation: 'reload' },
  { name: 'query change', mutation: 'query' },
  { name: 'path change', mutation: 'path' },
  { name: 'article fingerprint change', mutation: 'article' },
  { name: 'Origin change', mutation: 'origin' },
];

for (const { name, mutation } of staleMutations) {
  test(`refuses one-click fill after ${name} and leaves all fields untouched`, async () => {
    test.setTimeout(60_000);
    const fixtureServer = await startFixtureServer();
    const { context, extensionId, worker } = await launchExtension();
    try {
      await configureControlledLocalMode(worker, {
        projects: [v2Project(fixtureServer.origin)],
        activeProjectId: 'project-controlled',
        rows: [controlledQueueRow(fixtureServer.origin, 'manual')],
        aiBaseUrl: `${fixtureServer.origin}/ai/v1`,
      });
      const panel = await context.newPage();
      await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
      const session = await prepareGeneratedQueueSession(panel);
      const candidate = await candidatePage(
        context,
        `${fixtureServer.origin}/candidate/manual`,
      );

      if (mutation === 'reload') {
        await candidate.reload();
      } else if (mutation === 'query') {
        await candidate.evaluate(() => history.pushState({}, '', '?preview=1'));
      } else if (mutation === 'path') {
        await candidate.evaluate(() => history.pushState({}, '', '/candidate/manual/changed'));
      } else if (mutation === 'article') {
        await candidate.locator('article h1').evaluate((element) => {
          element.textContent = 'Changed article identity';
        });
      } else if (mutation === 'form') {
        await candidate.locator('#commentform').evaluate((element) => {
          element.outerHTML = element.outerHTML;
        });
      } else if (mutation === 'field') {
        await candidate.locator('#email').evaluate((element) => {
          element.replaceWith(element.cloneNode(true));
        });
      } else {
        await candidate.goto(`${fixtureServer.crossOrigin}/redirected`);
      }

      await expect(uiAction(panel, 'fillPublishingSession', {
        sessionId: session.id,
        reviewedComment: session.reviewedComment,
      })).rejects.toThrow(/target_document_changed|form_changed/);

      await expect(candidate.locator('#author')).toHaveValue('');
      await expect(candidate.locator('#email')).toHaveValue('');
      const website = candidate.locator('#url');
      if (await website.count()) await expect(website).toHaveValue('');
      await expect(candidate.locator('#comment')).toHaveValue('');
      expect((await publishingWorkbench(panel)).active?.id).toBe(session.id);
      await waitForQueueStatus(panel, 'queue-manual', 'filled');
      expectNoCommentPost(fixtureServer);
    } finally {
      await context.close();
      await fixtureServer.close();
    }
  });
}

for (const { name, mutation } of [
  { name: 'form instance replacement', mutation: 'form' as const },
  { name: 'mapped field instance replacement', mutation: 'field' as const },
]) {
  test(`re-detects a safe ${name} before fill without submitting`, async () => {
    test.setTimeout(60_000);
    const fixtureServer = await startFixtureServer();
    const { context, extensionId, worker } = await launchExtension();
    try {
      await configureControlledLocalMode(worker, {
        projects: [v2Project(fixtureServer.origin)],
        activeProjectId: 'project-controlled',
        rows: [controlledQueueRow(fixtureServer.origin, 'manual')],
        aiBaseUrl: `${fixtureServer.origin}/ai/v1`,
      });
      const panel = await context.newPage();
      await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
      const session = await prepareGeneratedQueueSession(panel);
      const candidate = await candidatePage(
        context,
        `${fixtureServer.origin}/candidate/manual`,
      );

      if (mutation === 'form') {
        await candidate.locator('#commentform').evaluate((element) => {
          element.outerHTML = element.outerHTML;
        });
      } else {
        await candidate.locator('#email').evaluate((element) => {
          element.replaceWith(element.cloneNode(true));
        });
      }

      await expect(uiAction(panel, 'fillPublishingSession', {
        sessionId: session.id,
        reviewedComment: session.reviewedComment,
      })).resolves.toMatchObject({
        active: { status: 'filled' },
      });
      await expect(candidate.locator('#author')).toHaveValue('Test Brand');
      await expect(candidate.locator('#email')).toHaveValue(
        'tester@example.invalid',
      );
      await expect(candidate.locator('#url')).toHaveValue(
        'https://brand.example/',
      );
      await expect(candidate.locator('#comment')).toHaveValue(
        session.reviewedComment,
      );
      expectNoCommentPost(fixtureServer);
    } finally {
      await context.close();
      await fixtureServer.close();
    }
  });
}

test('refuses one-click fill when the exact bound candidate tab has been closed', async () => {
  test.setTimeout(60_000);
  const fixtureServer = await startFixtureServer();
  const { context, extensionId, worker } = await launchExtension();
  try {
    await configureControlledLocalMode(worker, {
      projects: [v2Project(fixtureServer.origin)],
      activeProjectId: 'project-controlled',
      rows: [controlledQueueRow(fixtureServer.origin, 'manual')],
      aiBaseUrl: `${fixtureServer.origin}/ai/v1`,
    });
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    const session = await prepareGeneratedQueueSession(panel);
    const candidate = await candidatePage(
      context,
      `${fixtureServer.origin}/candidate/manual`,
    );

    await candidate.close();
    await expect(uiAction(panel, 'fillPublishingSession', {
      sessionId: session.id,
      reviewedComment: session.reviewedComment,
    })).rejects.toThrow('target_tab_missing');

    expect((await publishingWorkbench(panel)).active?.id).toBe(session.id);
    await waitForQueueStatus(panel, 'queue-manual', 'filled');
    expectNoCommentPost(fixtureServer);
  } finally {
    await context.close();
    await fixtureServer.close();
  }
});

test('recovers an interrupted historical submitting row without retrying a submission', async () => {
  test.setTimeout(40_000);
  const fixtureServer = await startFixtureServer();
  const { context, extensionId, worker } = await launchExtension();
  try {
    await configureControlledLocalMode(worker, {
      projects: [legacyAutomaticProject(fixtureServer.origin)],
      activeProjectId: 'project-controlled',
      rows: [controlledQueueRow(fixtureServer.origin, 'published', 'submitting')],
      aiBaseUrl: `${fixtureServer.origin}/ai/v1`,
    });
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await uiAction(panel, 'startPublishing');
    await waitForQueueStatus(panel, 'queue-published', 'submission_unknown');
    expectNoCommentPost(fixtureServer);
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
    const project = v2Project('http://127.0.0.1:9');
    await configureControlledLocalMode(worker, {
      projects: [project],
      activeProjectId: project.id,
      rows: [],
      aiBaseUrl: 'http://127.0.0.1:9/ai/v1',
    });
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);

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
          schemaVersion: 2,
          profileRevision: 1,
          title: 'Expired auth project',
          url: 'https://project.example/',
          description: 'Test project',
          anchorText: 'project guide',
          email: 'alex@example.com',
        }],
        appSettings: {
          storageMode: 'google',
          spreadsheetId: 'sheet-expired-auth',
          activeProjectId: 'project-expired-auth',
          collectionRunning: false,
          publishingRunning: false,
          aiProvider: 'openai-compatible',
          aiModel: 'controlled-test-model',
          aiBaseUrl: 'https://api.example/v1',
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

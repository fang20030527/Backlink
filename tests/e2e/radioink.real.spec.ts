import {
  chromium,
  expect,
  test,
  type BrowserContext,
  type Page,
  type Worker,
} from '@playwright/test';
import { createServer } from 'node:http';
import {
  cp,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const RADIO_INK_URL =
  'https://radioink.com/2026/07/31/siriusxm-coo-exits-as-company-touts-q2-subscriber-success/';
const extensionPath = path.join(process.cwd(), '.output-test/chrome-mv3');
const runRealSmoke = process.env.REAL_RADIOINK_SMOKE === '1';

async function listen(
  server: ReturnType<typeof createServer>,
): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('AI fixture server did not expose an address');
  }
  return `http://127.0.0.1:${address.port}`;
}

async function prepareRealSmokeExtension(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'radioink-extension-'));
  await cp(extensionPath, directory, { recursive: true });
  const manifestPath = path.join(directory, 'manifest.json');
  const manifest = JSON.parse(await readFile(
    manifestPath,
    'utf8',
  )) as { host_permissions?: string[] };
  manifest.host_permissions = [
    ...new Set([
      ...(manifest.host_permissions ?? []),
      'https://radioink.com/*',
    ]),
  ];
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return directory;
}

async function launchExtension(smokeExtensionPath: string): Promise<{
  context: BrowserContext;
  extensionId: string;
  worker: Worker;
}> {
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: false,
    args: [
      `--disable-extensions-except=${smokeExtensionPath}`,
      `--load-extension=${smokeExtensionPath}`,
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

async function activeTabId(worker: Worker): Promise<number> {
  const id = await worker.evaluate(async (url) => (
    await chrome.tabs.query({})
  ).find((tab) => tab.url === url)?.id, RADIO_INK_URL);
  if (id === undefined) throw new Error('Radio Ink tab not found');
  return id;
}

async function configure(worker: Worker, aiBaseUrl: string): Promise<void> {
  await worker.evaluate(async ({ aiBaseUrl }) => {
    await chrome.storage.local.clear();
    await chrome.storage.local.set({
      projects: [{
        id: 'radioink-real-smoke',
        schemaVersion: 2,
        profileRevision: 1,
        title: 'Independent Reviewer',
        url: 'https://example.com/',
        description: 'Independent analysis of radio advertising and audience strategy.',
        anchorText: 'radio audience strategy',
        email: 'reviewer@example.invalid',
      }],
      appSettings: {
        storageMode: 'local',
        spreadsheetId: '',
        activeProjectId: 'radioink-real-smoke',
        collectionRunning: false,
        publishingRunning: false,
        aiProvider: 'openai-compatible',
        aiModel: 'controlled-real-page-smoke',
        aiBaseUrl,
        aiApiKey: 'controlled-real-page-key',
        maxRows: 1_000,
        maxPages: 20,
        googleConnected: false,
      },
    });
  }, { aiBaseUrl });
}

async function pointCurrentTabAt(panel: Page, tabId: number): Promise<void> {
  await panel.evaluate((id) => {
    Object.defineProperty(chrome.tabs, 'query', {
      configurable: true,
      value: async () => [await chrome.tabs.get(id)],
    });
  }, tabId);
}

test.skip(!runRealSmoke, 'Set REAL_RADIOINK_SMOKE=1 for the authorized live-page smoke.');

test('Radio Ink real page extracts, generates bilingual review and fills without submitting', async () => {
  test.setTimeout(90_000);
  const aiServer = createServer((request, response) => {
    if (
      request.method === 'POST'
      && request.url === '/v1/chat/completions'
    ) {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              comment:
                'Pairing record-low churn with a push into local and mid-market advertising is a notable strategy shift. The Audacy partnership gives SiriusXM more local inventory, while Pandora’s user decline shows why diversifying the ad mix matters.',
              translationZh:
                '在流失率创下新低的同时进军本地和中端市场广告，是一次值得关注的战略转向。与 Audacy 的合作为 SiriusXM 提供了更多本地广告资源，而 Pandora 用户数下滑也说明广告组合多元化的重要性。',
              language: 'en',
            }),
          },
        }],
      }));
      return;
    }
    response.writeHead(404);
    response.end();
  });
  const aiOrigin = await listen(aiServer);
  const smokeExtensionPath = await prepareRealSmokeExtension();
  const { context, extensionId, worker } = await launchExtension(
    smokeExtensionPath,
  );
  let commentPosts = 0;
  context.on('request', (request) => {
    if (
      request.method() === 'POST'
      && /radioink\.com\/wp-comments-post\.php/u.test(request.url())
    ) commentPosts += 1;
  });
  try {
    await configure(worker, `${aiOrigin}/v1`);
    const target = await context.newPage();
    await target.goto(RADIO_INK_URL, { waitUntil: 'domcontentloaded' });
    const rejectCookies = target.getByRole('button', {
      name: 'Reject non-essential',
    });
    if (await rejectCookies.isVisible().catch(() => false)) {
      await rejectCookies.click();
    }
    const tabId = await activeTabId(worker);
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await pointCurrentTabAt(panel, tabId);
    await panel.getByRole('button', { name: '发布', exact: true }).click();
    await panel.getByRole('button', { name: '当前标签页' }).click();
    await panel.getByRole('button', { name: '提取当前标签页' }).click();

    await expect(panel.getByLabel('页面正文')).toHaveValue(
      /SiriusXM|local advertising/u,
      { timeout: 30_000 },
    );
    await expect(panel.getByText('CAPTCHA / Turnstile')).toBeVisible();
    await expect(panel.getByText('当前页面显示 0 条评论')).toBeVisible();
    await panel.getByRole('button', { name: '生成评论' }).click();
    await expect(panel.getByLabel('中文译文')).toHaveValue(/本地/u);
    const reviewed =
      'SiriusXM pairing record-low churn with a push into local advertising is a notable strategy shift. The Audacy partnership adds local inventory, while Pandora’s user decline shows why a broader ad mix matters.';
    await panel.getByLabel('原语言评论').fill(reviewed);
    await panel.getByRole('button', { name: '一键填入' }).click();
    await expect(panel.getByText('已填入，尚未提交', { exact: true }))
      .toBeVisible();

    await expect(target.getByRole('textbox', { name: 'Comment:' }))
      .toHaveValue(reviewed);
    await expect(target.getByRole('textbox', { name: 'Name:*' }))
      .toHaveValue('Independent Reviewer');
    await expect(target.getByRole('textbox', { name: 'Email:*' }))
      .toHaveValue('reviewer@example.invalid');
    await expect(target.getByRole('textbox', { name: 'Website:' }))
      .toHaveValue('https://example.com/');
    await expect(target.getByRole('button', { name: 'Post Comment' }))
      .toBeVisible();
    expect(commentPosts).toBe(0);
  } finally {
    await context.close();
    await new Promise<void>((resolve) => aiServer.close(() => resolve()));
    await rm(smokeExtensionPath, { recursive: true, force: true });
  }
});

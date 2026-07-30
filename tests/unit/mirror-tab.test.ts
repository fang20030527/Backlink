import { describe, expect, it, vi } from 'vitest';
import type { MirrorCaptureEnvelope } from '../../src/capture/contracts';
import {
  ChromeMirrorTabDriver,
  type MirrorChromeApi,
} from '../../src/platform/mirror-tab';
import {
  MirrorSessionStore,
  type StorageAreaLike,
} from '../../src/platform/mirror-session-store';
import { MirrorProfileStore } from '../../src/platform/mirror-locators';

class MemoryArea implements StorageAreaLike {
  values: Record<string, unknown> = {};

  async get(key: string): Promise<Record<string, unknown>> {
    return { [key]: this.values[key] };
  }

  async set(items: Record<string, unknown>): Promise<void> {
    Object.assign(this.values, items);
  }

  async remove(key: string): Promise<void> {
    delete this.values[key];
  }
}

function chromeApi(
  granted = true,
  url = 'https://mirror.example/backlinks',
): MirrorChromeApi {
  return {
    tabs: {
      get: vi.fn().mockResolvedValue({ id: 42, url, title: 'Mirror' }),
    },
    permissions: {
      contains: vi.fn().mockResolvedValue(granted),
    },
    scripting: {
      executeScript: vi.fn().mockResolvedValue([{ result: null }]),
    },
  };
}

const capture: MirrorCaptureEnvelope = {
  type: 'MIRROR_CAPTURE',
  taskId: 'task-1',
  sessionId: 'session-1',
  origin: 'https://mirror.example',
  endpoint: 'https://mirror.example/backlinks/webapi2?target=x',
  json: { data: { rows: [] } },
};

function driver(api = chromeApi()) {
  const area = new MemoryArea();
  return {
    area,
    api,
    driver: new ChromeMirrorTabDriver(
      api,
      new MirrorSessionStore(area),
      new MirrorProfileStore(area),
    ),
  };
}

describe('selected mirror tab control', () => {
  it('rejects control when the selected origin has not been granted', async () => {
    const { driver: mirror } = driver(chromeApi(false));
    await expect(mirror.select(42)).rejects.toThrow(
      '请先授权当前镜像站点',
    );
  });

  it.each([
    'chrome://extensions/',
    'file:///tmp/mirror.html',
    'chrome-extension://abc/page.html',
  ])('rejects unsupported selected URL %s', async (url) => {
    const { driver: mirror } = driver(chromeApi(true, url));
    await expect(mirror.select(42)).rejects.toThrow(
      '请选择 HTTP 或 HTTPS 镜像页面',
    );
  });

  it('accepts capture only from the selected tab, frame, origin, and session', async () => {
    const { driver: mirror } = driver();
    await mirror.select(42);
    await mirror.startCapture({
      tabId: 42,
      taskId: 'task-1',
      sessionId: 'session-1',
      origin: 'https://mirror.example',
      maxBytes: 5_000_000,
    });

    await expect(mirror.validateCapture(capture, {
      tab: { id: 42, url: 'https://mirror.example/tool' },
      frameId: 0,
    })).resolves.toBe(true);
    await expect(mirror.validateCapture(capture, {
      tab: { id: 99, url: 'https://mirror.example/tool' },
      frameId: 0,
    })).resolves.toBe(false);
    await expect(mirror.validateCapture(capture, {
      tab: { id: 42, url: 'https://mirror.example/tool' },
      frameId: 1,
    })).resolves.toBe(false);
    await expect(mirror.validateCapture({
      ...capture,
      sessionId: 'stale-session',
    }, {
      tab: { id: 42, url: 'https://mirror.example/tool' },
      frameId: 0,
    })).resolves.toBe(false);
  });

  it('rejects non-backlink endpoints and oversized payloads', async () => {
    const { driver: mirror } = driver();
    await mirror.select(42);
    await mirror.startCapture({
      tabId: 42,
      taskId: 'task-1',
      sessionId: 'session-1',
      origin: 'https://mirror.example',
      maxBytes: 10,
    });
    const sender = {
      tab: { id: 42, url: 'https://mirror.example/tool' },
      frameId: 0,
    };

    await expect(mirror.validateCapture({
      ...capture,
      endpoint: 'https://mirror.example/account/webapi2',
    }, sender)).resolves.toBe(false);
    await expect(mirror.validateCapture({
      ...capture,
      json: { data: 'payload-too-large' },
    }, sender)).resolves.toBe(false);
  });
});

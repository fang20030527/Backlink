import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UiOverviewSnapshot } from '../../src/ui/api';
import { useOverviewPolling } from '../../src/ui/hooks/useOverviewPolling';

const overview: UiOverviewSnapshot = {
  buildId: 'build-1',
  activeProjectId: '',
  storageModeSupported: true,
  localData: {
    queue: 0,
    published: 0,
    domains: 0,
    collectionTasks: 0,
    library: 0,
  },
  collection: {
    running: false,
    tasks: [],
    selectedTab: null,
    locatorHealth: null,
  },
  publishing: {
    running: false,
    currentTask: null,
    metrics: {
      pending: 0,
      skipped: 0,
      published: 0,
      pendingModeration: 0,
      unknown: 0,
      linkRemoved: 0,
      failed: 0,
    },
    auditCount: 0,
  },
  projects: [],
  settings: {
    storageMode: 'local',
    googleConnected: false,
    spreadsheetId: '',
    aiProvider: 'gemini',
    aiModel: '',
    aiBaseUrl: '',
    aiApiKey: '',
    hasAiApiKey: false,
    maxRows: 1_000,
    maxPages: 20,
  },
};

function Harness({
  load,
}: {
  load(): Promise<UiOverviewSnapshot>;
}) {
  const state = useOverviewPolling(load);
  return <span>{state.snapshot?.buildId ?? 'loading'}</span>;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('overview polling', () => {
  it('never starts a second request while the first is pending', async () => {
    vi.useFakeTimers();
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      value: false,
    });
    let resolveFirst!: (value: UiOverviewSnapshot) => void;
    const load = vi.fn()
      .mockImplementationOnce(() => new Promise<UiOverviewSnapshot>(
        (resolve) => {
          resolveFirst = resolve;
        },
      ))
      .mockResolvedValue(overview);

    render(<Harness load={load} />);
    await act(async () => {
      await Promise.resolve();
      vi.advanceTimersByTime(10_000);
    });
    expect(load).toHaveBeenCalledOnce();

    await act(async () => {
      resolveFirst(overview);
      await Promise.resolve();
    });
    expect(screen.getByText('build-1')).toBeVisible();
    await act(async () => {
      vi.advanceTimersByTime(1_999);
    });
    expect(load).toHaveBeenCalledOnce();
    await act(async () => {
      vi.advanceTimersByTime(1);
      await Promise.resolve();
    });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('pauses while hidden and refreshes immediately when visible', async () => {
    vi.useFakeTimers();
    let hidden = false;
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => hidden,
    });
    const load = vi.fn().mockResolvedValue(overview);

    render(<Harness load={load} />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(load).toHaveBeenCalledOnce();

    hidden = true;
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      vi.advanceTimersByTime(10_000);
    });
    expect(load).toHaveBeenCalledOnce();

    hidden = false;
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(load).toHaveBeenCalledTimes(2);
  });
});

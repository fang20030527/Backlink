import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXTENSION_BUILD_ID } from '../../src/core/build';
import { App } from '../../src/ui/App';
import { LibraryPage } from '../../src/ui/pages/LibraryPage';
import type {
  UiApi,
  UiOverviewSnapshot,
  UiSnapshot,
} from '../../src/ui/api';

const snapshot: UiSnapshot = {
  buildId: EXTENSION_BUILD_ID,
  running: true,
  activeProjectId: 'project-1',
  storageModeSupported: true,
  metrics: { pending: 1284, skipped: 367, published: 92 },
  currentTask: {
    id: 'queue-1',
    phase: '分析评论表单',
    url: 'https://blog.example/article/',
  },
  localData: {
    queue: 12,
    published: 4,
    domains: 3,
    collectionTasks: 2,
    library: 8,
  },
  collection: {
    running: false,
    tasks: [{
      id: 'collection-1',
      projectId: 'project-1',
      provider: 'semrush',
      targetDomains: ['one.example', 'two.example'],
      currentTargetIndex: 0,
      currentPage: 2,
      workOrigin: 'https://mirror.example',
      maxRows: 100,
      maxPages: 5,
      status: 'completed',
      resumeStatus: '',
      pauseReason: '',
      capturedCount: 8,
      filteredCount: 4,
      eligibleCount: 1,
      consecutiveEmptyPages: 0,
      createdAt: '2026-07-30T00:00:00.000Z',
      updatedAt: '2026-07-30T00:10:00.000Z',
    }],
    selectedTab: null,
    locatorHealth: null,
  },
  library: {
    defaultState: 'eligible',
    records: [{
      id: 'library-1',
      collectionTaskId: 'collection-1',
      projectId: 'project-1',
      targetDomain: 'one.example',
      sourceUrl: 'https://blog.example/blog/guide/',
      sourceDomain: 'blog.example',
      linkType: 'text',
      activityStatus: 'active',
      newLostStatus: 'new',
      authorityScore: 18,
      followType: 'nofollow',
      rawMetrics: {},
      sourceIndex: 0,
      urlScore: 6,
      state: 'eligible',
      filterReason: '',
      dedupeWinnerId: '',
      pageTitle: 'Guide',
      commentAdapter: 'wordpress',
      latestCommentAt: '2026-01-20T00:00:00.000Z',
      linkPlacement: 'website_field',
      probedAt: '2026-07-30T00:09:00.000Z',
      createdAt: '2026-07-30T00:00:00.000Z',
      updatedAt: '2026-07-30T00:10:00.000Z',
    }],
  },
  publishing: {
    running: true,
    rows: [],
    currentTask: {
      id: 'queue-1',
      phase: '分析评论表单',
      url: 'https://blog.example/article/',
    },
    metrics: {
      pending: 1284,
      skipped: 367,
      published: 92,
      pendingModeration: 0,
      unknown: 0,
      linkRemoved: 0,
      failed: 0,
    },
  },
  audits: [{
    id: 'queue-2',
    url: 'https://notes.example/article/',
    domain: 'notes.example',
    language: 'en',
    adapter: 'WordPress',
    title: 'Planning Better Puzzle Moves',
    comment: 'Looking two moves ahead keeps useful tiles available.',
    checks: ['语言一致', '无重复', '相关性高'],
    filledAt: '',
  }],
  projects: [{
    id: 'project-1',
    name: 'Arcade Games',
    siteUrl: 'https://games.example/',
    siteDescription: 'Puzzle games',
    keywords: ['puzzle'],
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
    collectionMaxRows: 1_000,
    collectionMaxPages: 20,
    allowBodyLinkFallback: true,
    extraSpamDomainTokens: [],
    perDomainDelayMs: 60_000,
    globalDelayMs: 10_000,
  }],
  settings: {
    storageMode: 'google',
    googleConnected: false,
    spreadsheetId: '',
    aiProvider: 'gemini',
    aiModel: 'gemini-test',
    aiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    aiApiKey: '',
    hasAiApiKey: false,
    maxRows: 1000,
    maxPages: 20,
  },
};

const overview: UiOverviewSnapshot = {
  buildId: snapshot.buildId,
  activeProjectId: snapshot.activeProjectId,
  storageModeSupported: snapshot.storageModeSupported,
  localData: snapshot.localData,
  collection: snapshot.collection,
  publishing: {
    running: snapshot.publishing.running,
    currentTask: snapshot.publishing.currentTask,
    metrics: snapshot.publishing.metrics,
    auditCount: snapshot.audits.length,
  },
  projects: snapshot.projects,
  settings: snapshot.settings,
};

function fakeApi(): UiApi {
  return {
    getOverview: vi.fn().mockResolvedValue(overview),
    getLibraryPage: vi.fn().mockResolvedValue({
      rows: snapshot.library.records,
      total: snapshot.library.records.length,
      page: 0,
      pageSize: 100,
      targetDomains: [],
      filterReasons: [],
    }),
    getPublishingPage: vi.fn().mockResolvedValue({
      rows: snapshot.publishing.rows,
      total: snapshot.publishing.rows.length,
      page: 0,
      pageSize: 100,
    }),
    getAuditPage: vi.fn().mockResolvedValue({
      rows: snapshot.audits,
      total: snapshot.audits.length,
      page: 0,
      pageSize: 100,
    }),
    getAuditItem: vi.fn().mockImplementation(async (id: string) => (
      snapshot.audits.find((item) => item.id === id) ?? snapshot.audits[0]
    )),
    createCollection: vi.fn().mockResolvedValue('task-1'),
    selectMirrorTab: vi.fn().mockResolvedValue({
      tabId: 42,
      origin: 'https://mirror.example',
      title: 'Mirror',
    }),
    selectCurrentMirrorTab: vi.fn().mockResolvedValue({
      tabId: 42,
      origin: 'https://mirror.example',
      title: 'Mirror',
    }),
    startCollection: vi.fn().mockResolvedValue(undefined),
    pauseCollection: vi.fn().mockResolvedValue(undefined),
    resumeCollection: vi.fn().mockResolvedValue(undefined),
    stopCollection: vi.fn().mockResolvedValue(undefined),
    deleteCollection: vi.fn().mockResolvedValue(undefined),
    wakeCollection: vi.fn().mockResolvedValue(undefined),
    pickMirrorLocator: vi.fn().mockResolvedValue(undefined),
    queueLibraryRecords: vi.fn().mockResolvedValue(1),
    reprobeLibraryRecords: vi.fn().mockResolvedValue(1),
    resetMirrorProfile: vi.fn().mockResolvedValue(undefined),
    startPublishing: vi.fn().mockResolvedValue(undefined),
    pausePublishing: vi.fn().mockResolvedValue(undefined),
    openTask: vi.fn().mockResolvedValue(undefined),
    fillAudit: vi.fn().mockResolvedValue(undefined),
    verifyAudit: vi.fn().mockResolvedValue(undefined),
    regenerateAudit: vi.fn().mockResolvedValue(undefined),
    skipAudit: vi.fn().mockResolvedValue(undefined),
    saveProject: vi.fn().mockResolvedValue(undefined),
    selectProject: vi.fn().mockResolvedValue(undefined),
    saveSettings: vi.fn().mockResolvedValue(undefined),
    reloadExtension: vi.fn(),
    connectGoogle: vi.fn().mockResolvedValue(undefined),
    exportLocalExcel: vi.fn().mockResolvedValue(undefined),
    exportDiagnostics: vi.fn().mockResolvedValue(undefined),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Side Panel workflow', () => {
  it('refreshes collection progress while the panel stays open', async () => {
    vi.useFakeTimers();
    try {
      const api = fakeApi();
      render(<App api={api} />);
      await act(async () => {
        await Promise.resolve();
      });
      expect(api.getOverview).toHaveBeenCalledOnce();

      await act(async () => {
        vi.advanceTimersByTime(2_000);
        await Promise.resolve();
      });
      expect(api.getOverview).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows five independent primary entries', async () => {
    render(<App api={fakeApi()} />);

    await screen.findByRole('heading', { name: '外链采集' });
    for (const name of ['采集', '外链库', '发布', '项目', '设置']) {
      expect(screen.getByRole('button', { name }))
        .toBeVisible();
    }
    expect(screen.queryByRole('button', { name: '运行' }))
      .not.toBeInTheDocument();
  });

  it('loads library rows only after opening the library page', async () => {
    const api = fakeApi();
    render(<App api={api} />);

    await screen.findByRole('heading', { name: '外链采集' });
    expect(api.getLibraryPage).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '外链库' }));
    await waitFor(() => expect(api.getLibraryPage).toHaveBeenCalledWith({
      page: 0,
      pageSize: 100,
      taskId: 'collection-1',
      state: 'eligible',
      targetDomain: '',
      filterReason: '',
    }));
  });

  it('loads only the active publishing subview', async () => {
    const api = fakeApi();
    render(<App api={api} />);

    await screen.findByRole('heading', { name: '外链采集' });
    fireEvent.click(screen.getByRole('button', { name: /^发布/ }));
    await waitFor(() => expect(api.getPublishingPage).toHaveBeenCalledWith({
      page: 0,
      pageSize: 100,
    }));
    expect(api.getAuditPage).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('tab', { name: /待审核/ }));
    await waitFor(() => expect(api.getAuditPage).toHaveBeenCalledWith({
      page: 0,
      pageSize: 1,
    }));
  });

  it('retains the last library page when the next page fails', async () => {
    const api = fakeApi();
    vi.mocked(api.getLibraryPage)
      .mockResolvedValueOnce({
        rows: snapshot.library.records,
        total: 101,
        page: 0,
        pageSize: 100,
        targetDomains: [],
        filterReasons: [],
      })
      .mockRejectedValueOnce(new Error('分页读取失败'));
    render(<App api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: '外链库' }));

    expect(await screen.findByRole('checkbox', {
      name: /blog\.example/,
    })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('分页读取失败');
    expect(screen.getByRole('checkbox', { name: /blog\.example/ }))
      .toBeVisible();
    expect(screen.getByRole('button', { name: '重试' })).toBeEnabled();
  });

  it('creates a multi-domain task from the selected tab', async () => {
    const api = fakeApi();
    render(<App api={api} />);
    fireEvent.change(await screen.findByLabelText('目标域名'), {
      target: { value: 'one.example\ntwo.example' },
    });
    fireEvent.click(screen.getByRole('button', { name: '选择当前标签页' }));
    await waitFor(() => expect(api.selectCurrentMirrorTab).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: '开始采集' }));

    await waitFor(() => expect(api.createCollection).toHaveBeenCalledWith(
      expect.objectContaining({
        targetDomainsText: 'one.example\ntwo.example',
      }),
    ));
    expect(api.startCollection).toHaveBeenCalledWith('task-1', 42);
  });

  it('blocks rapid duplicate collection submissions before React rerenders', async () => {
    const api = fakeApi();
    let finishCreate!: (taskId: string) => void;
    api.createCollection = vi.fn(() => new Promise<string>((resolve) => {
      finishCreate = resolve;
    }));
    render(<App api={api} />);
    const targetInput = await screen.findByLabelText('目标域名');
    fireEvent.change(targetInput, {
      target: { value: 'openfront.io' },
    });
    fireEvent.click(screen.getByRole('button', { name: '选择当前标签页' }));
    await waitFor(() => expect(api.selectCurrentMirrorTab).toHaveBeenCalled());
    const form = targetInput.closest('form');
    if (!form) throw new Error('Expected collection form');

    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });

    expect(api.createCollection).toHaveBeenCalledOnce();
    finishCreate('task-1');
    await waitFor(() => expect(api.startCollection)
      .toHaveBeenCalledWith('task-1', 42));
  });

  it('releases the collection action lock after an error', async () => {
    const api = fakeApi();
    api.createCollection = vi.fn()
      .mockRejectedValueOnce(new Error('create failed'))
      .mockResolvedValueOnce('task-2');
    render(<App api={api} />);
    fireEvent.change(await screen.findByLabelText('目标域名'), {
      target: { value: 'openfront.io' },
    });
    fireEvent.click(screen.getByRole('button', { name: '选择当前标签页' }));
    await waitFor(() => expect(api.selectCurrentMirrorTab).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: '开始采集' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('create failed');
    fireEvent.click(screen.getByRole('button', { name: '开始采集' }));

    await waitFor(() => expect(api.createCollection).toHaveBeenCalledTimes(2));
    expect(api.startCollection).toHaveBeenCalledWith('task-2', 42);
  });

  it('distinguishes response rows, stored rows, and the last processed page', async () => {
    const api = fakeApi();
    const baseTask = snapshot.collection.tasks[0];
    if (!baseTask) throw new Error('Expected UI test fixtures');
    const completedTask = {
      ...baseTask,
      currentPage: 12,
      maxRows: 1_000,
      capturedCount: 1_100,
      storedCount: 2,
      status: 'completed' as const,
    };
    vi.mocked(api.getOverview).mockResolvedValue({
      ...overview,
      collection: {
        ...snapshot.collection,
        tasks: [completedTask],
      },
    });

    render(<App api={api} />);

    expect(await screen.findByText(
      '已处理第 11 页 · 响应行 1,100 · 入库 2 / 1,000 · 过滤 4 · 符合 1',
    )).toBeVisible();
  });

  it('deletes the chosen task after explicit confirmation and refreshes', async () => {
    const api = fakeApi();
    const completed = {
      ...snapshot.collection.tasks[0]!,
      id: 'full-task-id-123456',
      targetDomains: ['pokerogue.io'],
      status: 'completed' as const,
    };
    vi.mocked(api.getOverview).mockResolvedValue({
      ...overview,
      collection: { ...snapshot.collection, tasks: [completed] },
    });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<App api={api} />);

    fireEvent.click(await screen.findByRole('button', {
      name: '删除 pokerogue.io 任务 123456',
    }));

    await waitFor(() => expect(api.deleteCollection)
      .toHaveBeenCalledWith('full-task-id-123456'));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining(
      '只删除任务记录，外链库数据会保留',
    ));
    await waitFor(() => expect(api.getOverview).toHaveBeenCalledTimes(2));
  });

  it('keeps the task when deletion confirmation is cancelled', async () => {
    const api = fakeApi();
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<App api={api} />);

    fireEvent.click(await screen.findByRole('button', {
      name: /删除 .* 任务/,
    }));

    expect(api.deleteCollection).not.toHaveBeenCalled();
  });

  it('requires an active task to be stopped before deletion', async () => {
    const api = fakeApi();
    vi.mocked(api.getOverview).mockResolvedValue({
      ...overview,
      collection: {
        ...snapshot.collection,
        tasks: [{
          ...snapshot.collection.tasks[0]!,
          status: 'collecting',
        }],
      },
    });
    render(<App api={api} />);

    expect(await screen.findByRole('button', { name: /删除 .* 任务/ }))
      .toBeDisabled();
  });

  it('keeps the task visible and reports a deletion failure', async () => {
    const api = fakeApi();
    vi.mocked(api.deleteCollection).mockRejectedValue(
      new Error('删除任务失败'),
    );
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<App api={api} />);

    fireEvent.click(await screen.findByRole('button', {
      name: /删除 .* 任务/,
    }));

    expect(await screen.findByRole('alert')).toHaveTextContent('删除任务失败');
    expect(screen.getByRole('button', { name: /删除 .* 任务/ })).toBeVisible();
  });

  it('queues only checked eligible library rows', async () => {
    const api = fakeApi();
    render(<App api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: '外链库' }));
    fireEvent.click(await screen.findByRole('checkbox', {
      name: /blog\.example/,
    }));
    fireEvent.click(screen.getByRole('button', { name: '加入发布队列' }));

    await waitFor(() => expect(api.queueLibraryRecords)
      .toHaveBeenCalledWith(['library-1']));
    expect(await screen.findByText('已处理 1 条记录')).toBeVisible();
  });

  it('defaults the library to the newest task with distinguishable labels', async () => {
    const api = fakeApi();
    const baseTask = snapshot.collection.tasks[0];
    if (!baseTask) throw new Error('Expected a collection task fixture');
    const latestTask = {
      ...baseTask,
      id: 'collection-latest',
      targetDomains: ['one.example'],
      capturedCount: 1_100,
      filteredCount: 1_000,
      eligibleCount: 0,
      createdAt: '2026-08-01T06:42:00.000Z',
      updatedAt: '2026-08-01T06:57:00.000Z',
    };
    vi.mocked(api.getOverview).mockResolvedValue({
      ...overview,
      collection: {
        ...snapshot.collection,
        tasks: [baseTask, latestTask],
      },
    });
    render(<App api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: '外链库' }));

    const taskFilter = screen.getByLabelText('采集任务');
    await waitFor(() => expect(taskFilter).toHaveValue('collection-latest'));
    expect(screen.getByRole('option', {
      name: /one\.example · 已完成 · 捕获 1100 · 2026-08-01 06:42/,
    })).toBeVisible();
    expect(screen.getByRole('option', {
      name: /one\.example, two\.example · 已完成 · 捕获 8 · 2026-07-30 00:00/,
    })).toBeVisible();
  });

  it('defaults the library to the most recently updated task', async () => {
    const api = fakeApi();
    const baseTask = snapshot.collection.tasks[0];
    if (!baseTask) throw new Error('Expected a collection task fixture');
    const createdLaterButFinishedEarlier = {
      ...baseTask,
      id: 'collection-created-later',
      targetDomains: ['openfront.io'],
      createdAt: '2026-08-01T06:41:14.353Z',
      updatedAt: '2026-08-01T06:52:41.586Z',
    };
    const resumedAndFinishedLater = {
      ...baseTask,
      id: 'collection-updated-later',
      targetDomains: ['openfront.io'],
      createdAt: '2026-08-01T06:41:08.936Z',
      updatedAt: '2026-08-01T09:02:54.582Z',
    };
    vi.mocked(api.getOverview).mockResolvedValue({
      ...overview,
      collection: {
        ...snapshot.collection,
        tasks: [createdLaterButFinishedEarlier, resumedAndFinishedLater],
      },
    });
    render(<App api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: '外链库' }));

    expect(screen.getByLabelText('采集任务'))
      .toHaveValue('collection-updated-later');
  });

  it('preserves an explicit all-tasks selection across snapshot refreshes', () => {
    const api = fakeApi();
    const onChanged = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(
      <LibraryPage api={api} snapshot={overview} onChanged={onChanged} />,
    );
    fireEvent.change(screen.getByLabelText('采集任务'), {
      target: { value: '' },
    });

    rerender(
      <LibraryPage
        api={api}
        snapshot={{
          ...overview,
          collection: {
            ...snapshot.collection,
            tasks: snapshot.collection.tasks.map((task) => ({
              ...task,
              updatedAt: '2026-08-01T10:00:00.000Z',
            })),
          },
        }}
        onChanged={onChanged}
      />,
    );

    expect(screen.getByLabelText('采集任务')).toHaveValue('');
  });

  it('preserves an existing task selection and falls back only when removed', async () => {
    const api = fakeApi();
    const onChanged = vi.fn().mockResolvedValue(undefined);
    const baseTask = snapshot.collection.tasks[0];
    if (!baseTask) throw new Error('Expected a collection task fixture');
    const newerTask = {
      ...baseTask,
      id: 'collection-newer',
      updatedAt: '2026-08-01T09:00:00.000Z',
    };
    const initialSnapshot = {
      ...overview,
      collection: {
        ...snapshot.collection,
        tasks: [baseTask, newerTask],
      },
    };
    const { rerender } = render(
      <LibraryPage
        api={api}
        snapshot={initialSnapshot}
        onChanged={onChanged}
      />,
    );
    fireEvent.change(screen.getByLabelText('采集任务'), {
      target: { value: baseTask.id },
    });

    rerender(
      <LibraryPage
        api={api}
        snapshot={{
          ...initialSnapshot,
          collection: {
            ...initialSnapshot.collection,
            tasks: [
              baseTask,
              { ...newerTask, updatedAt: '2026-08-01T10:00:00.000Z' },
            ],
          },
        }}
        onChanged={onChanged}
      />,
    );
    expect(screen.getByLabelText('采集任务')).toHaveValue(baseTask.id);

    rerender(
      <LibraryPage
        api={api}
        snapshot={{
          ...initialSnapshot,
          collection: {
            ...initialSnapshot.collection,
            tasks: [newerTask],
          },
        }}
        onChanged={onChanged}
      />,
    );
    await waitFor(() => expect(screen.getByLabelText('采集任务'))
      .toHaveValue(newerTask.id));
  });

  it('scopes library reason choices to the selected task and filters', async () => {
    const api = fakeApi();
    const baseTask = snapshot.collection.tasks[0];
    const baseRecord = snapshot.library.records[0];
    if (!baseTask || !baseRecord) throw new Error('Expected UI test fixtures');
    const otherTask = {
      ...baseTask,
      id: 'collection-other',
      targetDomains: ['other.example'],
      createdAt: '2026-07-29T00:00:00.000Z',
      updatedAt: '2026-07-29T00:10:00.000Z',
    };
    vi.mocked(api.getOverview).mockResolvedValue({
      ...overview,
      collection: {
        ...snapshot.collection,
        tasks: [baseTask, otherTask],
      },
    });
    vi.mocked(api.getLibraryPage).mockResolvedValue({
      rows: [{
        ...baseRecord,
        state: 'filtered_out',
        filterReason: 'domain_probe_limit',
      }],
      total: 1,
      page: 0,
      pageSize: 100,
      targetDomains: ['one.example'],
      filterReasons: ['domain_probe_limit'],
    });
    render(<App api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: '外链库' }));
    fireEvent.change(screen.getByLabelText('状态'), {
      target: { value: '' },
    });

    expect(await screen.findByRole('option', { name: 'domain_probe_limit' }))
      .toBeVisible();
    expect(screen.queryByRole('option', { name: 'domain_deduplicated' }))
      .not.toBeInTheDocument();
  });

  it('clears checked rows when a library filter hides them', async () => {
    const api = fakeApi();
    render(<App api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: '外链库' }));
    fireEvent.click(await screen.findByRole('checkbox', {
      name: /blog\.example/,
    }));
    expect(screen.getByText('已选择 1')).toBeVisible();

    fireEvent.change(screen.getByLabelText('状态'), {
      target: { value: 'filtered_out' },
    });

    expect(screen.getByText('已选择 0')).toBeVisible();
    expect(screen.getByRole('button', { name: '加入发布队列' }))
      .toBeDisabled();
  });

  it('keeps settings usable when a previous background returns a legacy snapshot', async () => {
    const api = fakeApi();
    const reloadExtension = vi.fn();
    Object.assign(api, { reloadExtension });
    const {
      localData: _localData,
      storageModeSupported: _storageModeSupported,
      settings: currentSettings,
      ...legacyRoot
    } = snapshot;
    const {
      storageMode: _storageMode,
      ...legacySettings
    } = currentSettings;
    api.getOverview = vi.fn().mockResolvedValue({
      ...legacyRoot,
      settings: legacySettings,
    } as unknown as UiSnapshot);
    render(<App api={api} />);
    await screen.findByText('1,284');

    fireEvent.click(screen.getByRole('button', { name: '设置' }));

    expect(screen.getByRole('heading', { name: '系统设置' })).toBeVisible();
    expect(screen.getByLabelText('数据存储')).toHaveValue('google');
    expect(screen.getByLabelText('数据存储')).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(
      '当前扩展后台版本不支持本地存储',
    );
    fireEvent.click(screen.getByRole('button', { name: '重新加载插件' }));
    expect(reloadExtension).toHaveBeenCalledOnce();
  });

  it('blocks new work when the panel and background builds differ', async () => {
    const api = fakeApi();
    const reloadExtension = vi.fn();
    Object.assign(api, { reloadExtension });
    api.getOverview = vi.fn().mockResolvedValue({
      ...overview,
      buildId: 'stale-background-build',
    } as unknown as UiSnapshot);

    render(<App api={api} />);

    expect(await screen.findByRole('heading', {
      name: '插件后台仍是旧构建',
    })).toBeVisible();
    expect(screen.queryByRole('button', { name: '开始采集' }))
      .not.toBeInTheDocument();
    expect(api.wakeCollection).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '重新加载插件' }));
    expect(reloadExtension).toHaveBeenCalledOnce();
  });

  it('blocks a background that does not report build provenance', async () => {
    const api = fakeApi();
    const { buildId: _buildId, ...legacySnapshot } = snapshot;
    api.getOverview = vi.fn().mockResolvedValue(
      legacySnapshot as unknown as UiSnapshot,
    );

    render(<App api={api} />);

    expect(await screen.findByRole('heading', {
      name: '插件后台仍是旧构建',
    })).toBeVisible();
    expect(screen.getByText(/当前后台构建 未知/)).toBeVisible();
    expect(api.wakeCollection).not.toHaveBeenCalled();
  });

  it('opens a project returned by a previous background version', async () => {
    const api = fakeApi();
    const currentProject = snapshot.projects[0];
    if (!currentProject) throw new Error('Expected a project fixture');
    const {
      collectionMaxRows: _collectionMaxRows,
      collectionMaxPages: _collectionMaxPages,
      allowBodyLinkFallback: _allowBodyLinkFallback,
      extraSpamDomainTokens: _extraSpamDomainTokens,
      ...legacyProject
    } = currentProject;
    api.getOverview = vi.fn().mockResolvedValue({
      ...overview,
      projects: [legacyProject],
    } as unknown as UiSnapshot);
    render(<App api={api} />);
    await screen.findByRole('heading', { name: '外链采集' });

    fireEvent.click(screen.getByRole('button', { name: '项目' }));

    expect(screen.getByRole('heading', { name: '推广项目' })).toBeVisible();
    expect(screen.getByLabelText('默认采集行数')).toHaveValue(1_000);
    expect(screen.getByLabelText('默认采集页数')).toHaveValue(20);
    expect(screen.getByLabelText(
      '无网站字段时，允许在评论正文中加入一个链接',
    )).toBeChecked();
    expect(screen.getByLabelText('额外垃圾域名关键词')).toHaveValue('');
  });

  it('reauthorizes Google directly from a failed initial snapshot', async () => {
    const api = fakeApi();
    api.getOverview = vi.fn()
      .mockRejectedValueOnce(
        new Error('当前浏览器需要 Web 授权，请点击“连接 Google”重新授权'),
      )
      .mockResolvedValueOnce(snapshot);
    render(<App api={api} />);

    expect(await screen.findByRole('heading', { name: '连接尚未就绪' }))
      .toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '连接 Google' }));

    await waitFor(() => expect(api.connectGoogle).toHaveBeenCalledOnce());
    expect(await screen.findByText('1,284')).toBeVisible();
    expect(api.getOverview).toHaveBeenCalledTimes(2);
  });

  it('reports when retry still cannot read the snapshot', async () => {
    const api = fakeApi();
    api.getOverview = vi.fn().mockRejectedValue(
      new Error('当前浏览器需要 Web 授权，请点击“连接 Google”重新授权'),
    );
    render(<App api={api} />);
    await screen.findByRole('heading', { name: '连接尚未就绪' });

    fireEvent.click(screen.getByRole('button', { name: '重试' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '仍无法读取扩展状态，请重新连接 Google',
    );
    expect(screen.getByRole('button', { name: '重试' })).toBeEnabled();
  });

  it('keeps navigation available when the Google queue is unavailable', async () => {
    const api = fakeApi();
    api.getOverview = vi.fn().mockResolvedValue({
      ...overview,
      connectionError:
        '当前浏览器需要 Web 授权，请点击“连接 Google”重新授权',
    });
    render(<App api={api} />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '当前浏览器需要 Web 授权',
    );
    expect(screen.getByRole('navigation', { name: '主导航' })).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: '前往设置' }));
    expect(screen.getByRole('heading', { name: '系统设置' })).toBeVisible();
  });

  it('retries a rate-limited snapshot without asking for reauthorization', async () => {
    const api = fakeApi();
    api.getOverview = vi.fn()
      .mockResolvedValueOnce({
        ...overview,
        connectionError:
          'Google Sheets 请求过于频繁，请等待约 1 分钟后重试',
      })
      .mockResolvedValueOnce(snapshot);
    render(<App api={api} />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Google Sheets 请求暂时受限',
    );
    fireEvent.click(screen.getByRole('button', { name: '重试' }));

    await waitFor(() => expect(api.getOverview).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('Google Sheets 请求暂时受限'))
      .not.toBeInTheDocument();
    expect(api.connectGoogle).not.toHaveBeenCalled();
  });

  it('refreshes the side-panel snapshot after saving a project', async () => {
    const api = fakeApi();
    api.getOverview = vi.fn()
      .mockResolvedValueOnce(snapshot)
      .mockResolvedValueOnce({
        ...overview,
        projects: [{ ...snapshot.projects[0], name: 'Updated Games' }],
      });
    render(<App api={api} />);
    await screen.findByText('1,284');
    fireEvent.click(screen.getByRole('button', { name: '项目' }));
    fireEvent.click(screen.getByRole('button', { name: '保存项目' }));

    await waitFor(() => expect(api.getOverview).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('button', { name: '采集' }));
    expect(screen.getByText('Updated Games')).toBeVisible();
  });

  it('shows queue metrics and pauses publishing independently', async () => {
    const api = fakeApi();
    render(<App api={api} />);

    expect(await screen.findByText('1,284')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /^发布/ }));
    fireEvent.click(screen.getByRole('button', { name: '暂停发布' }));

    await waitFor(() => expect(api.pausePublishing).toHaveBeenCalledOnce());
  });

  it('edits an audit comment and fills the page without a submit action', async () => {
    const api = fakeApi();
    render(<App api={api} />);
    await screen.findByText('1,284');
    fireEvent.click(screen.getByRole('button', { name: /^发布/ }));
    fireEvent.click(screen.getByRole('tab', { name: /待审核/ }));

    const textbox = await screen.findByRole('textbox', {
      name: '评论内容',
    });
    fireEvent.change(textbox, { target: { value: 'Edited relevant comment.' } });
    fireEvent.click(screen.getByRole('button', { name: '填入页面' }));

    await waitFor(() => expect(api.fillAudit).toHaveBeenCalledWith(
      'queue-2',
      'Edited relevant comment.',
    ));
    await waitFor(() => expect(api.getOverview).toHaveBeenCalledTimes(2));
  });

  it('saves an API key from a password field without requiring it in snapshots', async () => {
    const api = fakeApi();
    render(<App api={api} />);
    await screen.findByText('1,284');
    fireEvent.click(screen.getByRole('button', { name: '设置' }));

    fireEvent.change(screen.getByLabelText('AI API Key'), {
      target: { value: 'local-secret' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));

    await waitFor(() => expect(api.saveSettings).toHaveBeenCalledWith(
      expect.objectContaining({ aiApiKey: 'local-secret' }),
    ));
  });

  it('shows local storage controls without Google connection fields', async () => {
    const api = fakeApi();
    api.getOverview = vi.fn().mockResolvedValue({
      ...overview,
      settings: {
        ...snapshot.settings,
        storageMode: 'local',
        googleConnected: false,
        spreadsheetId: '',
      },
    });
    render(<App api={api} />);
    await screen.findByText('1,284');
    fireEvent.click(screen.getByRole('button', { name: '设置' }));

    expect(screen.getByLabelText('数据存储')).toHaveValue('local');
    expect(screen.getByText('本地模式不会连接 Google API')).toBeVisible();
    expect(screen.getByText('外链任务 12 条')).toBeVisible();
    expect(screen.getByText('发布记录 4 条')).toBeVisible();
    expect(screen.getByText('发现域名 3 条')).toBeVisible();
    expect(screen.queryByLabelText('Spreadsheet ID'))
      .not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '连接 Google' }))
      .not.toBeInTheDocument();
  });

  it('reports local Excel export progress and success', async () => {
    const api = fakeApi();
    let finish!: () => void;
    api.getOverview = vi.fn().mockResolvedValue({
      ...overview,
      settings: { ...snapshot.settings, storageMode: 'local' },
    });
    api.exportLocalExcel = vi.fn(() => new Promise<void>((resolve) => {
      finish = resolve;
    }));
    render(<App api={api} />);
    await screen.findByText('1,284');
    fireEvent.click(screen.getByRole('button', { name: '设置' }));

    fireEvent.click(screen.getByRole('button', { name: '导出 Excel' }));
    expect(screen.getByRole('button', { name: '导出中…' })).toBeDisabled();
    finish();

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Excel 已导出',
    );
  });

  it('clears an obsolete Google save error after switching to local mode', async () => {
    const api = fakeApi();
    api.saveSettings = vi.fn().mockRejectedValue(
      new Error('当前浏览器需要 Web 授权，请点击“连接 Google”重新授权'),
    );
    render(<App api={api} />);
    await screen.findByText('1,284');
    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '当前浏览器需要 Web 授权',
    );

    fireEvent.change(screen.getByLabelText('数据存储'), {
      target: { value: 'local' },
    });

    expect(screen.queryByText(/当前浏览器需要 Web 授权/))
      .not.toBeInTheDocument();
    expect(screen.getByText('本地模式不会连接 Google API')).toBeVisible();
  });

  it('shows save progress, blocks duplicates, and reports success', async () => {
    const api = fakeApi();
    let finishSave!: () => void;
    api.saveSettings = vi.fn(() => new Promise<void>((resolve) => {
      finishSave = resolve;
    }));
    render(<App api={api} />);
    await screen.findByText('1,284');
    fireEvent.click(screen.getByRole('button', { name: '设置' }));

    fireEvent.change(screen.getByLabelText('AI API Key'), {
      target: { value: 'local-test-secret' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));

    const pending = screen.getByRole('button', { name: '保存中…' });
    expect(pending).toBeDisabled();
    fireEvent.click(pending);
    expect(api.saveSettings).toHaveBeenCalledOnce();

    finishSave();
    expect(await screen.findByRole('status')).toHaveTextContent('设置已保存');
    expect(screen.getByLabelText('AI API Key')).toHaveValue('');
    expect(screen.getByLabelText('AI API Key'))
      .toHaveAttribute('placeholder', '已保存；留空则不修改');
  });

  it('shows a save error and preserves form input', async () => {
    const api = fakeApi();
    api.saveSettings = vi.fn().mockRejectedValue(new Error('保存请求失败'));
    render(<App api={api} />);
    await screen.findByText('1,284');
    fireEvent.click(screen.getByRole('button', { name: '设置' }));

    fireEvent.change(screen.getByLabelText('Spreadsheet ID'), {
      target: { value: 'sheet-kept-for-retry' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('保存请求失败');
    expect(screen.getByLabelText('Spreadsheet ID'))
      .toHaveValue('sheet-kept-for-retry');
  });

  it('shows Google connection progress and success', async () => {
    const api = fakeApi();
    let finishConnect!: () => void;
    api.connectGoogle = vi.fn(() => new Promise<void>((resolve) => {
      finishConnect = resolve;
    }));
    render(<App api={api} />);
    await screen.findByText('1,284');
    fireEvent.click(screen.getByRole('button', { name: '设置' }));

    fireEvent.click(screen.getByRole('button', { name: '连接 Google' }));
    expect(screen.getByRole('button', { name: '连接中…' })).toBeDisabled();
    finishConnect();

    expect(await screen.findByRole('status')).toHaveTextContent('Google 已连接');
    expect(screen.getByText('已连接')).toBeVisible();
    expect(screen.getByRole('button', { name: '重新授权' })).toBeVisible();
  });

  it('shows a Google connection failure', async () => {
    const api = fakeApi();
    api.connectGoogle = vi.fn().mockRejectedValue(
      new Error('OAuth Client ID 无效或未绑定当前扩展'),
    );
    render(<App api={api} />);
    await screen.findByText('1,284');
    fireEvent.click(screen.getByRole('button', { name: '设置' }));
    fireEvent.click(screen.getByRole('button', { name: '连接 Google' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'OAuth Client ID 无效或未绑定当前扩展',
    );
    expect(screen.getByText('未连接')).toBeVisible();
  });

  it('applies the EvoLink preset in the project form', async () => {
    const api = fakeApi();
    render(<App api={api} />);
    await screen.findByText('1,284');
    fireEvent.click(screen.getByRole('button', { name: '项目' }));

    fireEvent.change(screen.getByLabelText('AI 提供方'), {
      target: { value: 'evolink-deepseek-v4' },
    });

    expect(screen.getByLabelText('AI 模型')).toHaveValue('deepseek-v4-flash');
    expect(screen.getByLabelText('AI Base URL')).toHaveValue(
      'https://direct.evolink.ai/v1',
    );
  });

  it('applies and saves the EvoLink preset in system settings', async () => {
    const api = fakeApi();
    render(<App api={api} />);
    await screen.findByText('1,284');
    fireEvent.click(screen.getByRole('button', { name: '设置' }));

    fireEvent.change(screen.getByLabelText('AI 提供方'), {
      target: { value: 'evolink-deepseek-v4' },
    });
    expect(screen.getByLabelText('AI 模型')).toHaveValue('deepseek-v4-flash');
    expect(screen.getByLabelText('AI Base URL')).toHaveValue(
      'https://direct.evolink.ai/v1',
    );

    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));
    await waitFor(() => expect(api.saveSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        aiProvider: 'evolink-deepseek-v4',
        aiModel: 'deepseek-v4-flash',
        aiBaseUrl: 'https://direct.evolink.ai/v1',
      }),
    ));
  });

  it('offers a complete project form when no project exists yet', async () => {
    const api = fakeApi();
    api.getOverview = vi.fn().mockResolvedValue({
      ...overview,
      activeProjectId: '',
      projects: [],
    });
    render(<App api={api} />);
    await screen.findByText('1,284');
    fireEvent.click(screen.getByRole('button', { name: '项目' }));

    expect(screen.getByLabelText('项目名称')).toBeVisible();
    expect(screen.getByLabelText('AI 提供方'))
      .toHaveValue('evolink-deepseek-v4');
    expect(screen.getByLabelText('AI 模型'))
      .toHaveValue('deepseek-v4-flash');
    expect(screen.getByLabelText('AI Base URL'))
      .toHaveValue('https://direct.evolink.ai/v1');
    expect(screen.getByLabelText('外链数据源')).toBeVisible();
  });
});

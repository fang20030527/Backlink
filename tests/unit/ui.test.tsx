import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXTENSION_BUILD_ID } from '../../src/core/build';
import type {
  PublishingWorkbenchSnapshot,
} from '../../src/platform/publishing-workbench-controller';
import { App } from '../../src/ui/App';
import type {
  AuditItem,
  UiApi,
  UiOverviewSnapshot,
} from '../../src/ui/api';
import { PublishingPage } from '../../src/ui/pages/PublishingPage';

const project = {
  id: 'project-1',
  title: 'Arcade Atlas',
  url: 'https://games.example/',
  description: 'Browser strategy games and puzzle guides.',
  anchorText: 'arcade strategy guide',
  email: 'editor@example.com',
  profileRevision: 3,
  needsAnchor: false,
  valid: true,
  error: '',
  legacyCollectionMaxRows: 321,
  legacyCollectionMaxPages: 7,
};

const audit: AuditItem = {
  id: 'queue-2',
  schemaVersion: 2,
  projectId: project.id,
  requestedUrl: 'https://notes.example/article/',
  finalUrl: 'https://notes.example/article/?view=full',
  origin: 'https://notes.example',
  domain: 'notes.example',
  language: 'en',
  adapter: 'wordpress',
  articleTitle: 'Planning Better Puzzle Moves',
  excerpt: 'The article explains how planning two moves ahead preserves useful tiles.',
  commentBody: 'Planning two moves ahead is especially useful when a move changes several future options.',
  qualityCodes: ['length_ok', 'language_ok', 'link_free'],
  linkPlacement: 'website_field',
  filledAt: '',
  requiresRegeneration: false,
  recoveryMessage: '',
  profile: project,
};

const overview: UiOverviewSnapshot = {
  buildId: EXTENSION_BUILD_ID,
  activeProjectId: project.id,
  storageModeSupported: true,
  localData: {
    queue: 1,
    published: 0,
    domains: 1,
    collectionTasks: 1,
    library: 1,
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
      pending: 1,
      skipped: 0,
      published: 0,
      pendingModeration: 0,
      unknown: 0,
      linkRemoved: 0,
      failed: 0,
    },
    auditCount: 0,
  },
  projects: [project],
  settings: {
    storageMode: 'local',
    googleConnected: false,
    spreadsheetId: '',
    aiProvider: 'evolink-deepseek-v4',
    aiModel: 'deepseek-v4-flash',
    aiBaseUrl: 'https://direct.evolink.ai/v1',
    aiApiKey: '',
    hasAiApiKey: false,
    maxRows: 1_000,
    maxPages: 20,
  },
};

const workbench: PublishingWorkbenchSnapshot = {
  queuePosition: 1,
  queueTotal: 1,
  active: {
    schemaVersion: 1,
    id: 'session-1',
    sourceMode: 'queue',
    queueId: 'queue-1',
    storeRef: { mode: 'local' },
    projectId: project.id,
    profileRevision: project.profileRevision,
    tabId: 42,
    requestedUrl: 'https://notes.example/article/?view=full',
    analysis: {
      publishable: true,
      skipReason: '',
      title: 'Planning Better Puzzle Moves',
      text: 'The article explains how planning two moves ahead preserves useful tiles.',
      language: 'en',
      languageConfidence: 1,
      existingComments: [],
      discoveredDomains: [],
      latestCommentAt: '',
      warnings: ['captcha', 'no_comments'],
      formCount: 1,
      linkPlacement: 'website_field',
      form: {
        adapter: 'wordpress',
        confidence: 1,
        actionUrl: 'https://notes.example/wp-comments-post.php',
        method: 'post',
        selectors: {
          author: '#author',
          email: '#email',
          website: '#url',
          comment: '#comment',
        },
      },
      pageIdentity: {
        finalUrl: 'https://notes.example/article/?view=full',
        origin: 'https://notes.example',
        pageInstanceToken: 'page-instance',
        articleFingerprint: 'article-fingerprint',
        formFingerprint: 'form-fingerprint',
      },
      tabId: 42,
      requestedUrl: 'https://notes.example/article/?view=full',
    },
    editedArticleText: 'The article explains how planning two moves ahead preserves useful tiles.',
    generated: {
      comment: 'Planning two moves ahead is useful because it preserves several future options.',
      translationZh: '提前规划两步很有用，因为它保留了多个未来选择。',
      language: 'en',
    },
    reviewedComment: 'Planning two moves ahead is useful because it preserves several future options.',
    embedBodyLink: false,
    status: 'review',
    errorCode: '',
    updatedAt: '2026-08-02T12:00:00.000Z',
  },
};

const currentTabWorkbench: PublishingWorkbenchSnapshot = {
  ...workbench,
  queuePosition: 0,
  queueTotal: 0,
  active: {
    ...workbench.active!,
    sourceMode: 'current_tab',
    queueId: '',
    storeRef: null,
  },
};

function fakeApi(): UiApi {
  return {
    getOverview: vi.fn().mockResolvedValue(overview),
    getPublishingWorkbench: vi.fn().mockResolvedValue(workbench),
    prepareNextPublishingQueue: vi.fn().mockResolvedValue(workbench),
    extractCurrentPublishingTab: vi.fn().mockResolvedValue(currentTabWorkbench),
    savePublishingDraft: vi.fn().mockResolvedValue(currentTabWorkbench),
    generatePublishingComment: vi.fn().mockResolvedValue(currentTabWorkbench),
    fillPublishingSession: vi.fn().mockResolvedValue({
      ...currentTabWorkbench,
      active: { ...currentTabWorkbench.active!, status: 'filled' },
    }),
    skipPublishingSession: vi.fn().mockResolvedValue({
      active: null,
      queuePosition: 0,
      queueTotal: 1,
    }),
    activatePublishingSession: vi.fn().mockResolvedValue(workbench),
    getLibraryPage: vi.fn().mockResolvedValue({
      rows: [], total: 0, page: 0, pageSize: 100,
      targetDomains: [], filterReasons: [],
    }),
    getPublishingPage: vi.fn().mockResolvedValue({
      rows: [], total: 0, page: 0, pageSize: 100,
    }),
    getAuditPage: vi.fn().mockResolvedValue({
      rows: [audit], total: 1, page: 0, pageSize: 1,
    }),
    getAuditItem: vi.fn().mockResolvedValue(audit),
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
    deleteProject: vi.fn().mockResolvedValue(undefined),
    selectProject: vi.fn().mockResolvedValue(undefined),
    saveSettings: vi.fn().mockResolvedValue(undefined),
    reloadExtension: vi.fn(),
    connectGoogle: vi.fn().mockResolvedValue(undefined),
    exportLocalExcel: vi.fn().mockResolvedValue(undefined),
    exportDiagnostics: vi.fn().mockResolvedValue(undefined),
  };
}

async function renderApp(api = fakeApi()): Promise<UiApi> {
  render(<App api={api} />);
  await screen.findByRole('navigation', { name: '主导航' });
  return api;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Side Panel V2 workflow', () => {
  it('shows the five bounded top-level views and polls through getOverview', async () => {
    vi.useFakeTimers();
    const api = fakeApi();
    render(<App api={api} />);

    await act(async () => {
      await Promise.resolve();
    });
    expect(api.getOverview).toHaveBeenCalledOnce();

    expect(screen.getAllByRole('button', {
      name: /^(采集|外链库|发布|项目|设置)$/,
    })).toHaveLength(5);

    await act(async () => {
      vi.advanceTimersByTime(2_000);
      await Promise.resolve();
    });
    expect(api.getOverview).toHaveBeenCalledTimes(2);
  });

  it('renders exactly the five project profile controls and saves only those fields', async () => {
    const api = await renderApp();
    fireEvent.click(screen.getByRole('button', { name: '项目' }));

    const form = await screen.findByRole('button', { name: '保存项目' });
    expect(screen.getAllByRole('textbox')).toHaveLength(5);
    expect(screen.getByLabelText('标题')).toHaveValue(project.title);
    expect(screen.getByLabelText('URL')).toHaveValue(project.url);
    expect(screen.getByLabelText('描述')).toHaveValue(project.description);
    expect(screen.getByLabelText('锚文本')).toHaveValue(project.anchorText);
    expect(screen.getByLabelText('邮箱')).toHaveValue(project.email);
    expect(screen.queryByText('自动发布')).not.toBeInTheDocument();
    expect(screen.queryByText('AI 提供方')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('标题'), {
      target: { value: '  Arcade Atlas V2  ' },
    });
    fireEvent.click(form);

    await waitFor(() => expect(api.saveProject).toHaveBeenCalledWith({
      id: project.id,
      title: 'Arcade Atlas V2',
      url: project.url,
      description: project.description,
      anchorText: project.anchorText,
      email: project.email,
    }));
    expect(await screen.findByRole('status')).toHaveTextContent('项目已保存。');
  });

  it('shows creation success and prevents duplicate project saves', async () => {
    const api = fakeApi();
    let resolveSave: (() => void) | undefined;
    api.saveProject = vi.fn(() => new Promise<void>((resolve) => {
      resolveSave = resolve;
    }));
    await renderApp(api);
    fireEvent.click(screen.getByRole('button', { name: '项目' }));
    fireEvent.click(screen.getByRole('button', { name: '新增项目' }));

    fireEvent.change(screen.getByLabelText('标题'), {
      target: { value: 'New project' },
    });
    fireEvent.change(screen.getByLabelText('URL'), {
      target: { value: 'https://new-project.example/' },
    });
    fireEvent.change(screen.getByLabelText('描述'), {
      target: { value: 'A new project profile.' },
    });
    fireEvent.change(screen.getByLabelText('锚文本'), {
      target: { value: 'new project guide' },
    });
    fireEvent.change(screen.getByLabelText('邮箱'), {
      target: { value: 'editor@new-project.example' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存项目' }));

    const savingButton = await screen.findByRole('button', { name: '保存中…' });
    expect(savingButton).toBeDisabled();
    fireEvent.click(savingButton);
    expect(api.saveProject).toHaveBeenCalledTimes(1);

    const finishSave = resolveSave;
    if (!finishSave) throw new Error('Save promise was not started');
    await act(async () => {
      finishSave();
      await Promise.resolve();
    });

    expect(await screen.findByRole('status')).toHaveTextContent(
      '项目已创建并设为当前项目。',
    );
    expect(api.saveProject).toHaveBeenCalledTimes(1);
  });

  it('reports an explicit error when saving a project fails', async () => {
    const api = fakeApi();
    api.saveProject = vi.fn().mockRejectedValue(new Error('本地存储暂时不可用'));
    await renderApp(api);
    fireEvent.click(screen.getByRole('button', { name: '项目' }));
    fireEvent.click(screen.getByRole('button', { name: '保存项目' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '保存失败：本地存储暂时不可用',
    );
  });

  it('opens a project management view with edit and delete actions', async () => {
    const api = await renderApp();
    fireEvent.click(screen.getByRole('button', { name: '项目' }));
    fireEvent.click(screen.getByRole('button', { name: '管理项目' }));

    expect(await screen.findByRole('heading', { name: '项目管理' }))
      .toBeInTheDocument();
    expect(screen.getByRole('button', { name: '编辑 Arcade Atlas' }))
      .toBeInTheDocument();
    expect(screen.getByRole('button', { name: '删除 Arcade Atlas' }))
      .toBeInTheDocument();

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: '删除 Arcade Atlas' }));
    await waitFor(() => expect(api.deleteProject).toHaveBeenCalledWith(project.id));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Arcade Atlas'));
    expect(screen.getByRole('status')).toHaveTextContent('项目已删除。');

    fireEvent.click(screen.getByRole('button', { name: '编辑 Arcade Atlas' }));
    await waitFor(() => expect(api.selectProject).toHaveBeenCalledWith(project.id));
    expect(screen.queryByRole('heading', { name: '项目管理' })).not.toBeInTheDocument();
  });

  it('returns to first-project creation after deleting the final project', async () => {
    let currentOverview = overview;
    const api = fakeApi();
    api.getOverview = vi.fn().mockImplementation(() => currentOverview);
    api.deleteProject = vi.fn().mockImplementation(async () => {
      currentOverview = {
        ...overview,
        activeProjectId: '',
        projects: [],
      };
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await renderApp(api);
    fireEvent.click(screen.getByRole('button', { name: '项目' }));
    fireEvent.click(screen.getByRole('button', { name: '管理项目' }));
    fireEvent.click(screen.getByRole('button', { name: '删除 Arcade Atlas' }));

    expect(await screen.findByRole('heading', { name: '创建首个项目' }))
      .toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: '项目管理' }))
        .not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: '保存项目' })).toBeInTheDocument();
  });

  it('keeps legacy collection limits as collection defaults', async () => {
    await renderApp();

    expect(screen.getByLabelText('最多行数')).toHaveValue(321);
    expect(screen.getByLabelText('最多页数')).toHaveValue(7);
  });

  it('renders a compact bilingual publishing flow with explicit autofill', async () => {
    const api = await renderApp();
    fireEvent.click(screen.getByRole('button', { name: '发布' }));

    await waitFor(() => expect(api.getPublishingWorkbench).toHaveBeenCalled());
    expect(api.extractCurrentPublishingTab).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '当前页面' }))
      .toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '采集队列' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '↻ 刷新当前网站' }));
    await waitFor(() => expect(api.extractCurrentPublishingTab).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByLabelText('页面正文')).toHaveValue(
      currentTabWorkbench.active?.editedArticleText,
    ));
    expect(screen.getByText('页面内容已识别')).toBeInTheDocument();
    expect(screen.getByText('CAPTCHA / Turnstile')).toBeInTheDocument();
    expect(screen.getByText('当前页面显示 0 条评论')).toBeInTheDocument();
    expect(screen.getByLabelText('中文译文')).toHaveAttribute('readonly');
    expect(screen.getByText('表单 1 个 · 链接写入 Website 字段')).toBeInTheDocument();
    expect(screen.getByText('自动填充可用')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: '评论生成操作' }))
      .toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重新生成评论' }))
      .toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /提交评论|自动提交|Post Comment/ }))
      .not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '一键填入' }))
      .not.toBeInTheDocument();

    const editor = screen.getByLabelText('原语言评论');
    fireEvent.change(editor, {
      target: {
        value: 'The explanation about preserving future move options was the most useful part.',
      },
    });
    fireEvent.click(screen.getByRole('button', { name: '自动填充' }));

    await waitFor(() => expect(api.fillPublishingSession).toHaveBeenCalledWith({
      sessionId: 'session-1',
      reviewedComment:
        'The explanation about preserving future move options was the most useful part.',
    }));
    expect(screen.getByText('生成时译文，原评论已编辑')).toBeInTheDocument();
  });

  it('keeps generation available while explaining that a missing form cannot be autofilled', async () => {
    const noFormWorkbench: PublishingWorkbenchSnapshot = {
      ...currentTabWorkbench,
      active: {
        ...currentTabWorkbench.active!,
        analysis: {
          ...currentTabWorkbench.active!.analysis,
          publishable: false,
          skipReason: 'no_comment_form',
          formCount: 0,
          linkPlacement: '',
          form: null,
          pageIdentity: {
            ...currentTabWorkbench.active!.analysis.pageIdentity,
            formFingerprint: '',
          },
        },
      },
    };
    const api = fakeApi();
    api.getPublishingWorkbench = vi.fn().mockResolvedValue(noFormWorkbench);
    render(
      <PublishingPage
        api={api}
        snapshot={overview}
        onChanged={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(await screen.findByText('页面内容已识别')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('页面正文')).toHaveValue(
      noFormWorkbench.active?.editedArticleText,
    ));
    expect(screen.getByRole('button', { name: '重新生成评论' })).toBeEnabled();
    expect(screen.getByText('自动填充暂不可用')).toBeInTheDocument();
    expect(screen.getByText(
      '未检测到评论表单；评论仍可生成并人工使用。',
    )).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '自动填充' })).toBeDisabled();
    expect(document.body.textContent).not.toContain('candidate_not_publishable');
  });

  it('shows the latest form capability after fill re-detection fails', async () => {
    const noFormWorkbench: PublishingWorkbenchSnapshot = {
      ...currentTabWorkbench,
      active: {
        ...currentTabWorkbench.active!,
        analysis: {
          ...currentTabWorkbench.active!.analysis,
          publishable: false,
          skipReason: 'no_comment_form',
          formCount: 0,
          linkPlacement: '',
          form: null,
          pageIdentity: {
            ...currentTabWorkbench.active!.analysis.pageIdentity,
            formFingerprint: '',
          },
        },
      },
    };
    const api = fakeApi();
    api.getPublishingWorkbench = vi.fn()
      .mockResolvedValueOnce(currentTabWorkbench)
      .mockResolvedValue(noFormWorkbench);
    api.fillPublishingSession = vi.fn()
      .mockRejectedValue(new Error('form_changed'));
    render(
      <PublishingPage
        api={api}
        snapshot={overview}
        onChanged={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const fill = await screen.findByRole('button', { name: '自动填充' });
    await waitFor(() => expect(fill).toBeEnabled());
    fireEvent.click(fill);

    expect(await screen.findByText('自动填充暂不可用'))
      .toBeInTheDocument();
    expect(screen.getByText(
      '未检测到评论表单；评论仍可生成并人工使用。',
    )).toBeInTheDocument();
    expect(api.getPublishingWorkbench).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '评论表单当前不可用；已保留评论供人工使用。',
    );
  });

  it('clears the previous website immediately while a manual refresh is pending', async () => {
    let finishRefresh:
      ((value: PublishingWorkbenchSnapshot) => void) | undefined;
    const pendingRefresh = new Promise<PublishingWorkbenchSnapshot>(
      (resolve) => {
        finishRefresh = resolve;
      },
    );
    const api = fakeApi();
    api.getPublishingWorkbench = vi.fn().mockResolvedValue(currentTabWorkbench);
    api.extractCurrentPublishingTab = vi.fn().mockReturnValue(pendingRefresh);
    render(
      <PublishingPage
        api={api}
        snapshot={overview}
        onChanged={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    expect(await screen.findByText('Planning Better Puzzle Moves'))
      .toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '↻ 刷新当前网站' }));

    expect(screen.queryByText('Planning Better Puzzle Moves'))
      .not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '正在刷新…' })).toBeDisabled();
    finishRefresh?.(currentTabWorkbench);
    await waitFor(() => expect(
      screen.getByRole('button', { name: '↻ 刷新当前网站' }),
    ).toBeEnabled());
  });

  it('shows AI generation failures beside the publishing actions', async () => {
    const api = fakeApi();
    api.getPublishingWorkbench = vi.fn().mockResolvedValue(currentTabWorkbench);
    api.generatePublishingComment = vi.fn().mockRejectedValue(
      new Error('EvoLink API Key 无效或已过期'),
    );
    render(
      <PublishingPage
        api={api}
        snapshot={overview}
        onChanged={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const actions = await screen.findByRole('group', { name: '评论生成操作' });
    const generate = screen.getByRole('button', { name: '重新生成评论' });
    await waitFor(() => expect(generate).toBeEnabled());
    fireEvent.click(generate);

    await waitFor(() => {
      expect(api.generatePublishingComment).toHaveBeenCalledWith('session-1');
    });
    const error = await screen.findByRole('alert', undefined, {
      timeout: 3_000,
    });
    expect(actions).toContainElement(error);
    expect(error).toHaveTextContent('EvoLink API Key 无效或已过期');
  });

  it('keeps AI configuration in Settings rather than the project form', async () => {
    const api = await renderApp();
    fireEvent.click(screen.getByRole('button', { name: '设置' }));

    fireEvent.change(await screen.findByLabelText('AI API Key'), {
      target: { value: 'controlled-local-test-key' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));

    await waitFor(() => expect(api.saveSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        aiProvider: 'evolink-deepseek-v4',
        aiModel: 'deepseek-v4-flash',
        aiApiKey: 'controlled-local-test-key',
      }),
    ));
  });
});

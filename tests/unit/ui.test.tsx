import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../../src/ui/App';
import type { UiApi, UiSnapshot } from '../../src/ui/api';

const snapshot: UiSnapshot = {
  running: true,
  activeProjectId: 'project-1',
  metrics: { pending: 1284, skipped: 367, published: 92 },
  currentTask: {
    id: 'queue-1',
    phase: '分析评论表单',
    url: 'https://blog.example/article/',
  },
  audits: [{
    id: 'queue-2',
    domain: 'notes.example',
    language: 'en',
    adapter: 'WordPress',
    title: 'Planning Better Puzzle Moves',
    comment: 'Looking two moves ahead keeps useful tiles available.',
    checks: ['语言一致', '无重复', '相关性高'],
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
    perDomainDelayMs: 60_000,
    globalDelayMs: 10_000,
  }],
  settings: {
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

function fakeApi(): UiApi {
  return {
    getSnapshot: vi.fn().mockResolvedValue(snapshot),
    pause: vi.fn().mockResolvedValue(undefined),
    resume: vi.fn().mockResolvedValue(undefined),
    openTask: vi.fn().mockResolvedValue(undefined),
    fillAudit: vi.fn().mockResolvedValue(undefined),
    regenerateAudit: vi.fn().mockResolvedValue(undefined),
    skipAudit: vi.fn().mockResolvedValue(undefined),
    saveProject: vi.fn().mockResolvedValue(undefined),
    selectProject: vi.fn().mockResolvedValue(undefined),
    saveSettings: vi.fn().mockResolvedValue(undefined),
    connectGoogle: vi.fn().mockResolvedValue(undefined),
    exportDiagnostics: vi.fn().mockResolvedValue(undefined),
  };
}

describe('Side Panel workflow', () => {
  it('shows queue metrics and pauses a running workflow', async () => {
    const api = fakeApi();
    render(<App api={api} />);

    expect(await screen.findByText('1,284')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '暂停' }));

    await waitFor(() => expect(api.pause).toHaveBeenCalledOnce());
  });

  it('edits an audit comment and fills the page without a submit action', async () => {
    const api = fakeApi();
    render(<App api={api} />);
    await screen.findByText('1,284');
    fireEvent.click(screen.getByRole('button', { name: /^审核/ }));

    const textbox = screen.getByRole('textbox', { name: '评论内容' });
    fireEvent.change(textbox, { target: { value: 'Edited relevant comment.' } });
    fireEvent.click(screen.getByRole('button', { name: '填入页面' }));

    await waitFor(() => expect(api.fillAudit).toHaveBeenCalledWith(
      'queue-2',
      'Edited relevant comment.',
    ));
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
    api.getSnapshot = vi.fn().mockResolvedValue({
      ...snapshot,
      activeProjectId: '',
      projects: [],
    });
    render(<App api={api} />);
    await screen.findByText('1,284');
    fireEvent.click(screen.getByRole('button', { name: '项目' }));

    expect(screen.getByLabelText('项目名称')).toBeVisible();
    expect(screen.getByLabelText('AI 模型')).toBeVisible();
    expect(screen.getByLabelText('外链数据源')).toBeVisible();
  });
});

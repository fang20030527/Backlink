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
    aiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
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
});

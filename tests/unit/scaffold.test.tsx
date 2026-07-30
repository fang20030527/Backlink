import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';
import type { UiApi, UiSnapshot } from '../../src/ui/api';

const emptySnapshot: UiSnapshot = {
  running: false,
  activeProjectId: '',
  storageModeSupported: true,
  metrics: { pending: 0, skipped: 0, published: 0 },
  currentTask: null,
  localData: {
    queue: 0,
    published: 0,
    domains: 0,
    collectionTasks: 0,
    library: 0,
  },
  collection: { running: false, tasks: [], selectedTab: null },
  library: { records: [], defaultState: 'eligible' },
  publishing: {
    running: false,
    rows: [],
    currentTask: null,
    metrics: { pending: 0, skipped: 0, published: 0, linkRemoved: 0 },
  },
  audits: [],
  projects: [],
  settings: {
    storageMode: 'local',
    googleConnected: false,
    spreadsheetId: '',
    aiProvider: 'gemini',
    aiModel: 'gemini-test',
    aiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    aiApiKey: '',
    hasAiApiKey: false,
    maxRows: 1_000,
    maxPages: 20,
  },
};

describe('Side Panel shell', () => {
  it('shows the four primary destinations after loading extension state', async () => {
    const api = {
      getSnapshot: async () => emptySnapshot,
    } as UiApi;
    render(<App api={api} />);

    for (const label of ['运行', '审核', '项目', '设置']) {
      expect(await screen.findByRole('button', { name: label })).toBeInTheDocument();
    }
  });
});

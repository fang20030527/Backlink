import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EXTENSION_BUILD_ID } from '../../src/core/build';
import { App } from '../../src/ui/App';
import type { UiApi, UiSnapshot } from '../../src/ui/api';

const emptySnapshot: UiSnapshot = {
  buildId: EXTENSION_BUILD_ID,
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
  collection: {
    running: false,
    tasks: [],
    selectedTab: null,
    locatorHealth: null,
  },
  library: { records: [], defaultState: 'eligible' },
  publishing: {
    running: false,
    rows: [],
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
  it('shows the five independent primary destinations after loading', async () => {
    const api = {
      getSnapshot: async () => emptySnapshot,
    } as UiApi;
    render(<App api={api} />);

    for (const label of ['采集', '外链库', '发布', '项目', '设置']) {
      expect(await screen.findByRole('button', { name: label })).toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: '运行' }))
      .not.toBeInTheDocument();
  });
});

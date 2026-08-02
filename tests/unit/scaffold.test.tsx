import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EXTENSION_BUILD_ID } from '../../src/core/build';
import { App } from '../../src/ui/App';
import type { UiApi, UiOverviewSnapshot } from '../../src/ui/api';

const emptySnapshot: UiOverviewSnapshot = {
  buildId: EXTENSION_BUILD_ID,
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
      getOverview: async () => emptySnapshot,
    } as unknown as UiApi;
    render(<App api={api} />);

    for (const label of ['采集', '外链库', '发布', '项目', '设置']) {
      expect(await screen.findByRole('button', { name: label })).toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: '运行' }))
      .not.toBeInTheDocument();
  });
});

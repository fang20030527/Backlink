import { useState } from 'react';
import {
  EVOLINK_DEEPSEEK_V4_PRESET,
  getAiProviderPreset,
} from '../../ai/providers';
import type { UiApi, UiSnapshot } from '../api';

export function SettingsPage({
  api,
  snapshot,
}: { api: UiApi; snapshot: UiSnapshot }) {
  const [settings, setSettings] = useState(snapshot.settings);
  const updateProvider = (
    provider: UiSnapshot['settings']['aiProvider'],
  ) => {
    const preset = getAiProviderPreset(provider);
    setSettings((current) => ({
      ...current,
      aiProvider: provider,
      ...(preset
        ? { aiModel: preset.model, aiBaseUrl: preset.baseUrl }
        : {}),
    }));
  };
  return (
    <section className="page" aria-labelledby="settings-title">
      <header className="page-heading">
        <div><span className="eyebrow">Connections</span><h1 id="settings-title">系统设置</h1></div>
      </header>
      <div className="connection-card">
        <span>Google Sheets</span>
        <strong>{settings.googleConnected ? '已连接' : '未连接'}</strong>
        <button className="text-button" onClick={() => void api.connectGoogle()}>
          {settings.googleConnected ? '重新授权' : '连接 Google'}
        </button>
      </div>
      <form className="stack-form" onSubmit={(event) => {
        event.preventDefault();
        void api.saveSettings(settings);
      }}>
        <label>Spreadsheet ID<input value={settings.spreadsheetId} onChange={(e) => setSettings({ ...settings, spreadsheetId: e.target.value })} /></label>
        <label>AI 提供方
          <select
            value={settings.aiProvider}
            onChange={(event) => updateProvider(
              event.target.value as UiSnapshot['settings']['aiProvider'],
            )}
          >
            <option value="gemini">Gemini</option>
            <option value="openai-compatible">OpenAI 兼容</option>
            <option value={EVOLINK_DEEPSEEK_V4_PRESET.provider}>
              {EVOLINK_DEEPSEEK_V4_PRESET.label}
            </option>
          </select>
        </label>
        <label>AI 模型<input value={settings.aiModel} onChange={(e) => setSettings({ ...settings, aiModel: e.target.value })} /></label>
        <label>AI Base URL<input type="url" value={settings.aiBaseUrl} onChange={(e) => setSettings({ ...settings, aiBaseUrl: e.target.value })} /></label>
        <label>AI API Key
          <input
            type="password"
            autoComplete="off"
            value={settings.aiApiKey}
            placeholder={settings.hasAiApiKey ? '已保存；留空则不修改' : '仅保存在本机'}
            onChange={(e) => setSettings({ ...settings, aiApiKey: e.target.value })}
          />
        </label>
        <div className="field-pair">
          <label>最多行数<input type="number" min="1" value={settings.maxRows} onChange={(e) => setSettings({ ...settings, maxRows: Number(e.target.value) })} /></label>
          <label>最多页数<input type="number" min="1" value={settings.maxPages} onChange={(e) => setSettings({ ...settings, maxPages: Number(e.target.value) })} /></label>
        </div>
        <button className="button button--primary" type="submit">保存设置</button>
        <button className="button button--ghost" type="button" onClick={() => void api.exportDiagnostics()}>导出脱敏诊断</button>
      </form>
    </section>
  );
}

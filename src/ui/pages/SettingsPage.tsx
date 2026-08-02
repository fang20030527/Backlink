import { useState } from 'react';
import {
  EVOLINK_DEEPSEEK_V4_PRESET,
  getAiProviderPreset,
} from '../../ai/providers';
import type { UiApi, UiOverviewSnapshot } from '../api';
import { useAsyncAction } from '../hooks/useAsyncAction';

export function SettingsPage({
  api,
  snapshot,
  onChanged,
}: {
  api: UiApi;
  snapshot: UiOverviewSnapshot;
  onChanged(): Promise<void>;
}) {
  const [settings, setSettings] = useState(snapshot.settings);
  const saveAction = useAsyncAction('设置已保存');
  const googleAction = useAsyncAction('Google 已连接');
  const excelAction = useAsyncAction('Excel 已导出');
  const saveSettings = async () => {
    const saved = await saveAction.run(() => api.saveSettings(settings));
    if (!saved) return;
    setSettings((current) => ({
      ...current,
      aiApiKey: '',
      hasAiApiKey: current.hasAiApiKey || Boolean(current.aiApiKey.trim()),
    }));
    await onChanged();
  };
  const updateStorageMode = (
    storageMode: UiOverviewSnapshot['settings']['storageMode'],
  ) => {
    saveAction.reset();
    googleAction.reset();
    excelAction.reset();
    setSettings((current) => ({ ...current, storageMode }));
  };
  const updateProvider = (
    provider: UiOverviewSnapshot['settings']['aiProvider'],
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
  const connectGoogle = async () => {
    const connected = await googleAction.run(() => api.connectGoogle());
    if (!connected) return;
    setSettings((current) => ({ ...current, googleConnected: true }));
    await onChanged();
  };
  const exportExcel = async () => {
    await excelAction.run(() => api.exportLocalExcel());
  };
  return (
    <section className="page" aria-labelledby="settings-title">
      <header className="page-heading">
        <div><span className="eyebrow">Connections</span><h1 id="settings-title">系统设置</h1></div>
      </header>
      <form className="stack-form" onSubmit={(event) => {
        event.preventDefault();
        void saveSettings();
      }}>
        <label>数据存储
          <select
            value={settings.storageMode}
            disabled={!snapshot.storageModeSupported}
            onChange={(event) => updateStorageMode(
              event.target.value as UiOverviewSnapshot['settings']['storageMode'],
            )}
          >
            <option value="local">本地 Excel</option>
            <option value="google">Google Sheets</option>
          </select>
        </label>
        {!snapshot.storageModeSupported && (
          <div className="action-feedback action-feedback--error" role="alert">
            <p>当前扩展后台版本不支持本地存储。</p>
            <button
              type="button"
              className="text-button"
              onClick={() => api.reloadExtension()}
            >
              重新加载插件
            </button>
          </div>
        )}
        {settings.storageMode === 'google' ? (
          <>
            <div className="connection-card">
              <span>Google Sheets</span>
              <strong>
                {settings.googleConnected ? '已连接' : '未连接'}
              </strong>
              <button
                type="button"
                className="text-button"
                disabled={googleAction.status === 'pending'}
                onClick={() => void connectGoogle()}
              >
                {googleAction.status === 'pending'
                  ? '连接中…'
                  : settings.googleConnected
                    ? '重新授权'
                    : '连接 Google'}
              </button>
              {googleAction.message && (
                <p
                  className={`action-feedback action-feedback--${googleAction.status}`}
                  role={googleAction.status === 'error' ? 'alert' : 'status'}
                >
                  {googleAction.message}
                </p>
              )}
            </div>
            <label>Spreadsheet ID
              <input
                value={settings.spreadsheetId}
                onChange={(event) => setSettings({
                  ...settings,
                  spreadsheetId: event.target.value,
                })}
              />
            </label>
          </>
        ) : (
          <div className="connection-card local-storage-card">
            <strong>本地模式不会连接 Google API</strong>
            <div className="storage-summary">
              <span>外链任务 {snapshot.localData.queue} 条</span>
              <span>发布记录 {snapshot.localData.published} 条</span>
              <span>发现域名 {snapshot.localData.domains} 条</span>
              <span>采集任务 {snapshot.localData.collectionTasks} 条</span>
              <span>外链库 {snapshot.localData.library} 条</span>
            </div>
            <p className="backup-warning">
              卸载扩展或清除浏览器数据可能删除本地记录，请定期导出备份。
              当前版本暂不支持从 Excel 导入恢复。
            </p>
            <button
              className="button button--ghost"
              type="button"
              disabled={excelAction.status === 'pending'}
              onClick={() => void exportExcel()}
            >
              {excelAction.status === 'pending' ? '导出中…' : '导出 Excel'}
            </button>
            {excelAction.message && (
              <p
                className={`action-feedback action-feedback--${excelAction.status}`}
                role={excelAction.status === 'error' ? 'alert' : 'status'}
              >
                {excelAction.message}
              </p>
            )}
          </div>
        )}
        <div className="connection-card mirror-settings-card">
          <span>Semrush 镜像定位</span>
          <strong>
            {snapshot.collection.locatorHealth
              ? snapshot.collection.locatorHealth.origin
              : '尚未选择镜像站'}
          </strong>
          {snapshot.collection.locatorHealth && (
            <>
              <div className="locator-health">
                <span>
                  搜索框 {snapshot.collection.locatorHealth.search ? '✓' : '—'}
                </span>
                <span>
                  查询按钮 {snapshot.collection.locatorHealth.submit ? '✓' : '—'}
                </span>
                <span>
                  下一页 {snapshot.collection.locatorHealth.next ? '✓' : '—'}
                </span>
              </div>
              <button
                type="button"
                className="button button--ghost"
                onClick={() => void api.resetMirrorProfile(
                  snapshot.collection.locatorHealth!.origin,
                ).then(onChanged)}
              >
                重置当前镜像定位
              </button>
            </>
          )}
        </div>
        <label>AI 提供方
          <select
            value={settings.aiProvider}
            onChange={(event) => updateProvider(
              event.target.value as UiOverviewSnapshot['settings']['aiProvider'],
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
        <button
          className="button button--primary"
          type="submit"
          disabled={saveAction.status === 'pending'}
        >
          {saveAction.status === 'pending' ? '保存中…' : '保存设置'}
        </button>
        {saveAction.message && (
          <p
            className={`action-feedback action-feedback--${saveAction.status}`}
            role={saveAction.status === 'error' ? 'alert' : 'status'}
          >
            {saveAction.message}
          </p>
        )}
        <button className="button button--ghost" type="button" onClick={() => void api.exportDiagnostics()}>导出脱敏诊断</button>
      </form>
    </section>
  );
}

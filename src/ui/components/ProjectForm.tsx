import { useEffect, useState } from 'react';
import {
  EVOLINK_DEEPSEEK_V4_PRESET,
  getAiProviderPreset,
} from '../../ai/providers';
import type { ProjectConfig } from '../../core/models';

export function ProjectForm({
  project,
  onSave,
}: {
  project: ProjectConfig;
  onSave(project: ProjectConfig): Promise<void>;
}) {
  const [draft, setDraft] = useState(project);
  useEffect(() => setDraft(project), [project]);
  const update = <K extends keyof ProjectConfig>(key: K, value: ProjectConfig[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };
  const updateProvider = (provider: ProjectConfig['aiProvider']) => {
    const preset = getAiProviderPreset(provider);
    setDraft((current) => ({
      ...current,
      aiProvider: provider,
      ...(preset
        ? { model: preset.model, apiBaseUrl: preset.baseUrl }
        : {}),
    }));
  };

  return (
    <form className="stack-form" onSubmit={(event) => {
      event.preventDefault();
      void onSave({ ...draft, discoveryProvider: 'semrush' });
    }}>
      <label>项目名称<input value={draft.name} onChange={(e) => update('name', e.target.value)} /></label>
      <label>推广网站<input type="url" value={draft.siteUrl} onChange={(e) => update('siteUrl', e.target.value)} /></label>
      <label>网站简介<textarea value={draft.siteDescription} onChange={(e) => update('siteDescription', e.target.value)} /></label>
      <label>相关主题
        <input
          value={draft.keywords.join(', ')}
          onChange={(e) => update('keywords', e.target.value.split(/[,，]/).map((value) => value.trim()).filter(Boolean))}
          placeholder="游戏, 策略, 工具"
        />
      </label>
      <div className="field-pair">
        <label>昵称<input value={draft.authorName} onChange={(e) => update('authorName', e.target.value)} /></label>
        <label>邮箱<input type="email" value={draft.authorEmail} onChange={(e) => update('authorEmail', e.target.value)} /></label>
      </div>
      <label>语言<input value={draft.language} onChange={(e) => update('language', e.target.value)} /></label>
      <label>评论风格<textarea value={draft.commentStyle} onChange={(e) => update('commentStyle', e.target.value)} /></label>
      <div className="field-pair">
        <label>AI 提供方
          <select
            value={draft.aiProvider}
            onChange={(event) => updateProvider(
              event.target.value as ProjectConfig['aiProvider'],
            )}
          >
            <option value="gemini">Gemini</option>
            <option value="openai-compatible">OpenAI 兼容</option>
            <option value={EVOLINK_DEEPSEEK_V4_PRESET.provider}>
              {EVOLINK_DEEPSEEK_V4_PRESET.label}
            </option>
          </select>
        </label>
        <label>AI 模型<input value={draft.model} onChange={(e) => update('model', e.target.value)} /></label>
      </div>
      <label>AI Base URL<input type="url" value={draft.apiBaseUrl} onChange={(e) => update('apiBaseUrl', e.target.value)} /></label>
      <label>外链数据源
        <select value="semrush" disabled>
          <option value="semrush">Semrush（首版固定）</option>
        </select>
      </label>
      <div className="field-pair">
        <label>默认采集行数
          <input
            type="number"
            min="1"
            value={draft.collectionMaxRows}
            onChange={(e) => update('collectionMaxRows', Number(e.target.value))}
          />
        </label>
        <label>默认采集页数
          <input
            type="number"
            min="1"
            value={draft.collectionMaxPages}
            onChange={(e) => update('collectionMaxPages', Number(e.target.value))}
          />
        </label>
      </div>
      <label className="checkbox-line">
        <input
          type="checkbox"
          checked={draft.allowBodyLinkFallback}
          onChange={(e) => update('allowBodyLinkFallback', e.target.checked)}
        />
        无网站字段时，允许在评论正文中加入一个链接
      </label>
      <label>额外垃圾域名关键词
        <textarea
          value={draft.extraSpamDomainTokens.join('\n')}
          onChange={(e) => update(
            'extraSpamDomainTokens',
            e.target.value.split(/\s+/).filter(Boolean),
          )}
          placeholder="每行一个关键词"
        />
      </label>
      <label>发布模式
        <select value={draft.publishMode} onChange={(e) => update('publishMode', e.target.value as ProjectConfig['publishMode'])}>
          <option value="manual">半自动审核</option>
          <option value="automatic">白名单自动发布</option>
        </select>
      </label>
      <label>自动发布白名单
        <textarea
          value={draft.allowlistedDomains.join('\n')}
          onChange={(e) => update('allowlistedDomains', e.target.value.split(/\s+/).filter(Boolean))}
          placeholder="每行一个域名"
        />
      </label>
      <div className="field-pair">
        <label>全局间隔（秒）
          <input type="number" min="0" value={draft.globalDelayMs / 1_000} onChange={(e) => update('globalDelayMs', Number(e.target.value) * 1_000)} />
        </label>
        <label>同域间隔（秒）
          <input type="number" min="0" value={draft.perDomainDelayMs / 1_000} onChange={(e) => update('perDomainDelayMs', Number(e.target.value) * 1_000)} />
        </label>
      </div>
      <button className="button button--primary" type="submit">保存项目</button>
    </form>
  );
}

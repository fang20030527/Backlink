import { useState } from 'react';
import type { ProjectConfig } from '../../core/models';

export function ProjectForm({
  project,
  onSave,
}: {
  project: ProjectConfig;
  onSave(project: ProjectConfig): Promise<void>;
}) {
  const [draft, setDraft] = useState(project);
  const update = <K extends keyof ProjectConfig>(key: K, value: ProjectConfig[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };

  return (
    <form className="stack-form" onSubmit={(event) => {
      event.preventDefault();
      void onSave(draft);
    }}>
      <label>项目名称<input value={draft.name} onChange={(e) => update('name', e.target.value)} /></label>
      <label>推广网站<input type="url" value={draft.siteUrl} onChange={(e) => update('siteUrl', e.target.value)} /></label>
      <div className="field-pair">
        <label>昵称<input value={draft.authorName} onChange={(e) => update('authorName', e.target.value)} /></label>
        <label>邮箱<input type="email" value={draft.authorEmail} onChange={(e) => update('authorEmail', e.target.value)} /></label>
      </div>
      <label>语言<input value={draft.language} onChange={(e) => update('language', e.target.value)} /></label>
      <label>评论风格<textarea value={draft.commentStyle} onChange={(e) => update('commentStyle', e.target.value)} /></label>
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
      <button className="button button--primary" type="submit">保存项目</button>
    </form>
  );
}

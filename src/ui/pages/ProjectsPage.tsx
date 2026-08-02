import { useMemo, useState } from 'react';
import { EVOLINK_DEEPSEEK_V4_PRESET } from '../../ai/providers';
import type { ProjectConfig } from '../../core/models';
import type { UiApi, UiOverviewSnapshot } from '../api';
import { ProjectForm } from '../components/ProjectForm';

function newProject(): ProjectConfig {
  return {
    id: crypto.randomUUID(),
    name: '',
    siteUrl: '',
    siteDescription: '',
    keywords: [],
    language: 'en',
    authorName: '',
    authorEmail: '',
    commentStyle: '具体、自然、简洁，不做硬广告',
    aiProvider: EVOLINK_DEEPSEEK_V4_PRESET.provider,
    model: EVOLINK_DEEPSEEK_V4_PRESET.model,
    apiBaseUrl: EVOLINK_DEEPSEEK_V4_PRESET.baseUrl,
    publishMode: 'manual',
    allowlistedDomains: [],
    discoveryProvider: 'semrush',
    perDomainDelayMs: 60_000,
    globalDelayMs: 10_000,
    collectionMaxRows: 1_000,
    collectionMaxPages: 20,
    allowBodyLinkFallback: true,
    extraSpamDomainTokens: [],
  };
}

export function ProjectsPage({
  api,
  snapshot,
  onChanged,
}: {
  api: UiApi;
  snapshot: UiOverviewSnapshot;
  onChanged(): Promise<void>;
}) {
  const draft = useMemo(newProject, []);
  const [creating, setCreating] = useState(snapshot.projects.length === 0);
  const selected = snapshot.projects.find(({ id }) => id === snapshot.activeProjectId)
    ?? snapshot.projects[0];
  const project = creating ? draft : (selected ?? draft);
  return (
    <section className="page" aria-labelledby="projects-title">
      <header className="page-heading">
        <div>
          <span className="eyebrow">Identity & policy</span>
          <h1 id="projects-title">
            {snapshot.projects.length > 0 ? '推广项目' : '创建首个项目'}
          </h1>
        </div>
        {snapshot.projects.length > 0 && (
          <button
            className="text-button project-new"
            type="button"
            onClick={() => setCreating((value) => !value)}
          >
            {creating ? '取消新增' : '新增项目'}
          </button>
        )}
      </header>
      {!creating && snapshot.projects.length > 1 && (
        <label className="project-picker">当前项目
          <select
            value={selected?.id}
            onChange={(event) => void api.selectProject(event.target.value)
              .then(onChanged)}
          >
            {snapshot.projects.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </label>
      )}
      <ProjectForm
        project={project}
        onSave={async (value) => {
          await api.saveProject(value);
          setCreating(false);
          await onChanged();
        }}
      />
    </section>
  );
}

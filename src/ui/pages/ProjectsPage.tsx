import { useState } from 'react';
import type { ProjectProfileInput } from '../../projects/profile';
import type { UiApi, UiOverviewSnapshot } from '../api';
import { ProjectForm } from '../components/ProjectForm';
import { useAsyncAction } from '../hooks/useAsyncAction';

function newProject(): ProjectProfileInput {
  return {
    id: crypto.randomUUID(),
    title: '',
    url: '',
    description: '',
    anchorText: '',
    email: '',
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
  const [creating, setCreating] = useState(snapshot.projects.length === 0);
  const [draft, setDraft] = useState<ProjectProfileInput>(() => newProject());
  const saveAction = useAsyncAction(
    creating ? '项目已创建并设为当前项目。' : '项目已保存。',
  );
  const selected = snapshot.projects.find(({ id }) => (
    id === snapshot.activeProjectId
  )) ?? snapshot.projects[0];
  const project = creating ? draft : (selected ?? draft);
  return (
    <section className="page" aria-labelledby="projects-title">
      <header className="page-heading">
        <div>
          <span className="eyebrow">Identity</span>
          <h1 id="projects-title">
            {snapshot.projects.length > 0 ? '推广项目' : '创建首个项目'}
          </h1>
        </div>
        {snapshot.projects.length > 0 && (
          <button
            className="text-button project-new"
            type="button"
            disabled={saveAction.status === 'pending'}
            onClick={() => {
              saveAction.reset();
              if (creating) {
                setCreating(false);
                return;
              }
              setDraft(newProject());
              setCreating(true);
            }}
          >
            {creating ? '取消新增' : '新增项目'}
          </button>
        )}
      </header>
      {!creating && snapshot.projects.length > 1 && (
        <label className="project-picker">当前项目
          <select
            value={selected?.id}
            disabled={saveAction.status === 'pending'}
            onChange={(event) => void api.selectProject(event.target.value)
              .then(onChanged)}
          >
            {snapshot.projects.map((item) => (
              <option key={item.id} value={item.id}>{item.title}</option>
            ))}
          </select>
        </label>
      )}
      {!creating && selected && (!selected.valid || selected.needsAnchor) && (
        <p className="action-feedback action-feedback--error" role="alert">
          {selected.needsAnchor
            ? '该旧项目缺少独立锚文本，请补齐五项后保存。'
            : `该旧项目记录需要修复：${selected.error}`}
        </p>
      )}
      <ProjectForm
        project={project}
        saving={saveAction.status === 'pending'}
        onSave={async (value) => {
          const saved = await saveAction.run(() => api.saveProject(value));
          if (!saved) return;
          setCreating(false);
          setDraft(newProject());
          await onChanged();
        }}
      />
      {saveAction.message && (
        <p
          className={`action-feedback action-feedback--${saveAction.status}`}
          role={saveAction.status === 'error' ? 'alert' : 'status'}
        >
          {saveAction.status === 'error'
            ? `保存失败：${saveAction.message}`
            : saveAction.message}
        </p>
      )}
    </section>
  );
}

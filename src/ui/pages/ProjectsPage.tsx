import { useEffect, useState } from 'react';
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
  const [managing, setManaging] = useState(false);
  const [draft, setDraft] = useState<ProjectProfileInput>(() => newProject());
  const saveAction = useAsyncAction(
    creating ? '项目已创建并设为当前项目。' : '项目已保存。',
  );
  const selectAction = useAsyncAction('');
  const deleteAction = useAsyncAction('项目已删除。');
  const selected = snapshot.projects.find(({ id }) => (
    id === snapshot.activeProjectId
  )) ?? snapshot.projects[0];
  const project = creating ? draft : (selected ?? draft);
  const managerBusy = selectAction.status === 'pending'
    || deleteAction.status === 'pending';
  const busy = saveAction.status === 'pending' || managerBusy;

  useEffect(() => {
    if (snapshot.projects.length === 0 && !creating) {
      setCreating(true);
      setManaging(false);
    }
  }, [creating, snapshot.projects.length]);

  const selectForEditing = async (id: string): Promise<void> => {
    const selectedProject = await selectAction.run(async () => {
      await api.selectProject(id);
      await onChanged();
    });
    if (selectedProject) setManaging(false);
  };

  const deleteProject = async (id: string, title: string): Promise<void> => {
    const confirmed = window.confirm(
      `删除项目“${title}”？\n\n项目资料会被删除；采集、队列和审核记录不会删除，`
      + '相关待处理记录可能需要重新选择项目并生成。',
    );
    if (!confirmed) return;
    await deleteAction.run(async () => {
      await api.deleteProject(id);
      await onChanged();
    });
  };

  return (
    <section className="page" aria-labelledby="projects-title">
      <header className="page-heading">
        <div>
          <span className="eyebrow">Identity</span>
          <h1 id="projects-title">
            {snapshot.projects.length > 0 ? '推广项目' : '创建首个项目'}
          </h1>
        </div>
        {(snapshot.projects.length > 0 || managing) && (
          <div className="project-actions">
            {!creating && (
              <button
                className="text-button project-manage"
                type="button"
                disabled={busy}
                onClick={() => {
                  if (managing) {
                    selectAction.reset();
                    deleteAction.reset();
                    setManaging(false);
                    return;
                  }
                  saveAction.reset();
                  setManaging(true);
                }}
              >
                {managing ? '完成' : '管理项目'}
              </button>
            )}
            {(!managing || snapshot.projects.length === 0) && (
              <button
                className="text-button project-new"
                type="button"
                disabled={busy}
                onClick={() => {
                  saveAction.reset();
                  if (creating) {
                    setCreating(false);
                    return;
                  }
                  setManaging(false);
                  setDraft(newProject());
                  setCreating(true);
                }}
              >
                {creating
                  ? '取消新增'
                  : snapshot.projects.length === 0
                    ? '创建项目'
                    : '新增项目'}
              </button>
            )}
          </div>
        )}
      </header>
      {managing && (
        <section className="project-manager" aria-labelledby="project-manager-title">
          <div className="project-manager__head">
            <div>
              <span className="eyebrow">Project library</span>
              <h2 id="project-manager-title">项目管理</h2>
            </div>
            <span className="counter">{snapshot.projects.length}</span>
          </div>
          <p className="section-note">
            选择项目后进入编辑；删除会先要求确认。
          </p>
          <div className="project-manager__list">
            {snapshot.projects.length === 0 && (
              <p className="empty-copy">尚无项目，请创建一个新项目。</p>
            )}
            {snapshot.projects.map((item) => {
              const title = item.title || '未命名项目';
              const active = item.id === snapshot.activeProjectId;
              return (
                <article className="project-manager__item" key={item.id}>
                  <div>
                    <strong>{title}</strong>
                    <small>{item.url || '未填写 URL'}</small>
                  </div>
                  <span className={active ? 'project-manager__active' : ''}>
                    {active ? '当前项目' : '项目'}
                  </span>
                  <div className="project-manager__actions">
                    <button
                      className="button button--ghost"
                      type="button"
                      aria-label={`编辑 ${title}`}
                      disabled={managerBusy}
                      onClick={() => void selectForEditing(item.id)}
                    >
                      编辑
                    </button>
                    <button
                      className="button project-manager__delete"
                      type="button"
                      aria-label={`删除 ${title}`}
                      disabled={managerBusy}
                      onClick={() => void deleteProject(item.id, title)}
                    >
                      删除
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
          {selectAction.status === 'error' && (
            <p className="action-feedback action-feedback--error" role="alert">
              切换项目失败：{selectAction.message}
            </p>
          )}
          {deleteAction.message && (
            <p
              className={`action-feedback action-feedback--${deleteAction.status}`}
              role={deleteAction.status === 'error' ? 'alert' : 'status'}
            >
              {deleteAction.status === 'error'
                ? `删除失败：${deleteAction.message}`
                : deleteAction.message}
            </p>
          )}
        </section>
      )}
      {!creating && snapshot.projects.length > 1 && (
        <label className="project-picker">当前项目
          <select
            value={selected?.id}
            disabled={busy}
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
        disabled={managerBusy}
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

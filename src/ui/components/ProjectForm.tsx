import { useEffect, useState } from 'react';
import type { ProjectProfileInput } from '../../projects/profile';

export function ProjectForm({
  project,
  onSave,
  saving = false,
}: {
  project: ProjectProfileInput;
  onSave(project: ProjectProfileInput): Promise<void>;
  saving?: boolean;
}) {
  const [draft, setDraft] = useState(project);
  useEffect(() => setDraft(project), [project]);
  const update = <K extends keyof ProjectProfileInput>(
    key: K,
    value: ProjectProfileInput[K],
  ) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };

  return (
    <form className="stack-form" onSubmit={(event) => {
      event.preventDefault();
      if (saving) return;
      void onSave({
        id: draft.id,
        title: draft.title.trim(),
        url: draft.url.trim(),
        description: draft.description.trim(),
        anchorText: draft.anchorText.trim(),
        email: draft.email.trim(),
      });
    }}>
      <label>标题
        <input
          value={draft.title}
          onChange={(event) => update('title', event.target.value)}
        />
      </label>
      <label>URL
        <input
          type="url"
          value={draft.url}
          onChange={(event) => update('url', event.target.value)}
        />
      </label>
      <label>描述
        <textarea
          value={draft.description}
          onChange={(event) => update('description', event.target.value)}
        />
      </label>
      <label>锚文本
        <input
          value={draft.anchorText}
          onChange={(event) => update('anchorText', event.target.value)}
        />
      </label>
      <label>邮箱
        <input
          type="email"
          value={draft.email}
          onChange={(event) => update('email', event.target.value)}
        />
      </label>
      <button
        className="button button--primary"
        type="submit"
        disabled={saving}
      >
        {saving ? '保存中…' : '保存项目'}
      </button>
    </form>
  );
}

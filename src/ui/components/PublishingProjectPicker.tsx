import type { ProjectProfileItem } from '../api';

export function PublishingProjectPicker({
  projects,
  selectedId,
  onSelect,
}: {
  projects: ProjectProfileItem[];
  selectedId: string;
  onSelect(id: string): void;
}) {
  const complete = projects.filter(({ valid, needsAnchor }) => (
    valid && !needsAnchor
  ));
  return (
    <fieldset className="publishing-card publishing-project-picker">
      <legend>02 · 选择一个推广项目</legend>
      {complete.length === 0 ? (
        <p className="empty-copy">
          没有完整项目。请先在“项目”页补齐标题、URL、描述、锚文本和邮箱。
        </p>
      ) : (
        <div className="publishing-project-grid">
          {complete.map((project) => (
            <label key={project.id} className="publishing-project-option">
              <input
                type="radio"
                name="publishing-project"
                value={project.id}
                checked={selectedId === project.id}
                onChange={() => onSelect(project.id)}
              />
              <span>
                <strong>{project.title}</strong>
                <small>{project.url}</small>
                <small>{project.description}</small>
              </span>
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}

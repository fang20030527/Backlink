import type { UiApi, UiSnapshot } from '../api';
import { ProjectForm } from '../components/ProjectForm';

export function ProjectsPage({
  api,
  snapshot,
}: { api: UiApi; snapshot: UiSnapshot }) {
  const project = snapshot.projects.find(({ id }) => id === snapshot.activeProjectId)
    ?? snapshot.projects[0];
  if (!project) {
    return <section className="page empty-state"><h1>尚未创建项目</h1></section>;
  }
  return (
    <section className="page" aria-labelledby="projects-title">
      <header className="page-heading">
        <div><span className="eyebrow">Identity & policy</span><h1 id="projects-title">推广项目</h1></div>
      </header>
      <ProjectForm project={project} onSave={(value) => api.saveProject(value)} />
    </section>
  );
}

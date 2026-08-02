import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ProjectForm } from '../../src/ui/components/ProjectForm';

const project = {
  id: 'project-1',
  title: 'Arcade Atlas',
  url: 'https://games.example/',
  description: 'Browser strategy games',
  anchorText: 'Arcade strategy guide',
  email: 'editor@example.com',
};

describe('ProjectForm', () => {
  it('exposes exactly the five approved editable controls', () => {
    render(<ProjectForm project={project} onSave={vi.fn()} />);

    expect(screen.getAllByRole('textbox')).toHaveLength(5);
    expect(screen.getByLabelText('标题')).toBeInTheDocument();
    expect(screen.getByLabelText('URL')).toBeInTheDocument();
    expect(screen.getByLabelText('描述')).toBeInTheDocument();
    expect(screen.getByLabelText('锚文本')).toBeInTheDocument();
    expect(screen.getByLabelText('邮箱')).toBeInTheDocument();
    expect(screen.queryByText('自动发布')).not.toBeInTheDocument();
    expect(screen.queryByText('AI 提供方')).not.toBeInTheDocument();
    expect(screen.queryByText('语言')).not.toBeInTheDocument();
  });

  it('submits only a trimmed five-field DTO', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<ProjectForm project={{ ...project, title: '  Arcade Atlas  ' }} onSave={onSave} />);

    fireEvent.click(screen.getByRole('button', { name: '保存项目' }));

    await waitFor(() => expect(onSave).toHaveBeenCalledWith(project));
    expect(Object.keys(onSave.mock.calls[0]![0]).sort()).toEqual([
      'anchorText',
      'description',
      'email',
      'id',
      'title',
      'url',
    ]);
  });
});

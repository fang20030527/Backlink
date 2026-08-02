import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PublishingProjectPicker } from '../../src/ui/components/PublishingProjectPicker';

describe('PublishingProjectPicker', () => {
  it('uses one radio group and hides incomplete projects', () => {
    const onSelect = vi.fn();
    render(
      <PublishingProjectPicker
        selectedId="project-1"
        onSelect={onSelect}
        projects={[
          {
            id: 'project-1',
            title: 'First project',
            url: 'https://first.example/',
            description: 'First description',
            anchorText: 'first anchor',
            email: 'first@example.com',
            profileRevision: 1,
            needsAnchor: false,
            valid: true,
            error: '',
          },
          {
            id: 'project-2',
            title: 'Second project',
            url: 'https://second.example/',
            description: 'Second description',
            anchorText: 'second anchor',
            email: 'second@example.com',
            profileRevision: 2,
            needsAnchor: false,
            valid: true,
            error: '',
          },
          {
            id: 'broken',
            title: 'Broken project',
            url: '',
            description: '',
            anchorText: '',
            email: '',
            profileRevision: 1,
            needsAnchor: true,
            valid: false,
            error: 'incomplete',
          },
        ]}
      />,
    );

    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(2);
    expect(radios[0]).toBeChecked();
    expect(screen.queryByText('Broken project')).not.toBeInTheDocument();
    fireEvent.click(radios[1]!);
    expect(onSelect).toHaveBeenCalledWith('project-2');
  });
});

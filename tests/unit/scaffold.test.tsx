import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';

describe('Side Panel shell', () => {
  it('shows the four primary destinations', () => {
    render(<App />);

    for (const label of ['运行', '审核', '项目', '设置']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    }
  });
});

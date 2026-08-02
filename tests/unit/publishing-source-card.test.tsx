import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PublishingSourceCard } from '../../src/ui/components/PublishingSourceCard';
import { publishingSession } from '../helpers/publishing';

describe('PublishingSourceCard', () => {
  it('keeps warnings non-blocking and exposes one bounded controlled editor', () => {
    const onChange = vi.fn();
    render(
      <PublishingSourceCard
        session={publishingSession()}
        articleText="Editable article text."
        onArticleTextChange={onChange}
      />,
    );

    expect(screen.getByText('CAPTCHA / Turnstile')).toBeInTheDocument();
    expect(screen.getByText('当前页面显示 0 条评论')).toBeInTheDocument();
    const editor = screen.getByLabelText('页面正文');
    expect(editor).toHaveAttribute('maxlength', '4000');
    fireEvent.change(editor, { target: { value: 'Human-edited body.' } });
    expect(onChange).toHaveBeenCalledWith('Human-edited body.');
  });
});

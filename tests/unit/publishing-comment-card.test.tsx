import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PublishingCommentCard } from '../../src/ui/components/PublishingCommentCard';
import { PublishingFillCard } from '../../src/ui/components/PublishingFillCard';
import { publishingSession } from '../helpers/publishing';

describe('publishing review and fill cards', () => {
  it('keeps Chinese review-only in the comment card', () => {
    const session = publishingSession();
    session.generated = {
      comment: 'A page-specific original-language comment.',
      translationZh: '一条与页面相关的中文译文。',
      language: 'en',
    };
    session.reviewedComment = session.generated.comment;
    const onComment = vi.fn();
    render(
      <PublishingCommentCard
        session={session}
        reviewedComment="A manually edited page-specific comment."
        onReviewedCommentChange={onComment}
      />,
    );

    expect(screen.getByLabelText('中文译文')).toHaveAttribute('readonly');
    expect(screen.getByText('生成时译文，原评论已编辑')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('原语言评论'), {
      target: { value: 'Another reviewed comment.' },
    });
    expect(onComment).toHaveBeenCalledWith('Another reviewed comment.');
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('exposes body-link fallback in the fill card only without Website', () => {
    const session = publishingSession();
    session.analysis.form!.selectors.website = null;
    session.analysis.linkPlacement = 'body_link_fallback';
    const onEmbed = vi.fn();
    render(
      <PublishingFillCard
        session={session}
        canFill
        busy={false}
        embedBodyLink={false}
        onEmbedBodyLinkChange={onEmbed}
        onFill={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('checkbox'));
    expect(onEmbed).toHaveBeenCalledWith(true);
  });
});

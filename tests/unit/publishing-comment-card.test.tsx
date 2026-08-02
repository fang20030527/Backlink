import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PublishingCommentCard } from '../../src/ui/components/PublishingCommentCard';
import { publishingSession } from '../helpers/publishing';

describe('PublishingCommentCard', () => {
  it('keeps Chinese review-only and exposes body-link fallback only without Website', () => {
    const session = publishingSession();
    session.analysis.form!.selectors.website = null;
    session.analysis.linkPlacement = 'body_link_fallback';
    session.generated = {
      comment: 'A page-specific original-language comment.',
      translationZh: '一条与页面相关的中文译文。',
      language: 'en',
    };
    session.reviewedComment = session.generated.comment;
    const onComment = vi.fn();
    const onEmbed = vi.fn();
    render(
      <PublishingCommentCard
        session={session}
        reviewedComment="A manually edited page-specific comment."
        onReviewedCommentChange={onComment}
        embedBodyLink={false}
        onEmbedBodyLinkChange={onEmbed}
      />,
    );

    expect(screen.getByLabelText('中文译文')).toHaveAttribute('readonly');
    expect(screen.getByText('生成时译文，原评论已编辑')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('原语言评论'), {
      target: { value: 'Another reviewed comment.' },
    });
    expect(onComment).toHaveBeenCalledWith('Another reviewed comment.');
    fireEvent.click(screen.getByRole('checkbox'));
    expect(onEmbed).toHaveBeenCalledWith(true);
  });
});

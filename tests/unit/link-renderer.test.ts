import { describe, expect, it } from 'vitest';
import { renderSingleBodyLink } from '../../src/publish/link-renderer';

describe('single body-link rendering', () => {
  it('renders exactly one escaped HTML anchor using the independent anchor text', () => {
    const rendered = renderSingleBodyLink(
      'Useful first sentence. Useful second sentence.',
      {
        url: 'https://brand.example/?a=1&b=2',
        anchorText: 'Brand <Guide>',
      },
    );

    expect(rendered.match(/<a\b[^>]*href=/giu) ?? []).toHaveLength(1);
    expect(rendered).toContain(
      '<a href="https://brand.example/?a=1&amp;b=2">Brand &lt;Guide&gt;</a>',
    );
    expect(rendered.match(/brand\.example/giu) ?? []).toHaveLength(1);
  });

  it.each([
    'Read https://existing.example/ first.',
    'Read [Existing](https://existing.example/) first.',
    'Read <a href="https://existing.example/">Existing</a> first.',
    'Read [Existing][guide] first.',
    'Read //existing.example/ first.',
    'Read existing.technology/guide first.',
  ])('rejects a comment that already contains a link', (comment) => {
    expect(() => renderSingleBodyLink(comment, {
      url: 'https://brand.example/',
      anchorText: 'Brand',
    })).toThrow('评论正文已包含链接');
  });

  it('rejects an empty reviewed body', () => {
    expect(() => renderSingleBodyLink('   ', {
      url: 'https://brand.example/',
      anchorText: 'Brand',
    })).toThrow('评论正文不能为空');
  });
});

import { describe, expect, it } from 'vitest';
import {
  formatForAdapter,
  renderSingleBodyLink,
} from '../../src/publish/link-renderer';

describe('single body-link rendering', () => {
  it.each([
    ['html', '<a href="https://brand.example/">Brand</a>'],
    ['markdown', '[Brand](https://brand.example/)'],
    ['plain', 'https://brand.example/'],
  ] as const)('renders exactly one %s body link', (format, expected) => {
    const rendered = renderSingleBodyLink(
      'Useful first sentence. Useful second sentence.',
      {
        format,
        url: 'https://brand.example/',
        anchorText: 'Brand',
      },
    );
    expect(rendered).toContain(expected);
    expect(rendered.match(/brand\.example/g)).toHaveLength(1);
  });

  it.each([
    'Read https://existing.example/ first.',
    'Read [Existing](https://existing.example/) first.',
    'Read <a href="https://existing.example/">Existing</a> first.',
  ])('rejects a comment that already contains a link', (comment) => {
    expect(() => renderSingleBodyLink(comment, {
      format: 'plain',
      url: 'https://brand.example/',
      anchorText: 'Brand',
    })).toThrow('评论正文已包含链接');
  });

  it('uses HTML only for the WordPress adapter', () => {
    expect(formatForAdapter('wordpress')).toBe('html');
    expect(formatForAdapter('generic')).toBe('plain');
  });
});

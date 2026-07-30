import { describe, expect, it } from 'vitest';
import { normalizeTargetDomains } from '../../src/collection/target-domains';
import { assertCollectionTransition } from '../../src/collection/transitions';

describe('collection target domains', () => {
  it('normalizes and deduplicates target domains', () => {
    expect(normalizeTargetDomains(
      'HTTPS://Example.com/path\nexample.com.\nsub.example.net',
    )).toEqual(['example.com', 'sub.example.net']);
  });

  it('rejects an empty target list', () => {
    expect(() => normalizeTargetDomains(' \n '))
      .toThrow('请至少输入一个目标域名');
  });

  it('rejects an invalid target without returning a partial list', () => {
    expect(() => normalizeTargetDomains('example.com\nnot a host'))
      .toThrow('无效目标域名：not a host');
  });
});

describe('collection task transitions', () => {
  it('rejects an illegal completed-to-collecting transition', () => {
    expect(() => assertCollectionTransition('completed', 'collecting'))
      .toThrow('Illegal collection transition: completed -> collecting');
  });
});

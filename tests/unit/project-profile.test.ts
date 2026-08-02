import { describe, expect, it } from 'vitest';
import {
  normalizeProjectRecord,
  profileDigest,
  validateProjectInput,
  type ProjectProfile,
} from '../../src/projects/profile';

const complete: ProjectProfile = {
  id: 'project-1',
  schemaVersion: 2,
  profileRevision: 1,
  title: 'Arcade Atlas',
  url: 'https://games.example/',
  description: 'Browser strategy games',
  anchorText: 'Arcade strategy guide',
  email: 'editor@example.com',
  needsAnchor: false,
  legacyAllowBodyLinkFallback: true,
  legacySpamDomainTokens: [],
};

describe('versioned project profiles', () => {
  it('maps legacy identity without inventing anchor text', () => {
    const migrated = normalizeProjectRecord({
      id: 'legacy-1',
      name: 'Arcade Atlas',
      siteUrl: 'https://games.example/',
      siteDescription: 'Browser strategy games',
      authorName: 'Alex',
      authorEmail: 'alex@example.com',
      publishMode: 'automatic',
    });

    expect(migrated.profile).toMatchObject({
      id: 'legacy-1',
      title: 'Arcade Atlas',
      url: 'https://games.example/',
      description: 'Browser strategy games',
      anchorText: '',
      email: 'alex@example.com',
      needsAnchor: true,
    });
    expect(migrated.raw.publishMode).toBe('automatic');
    expect(migrated.valid).toBe(true);
  });

  it('prioritizes legacy name over authorName and stray title fields', () => {
    const migrated = normalizeProjectRecord({
      id: 'legacy-priority',
      name: 'Legacy Brand Name',
      title: 'Stray Future Field',
      authorName: 'Old Author Nickname',
      siteUrl: 'https://games.example/',
      siteDescription: 'Browser strategy games',
      authorEmail: 'editor@example.com',
    });

    expect(migrated.profile.title).toBe('Legacy Brand Name');
  });

  it('preserves legacy collection limits outside the five-field editor', () => {
    const migrated = normalizeProjectRecord({
      id: 'legacy-collection-limits',
      name: 'Legacy Project',
      siteUrl: 'https://games.example/',
      siteDescription: 'Browser strategy games',
      authorEmail: 'editor@example.com',
      collectionMaxRows: 321,
      collectionMaxPages: 7,
    });

    expect(migrated.profile.legacyCollectionMaxRows).toBe(321);
    expect(migrated.profile.legacyCollectionMaxPages).toBe(7);
  });

  it('uses authorName only when a legacy name is absent', () => {
    const migrated = normalizeProjectRecord({
      id: 'legacy-2',
      siteUrl: 'https://games.example/',
      siteDescription: 'Browser strategy games',
      authorName: 'Fallback Brand',
      authorEmail: 'editor@example.com',
    });

    expect(migrated.profile.title).toBe('Fallback Brand');
  });

  it.each([
    ['https://user:secret@games.example/', /credentials/i],
    ['ftp://games.example/', /HTTP/i],
  ])('rejects unsafe project URL %s', (url, error) => {
    expect(() => validateProjectInput({
      id: 'project-1',
      title: 'Arcade Atlas',
      url,
      description: 'Browser strategy games',
      anchorText: 'Arcade strategy guide',
      email: 'editor@example.com',
    })).toThrow(error);
  });

  it.each([
    'https://games.example/',
    '<a href="/">Arcade</a>',
    '[Arcade](https://games.example/)',
    '[Arcade][guide]',
    'games.example',
    'mailto:editor@example.com',
    '//games.example/guide',
    'games.technology/guide',
  ])('rejects link syntax in anchor text: %s', (anchorText) => {
    expect(() => validateProjectInput({
      id: 'project-1',
      title: 'Arcade Atlas',
      url: 'https://games.example/',
      description: 'Browser strategy games',
      anchorText,
      email: 'editor@example.com',
    })).toThrow();
  });

  it('rejects control characters and invalid email', () => {
    expect(() => validateProjectInput({
      id: 'project-1',
      title: 'Arcade\u0000 Atlas',
      url: 'https://games.example/',
      description: 'Browser strategy games',
      anchorText: 'Arcade strategy guide',
      email: 'not-an-email',
    })).toThrow();
  });

  it('digests only the five identity/background fields and ID', async () => {
    const first = await profileDigest(complete);
    const sameWithNewRevision = await profileDigest({
      ...complete,
      profileRevision: 99,
      legacySpamDomainTokens: ['legacy.example'],
    });
    const changed = await profileDigest({ ...complete, email: 'new@example.com' });

    expect(first).toBe(sameWithNewRevision);
    expect(changed).not.toBe(first);
  });
});

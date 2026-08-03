import { describe, expect, it } from 'vitest';
import { ProjectProfileRepository } from '../../src/projects/repository';
import type { StorageAreaLike } from '../../src/platform/storage-area';

class MemoryStorageArea implements StorageAreaLike {
  readonly values: Record<string, unknown> = {};

  async get(key: string): Promise<Record<string, unknown>> {
    return { [key]: this.values[key] };
  }

  async set(items: Record<string, unknown>): Promise<void> {
    Object.assign(this.values, items);
  }
}

const input = {
  id: 'project-1',
  title: 'Arcade Atlas',
  url: 'https://games.example/',
  description: 'Browser strategy games',
  anchorText: 'Arcade strategy guide',
  email: 'editor@example.com',
};

describe('ProjectProfileRepository', () => {
  it('isolates a damaged record instead of rejecting every project', async () => {
    const area = new MemoryStorageArea();
    area.values.projects = [
      { id: 42, title: 'broken' },
      {
        id: 'legacy-1',
        name: 'Legacy',
        siteUrl: 'https://legacy.example/',
        siteDescription: 'Legacy project',
        authorEmail: 'legacy@example.com',
      },
    ];

    const records = await new ProjectProfileRepository(area).getAll();

    expect(records).toHaveLength(2);
    expect(records[0]?.valid).toBe(false);
    expect(records[0]?.profile.id).toMatch(/^invalid-project-/);
    expect(records[1]?.profile.title).toBe('Legacy');
  });

  it('upgrades non-destructively and preserves unknown legacy policy', async () => {
    const area = new MemoryStorageArea();
    area.values.projects = [{
      id: input.id,
      name: 'Old title',
      siteUrl: input.url,
      siteDescription: input.description,
      authorEmail: input.email,
      publishMode: 'automatic',
      futureField: { retained: true },
    }];
    const repository = new ProjectProfileRepository(area);

    const saved = await repository.save(input);
    const raw = (area.values.projects as Array<Record<string, unknown>>)[0]!;

    expect(saved).toMatchObject({ ...input, schemaVersion: 2, profileRevision: 2 });
    expect(raw).toMatchObject({
      ...input,
      name: input.title,
      siteUrl: input.url,
      siteDescription: input.description,
      authorName: input.title,
      authorEmail: input.email,
      publishMode: 'automatic',
      futureField: { retained: true },
    });
  });

  it('does not increment revision when the five fields did not change', async () => {
    const area = new MemoryStorageArea();
    area.values.projects = [{
      ...input,
      schemaVersion: 2,
      profileRevision: 7,
      unknown: 'keep me',
    }];
    const repository = new ProjectProfileRepository(area);

    await expect(repository.save(input)).resolves.toMatchObject({
      profileRevision: 7,
    });
  });

  it('keeps an upgraded project in its original list position', async () => {
    const area = new MemoryStorageArea();
    area.values.projects = [
      { id: 'before', name: 'Before' },
      { ...input, schemaVersion: 2, profileRevision: 3 },
      { id: 'after', name: 'After' },
    ];

    await new ProjectProfileRepository(area).save({
      ...input,
      description: 'Updated browser strategy games',
    });

    expect((area.values.projects as Array<Record<string, unknown>>)
      .map((record) => record.id)).toEqual(['before', input.id, 'after']);
  });


  it('preserves malformed primitive neighbors when saving another project', async () => {
    const area = new MemoryStorageArea();
    const malformed = 'do-not-normalize-this-value';
    area.values.projects = [
      malformed,
      { ...input, schemaVersion: 2, profileRevision: 1 },
      42,
    ];

    await new ProjectProfileRepository(area).save({
      ...input,
      description: 'Updated browser strategy games',
    });

    expect(area.values.projects).toEqual([
      malformed,
      expect.objectContaining({
        id: input.id,
        description: 'Updated browser strategy games',
        profileRevision: 2,
      }),
      42,
    ]);
  });

  it('updates only the first duplicate ID and preserves later duplicates', async () => {
    const area = new MemoryStorageArea();
    const duplicate = {
      id: input.id,
      name: 'Duplicate legacy copy',
      opaqueFutureField: { preserve: true },
    };
    area.values.projects = [
      { ...input, schemaVersion: 2, profileRevision: 4 },
      duplicate,
    ];

    await new ProjectProfileRepository(area).save({
      ...input,
      description: 'Updated browser strategy games',
    });

    const values = area.values.projects as unknown[];
    expect(values[0]).toEqual(expect.objectContaining({
      id: input.id,
      profileRevision: 5,
      description: 'Updated browser strategy games',
    }));
    expect(values[1]).toBe(duplicate);
  });

  it('deletes every duplicate of a selected project without changing neighbors', async () => {
    const area = new MemoryStorageArea();
    const malformed = 'do-not-normalize-this-value';
    const duplicate = { id: input.id, name: 'Duplicate legacy copy' };
    const remaining = { ...input, id: 'project-2', title: 'Second project' };
    area.values.projects = [
      malformed,
      { ...input, schemaVersion: 2, profileRevision: 1 },
      duplicate,
      remaining,
    ];

    await expect(new ProjectProfileRepository(area).delete(input.id))
      .resolves.toEqual([
        expect.objectContaining({ valid: false }),
        expect.objectContaining({ profile: expect.objectContaining({ id: 'project-2' }) }),
      ]);
    expect(area.values.projects).toEqual([malformed, remaining]);
  });

  it('rejects deletion of an unknown project ID', async () => {
    const repository = new ProjectProfileRepository(new MemoryStorageArea());

    await expect(repository.delete('missing-project')).rejects.toThrow(
      'Project not found: missing-project',
    );
  });

});

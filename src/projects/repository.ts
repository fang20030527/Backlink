import type { StorageAreaLike } from '../platform/storage-area';
import {
  normalizeProjectRecord,
  validateProjectInput,
  type ProjectProfile,
  type ProjectProfileInput,
  type ProjectRecord,
} from './profile';

const PROJECTS_KEY = 'projects';

function rawRecords(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export class ProjectProfileRepository {
  constructor(private readonly area: StorageAreaLike) {}

  private async getRawRecords(): Promise<unknown[]> {
    const result = await this.area.get(PROJECTS_KEY);
    return rawRecords(result[PROJECTS_KEY]);
  }

  async getAll(): Promise<ProjectRecord[]> {
    return (await this.getRawRecords()).map(normalizeProjectRecord);
  }

  async get(id: string): Promise<ProjectRecord | undefined> {
    return (await this.getAll()).find((record) => record.profile.id === id);
  }

  async save(input: ProjectProfileInput): Promise<ProjectProfile> {
    const validated = validateProjectInput(input);
    const raw = await this.getRawRecords();
    const records = raw.map(normalizeProjectRecord);
    const existingIndex = records.findIndex(
      ({ profile }) => profile.id === validated.id,
    );
    const existing = existingIndex >= 0 ? records[existingIndex] : undefined;
    const changed = !existing
      || existing.profile.title !== validated.title
      || existing.profile.url !== validated.url
      || existing.profile.description !== validated.description
      || existing.profile.anchorText !== validated.anchorText
      || existing.profile.email !== validated.email;
    const profileRevision = existing
      ? existing.profile.profileRevision + (changed ? 1 : 0)
      : 1;
    const upgraded: Record<string, unknown> = {
      ...(existing?.raw ?? {}),
      id: validated.id,
      schemaVersion: 2,
      profileRevision,
      title: validated.title,
      url: validated.url,
      description: validated.description,
      anchorText: validated.anchorText,
      email: validated.email,
      // Compatibility aliases remain for old readers. Legacy publish and AI
      // policy keys are deliberately preserved but are never read by V2.
      name: validated.title,
      siteUrl: validated.url,
      siteDescription: validated.description,
      authorName: validated.title,
      authorEmail: validated.email,
    };
    // Update only the first matching record. Duplicate or malformed sibling
    // values remain byte-for-byte intact instead of being silently collapsed.
    // Ambiguous duplicate IDs remain visible for later repair, while `get()`
    // continues to resolve the first record just as it did before the save.
    const next = [...raw];
    if (existingIndex >= 0) next[existingIndex] = upgraded;
    else next.push(upgraded);
    await this.area.set({ [PROJECTS_KEY]: next });
    return normalizeProjectRecord(upgraded).profile;
  }

  async delete(id: string): Promise<ProjectRecord[]> {
    const raw = await this.getRawRecords();
    const next = raw.filter((item) => (
      normalizeProjectRecord(item).profile.id !== id
    ));
    if (next.length === raw.length) {
      throw new Error(`Project not found: ${id}`);
    }
    await this.area.set({ [PROJECTS_KEY]: next });
    return next.map(normalizeProjectRecord);
  }
}

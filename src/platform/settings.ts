import { z } from 'zod';
import type { ProjectConfig } from '../core/models';

const PROJECTS_KEY = 'projects';

export interface StorageAreaLike {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export const projectConfigSchema: z.ZodType<ProjectConfig> = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  siteUrl: z.string().url(),
  siteDescription: z.string(),
  keywords: z.array(z.string().min(1)),
  language: z.string().min(2),
  authorName: z.string().min(1),
  authorEmail: z.string().email(),
  commentStyle: z.string(),
  aiProvider: z.enum(['gemini', 'openai-compatible']),
  model: z.string().min(1),
  apiBaseUrl: z.string().url(),
  publishMode: z.enum(['manual', 'automatic']),
  allowlistedDomains: z.array(z.string().min(1)),
  discoveryProvider: z.enum(['ahrefs', 'semrush']),
  perDomainDelayMs: z.number().int().nonnegative(),
  globalDelayMs: z.number().int().nonnegative(),
});

export class SettingsStore {
  constructor(private readonly area: StorageAreaLike) {}

  async getProjects(): Promise<ProjectConfig[]> {
    const result = await this.area.get(PROJECTS_KEY);
    return z.array(projectConfigSchema).parse(result[PROJECTS_KEY] ?? []);
  }

  async saveProject(project: ProjectConfig): Promise<void> {
    const validated = projectConfigSchema.parse(project);
    const projects = await this.getProjects();
    const next = [
      ...projects.filter((item) => item.id !== validated.id),
      validated,
    ];
    await this.area.set({ [PROJECTS_KEY]: next });
  }
}

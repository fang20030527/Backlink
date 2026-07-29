import { z } from 'zod';
import type { ProjectConfig } from '../core/models';

const PROJECTS_KEY = 'projects';
const APP_SETTINGS_KEY = 'appSettings';

export interface AppSettings {
  spreadsheetId: string;
  activeProjectId: string;
  running: boolean;
  aiApiKey: string;
  maxRows: number;
  maxPages: number;
  googleConnected: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  spreadsheetId: '',
  activeProjectId: '',
  running: false,
  aiApiKey: '',
  maxRows: 1_000,
  maxPages: 20,
  googleConnected: false,
};

const appSettingsSchema: z.ZodType<AppSettings> = z.object({
  spreadsheetId: z.string(),
  activeProjectId: z.string(),
  running: z.boolean(),
  aiApiKey: z.string(),
  maxRows: z.number().int().positive(),
  maxPages: z.number().int().positive(),
  googleConnected: z.boolean(),
});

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
  aiProvider: z.enum([
    'gemini',
    'openai-compatible',
    'evolink-deepseek-v4',
  ]),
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

  async getProject(id: string): Promise<ProjectConfig | undefined> {
    return (await this.getProjects()).find((project) => project.id === id);
  }

  async getAppSettings(): Promise<AppSettings> {
    const result = await this.area.get(APP_SETTINGS_KEY);
    return appSettingsSchema.parse({
      ...DEFAULT_APP_SETTINGS,
      ...(result[APP_SETTINGS_KEY] ?? {}),
    });
  }

  async saveAppSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    const current = await this.getAppSettings();
    const next = appSettingsSchema.parse({
      ...current,
      ...patch,
      aiApiKey: patch.aiApiKey?.trim() ? patch.aiApiKey : current.aiApiKey,
    });
    await this.area.set({ [APP_SETTINGS_KEY]: next });
    return next;
  }
}

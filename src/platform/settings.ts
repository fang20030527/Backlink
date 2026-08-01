import { z } from 'zod';
import { EVOLINK_DEEPSEEK_V4_PRESET } from '../ai/providers';
import type { ProjectConfig } from '../core/models';

const PROJECTS_KEY = 'projects';
const APP_SETTINGS_KEY = 'appSettings';

export type StorageMode = 'google' | 'local';

export interface AppSettings {
  storageMode: StorageMode;
  spreadsheetId: string;
  activeProjectId: string;
  collectionRunning: boolean;
  publishingRunning: boolean;
  aiProvider: ProjectConfig['aiProvider'];
  aiModel: string;
  aiBaseUrl: string;
  aiApiKey: string;
  maxRows: number;
  maxPages: number;
  googleConnected: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  storageMode: 'local',
  spreadsheetId: '',
  activeProjectId: '',
  collectionRunning: false,
  publishingRunning: false,
  aiProvider: EVOLINK_DEEPSEEK_V4_PRESET.provider,
  aiModel: EVOLINK_DEEPSEEK_V4_PRESET.model,
  aiBaseUrl: EVOLINK_DEEPSEEK_V4_PRESET.baseUrl,
  aiApiKey: '',
  maxRows: 1_000,
  maxPages: 20,
  googleConnected: false,
};

const appSettingsSchema: z.ZodType<AppSettings> = z.object({
  storageMode: z.enum(['google', 'local']),
  spreadsheetId: z.string(),
  activeProjectId: z.string(),
  collectionRunning: z.boolean(),
  publishingRunning: z.boolean(),
  aiProvider: z.enum([
    'gemini',
    'openai-compatible',
    'evolink-deepseek-v4',
  ]),
  aiModel: z.string().min(1),
  aiBaseUrl: z.string().url(),
  aiApiKey: z.string(),
  maxRows: z.number().int().positive(),
  maxPages: z.number().int().positive(),
  googleConnected: z.boolean(),
});

export interface StorageAreaLike {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export const projectConfigSchema = z.object({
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
  collectionMaxRows: z.number().int().positive().default(1_000),
  collectionMaxPages: z.number().int().positive().default(20),
  allowBodyLinkFallback: z.boolean().default(true),
  extraSpamDomainTokens: z.array(z.string().min(1)).default([]),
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
    const stored = result[APP_SETTINGS_KEY];
    const record = stored && typeof stored === 'object'
      ? stored as Record<string, unknown>
      : {};
    const storageMode = record.storageMode === 'google'
      || record.storageMode === 'local'
      ? record.storageMode
      : (
          record.googleConnected === true
          || (
            typeof record.spreadsheetId === 'string'
            && record.spreadsheetId.trim().length > 0
          )
        )
        ? 'google'
        : 'local';
    const migrated = {
      ...DEFAULT_APP_SETTINGS,
      ...record,
      storageMode,
      collectionRunning: record.collectionRunning === true,
      publishingRunning: record.publishingRunning === true,
    };
    delete (migrated as Record<string, unknown>).running;
    return appSettingsSchema.parse(migrated);
  }

  async saveAppSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    const current = await this.getAppSettings();
    const changesStorageMode = patch.storageMode !== undefined
      && patch.storageMode !== current.storageMode;
    const next = appSettingsSchema.parse({
      ...current,
      ...patch,
      collectionRunning: changesStorageMode
        ? false
        : (patch.collectionRunning ?? current.collectionRunning),
      publishingRunning: changesStorageMode
        ? false
        : (patch.publishingRunning ?? current.publishingRunning),
      aiApiKey: patch.aiApiKey?.trim() ? patch.aiApiKey : current.aiApiKey,
    });
    await this.area.set({ [APP_SETTINGS_KEY]: next });
    return next;
  }
}

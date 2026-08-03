import { z } from 'zod';
import { EVOLINK_DEEPSEEK_V4_PRESET, type AiProvider } from '../ai/providers';
import {
  ProjectProfileRepository,
} from '../projects/repository';
import type {
  ProjectProfile,
  ProjectProfileInput,
  ProjectRecord,
} from '../projects/profile';
import type { StorageAreaLike } from './storage-area';

const APP_SETTINGS_KEY = 'appSettings';

export type StorageMode = 'google' | 'local';

export interface AppSettings {
  storageMode: StorageMode;
  spreadsheetId: string;
  activeProjectId: string;
  collectionRunning: boolean;
  publishingRunning: boolean;
  aiProvider: AiProvider;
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

export type { StorageAreaLike } from './storage-area';

export class SettingsStore {
  readonly profiles: ProjectProfileRepository;

  constructor(private readonly area: StorageAreaLike) {
    this.profiles = new ProjectProfileRepository(area);
  }

  async getProjectRecords(): Promise<ProjectRecord[]> {
    return this.profiles.getAll();
  }

  async getProjects(): Promise<ProjectProfile[]> {
    return (await this.profiles.getAll()).map(({ profile }) => profile);
  }

  async saveProject(project: ProjectProfileInput): Promise<ProjectProfile> {
    return this.profiles.save(project);
  }

  async deleteProject(id: string): Promise<ProjectRecord[]> {
    return this.profiles.delete(id);
  }

  async getProjectRecord(id: string): Promise<ProjectRecord | undefined> {
    return this.profiles.get(id);
  }

  async getProject(id: string): Promise<ProjectProfile | undefined> {
    return (await this.profiles.get(id))?.profile;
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

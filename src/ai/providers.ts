export type AiProvider =
  | 'gemini'
  | 'openai-compatible'
  | 'evolink-deepseek-v4';

export interface AiProviderPreset {
  provider: AiProvider;
  label: string;
  model: string;
  baseUrl: string;
}

export const EVOLINK_DEEPSEEK_V4_PRESET: AiProviderPreset = {
  provider: 'evolink-deepseek-v4',
  label: 'EvoLink / DeepSeek V4',
  model: 'deepseek-v4-flash',
  baseUrl: 'https://direct.evolink.ai/v1',
};

export function getAiProviderPreset(
  provider: AiProvider,
): AiProviderPreset | null {
  return provider === EVOLINK_DEEPSEEK_V4_PRESET.provider
    ? EVOLINK_DEEPSEEK_V4_PRESET
    : null;
}

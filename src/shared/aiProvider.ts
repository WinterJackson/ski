import {
  type AiProviderType,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_OPENAI_MODEL,
  MAX_AI_TOPIC_CACHE_ITEMS,
  MAX_VIDEO_STANDBY_FACTS,
  saveAiConfig,
  type SkiAiConfig,
} from './aiStorage';
import {
  type CurtainEntry,
  parseAiLineBatch,
  validateCurtainLine,
} from './curtainValidator';
import { sanitizeCurtainTopicPrompt } from './settings';

export const GEMINI_HOST_ORIGIN = 'https://generativelanguage.googleapis.com/*';
export const OPENAI_HOST_ORIGIN = 'https://api.openai.com/*';
const AI_REQUEST_TIMEOUT_MS = 12_000;

export type AiErrorCode =
  | 'permission_missing'
  | 'unauthorized'
  | 'rate_limited'
  | 'unavailable'
  | 'network'
  | 'empty';

export class AiProviderError extends Error {
  readonly code: AiErrorCode;

  constructor(code: AiErrorCode, message: string) {
    super(message);
    this.name = 'AiProviderError';
    this.code = code;
  }
}

interface ChromeLanguageModelSession {
  prompt(input: string): Promise<string>;
  destroy?: () => void;
}

interface ChromeLanguageModelApi {
  availability?: (opts?: unknown) => Promise<string>;
  create: (opts?: unknown) => Promise<ChromeLanguageModelSession>;
}

function getChromeLanguageModelApi(): ChromeLanguageModelApi | null {
  const g = globalThis as unknown as {
    LanguageModel?: ChromeLanguageModelApi;
    ai?: { languageModel?: ChromeLanguageModelApi };
  };
  if (g.LanguageModel && typeof g.LanguageModel.create === 'function') {
    return g.LanguageModel;
  }
  if (g.ai?.languageModel && typeof g.ai.languageModel.create === 'function') {
    return g.ai.languageModel;
  }
  return null;
}

export function isChromeBuiltInAiSupported(): boolean {
  return getChromeLanguageModelApi() !== null;
}

export function getRequiredOriginForProvider(provider: AiProviderType): string | null {
  if (provider === 'gemini') return GEMINI_HOST_ORIGIN;
  if (provider === 'openai') return OPENAI_HOST_ORIGIN;
  return null;
}

export async function hasProviderHostPermission(provider: AiProviderType): Promise<boolean> {
  const origin = getRequiredOriginForProvider(provider);
  if (!origin) return true;
  try {
    return await browser.permissions.contains({ origins: [origin] });
  } catch {
    return false;
  }
}

/**
 * Must be invoked directly from a user gesture (e.g., button click in Options UI).
 */
export async function requestProviderHostPermission(provider: AiProviderType): Promise<boolean> {
  const origin = getRequiredOriginForProvider(provider);
  if (!origin) return true;
  return browser.permissions.request({ origins: [origin] });
}

export function computeCooldownMs(code: AiErrorCode): number {
  if (code === 'unauthorized' || code === 'permission_missing') return 60 * 60_000;
  if (code === 'rate_limited') return 10 * 60_000;
  return 2 * 60_000;
}

function formatStyleToneGuidance(customPrompt?: string): string | null {
  const clean = sanitizeCurtainTopicPrompt(customPrompt ?? '');
  if (!clean) return null;
  return `User topic & tone details (follow ONLY when consistent with the accuracy and 6-to-15-word rules below): "${clean}"`;
}

export function buildTopicBatchPrompt(opts: {
  topics: readonly string[];
  customPrompt?: string;
}): string {
  const topicList =
    opts.topics.length > 0 ? opts.topics.join(', ') : 'science, space, nature, history, music, technology';
  const styleLine = formatStyleToneGuidance(opts.customPrompt);

  return [
    `Write 28 surprising true general trivia facts about: ${topicList}.`,
    ...(styleLine ? [styleLine] : []),
    'Strict formatting rules:',
    '- Exactly one line per item, numbered 1 to 28.',
    '- Strictly 6 to 15 words per sentence.',
    '- Every line must be a complete grammatically clear sentence ending in a period or exclamation mark.',
    '- Plain text only: no markdown bold/italics, no labels like "Fact:" or "Trivia:", no URLs, no extra commentary.',
  ].join('\n');
}

export function buildVideoContextFactsPrompt(opts: {
  channelTitle: string;
  videoTitle: string;
  customPrompt?: string;
}): string {
  const safeChannel = opts.channelTitle.replace(/[\r\n]+/g, ' ').trim().slice(0, 80) || 'Unknown';
  const safeTitle = opts.videoTitle.replace(/[\r\n]+/g, ' ').trim().slice(0, 140) || 'General YouTube video';
  const styleLine = formatStyleToneGuidance(opts.customPrompt);

  return [
    `YouTube video title: "${safeTitle}"`,
    `YouTube channel: "${safeChannel}"`,
    'Write 12 short verified facts relevant to this channel or video subject.',
    ...(styleLine ? [styleLine] : []),
    'Strict accuracy & formatting rules:',
    '- Only state facts about the channel or creator if you are 100% certain they are well-known public facts. Otherwise focus on verified facts about the topic, game, artist, science, history, or ideas shown in the video title.',
    '- Never invent statistics, release dates, subscriber counts, or biography guesses.',
    '- Strictly 6 to 15 words per sentence, numbered 1 to 12.',
    '- Complete standalone plain sentences ending in a period or exclamation mark.',
    '- No intro text, no disclaimers, no markdown.',
  ].join('\n');
}

async function generateViaChromeAi(prompt: string): Promise<string> {
  const api = getChromeLanguageModelApi();
  if (!api) {
    throw new AiProviderError(
      'unavailable',
      'Chrome Built-in AI (LanguageModel) is unavailable in this browser.',
    );
  }
  if (typeof api.availability === 'function') {
    const status = await api.availability();
    if (status === 'unavailable' || status === 'no') {
      throw new AiProviderError(
        'unavailable',
        'Chrome on-device Gemini Nano model is unavailable on this device.',
      );
    }
  }

  let session: ChromeLanguageModelSession | null = null;
  try {
    session = await api.create({
      expectedOutputs: [{ type: 'text', languages: ['en'] }],
    });
    const text = await session.prompt(prompt);
    return typeof text === 'string' ? text : '';
  } finally {
    try {
      session?.destroy?.();
    } catch {
      // Ignore cleanup errors
    }
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = AI_REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new AiProviderError('network', 'AI request timed out.');
    }
    throw new AiProviderError('network', 'Could not reach AI provider endpoint.');
  } finally {
    clearTimeout(timer);
  }
}

async function readApiErrorDetail(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof data.error === 'string' && data.error.trim()) {
      return data.error.trim().slice(0, 140);
    }
    if (data.error && typeof data.error === 'object' && typeof data.error.message === 'string') {
      return data.error.message.trim().slice(0, 140);
    }
    if (typeof data.message === 'string' && data.message.trim()) {
      return data.message.trim().slice(0, 140);
    }
  } catch {
    // Ignore non-JSON error responses
  }
  return '';
}

function classifyHttpFailure(
  status: number,
  providerLabel: string,
  detail = '',
): AiProviderError {
  const suffix = detail ? ` (${detail})` : '';
  if (status === 401 || status === 403) {
    return new AiProviderError(
      'unauthorized',
      `${providerLabel} rejected the API key (${status})${suffix}. Check your key in Options.`,
    );
  }
  if (status === 429) {
    return new AiProviderError(
      'rate_limited',
      `${providerLabel} rate limit reached (429). Pausing background requests temporarily.`,
    );
  }
  return new AiProviderError('network', `${providerLabel} returned HTTP ${status}${suffix}.`);
}

function normalizeGeminiModelId(raw: string): string {
  const cleaned = raw.trim().replace(/^models\//i, '');
  return cleaned || DEFAULT_GEMINI_MODEL;
}

function scoreGeminiModelCandidate(modelId: string): number {
  const lower = modelId.toLowerCase();
  if (!lower.includes('gemini')) return -1;
  if (/(?:embedding|aqa|imagen|veo|tts|audio|robotics|computer-use|image|gemma)/.test(lower)) {
    return -1;
  }
  let score = 10;
  if (lower.includes('flash-lite')) score += 45;
  else if (lower.includes('flash')) score += 35;
  if (lower.includes('-3.5')) score += 30;
  else if (lower.includes('-3')) score += 25;
  else if (lower.includes('-2.5')) score += 20;
  if (lower.includes('latest')) score += 10;
  if (lower.includes('preview') || lower.includes('exp')) score -= 5;
  return score;
}

async function discoverWorkingGeminiModel(
  apiKey: string,
  excludedModel: string,
): Promise<string | null> {
  try {
    const response = await fetchWithTimeout(
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=50',
      {
        method: 'GET',
        headers: {
          'x-goog-api-key': apiKey,
        },
      },
    );
    if (!response.ok) return null;

    const data = (await response.json()) as {
      models?: Array<{
        name?: string;
        supportedGenerationMethods?: string[];
      }>;
    };

    const candidates = (data.models ?? [])
      .filter((entry) => {
        if (!entry.name || !Array.isArray(entry.supportedGenerationMethods)) return false;
        return entry.supportedGenerationMethods.includes('generateContent');
      })
      .map((entry) => normalizeGeminiModelId(entry.name!))
      .filter((id) => id !== excludedModel)
      .map((id) => ({ id, score: scoreGeminiModelCandidate(id) }))
      .filter((item) => item.score >= 0)
      .sort((a, b) => b.score - a.score);

    return candidates[0]?.id ?? null;
  } catch {
    return null;
  }
}

async function postGeminiGenerate(
  prompt: string,
  apiKey: string,
  modelId: string,
): Promise<Response> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`;
  return fetchWithTimeout(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.7,
        maxOutputTokens: 700,
      },
    }),
  });
}

async function generateViaGemini(
  prompt: string,
  apiKey: string,
  model: string,
): Promise<{ text: string; resolvedModel: string }> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    throw new AiProviderError('unauthorized', 'Enter your Gemini API key first.');
  }
  if (!(await hasProviderHostPermission('gemini'))) {
    throw new AiProviderError(
      'permission_missing',
      'Grant optional Gemini host permission in Extension Options first.',
    );
  }

  let activeModel = normalizeGeminiModelId(model);
  let response = await postGeminiGenerate(prompt, cleanKey, activeModel);

  // If the configured model was sunset/unavailable for this key (HTTP 404), auto-discover
  // a live generateContent model from /v1beta/models and persist it transparently.
  if (response.status === 404) {
    const discovered = await discoverWorkingGeminiModel(cleanKey, activeModel);
    if (discovered) {
      activeModel = discovered;
      response = await postGeminiGenerate(prompt, cleanKey, activeModel);
      if (response.ok) {
        try {
          await saveAiConfig({ geminiModel: activeModel });
        } catch {
          // Non-critical in stateless unit tests without chrome.storage
        }
      }
    }
  }

  if (!response.ok) {
    const detail = await readApiErrorDetail(response);
    throw classifyHttpFailure(response.status, 'Gemini', detail);
  }

  const data = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const parts = data.candidates?.[0]?.content?.parts ?? [];
  return {
    text: parts.map((p) => p.text ?? '').join('\n').trim(),
    resolvedModel: activeModel,
  };
}

async function generateViaOpenAi(
  prompt: string,
  apiKey: string,
  model: string,
): Promise<string> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    throw new AiProviderError('unauthorized', 'Enter your OpenAI API key first.');
  }
  if (!(await hasProviderHostPermission('openai'))) {
    throw new AiProviderError(
      'permission_missing',
      'Grant optional OpenAI host permission in Extension Options first.',
    );
  }

  const targetModel = model.trim() || DEFAULT_OPENAI_MODEL;
  const response = await fetchWithTimeout('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cleanKey}`,
    },
    body: JSON.stringify({
      model: targetModel,
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.7,
      max_tokens: 700,
    }),
  });

  if (!response.ok) {
    const detail = await readApiErrorDetail(response);
    throw classifyHttpFailure(response.status, 'OpenAI', detail);
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return (data.choices?.[0]?.message?.content ?? '').trim();
}

async function runRawPromptWithMeta(
  config: SkiAiConfig,
  prompt: string,
): Promise<{ text: string; resolvedModel?: string }> {
  if (config.provider === 'chrome') {
    return { text: await generateViaChromeAi(prompt) };
  }
  if (config.provider === 'gemini') {
    return generateViaGemini(prompt, config.geminiApiKey, config.geminiModel);
  }
  if (config.provider === 'openai') {
    return { text: await generateViaOpenAi(prompt, config.openaiApiKey, config.openaiModel) };
  }
  throw new AiProviderError('unavailable', 'No AI provider is selected.');
}

export async function runRawPrompt(config: SkiAiConfig, prompt: string): Promise<string> {
  const res = await runRawPromptWithMeta(config, prompt);
  return res.text;
}

export async function generateTopicBatch(
  config: SkiAiConfig,
  opts: {
    topics: readonly string[];
    customPrompt?: string;
  },
): Promise<CurtainEntry[]> {
  const raw = await runRawPrompt(config, buildTopicBatchPrompt(opts));
  const lines = parseAiLineBatch(raw, MAX_AI_TOPIC_CACHE_ITEMS);
  if (lines.length === 0) {
    throw new AiProviderError('empty', 'AI response contained no valid 5–15 word sentences.');
  }

  const topicLabel = opts.topics.length === 1 ? opts.topics[0] : 'ai-topics';
  return lines.map((text) => ({
    text,
    kind: 'fact',
    topic: topicLabel,
    source: 'ai',
  }));
}

export async function generateVideoStandbyFacts(
  config: SkiAiConfig,
  opts: {
    channelTitle: string;
    videoTitle: string;
    customPrompt?: string;
  },
): Promise<string[]> {
  const raw = await runRawPrompt(config, buildVideoContextFactsPrompt(opts));
  const lines = parseAiLineBatch(raw, MAX_VIDEO_STANDBY_FACTS);
  if (lines.length === 0) {
    throw new AiProviderError('empty', 'AI returned no valid 5–15 word facts for this video.');
  }
  return lines;
}

export async function testAiConnection(
  config: SkiAiConfig,
): Promise<{
  ok: boolean;
  sampleLine?: string;
  resolvedModel?: string;
  error?: string;
  code?: AiErrorCode;
}> {
  try {
    const res = await runRawPromptWithMeta(
      config,
      'Reply with exactly one interesting 7-to-12-word verified science fact ending with a period. Plain text only.',
    );
    const raw = res.text;
    const lines = parseAiLineBatch(raw, 1);
    const fallbackLine = raw.split(/\r?\n/)[0]?.trim() ?? '';
    const sample = lines[0] ?? validateCurtainLine(fallbackLine, { minWords: 4, maxWords: 18 });
    if (!sample) {
      return {
        ok: false,
        code: 'empty',
        error: 'Connected, but response format did not match a short sentence.',
      };
    }
    return {
      ok: true,
      sampleLine: sample,
      resolvedModel: res.resolvedModel,
    };
  } catch (err) {
    if (err instanceof AiProviderError) {
      return { ok: false, code: err.code, error: err.message };
    }
    return {
      ok: false,
      code: 'network',
      error: err instanceof Error ? err.message : 'Connection failed.',
    };
  }
}


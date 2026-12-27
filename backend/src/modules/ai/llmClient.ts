import type { AiConfig } from '../../config/env.js';

export interface LlmPrompt {
  system: string;
  user: string;
  maxTokens?: number;
  temperature?: number;
  jsonMode?: boolean;
}

export interface LlmClient {
  readonly providerName: string;
  readonly isExternal: boolean;
  complete(prompt: LlmPrompt): Promise<string | null>;
}

interface ResolvedProvider {
  name: 'gemini' | 'groq' | 'openrouter' | 'openai';
  apiKey: string;
  model: string;
}

function resolveProvider(ai: AiConfig): ResolvedProvider | null {
  if (ai.provider === 'mock') {
    return null;
  }

  const candidates: ResolvedProvider[] = [];
  if (ai.provider === 'auto' || ai.provider === 'gemini') {
    if (ai.geminiApiKey) {
      candidates.push({ name: 'gemini', apiKey: ai.geminiApiKey, model: ai.geminiModel });
    }
  }
  if (ai.provider === 'auto' || ai.provider === 'groq') {
    if (ai.groqApiKey) {
      candidates.push({ name: 'groq', apiKey: ai.groqApiKey, model: ai.groqModel });
    }
  }
  if (ai.provider === 'auto' || ai.provider === 'openrouter') {
    if (ai.openrouterApiKey) {
      candidates.push({
        name: 'openrouter',
        apiKey: ai.openrouterApiKey,
        model: ai.openrouterModel,
      });
    }
  }
  if (ai.provider === 'auto' || ai.provider === 'openai') {
    if (ai.openaiApiKey) {
      candidates.push({ name: 'openai', apiKey: ai.openaiApiKey, model: ai.openaiModel });
    }
  }

  return candidates[0] ?? null;
}

export class HttpLlmClient implements LlmClient {
  readonly providerName: string;
  readonly isExternal: boolean;

  constructor(
    private readonly resolved: ResolvedProvider | null,
    private readonly timeoutMs: number
  ) {
    this.providerName = resolved?.name ?? 'grounded-fallback';
    this.isExternal = resolved !== null;
  }

  async complete(prompt: LlmPrompt): Promise<string | null> {
    if (!this.resolved) {
      return null;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      if (this.resolved.name === 'gemini') {
        return await this.callGemini(this.resolved, prompt, controller.signal);
      }
      return await this.callOpenAiCompatible(this.resolved, prompt, controller.signal);
    } catch (error) {
      console.warn(
        `[ai:${this.resolved.name}] Request failed, using grounded fallback:`,
        error instanceof Error ? error.message : error
      );
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async callGemini(
    provider: ResolvedProvider,
    prompt: LlmPrompt,
    signal: AbortSignal
  ): Promise<string | null> {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      provider.model
    )}:generateContent?key=${encodeURIComponent(provider.apiKey)}`;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: prompt.system }] },
        contents: [{ role: 'user', parts: [{ text: prompt.user }] }],
        generationConfig: {
          temperature: prompt.temperature ?? 0.2,
          maxOutputTokens: prompt.maxTokens ?? 256,
          ...(prompt.jsonMode ? { responseMimeType: 'application/json' } : {}),
        },
      }),
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
  }

  private async callOpenAiCompatible(
    provider: ResolvedProvider,
    prompt: LlmPrompt,
    signal: AbortSignal
  ): Promise<string | null> {
    const urlMap: Record<'groq' | 'openrouter' | 'openai', string> = {
      groq: 'https://api.groq.com/openai/v1/chat/completions',
      openrouter: 'https://openrouter.ai/api/v1/chat/completions',
      openai: 'https://api.openai.com/v1/chat/completions',
    };
    const url = urlMap[provider.name as 'groq' | 'openrouter' | 'openai'];

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${provider.apiKey}`,
      },
      signal,
      body: JSON.stringify({
        model: provider.model,
        temperature: prompt.temperature ?? 0.2,
        max_tokens: prompt.maxTokens ?? 256,
        ...(prompt.jsonMode ? { response_format: { type: 'json_object' } } : {}),
        messages: [
          { role: 'system', content: prompt.system },
          { role: 'user', content: prompt.user },
        ],
      }),
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content?.trim() || null;
  }
}

export function createLlmClient(ai: AiConfig): LlmClient {
  return new HttpLlmClient(resolveProvider(ai), ai.timeoutMs);
}

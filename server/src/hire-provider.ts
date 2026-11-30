import { openrouterBody, openrouterChain, type AiProvider } from './ai.js';

type Provider = 'gemini' | 'anthropic' | 'openai' | 'openrouter' | 'ollama';
const cooldown = new Map<Provider, number>();
export class HireInvalidResponse extends Error {}

function providers(fallbackModel: string) {
  const env = process.env;
  const gemini = env.GEMINI_API_KEY || env.GOOGLE_API_KEY;
  return [
    { name: 'openai', key: env.OPENAI_API_KEY, model: env.HIRE_OPENAI_MODEL || 'gpt-4.1-mini' },
    { name: 'gemini', key: gemini, model: env.HIRE_GEMINI_MODEL || 'gemini-3.5-flash-lite' },
    { name: 'anthropic', key: env.ANTHROPIC_API_KEY, model: env.HIRE_ANTHROPIC_MODEL || fallbackModel },
    ...(!env.OPENAI_API_KEY && !gemini && !env.ANTHROPIC_API_KEY && env.OPENROUTER_API_KEY
      ? openrouterChain(fallbackModel).map((model) => ({ name: 'openrouter' as const, key: env.OPENROUTER_API_KEY, model }))
      : []),
    { name: 'ollama', key: env.HIRE_LOCAL_MODEL, model: env.HIRE_LOCAL_MODEL || '' },
  ] as const;
}

const localMode = () => process.env.HIRE_LOCAL_ONLY === '1';

export const hireAvailability = () => ({
  enabled: providers('').some((p) => !!p.key && (!localMode() || p.name === 'ollama')),
  localOnBudget: !!process.env.HIRE_LOCAL_MODEL,
});

function ollamaChatUrl() {
  const url = new URL(process.env.HIRE_LOCAL_URL || 'http://127.0.0.1:11434');
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  const railway = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.railway\.internal$/i.test(url.hostname);
  if ((!loopback && !railway) || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Ollama requires a loopback or Railway private endpoint');
  }
  return new URL('/api/chat', url).href;
}

class ProviderError extends Error {
  constructor(readonly status: number, readonly retryAfter: string | null) {
    super(`HTTP ${status}`);
  }
}

async function jsonRequest(url: string, body: object, headers: Record<string, string>, timeout: number) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
    redirect: 'error',
  });
  if (!response.ok) {
    const retryAfter = response.headers?.get('retry-after') ?? null;
    await response.body?.cancel();
    throw new ProviderError(response.status, retryAfter);
  }
  return response.json();
}

function retryDelay(value: string | null): number {
  const seconds = value === null ? NaN : Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : value ? Date.parse(value) - Date.now() : NaN;
  return Number.isFinite(ms) ? Math.max(1000, ms) : 60_000;
}

export const hireProvider: AiProvider = async (fallbackModel, system, messages, maxTokens, options) => {
  const failures: string[] = [];
  let invalid = false;
  const deadline = Date.now() + 60_000;
  const localOnly = options.localOnly || localMode();
  for (const { name, key, model } of providers(fallbackModel)) {
    if (!key || (localOnly && name !== 'ollama') || (cooldown.get(name) ?? 0) > Date.now()) continue;
    const timeout = name === 'ollama' ? 240_000 : Math.min(19_000, deadline - Date.now());
    if (timeout <= 0) continue;
    const chat = [{ role: 'system', content: system }, ...messages];
    try {
      let text: unknown;
      let tokens_in = 0;
      let tokens_out = 0;
      let cost: number | null = null;
      switch (name) {
        case 'gemini': {
          const data = await jsonRequest(
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
            {
              systemInstruction: { parts: [{ text: system }] },
              contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
              generationConfig: { responseMimeType: 'application/json', maxOutputTokens: maxTokens },
            }, { 'x-goog-api-key': key }, timeout);
          text = data.candidates?.[0]?.content?.parts?.filter((p: { thought?: boolean }) => !p.thought).map((p: { text?: string }) => p.text ?? '').join('');
          tokens_in = data.usageMetadata?.promptTokenCount || 0;
          tokens_out = (data.usageMetadata?.candidatesTokenCount || 0) + (data.usageMetadata?.thoughtsTokenCount || 0);
          break;
        }
        case 'anthropic': {
          const data = await jsonRequest('https://api.anthropic.com/v1/messages',
            { model, system, messages, max_tokens: maxTokens },
            { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, timeout);
          text = data.content?.map((p: { type: string; text?: string }) => p.type === 'text' ? p.text : '').join('');
          tokens_in = data.usage?.input_tokens || 0;
          tokens_out = data.usage?.output_tokens || 0;
          break;
        }
        case 'openai':
        case 'openrouter': {
          const direct = name === 'openai';
          const body = direct
            ? { model, messages: chat, max_completion_tokens: maxTokens }
            : openrouterBody(model, { shared: '', specific: system }, messages, maxTokens, options.think);
          const data = await jsonRequest(direct ? 'https://api.openai.com/v1/chat/completions' : 'https://openrouter.ai/api/v1/chat/completions',
            { ...body, response_format: { type: 'json_object' } },
            { authorization: `Bearer ${key}` }, timeout);
          text = data.choices?.[0]?.message?.content;
          tokens_in = data.usage?.prompt_tokens || 0;
          tokens_out = data.usage?.completion_tokens || 0;
          if (!direct && typeof data.usage?.cost === 'number') cost = data.usage.cost;
          break;
        }
        case 'ollama': {
          const data = await jsonRequest(ollamaChatUrl(), { model, messages: chat, format: options.jsonSchema ?? 'json', stream: false, think: false, options: { num_predict: maxTokens } }, {}, timeout);
          text = data.message?.content;
          tokens_in = data.prompt_eval_count || 0;
          tokens_out = data.eval_count || 0;
          cost = 0;
          break;
        }
      }
      if (typeof text !== 'string' || !text.trim() || (options.validate && !options.validate(text))) {
        invalid = true;
        failures.push(`${name}:invalid_response`);
        continue;
      }
      return { text, tokens_in, tokens_out, cost, model: name === 'openrouter' ? model : `${name}:${model}` };
    } catch (error) {
      const status = error instanceof ProviderError ? error.status : null;
      if (name !== 'ollama' && error instanceof ProviderError && (status === 402 || status === 429)) {
        cooldown.set(name, Date.now() + retryDelay(error.retryAfter));
      }
      const failure = status ? `HTTP ${status}` : error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'unavailable';
      failures.push(`${name}:${failure}`);
    }
  }
  const message = failures.join(', ') || 'No available hire model';
  if (invalid) throw new HireInvalidResponse(message);
  throw new Error(message);
};

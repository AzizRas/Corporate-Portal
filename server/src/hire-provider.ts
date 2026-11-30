import { openrouterBody, openrouterChain, type AiProvider } from './ai.js';

type Provider = 'gemini' | 'anthropic' | 'openai' | 'openrouter' | 'ollama';
type FailureReason = 'billing' | 'rate_limit' | 'authentication' | 'permission' | 'model_missing' | 'invalid_request' |
  'provider_error' | 'invalid_response' | 'timeout' | 'dns' | 'connection' | 'invalid_endpoint' | 'memory' | 'busy' | 'network';
export type HireFailure = { provider: Provider; model: string; reason: FailureReason; status?: number; retry_at?: number };
const cooldown = new Map<Provider, { until: number; reason: FailureReason; status: number }>();

export class HireProviderFailure extends Error {
  constructor(readonly failures: HireFailure[]) {
    super(failures.map(({ provider, model, reason, status }) => `${provider}:${model}:${reason}${status ? ` (HTTP ${status})` : ''}`).join(', ') || 'No available hire model');
  }
}
export class HireInvalidResponse extends HireProviderFailure {}
class InvalidOllamaEndpoint extends Error {}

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
  let url: URL;
  try { url = new URL(process.env.HIRE_LOCAL_URL || 'http://127.0.0.1:11434'); }
  catch { throw new InvalidOllamaEndpoint(); }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  const railway = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.railway\.internal$/i.test(url.hostname);
  if ((!loopback && !railway) || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new InvalidOllamaEndpoint();
  }
  return new URL('/api/chat', url).href;
}

class ProviderError extends Error {
  constructor(readonly status: number, readonly retryAfter: string | null, readonly reason: FailureReason) {
    super(`HTTP ${status}`);
  }
}

// Provider text may contain the request or secrets. Classify it locally and keep only the categorical reason.
function httpFailure(status: number, body: any): FailureReason {
  const error = body?.error;
  const detail = typeof error === 'string' ? error : `${error?.code ?? ''} ${error?.type ?? ''} ${error?.message ?? ''}`;
  if (status === 402 || /credit[_ ]balance|insufficient[_ ]quota|billing|payment required|spend limit/i.test(detail)) return 'billing';
  if (status === 429 || /rate[_ ]limit/i.test(detail)) return 'rate_limit';
  if (status === 401 || /api[_ ]key[_ ]invalid|api key not valid|invalid api key|invalid x-api-key|user not found/i.test(detail)) return 'authentication';
  if (status === 403) return 'permission';
  if (status === 404 || /model[_ ]not[_ ]found|model.{0,80}(not found|does not exist)/i.test(detail)) return 'model_missing';
  if (/out of memory|insufficient memory|requires more system memory|failed to allocate/i.test(detail)) return 'memory';
  if (status === 408 || status === 504 || /timed out|timeout/i.test(detail)) return 'timeout';
  if (status === 503 || status === 529 || /overload|too many requests/i.test(detail)) return 'busy';
  return status < 500 ? 'invalid_request' : 'provider_error';
}

function failureReason(error: unknown): FailureReason {
  if (error instanceof ProviderError) return error.reason;
  if (error instanceof InvalidOllamaEndpoint) return 'invalid_endpoint';
  if (error instanceof SyntaxError) return 'invalid_response';
  if (error instanceof Error) {
    if (error.name === 'TimeoutError') return 'timeout';
    const code = (error.cause as { code?: string } | undefined)?.code;
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'dns';
    if (code === 'ECONNREFUSED' || code === 'ECONNRESET') return 'connection';
    if (code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') return 'timeout';
  }
  return 'network';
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
    const error = await response.json().catch(() => null);
    throw new ProviderError(response.status, retryAfter, httpFailure(response.status, error));
  }
  return response.json();
}

function retryDelay(value: string | null): number {
  const seconds = value === null ? NaN : Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : value ? Date.parse(value) - Date.now() : NaN;
  return Number.isFinite(ms) ? Math.max(1000, ms) : 60_000;
}

export const hireProvider = async (
  ...[fallbackModel, system, messages, maxTokens, options, failures = []]: [...Parameters<AiProvider>, HireFailure[]?]
): ReturnType<AiProvider> => {
  const deadline = Date.now() + 60_000;
  const localOnly = options.localOnly || localMode();
  for (const { name, key, model } of providers(fallbackModel)) {
    if (!key || (localOnly && name !== 'ollama')) continue;
    const label = /^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,100}$/.test(model) ? model : '';
    const cooling = cooldown.get(name);
    if (cooling && cooling.until > Date.now()) {
      failures.push({ provider: name, model: label, reason: cooling.reason, status: cooling.status, retry_at: cooling.until });
      continue;
    }
    const timeout = name === 'ollama' ? 240_000 : Math.min(19_000, deadline - Date.now());
    if (timeout <= 0) { failures.push({ provider: name, model: label, reason: 'timeout' }); continue; }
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
        failures.push({ provider: name, model: label, reason: 'invalid_response' });
        continue;
      }
      return { text, tokens_in, tokens_out, cost, model: name === 'openrouter' ? model : `${name}:${model}` };
    } catch (error) {
      const reason = failureReason(error);
      const status = error instanceof ProviderError ? error.status : undefined;
      let retry_at: number | undefined;
      if (name !== 'ollama' && error instanceof ProviderError && (reason === 'billing' || reason === 'rate_limit')) {
        retry_at = Date.now() + retryDelay(error.retryAfter);
        cooldown.set(name, { until: retry_at, reason, status: error.status });
      }
      failures.push({ provider: name, model: label, reason, status, retry_at });
    }
  }
  if (failures.some((failure) => failure.reason === 'invalid_response')) throw new HireInvalidResponse(failures);
  throw new HireProviderFailure(failures);
};

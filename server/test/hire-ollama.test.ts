import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HireProviderFailure, hireAvailability, hireProvider } from '../src/hire-provider.js';

test('Naym uses private Ollama without sending data to configured cloud providers in local-only mode', async (t) => {
  const env = process.env;
  t.after(() => { process.env = env; });
  process.env = {
    ...env,
    HIRE_LOCAL_ONLY: '1',
    HIRE_LOCAL_MODEL: 'qwen3:4b',
    HIRE_LOCAL_URL: 'http://ollama.railway.internal:11434',
    OPENAI_API_KEY: 'test-key',
  };
  const calls = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'http://ollama.railway.internal:11434/api/chat');
    assert.equal(init.redirect, 'error');
    assert.equal(JSON.parse(String(init.body)).model, 'qwen3:4b');
    return Response.json({ message: { content: '{"ok":true}' } });
  });
  assert.equal(hireAvailability().enabled, true);
  const result = await hireProvider('claude-sonnet-5', 'Return JSON', [], 100, { localOnly: false, think: false });
  assert.equal(result.model, 'ollama:qwen3:4b');
  assert.equal(result.cost, 0);
  assert.equal(calls.mock.callCount(), 1);
});

test('Naym declines public Ollama endpoints before sending a request', async (t) => {
  const env = process.env;
  t.after(() => { process.env = env; });
  process.env = {
    ...env,
    HIRE_LOCAL_ONLY: '1',
    HIRE_LOCAL_MODEL: 'qwen3:4b',
    HIRE_LOCAL_URL: 'https://ollama.railway.internal.example.com',
  };
  const calls = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  await assert.rejects(hireProvider('claude-sonnet-5', 'Return JSON', [], 100, { localOnly: false, think: false }), /ollama:qwen3:4b:invalid_endpoint/);
  assert.equal(calls.mock.callCount(), 0);
});

test('Ollama diagnostics preserve the HTTP status and hide the raw server error', async (t) => {
  const env = process.env;
  t.after(() => { process.env = env; });
  process.env = { ...env, HIRE_LOCAL_ONLY: '1', HIRE_LOCAL_MODEL: 'qwen3:4b' };
  t.mock.method(globalThis, 'fetch', async () => Response.json(
    { error: 'Model requires more system memory. PRIVATE_PROVIDER_TEXT' }, { status: 500 },
  ));
  await assert.rejects(hireProvider('claude-sonnet-5', 'Return JSON', [], 100, { localOnly: false, think: false }),
    (error: unknown) => {
      assert.ok(error instanceof HireProviderFailure);
      assert.deepEqual(error.failures, [{ provider: 'ollama', model: 'qwen3:4b', reason: 'memory', status: 500, retry_at: undefined }]);
      assert.ok(!error.message.includes('PRIVATE_PROVIDER_TEXT'));
      return true;
    });
});

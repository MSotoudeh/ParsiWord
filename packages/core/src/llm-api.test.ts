import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserLlmTransport, buildLlmRequest, parseLlmResponse, requestLlm, llmUrl, LlmError, MAX_LLM_RESPONSE_BYTES, type LlmConfig } from './llm-api';
const config: LlmConfig = { provider: 'openai', endpoint: 'https://api.openai.com/v1/', model: 'chosen-model', apiKey: 'private-test-key', maxTokens: 4096 };
const ok = (body: object) => ({ status: 200, body: JSON.stringify(body) });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
describe('direct model API', () => {
  it('sends only the selected Markdown and instruction, never surrounding documents', () => {
    const request = buildLlmRequest(config, 'متن انتخابی', 'اصلاح کن');
    expect(request.url).toBe('https://api.openai.com/v1/responses');
    expect(JSON.parse(request.body)).toMatchObject({ model: 'chosen-model', store: false, stream: false, max_output_tokens: 4096 });
    expect(JSON.parse(JSON.parse(request.body).input)).toEqual({ instruction: 'اصلاح کن', markdown: 'متن انتخابی' });
    expect(request.body).not.toContain('private-test-key');
  });
  it('builds distinct compatible and Claude Messages wire formats', () => {
    const compatible = buildLlmRequest({ ...config, provider: 'compatible', endpoint: 'http://127.0.0.1:11434/v1', apiKey: '' }, 'text', 'edit');
    expect(compatible.url).toBe('http://127.0.0.1:11434/v1/chat/completions');
    expect(compatible.headers.Authorization).toBeUndefined();
    expect(JSON.parse(compatible.body).messages[1].role).toBe('user');
    const claude = buildLlmRequest({ ...config, provider: 'anthropic', endpoint: 'https://api.anthropic.com/v1' }, 'text', 'edit');
    expect(claude.headers).toMatchObject({ 'x-api-key': 'private-test-key', 'anthropic-version': '2023-06-01' });
    expect(claude.headers.Authorization).toBeUndefined();
    expect(JSON.parse(claude.body)).toMatchObject({ max_tokens: 4096, stream: false });
  });
  it.each(['http://external.example/v1', 'https://user:pass@example.com/v1', 'https://host/v1?key=x', 'https://host/v1#part', 'file:///v1'])('rejects unsafe base URL %s', endpoint => {
    expect(() => llmUrl('compatible', endpoint)).toThrow(LlmError);
  });
  it('rejects oversized input, empty instructions, invalid token limits and header injection before sending', () => {
    for (const [settings, text, instruction] of [[config, 'x'.repeat(30001), 'edit'], [config, 'text', ''], [{ ...config, maxTokens: NaN }, 'text', 'edit'], [{ ...config, apiKey: 'key\r\nInjected: yes' }, 'text', 'edit']] as const) {
      expect(() => buildLlmRequest(settings, text, instruction)).toThrow(LlmError);
    }
  });
  it('extracts assistant output while ignoring reasoning and preserving exact Markdown', () => {
    const text = '\n# متن\n\n```ts\nconst x = 1;\n```\n';
    expect(parseLlmResponse('openai', ok({ status: 'completed', output: [{ type: 'reasoning', summary: [] }, { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }] }))).toBe(text);
    expect(parseLlmResponse('anthropic', ok({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: 'hidden' }, { type: 'text', text }] }))).toBe(text);
    expect(parseLlmResponse('compatible', ok({ choices: [{ finish_reason: 'stop', message: { content: text } }] }))).toBe(text);
  });
  it.each([
    ['openai', { status: 'incomplete', output: [] }, 'incomplete'],
    ['openai', { status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'refusal', refusal: 'no' }] }] }, 'refused'],
    ['anthropic', { stop_reason: 'max_tokens', content: [{ type: 'text', text: 'partial' }] }, 'incomplete'],
    ['compatible', { choices: [{ finish_reason: 'length', message: { content: 'partial' } }] }, 'incomplete'],
    ['compatible', { choices: [{ finish_reason: 'stop', message: { content: '' } }] }, 'response'],
  ] as const)('rejects unusable %s response', (provider, response, code) => {
    expect(() => parseLlmResponse(provider, ok(response))).toThrow(expect.objectContaining({ code }));
  });
  it('classifies errors without displaying raw server text or keys', async () => {
    for (const [status, code] of [[401, 'auth'], [403, 'auth'], [429, 'rate'], [500, 'server'], [302, 'server']] as const) {
      expect(() => parseLlmResponse('openai', { status, body: 'private-test-key' })).toThrow(expect.objectContaining({ code }));
    }
    await expect(requestLlm(config, 'text', 'edit', new AbortController().signal, async () => { throw new Error('private-test-key'); })).rejects.toMatchObject({ code: 'network', message: 'network' });
  });
  it('does not send an already-cancelled request or accept late text from an aborted transport', async () => {
    const controller = new AbortController(); controller.abort();
    const transport = vi.fn();
    await expect(requestLlm(config, 'text', 'edit', controller.signal, transport)).rejects.toMatchObject({ code: 'cancelled' });
    expect(transport).not.toHaveBeenCalled();
    const active = new AbortController();
    await expect(requestLlm(config, 'text', 'edit', active.signal, async () => { active.abort(); return ok({ status: 'completed', output: [] }); })).rejects.toMatchObject({ code: 'cancelled' });
  });
  it('aborts a timed-out transport without retrying a paid request', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const pending = requestLlm(config, 'text', 'edit', new AbortController().signal, (_request, signal) => new Promise((_resolve, reject) => {
      calls++; signal.addEventListener('abort', () => reject(new Error('aborted')));
    }));
    const assertion = expect(pending).rejects.toMatchObject({ code: 'timeout' });
    await vi.advanceTimersByTimeAsync(60001); await assertion;
    expect(calls).toBe(1);
  });
  it('omits cookies/referrer, forbids redirects and caps response bytes while streaming', async () => {
    const fetch = vi.fn(async () => new Response(new Uint8Array(MAX_LLM_RESPONSE_BYTES + 1)));
    vi.stubGlobal('fetch', fetch);
    await expect(browserLlmTransport(buildLlmRequest(config, 'text', 'edit'), new AbortController().signal)).rejects.toMatchObject({ code: 'too-large' });
    expect(fetch.mock.calls[0]).toEqual(expect.arrayContaining([expect.objectContaining({ redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' })]));
  });
});

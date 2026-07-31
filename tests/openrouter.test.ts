import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OPENROUTER_LUNA_REQUEST_TIMEOUT_MS,
  OPENROUTER_REQUEST_TIMEOUT_MS,
  OPENROUTER_WARMUP_TIMEOUT_MS,
  translateWithOpenRouter,
  warmOpenRouterConnection,
} from '../src/core/providers/openrouter';
import type { TranslationBatchRequest } from '../src/shared/types';

const ORIGINAL_FETCH = global.fetch;

const BASE_REQUEST: TranslationBatchRequest = {
  provider: 'openrouter',
  apiKey: 'test-key',
  model: 'google/gemini-3.1-flash-lite-preview',
  sourceLanguage: 'en',
  targetLanguage: 'ja',
  style: 'auto',
  contentMode: 'text',
  context: {
    pageTitle: 'Test page',
    pageDescription: '',
    pageUrl: 'https://example.com',
    sourceLanguage: 'en',
    targetLanguage: 'ja',
  },
  fragments: ['Hello world'],
};

describe('translateWithOpenRouter', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('fetch', ORIGINAL_FETCH);
  });

  it('recovers when the model appends text after a valid JSON payload', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: '{"translations":["こんにちは"]}\nI kept the JSON minimal as requested.',
              },
            },
          ],
          usage: {
            prompt_tokens: 10,
            completion_tokens: 5,
            total_tokens: 15,
          },
        }),
      })),
    );

    const result = await translateWithOpenRouter(BASE_REQUEST);

    expect(result.translations).toEqual(['こんにちは']);
    expect(result.usage).toEqual({
      promptTokens: 10,
      completionTokens: 5,
      totalTokens: 15,
    });
  });

  it('recovers when the model wraps JSON in markdown fences', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: '```json\n{"translations":["数式を保ったまま翻訳します。"]}\n```',
              },
            },
          ],
        }),
      })),
    );

    const result = await translateWithOpenRouter(BASE_REQUEST);

    expect(result.translations).toEqual(['数式を保ったまま翻訳します。']);
  });

  it('accepts id-tagged translation objects and restores the requested order', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content:
                  '{"translations":[{"i":"1","t":"第二"},{"i":"0","t":"第一"}]}',
              },
            },
          ],
        }),
      })),
    );

    const result = await translateWithOpenRouter({
      ...BASE_REQUEST,
      fragments: ['First', 'Second'],
      fragmentIds: ['0', '1'],
    });

    expect(result.translations).toEqual(['第一', '第二']);
  });

  it('accepts ordered translation objects without ids', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: '{"translations":[{"text":"第一"},{"translation":"第二"}]}',
              },
            },
          ],
        }),
      })),
    );

    const result = await translateWithOpenRouter({
      ...BASE_REQUEST,
      fragments: ['First', 'Second'],
    });

    expect(result.translations).toEqual(['第一', '第二']);
  });

  it('accepts root arrays of translation objects with numeric indexes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: '[{"index":1,"content":"第二"},{"index":0,"content":"第一"}]',
              },
            },
          ],
        }),
      })),
    );

    const result = await translateWithOpenRouter({
      ...BASE_REQUEST,
      fragments: ['First', 'Second'],
      fragmentIds: ['0', '1'],
    });

    expect(result.translations).toEqual(['第一', '第二']);
  });

  it('times out stalled provider requests', async () => {
    vi.useFakeTimers();

    vi.stubGlobal(
      'fetch',
      vi.fn((_, init?: RequestInit) => {
        return new Promise((_, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortError = new Error('The request was aborted.');
            abortError.name = 'AbortError';
            reject(abortError);
          });
        });
      }),
    );

    const resultPromise = translateWithOpenRouter(BASE_REQUEST);
    const assertion = expect(resultPromise).rejects.toThrow('OpenRouter request timed out.');
    await vi.advanceTimersByTimeAsync(OPENROUTER_REQUEST_TIMEOUT_MS + 10);
    await assertion;
  });

  it('treats an external abort signal as cancellation instead of timeout', async () => {
    const controller = new AbortController();

    vi.stubGlobal(
      'fetch',
      vi.fn((_, init?: RequestInit) => {
        return new Promise((_, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortError = new Error('The request was aborted.');
            abortError.name = 'AbortError';
            reject(abortError);
          });
        });
      }),
    );

    const resultPromise = translateWithOpenRouter(BASE_REQUEST, {
      signal: controller.signal,
    });
    controller.abort();

    await expect(resultPromise).rejects.toThrow('Cancelled. Start a new run when ready.');
  });

  it('adds a bounded max_tokens value and returns the provider finish reason', async () => {
    let requestBody: Record<string, unknown> | undefined;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (_, init?: RequestInit) => {
        requestBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return {
          ok: true,
          json: async () => ({
            choices: [
              {
                finish_reason: 'length',
                message: {
                  content: '{"translations":["こんにちは"]}',
                },
              },
            ],
          }),
        };
      }),
    );

    const result = await translateWithOpenRouter({
      ...BASE_REQUEST,
      fragments: ['Hello world', 'Another short fragment'],
    });

    expect(requestBody?.max_tokens).toEqual(expect.any(Number));
    expect(Number(requestBody?.max_tokens)).toBeGreaterThan(0);
    expect(Number(requestBody?.max_tokens)).toBeLessThanOrEqual(6000);
    expect(result.finishReason).toBe('length');
  });

  it('uses strict structured output and disables reasoning for Luna translation batches', async () => {
    let requestBody: Record<string, any> | undefined;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (_, init?: RequestInit) => {
        requestBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return {
          ok: true,
          json: async () => ({
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content:
                    '{"translations":[{"i":"0","t":"第一"},{"i":"1","t":"第二"}]}',
                },
              },
            ],
          }),
        };
      }),
    );

    const result = await translateWithOpenRouter({
      ...BASE_REQUEST,
      model: 'openai/gpt-5.6-luna',
      fragments: ['First', 'Second'],
      fragmentIds: ['0', '1'],
    });

    expect(result.translations).toEqual(['第一', '第二']);
    expect(requestBody?.reasoning).toEqual({ effort: 'none', exclude: true });
    expect(requestBody?.seed).toBe(0);
    expect(requestBody).not.toHaveProperty('temperature');
    expect(requestBody?.response_format).toMatchObject({
      type: 'json_schema',
      json_schema: {
        strict: true,
        schema: {
          properties: {
            translations: {
              minItems: 2,
              maxItems: 2,
              items: {
                required: ['i', 't'],
                properties: {
                  i: { enum: ['0', '1'] },
                },
              },
            },
          },
        },
      },
    });
  });

  it('allows Luna requests more time before aborting', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn((_, init?: RequestInit) =>
        new Promise((_, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortError = new Error('The request was aborted.');
            abortError.name = 'AbortError';
            reject(abortError);
          });
        }),
      ),
    );

    const resultPromise = translateWithOpenRouter({
      ...BASE_REQUEST,
      model: 'openai/gpt-5.6-luna',
    });
    const assertion = expect(resultPromise).rejects.toThrow('OpenRouter request timed out.');

    await vi.advanceTimersByTimeAsync(OPENROUTER_REQUEST_TIMEOUT_MS + 10);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(
      OPENROUTER_LUNA_REQUEST_TIMEOUT_MS - OPENROUTER_REQUEST_TIMEOUT_MS,
    );
    await assertion;
  });

  it('uses a compact system prompt without repeating page metadata', async () => {
    let requestBody: Record<string, unknown> | undefined;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (_, init?: RequestInit) => {
        requestBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return {
          ok: true,
          json: async () => ({
            choices: [
              {
                message: {
                  content: '{"translations":["<p>こんにちは</p>"]}',
                },
              },
            ],
          }),
        };
      }),
    );

    await translateWithOpenRouter({
      ...BASE_REQUEST,
      contentMode: 'html',
      style: 'source-like',
      fragments: ['<p>Hello world</p>'],
    });

    const messages = (requestBody?.messages ?? []) as Array<{ content?: string }>;
    const systemPrompt = messages[0]?.content ?? '';

    expect(systemPrompt).not.toContain('Page:');
    expect(systemPrompt).not.toContain(BASE_REQUEST.context.pageTitle);
    expect(systemPrompt).toContain('Return JSON: {"translations"');
    expect(systemPrompt.length).toBeLessThan(900);
  });

  it('includes section context and glossary only when provided', async () => {
    let requestBody: Record<string, unknown> | undefined;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (_, init?: RequestInit) => {
        requestBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return {
          ok: true,
          json: async () => ({
            choices: [
              {
                message: {
                  content: '{"translations":["表現論"]}',
                },
              },
            ],
          }),
        };
      }),
    );

    await translateWithOpenRouter({
      ...BASE_REQUEST,
      fragments: ['Representation theory'],
      sectionContext: 'Mathematics > Algebra',
      glossary: [
        {
          source: 'representation',
          target: '表現',
        },
      ],
      terminology: [
        { source: 'representation theory', action: 'translate' },
        { source: 'OpenBrain', action: 'preserve' },
      ],
      maxOutputTokens: 321,
    });

    const messages = (requestBody?.messages ?? []) as Array<{ content?: string }>;
    const systemPrompt = messages[0]?.content ?? '';
    const userPayload = JSON.parse(String(messages[1]?.content ?? '{}')) as {
      s?: string;
      g?: Array<{ source: string; target: string }>;
      k?: Array<{ s: string; a: 'translate' | 'preserve' }>;
      f?: string[];
    };

    expect(systemPrompt).toContain('Follow every g (glossary) source -> target entry exactly');
    expect(systemPrompt).toContain('For a=translate, translate every occurrence consistently');
    expect(userPayload.s).toBe('Mathematics > Algebra');
    expect(userPayload.g).toEqual([
      {
        source: 'representation',
        target: '表現',
      },
    ]);
    expect(userPayload.k).toEqual([
      { s: 'representation theory', a: 'translate' },
      { s: 'OpenBrain', a: 'preserve' },
    ]);
    expect(userPayload.f).toEqual(['Representation theory']);
    expect(requestBody?.max_tokens).toBeGreaterThanOrEqual(321);
  });

  it('turns truncated length responses into an output-limit error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          choices: [
            {
              finish_reason: 'length',
              message: {
                content: '{"translations":["途中まで',
              },
            },
          ],
        }),
      })),
    );

    await expect(translateWithOpenRouter(BASE_REQUEST)).rejects.toThrow(
      'Provider response reached output limit.',
    );
  });

  it('includes compact diagnostics when the provider returns an invalid payload shape', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: '{"translations":[{"oops":"missing text"}]}',
              },
            },
          ],
        }),
      })),
    );

    await expect(translateWithOpenRouter(BASE_REQUEST)).rejects.toThrow(
      /invalid translations payload.*candidateCount.*parsedSummary.*excerpt/i,
    );
  });

  it('tells the provider to preserve protected placeholder markers', async () => {
    let requestBody: Record<string, unknown> | undefined;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (_, init?: RequestInit) => {
        requestBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return {
          ok: true,
          json: async () => ({
            choices: [
              {
                message: {
                  content: '{"translations":["[[t0]]表現論[[/t0]]"]}',
                },
              },
            ],
          }),
        };
      }),
    );

    await translateWithOpenRouter({
      ...BASE_REQUEST,
      fragments: ['[[t0]]Representation theory[[/t0]]'],
      hasProtectedMarkers: true,
    });

    const messages = (requestBody?.messages ?? []) as Array<{ content?: string }>;
    const systemPrompt = messages[0]?.content ?? '';

    expect(systemPrompt).toContain('[[t0]]');
    expect(systemPrompt).toContain('[[x0]]');
    expect(systemPrompt).toContain('exactly once');
    expect(systemPrompt).toContain('output is invalid if any marker is missing');
  });

  it('includes page register, fragment roles, and continuation context in the request contract', async () => {
    let requestBody: Record<string, unknown> | undefined;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (_, init?: RequestInit) => {
        requestBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return {
          ok: true,
          json: async () => ({
            choices: [
              {
                message: {
                  content: '{"translations":["注","本文です。"]}',
                },
              },
            ],
          }),
        };
      }),
    );

    await translateWithOpenRouter({
      ...BASE_REQUEST,
      fragments: ['Remark.', 'The statement continues here.'],
      fragmentRoles: ['label', 'prose'],
      precedingContexts: [null, 'Remark.'],
      pageRegister: 'plain',
    });

    const messages = (requestBody?.messages ?? []) as Array<{ content?: string }>;
    const systemPrompt = messages[0]?.content ?? '';
    const userPayload = JSON.parse(String(messages[1]?.content ?? '[]')) as Array<Record<string, string>>;

    expect(systemPrompt).toContain('Use cohesive plain-form Japanese');
    expect(systemPrompt).toContain('does not mean ending every sentence with である');
    expect(systemPrompt).toContain('same sentence-ending pattern three times in succession');
    expect(systemPrompt).toContain('r=label');
    expect(systemPrompt).toContain('Do not add Japanese sentence punctuation to labels');
    expect(userPayload).toEqual([
      { t: 'Remark.', r: 'label' },
      { t: 'The statement continues here.', r: 'prose', p: 'Remark.' },
    ]);
  });

  it('adds trusted rhythm-repair guidance to the system prompt', async () => {
    let requestBody: Record<string, unknown> | undefined;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (_, init?: RequestInit) => {
        requestBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return {
          ok: true,
          json: async () => ({
            choices: [{ message: { content: '{"translations":["自然な訳文。"]}' } }],
          }),
        };
      }),
    );

    await translateWithOpenRouter({
      ...BASE_REQUEST,
      pageRegister: 'plain',
      qualityGuidance: 'QUALITY REPAIR: Preserve every fact and every [[marker]].',
    });

    const messages = (requestBody?.messages ?? []) as Array<{ content?: string }>;
    const systemPrompt = messages[0]?.content ?? '';
    expect(systemPrompt).toContain('QUALITY REPAIR: Preserve every fact');
    expect(systemPrompt).toContain('Use cohesive plain-form Japanese');
  });
});

describe('warmOpenRouterConnection', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('fetch', ORIGINAL_FETCH);
  });

  it('warms the OpenRouter connection against the models endpoint', async () => {
    let url = '';
    let method = '';
    let cacheMode = '';

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        url = String(input);
        method = String(init?.method ?? 'GET');
        cacheMode = String(init?.cache ?? '');
        return {
          ok: true,
          text: async () => '{"data":[]}',
        };
      }),
    );

    await expect(warmOpenRouterConnection()).resolves.toBeUndefined();
    expect(url).toContain('/api/v1/models');
    expect(method).toBe('GET');
    expect(cacheMode).toBe('no-store');
  });

  it('times out a stalled warmup request', async () => {
    vi.useFakeTimers();

    vi.stubGlobal(
      'fetch',
      vi.fn((_, init?: RequestInit) => {
        return new Promise((_, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortError = new Error('The request was aborted.');
            abortError.name = 'AbortError';
            reject(abortError);
          });
        });
      }),
    );

    const warmupPromise = warmOpenRouterConnection();
    const assertion = expect(warmupPromise).rejects.toThrow('OpenRouter warmup timed out.');
    await vi.advanceTimersByTimeAsync(OPENROUTER_WARMUP_TIMEOUT_MS + 10);
    await assertion;
  });
});

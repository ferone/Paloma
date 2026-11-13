import { describe, expect, it, vi } from 'vitest'
import { chat, chatStream, extractCitations, extractJson, httpErrorText } from './openrouter.js'

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })

const completion = {
  model: 'anthropic/claude-sonnet-4.6',
  choices: [
    {
      message: {
        content: '```json\n{"summary":"ok"}\n```',
        annotations: [
          { type: 'url_citation', url_citation: { url: 'https://www.reuters.com/markets/gold-1', title: 'Gold climbs' } },
          { type: 'other' },
        ],
      },
    },
  ],
  usage: { total_tokens: 1234, cost: 0.0123 },
}

describe('OpenRouter chat()', () => {
  it('returns text, citations, tokens and cost on success', async () => {
    const f = vi.fn(async () => ok(completion))
    const r = await chat([{ role: 'user', content: 'hi' }], { apiKey: 'k', model: 'anthropic/claude-sonnet-4.6:online', fetchImpl: f as unknown as typeof fetch })
    expect(r).toEqual({
      text: completion.choices[0].message.content,
      citations: [{ url: 'https://www.reuters.com/markets/gold-1', title: 'Gold climbs' }],
      model: 'anthropic/claude-sonnet-4.6',
      tokens: 1234,
      costUsd: 0.0123,
      finishReason: null,
    })
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer k')
    const sent = JSON.parse(String(init.body))
    // ':online' is sent as the equivalent, result-capped web plugin.
    expect(sent.model).toBe('anthropic/claude-sonnet-4.6')
    expect(sent.plugins).toEqual([{ id: 'web', max_results: 3 }])
    expect(sent.usage).toEqual({ include: true })
  })

  it('sends no web plugin for offline models and reports truncation', async () => {
    const f = vi.fn(async () => ok({ choices: [{ finish_reason: 'length', message: { content: '{"a":' } }] }))
    const r = await chat([], { apiKey: 'k', model: 'openai/gpt-5-mini', fetchImpl: f as unknown as typeof fetch })
    expect(r?.finishReason).toBe('length')
    const sent = JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body))
    expect(sent.model).toBe('openai/gpt-5-mini')
    expect(sent.plugins).toBeUndefined()
  })

  it('caps the thinking share so reasoning models leave room for the answer', async () => {
    const f = vi.fn(async () => ok({ choices: [{ message: { content: '{}' } }] }))
    await chat([], { apiKey: 'k', model: 'moonshotai/kimi-k3', maxTokens: 16000, fetchImpl: f as unknown as typeof fetch })
    const sent = JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body))
    expect(sent.max_tokens).toBe(16000)
    expect(sent.reasoning).toEqual({ max_tokens: 6400, exclude: true })
  })

  it('sends an Anthropic model no reasoning setting: OpenRouter would turn it into extended thinking with a 1,024-token floor and cut the reply', async () => {
    const f = vi.fn(async () => ok({ choices: [{ message: { content: '{}' } }] }))
    await chat([], { apiKey: 'k', model: 'anthropic/claude-sonnet-4.6', maxTokens: 1200, fetchImpl: f as unknown as typeof fetch })
    const sent = JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body))
    expect(sent.max_tokens).toBe(1200)
    expect(sent).not.toHaveProperty('reasoning')
    // the fallback model (Gemini thinks by default) keeps its cap
    await chat([], { apiKey: 'k', model: 'google/gemini-2.5-flash', maxTokens: 1200, fetchImpl: f as unknown as typeof fetch })
    const fallback = JSON.parse(String((f.mock.calls[1] as unknown as [string, RequestInit])[1].body))
    expect(fallback.reasoning).toEqual({ max_tokens: 480, exclude: true })
  })

  it('streams to an Anthropic model without a reasoning setting too', async () => {
    const body = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'))
        c.close()
      },
    })
    const f = vi.fn(async () => new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }))
    for await (const ev of chatStream([], { apiKey: 'k', model: 'anthropic/claude-sonnet-4.6', fetchImpl: f as unknown as typeof fetch })) void ev
    const sent = JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body))
    expect(sent).not.toHaveProperty('reasoning')
    expect(sent.stream).toBe(true)
  })

  it('returns null without a key and never calls fetch', async () => {
    const f = vi.fn()
    const onError = vi.fn()
    expect(await chat([], { apiKey: '', model: 'm/x', fetchImpl: f as unknown as typeof fetch, onError })).toBeNull()
    expect(f).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledWith('OPENROUTER_API_KEY is not set')
  })

  it('retries 429/5xx then returns null (never throws)', async () => {
    const f = vi.fn(async () => new Response('busy', { status: 503 }))
    const onError = vi.fn()
    const r = await chat([], { apiKey: 'k', model: 'm/x', retries: 2, backoffMs: 1, fetchImpl: f as unknown as typeof fetch, onError })
    expect(r).toBeNull()
    expect(f).toHaveBeenCalledTimes(3)
    expect(onError.mock.calls[0][0]).toContain('HTTP 503')
  })

  it('recovers when a retry succeeds', async () => {
    const f = vi.fn().mockResolvedValueOnce(new Response('', { status: 429 })).mockResolvedValueOnce(ok(completion))
    const r = await chat([], { apiKey: 'k', model: 'm/x', backoffMs: 1, fetchImpl: f as unknown as typeof fetch })
    expect(r?.tokens).toBe(1234)
  })

  it('does not retry other 4xx and survives network errors', async () => {
    const f400 = vi.fn(async () => new Response('bad model', { status: 400 }))
    expect(await chat([], { apiKey: 'k', model: 'm/x', backoffMs: 1, fetchImpl: f400 as unknown as typeof fetch })).toBeNull()
    expect(f400).toHaveBeenCalledTimes(1)
    const boom = vi.fn(async () => {
      throw new TypeError('fetch failed')
    })
    const onError = vi.fn()
    expect(await chat([], { apiKey: 'k', model: 'm/x', retries: 1, backoffMs: 1, fetchImpl: boom as unknown as typeof fetch, onError })).toBeNull()
    expect(boom).toHaveBeenCalledTimes(2)
    expect(onError).toHaveBeenCalledWith('fetch failed')
  })

  it('treats an empty completion as a failure', async () => {
    const f = vi.fn(async () => ok({ choices: [{ message: { content: '' } }] }))
    expect(await chat([], { apiKey: 'k', model: 'm/x', retries: 0, fetchImpl: f as unknown as typeof fetch })).toBeNull()
  })
})

describe('httpErrorText', () => {
  const credits = JSON.stringify({ error: { message: 'Insufficient credits. Add more using https://openrouter.ai/settings/credits', code: 402, metadata: { limit_source: 'openrouter_credits' } } })

  it("reads OpenRouter's own error message from its JSON body", () => {
    expect(httpErrorText(402, credits)).toBe('OpenRouter HTTP 402: Insufficient credits. Add more using https://openrouter.ai/settings/credits')
  })

  it('keeps a plain body (first 300 characters) and says nothing more for an empty one', () => {
    expect(httpErrorText(400, 'upstream busy')).toBe('OpenRouter HTTP 400: upstream busy')
    expect(httpErrorText(400, 'x'.repeat(400))).toBe(`OpenRouter HTTP 400: ${'x'.repeat(300)}`)
    expect(httpErrorText(401, '')).toBe('OpenRouter HTTP 401')
    expect(httpErrorText(500, '{"error":{"message":"  "}}')).toBe('OpenRouter HTTP 500: {"error":{"message":"  "}}')
  })

  it('chat() reports the readable sentence for a refused request and does not retry it', async () => {
    const f = vi.fn(async () => new Response(credits, { status: 402, headers: { 'Content-Type': 'application/json' } }))
    const errors: string[] = []
    const r = await chat([{ role: 'user', content: 'hi' }], { apiKey: 'k', model: 'm/x', retries: 2, backoffMs: 1, fetchImpl: f as unknown as typeof fetch, onError: (m) => errors.push(m) })
    expect(r).toBeNull()
    expect(f).toHaveBeenCalledTimes(1)
    expect(errors).toEqual(['OpenRouter HTTP 402: Insufficient credits. Add more using https://openrouter.ai/settings/credits'])
  })
})

describe('extractJson / extractCitations', () => {
  it('parses fenced, bare and prose-wrapped JSON', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 })
    expect(extractJson('Here you go: {"a":{"b":[1,2]}} thanks')).toEqual({ a: { b: [1, 2] } })
    expect(extractJson('no json')).toBeNull()
    expect(extractJson('{broken')).toBeNull()
    expect(extractJson(null)).toBeNull()
  })

  it('reads top-level citations arrays too', () => {
    expect(extractCitations({ citations: ['https://a.com/x', { url: 'https://b.org/y', title: 'B' }, 42] })).toEqual([
      { url: 'https://a.com/x' },
      { url: 'https://b.org/y', title: 'B' },
    ])
  })
})

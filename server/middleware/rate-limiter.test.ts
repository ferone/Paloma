import { describe, expect, it } from 'vitest'
import { DEFAULT_RATE_LIMIT, rateLimitPerMinute } from './rate-limiter.js'

describe('rateLimitPerMinute (API_RATE_LIMIT)', () => {
  it('keeps the default when the variable is unset or blank', () => {
    expect(rateLimitPerMinute(undefined)).toBe(DEFAULT_RATE_LIMIT)
    expect(rateLimitPerMinute('')).toBe(DEFAULT_RATE_LIMIT)
    expect(rateLimitPerMinute('  ')).toBe(DEFAULT_RATE_LIMIT)
  })

  it('takes a whole number of requests per minute, 0 meaning off', () => {
    expect(rateLimitPerMinute('0')).toBe(0)
    expect(rateLimitPerMinute('1200')).toBe(1200)
    expect(rateLimitPerMinute(' 90 ')).toBe(90)
  })

  it('never reads a negative, a fraction or a word as a limit', () => {
    for (const raw of ['-5', '1.5', 'off', 'NaN', 'Infinity']) expect(rateLimitPerMinute(raw), raw).toBe(DEFAULT_RATE_LIMIT)
  })
})

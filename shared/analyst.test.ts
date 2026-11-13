import { describe, expect, it } from 'vitest'
import { ANALYST_LIMITS, estimateReadUsd, normalizeRoute, summaryDigest } from './analyst'
import { ASSISTANT_LIMITS } from './assistant'

describe('analyst shared helpers', () => {
  it('normalises a route to its pathname without query, hash or trailing slash', () => {
    expect(normalizeRoute('/quant/i/GC.fly.0-1-2?x=1#y')).toBe('/quant/i/GC.fly.0-1-2')
    expect(normalizeRoute('/markets/')).toBe('/markets')
    expect(normalizeRoute('/')).toBe('/')
    expect(normalizeRoute('')).toBe('/')
    expect(normalizeRoute('quant')).toBe('/quant')
    expect(normalizeRoute('/procurement///')).toBe('/procurement')
  })

  it('digests the summary deterministically into 16 hex characters', () => {
    const a = summaryDigest('Real yield 2.90 · z 1.2')
    expect(a).toMatch(/^[0-9a-f]{16}$/)
    expect(summaryDigest('Real yield 2.90 · z 1.2')).toBe(a)
    expect(summaryDigest('Real yield 2.91 · z 1.2')).not.toBe(a)
    expect(summaryDigest('')).toBe('cbf29ce484222325') // the FNV-1a offset basis
    expect(summaryDigest('é')).toMatch(/^[0-9a-f]{16}$/)
    expect(summaryDigest('é')).not.toBe(summaryDigest('e'))
  })

  it('estimates a reading from catalogue prices (~6,000 tokens in, ~600 out since Stage 12), null when a price is unknown', () => {
    expect(estimateReadUsd(3, 15)).toBeCloseTo(0.027, 6)
    expect(estimateReadUsd(3, 15, 3500)).toBeCloseTo(0.0195, 6)
    expect(estimateReadUsd(null, 15)).toBeNull()
    expect(estimateReadUsd(3, null)).toBeNull()
    expect(estimateReadUsd(0, 0)).toBe(0)
  })

  it('keeps the summary limit shared with the assistant', () => {
    // 8 KB: the layout layer, the page's summary and an open derivation drawer's, resolved (Stage 12)
    expect(ANALYST_LIMITS.maxSummaryBytes).toBe(8192)
    expect(ANALYST_LIMITS.maxSummaryBytes).toBe(ASSISTANT_LIMITS.maxSummaryBytes)
    expect(ANALYST_LIMITS.maxReadings).toBeGreaterThan(0)
  })

  it('gives a reading 1,600 completion tokens (Stage 12, G6: a live reading used 924 of 1,200; only the tokens used are billed)', () => {
    expect(ANALYST_LIMITS.maxTokens).toBe(1600)
  })
})

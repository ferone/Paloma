import { describe, expect, it } from 'vitest'
import { fmtNum, fmtPct, fmtPctSigned, fmtQuote, fmtQuoteSigned, fmtRatio, fmtUsd, fmtUsdCompact, fmtUsdSigned, fmtDate, fmtAge, fmtPhp, fmtPhpSigned, fmtPhpCompact, fmtPhpCompactSigned, fmtTonnes, fmtKt, fmtPerTonne, fmtPctPoints } from './format'

describe('format', () => {
  it('formats a quote in the asset unit: dollars, or a cents suffix for ¢-quoted contracts', () => {
    expect(fmtQuote(455.75, '¢/bu')).toBe('455.75¢')
    expect(fmtQuote(302.4, '$/st', 1)).toBe('$302.4')
    expect(fmtQuote(4000, '$/oz')).toBe('$4,000.00')
    expect(fmtQuote(null, '¢/bu')).toBe('—')
    expect(fmtQuoteSigned(-3.25, '¢/bu')).toBe('−3.25¢')
    expect(fmtQuoteSigned(12, '$/oz')).toBe('+$12.00')
  })

  it('renders an em dash for missing or non-finite values', () => {
    for (const f of [fmtNum, fmtPct, fmtUsd, fmtUsdCompact]) {
      expect(f(null)).toBe('—')
      expect(f(Number.NaN)).toBe('—')
    }
  })

  it('uses a typographic minus and explicit plus', () => {
    expect(fmtUsd(-1234.5)).toBe('−$1,234.50')
    expect(fmtUsdSigned(12)).toBe('+$12.00')
    expect(fmtPctSigned(-0.0123)).toBe('−1.23%')
    expect(fmtPct(0.5, 0)).toBe('50%')
  })

  it('formats compact currency and dates', () => {
    expect(fmtUsdCompact(48_600_000_000)).toBe('$48.6B')
    expect(fmtDate('2026-09-30')).toBe('30 Sep 2026')
    expect(fmtAge(Date.now() - 5 * 60_000)).toBe('5 min ago')
  })
})

describe('procurement units', () => {
  it('formats pesos, compact pesos and signed pesos with the typographic minus', () => {
    expect(fmtPhp(21_944)).toBe('₱21,944')
    expect(fmtPhp(1234.5)).toBe('₱1,235')
    expect(fmtPhp(-1234.5, 2)).toBe('−₱1,234.50')
    expect(fmtPhpSigned(1200)).toBe('+₱1,200')
    expect(fmtPhpSigned(-1200)).toBe('−₱1,200')
    expect(fmtPhpSigned(0)).toBe('₱0')
    expect(fmtPhpCompact(903_830_000)).toBe('₱903.8M')
    expect(fmtPhpCompact(1_600_000_000)).toBe('₱1.6B')
    expect(fmtPhpCompact(320_000_000)).toBe('₱320M')
    expect(fmtPhpCompact(-1_250)).toBe('−₱1.3K')
    expect(fmtPhpCompactSigned(9_600_000)).toBe('+₱9.6M')
    expect(fmtPhpCompactSigned(-31_200_000)).toBe('−₱31.2M')
    expect(fmtPhpCompactSigned(24_000_000)).toBe('+₱24M')
    expect(fmtPhpCompactSigned(0)).toBe('₱0')
  })

  it('formats tonnes, kilotonnes, unit costs per tonne and percentage points', () => {
    expect(fmtTonnes(60_000)).toBe('60,000 t')
    expect(fmtTonnes(1_080_000)).toBe('1,080,000 t')
    expect(fmtTonnes(-500)).toBe('−500 t')
    expect(fmtKt(60_000)).toBe('60.0 kt')
    expect(fmtKt(1_080_000, 0)).toBe('1,080 kt')
    expect(fmtKt(950)).toBe('1.0 kt')
    expect(fmtPerTonne(21_944, 'PHP')).toBe('₱21,944 /t')
    expect(fmtPerTonne(347.5, 'USD')).toBe('$347.5 /t')
    expect(fmtPerTonne(312.44, 'USD', 0)).toBe('$312 /t')
    expect(fmtPctPoints(2.3)).toBe('+2.3 pp')
    expect(fmtPctPoints(-1.23)).toBe('−1.2 pp')
    expect(fmtPctPoints(0)).toBe('0.0 pp')
  })

  it('renders an em dash for a missing or non-finite value in every procurement formatter', () => {
    for (const f of [fmtPhp, fmtPhpSigned, fmtPhpCompact, fmtPhpCompactSigned, fmtTonnes, fmtKt, fmtPctPoints]) {
      expect(f(null)).toBe('—')
      expect(f(undefined)).toBe('—')
      expect(f(Number.NaN)).toBe('—')
      expect(f(Number.POSITIVE_INFINITY)).toBe('—')
    }
    expect(fmtPerTonne(null, 'PHP')).toBe('—')
    expect(fmtPerTonne(Number.NaN, 'USD')).toBe('—')
  })
})

describe('fmtRatio', () => {
  it('keeps precision proportional to magnitude', () => {
    expect(fmtRatio(68.84)).toBe('68.8')
    expect(fmtRatio(69.19, 2)).toBe('69.19')
    expect(fmtRatio(4.567)).toBe('4.57')
    expect(fmtRatio(0.0015789)).toBe('0.00158')
    expect(fmtRatio(0.25)).toBe('0.250')
    expect(fmtRatio(null)).toBe('—')
  })
})

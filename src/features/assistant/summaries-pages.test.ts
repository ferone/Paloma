import { describe, expect, it } from 'vitest'
import type { CotResponse, CorrelationResponse } from '@shared/macro'
import type { LiquiditySnapshot } from '@shared/markets'
import type { MlRunSummary } from '@shared/ml'
import type { OverviewResponse } from '@shared/overview'
import type { BacktestView, CurveView } from '@shared/quant'
import { SUMMARY_MAX_CHARS } from './summaries'
import { backtestSummary, comparisonSummary, correlationsSummary, liquiditySummary, overviewSummary, positioningSummary, quantCurveSummary, runsSummary, technicalsSummary } from './summaries-pages'

const noClock = (s: string) => expect(s).not.toMatch(/\bago\b|minutes?|hours? ago/)

describe('page summaries (pure)', () => {
  it('overview: markets, fund, opportunities, macro and ML in one text', () => {
    const d: OverviewResponse = {
      asOf: '2026-11-06',
      markets: [{ symbol: 'ZC=F', label: 'Corn', price: 441.5, change: 1.5, changePercent: 0.34, marketState: 'CLOSED' }],
      portfolio: { generatedAt: '2026-11-06T00:00:00Z', data: { asOf: '2026-11-06', nav: 12_500_000, navPerUnit: 1.2345, unitsOutstanding: 10_000_000, dayReturn: 0.004, mtdReturn: 0.012, ytdReturn: 0.09, sinceInceptionReturn: 0.2345, dayPnl: 50_000, allocation: [{ sleeve: 'physical', value: 6_000_000, weight: 0.48 }], byAsset: [] } },
      quant: { generatedAt: '2026-11-06T00:00:00Z', data: { asOf: '2026-11-06', dataThrough: '2026-11-06', opportunities: [{ id: 'ZC.seas.U-H', asset: 'corn', label: 'Corn Sep–Mar (U–H)', side: 'short', tier: 'STRONG', verdict: 'SELL', qtRank: 90, z: null, oosStatus: 'passed' }, { id: 'x', asset: 'corn', label: 'Avoid me', side: 'long', tier: 'AVOID', verdict: 'AVOID', qtRank: 1, z: 0.1, oosStatus: 'failed' }] } },
      ml: { generatedAt: '2026-11-06T00:00:00Z', data: { asOf: '2026-11-06', modelRunId: 39, predictions: [{ instrumentId: 'ZW.out', asset: 'wheat', horizonDays: 20, pUp: 0.7, validationStatus: 'passed', asOf: '2026-11-06' }] } },
      macro: { generatedAt: '2026-11-06T00:00:00Z', data: { asOf: '2026-11-06', regime: 'Real yields rising · Dollar strengthening', drivers: [{ id: 'DFII10', label: 'Real yield', value: 2.9, change: 0.72, stance: 'headwind' }] } },
    }
    const s = overviewSummary(d)
    expect(s.label).toBe('Overview')
    expect(s.summary).toContain('Corn 441.50 (+0.34%, CLOSED)')
    expect(s.summary).toContain('NAV $12,500,000')
    expect(s.summary).toContain('since inception +23.5%')
    expect(s.summary).toContain('Corn Sep–Mar (U–H) — SELL short, tier STRONG, QT rank 90.0, z n/a, OOS passed')
    expect(s.summary).not.toContain('Avoid me')
    expect(s.summary).toContain('Real yield 2.90 (headwind)')
    expect(s.summary).toContain('Wheat P(up) 70% · validation passed')
    expect(s.summary.length).toBeLessThanOrEqual(SUMMARY_MAX_CHARS)
    noClock(s.summary)
  })

  it('positioning: report, speculators and categories', () => {
    const d = {
      market: 'CORN',
      marketName: 'CORN - CHICAGO BOARD OF TRADE',
      report: 'disagg',
      speculator: { category: 'mm', label: 'Managed money', short: 'MM', driverId: 'COT_MM' },
      latest: { reportDate: '2026-11-03', publishedAt: '2026-11-06T20:30:00Z', openInterest: 1_500_000, changeOpenInterest: 12_000, categories: [{ id: 'mm', name: 'Managed money', speculator: true, long: 300_000, short: 100_000, net: 200_000, changeLong: 1, changeShort: 2, changeNet: -1_000, netPctOi: 0.133 }], specNetPctOi: 0.133, specPercentile3y: 0.8, specZ3y: 1.1 },
      history: [{ reportDate: '2026-11-03', publishedAt: 'x', openInterest: 1, specNet: 1, specNetPctOi: 0.1, specPercentile3y: 0.5, specZ3y: 0, specNetChange: 0, nets: {} }],
      provenance: { source: 'CFTC', asOf: '2026-11-03' },
    } as unknown as CotResponse
    const s = positioningSummary('corn', d)
    expect(s.label).toBe('Positioning · Corn')
    expect(s.summary).toContain('positions as of 2026-11-03, published 2026-11-06')
    expect(s.summary).toContain('net 13.3% of open interest; 3-year percentile 80%; z +1.10')
    expect(s.summary).toContain('Managed money long 300,000, short 100,000, net +200,000 (−1,000 w/w')
    expect(positioningSummary('corn', { ...d, latest: null }).summary).toMatch(/no report stored/)
  })

  it('correlations: latest rolling values, matrix and betas', () => {
    const d: CorrelationResponse = {
      asset: 'gold',
      window: 63,
      asOf: '2026-09-28',
      factors: [{ id: 'silver', label: 'Silver', transform: 't' }, { id: 'dxy', label: 'Dollar (DXY)', transform: 't' }],
      rolling: [{ date: '2026-09-28', values: { silver: 0.8, dxy: -0.5 } }],
      matrix: { factors: ['silver', 'dxy'], values: [[1, -0.3], [-0.3, 1]] },
      betas: [{ factor: 'dxy', correlation: -0.5, beta: -0.12, n: 63 }],
      provenance: { source: 'Yahoo · FRED', asOf: '2026-09-28' },
    }
    const s = correlationsSummary(d, 63)
    expect(s.summary).toContain('Rolling 63-day correlations of Gold')
    expect(s.summary).toContain('Latest (2026-09-28): Silver +0.80, Dollar (DXY) −0.50')
    expect(s.summary).toContain('Dollar (DXY) β −0.120 (ρ −0.50, n 63)')
  })

  it('liquidity: totals, futures share and the MODELED flag only when a split exists', () => {
    const base: LiquiditySnapshot = {
      metal: 'corn',
      totalDollarVolume: 1_000_000,
      instruments: [{ symbol: 'ZC=F', name: 'Corn front', kind: 'future', price: 441.5, volume: 2_000, dollarVolume: 600_000 }, { symbol: 'CORN', name: 'Teucrium Corn', kind: 'etf', price: 17.19, volume: 64_200, dollarVolume: 400_000 }],
      futuresVolume: [{ date: '2026-11-05', volume: 115_536 }, { date: '2026-11-06', volume: 99_116 }],
      futuresSymbol: 'ZC',
      split: null,
      provenance: { source: 'Yahoo', asOf: '2026-11-06' },
    } as unknown as LiquiditySnapshot
    const s = liquiditySummary(base)
    expect(s.summary).toContain('Session dollar volume $1,000,000 as of 2026-11-06; futures share 60.0% (ZC front month)')
    expect(s.summary).toContain('last session 99,116 (2 sessions stored)')
    expect(s.summary).not.toContain('MODELED')
    expect(liquiditySummary({ ...base, split: {} as LiquiditySnapshot['split'] }).summary).toContain('MODELED')
  })

  it('quant term structure and backtest carry their figures and the MODELED prefix', () => {
    const c: CurveView = {
      root: 'ZC',
      metal: 'corn',
      asOf: '2026-11-06',
      regime: 'contango',
      frontCarry: 0.031,
      points: [{ symbol: 'ZCZ26', month: 12, year: 2026, label: 'Dec 26', lastTrade: '2026-12-14', days: 38, price: 442.25, volume: 99_116, openInterest: 720_380, active: true, source: 'databento', annualizedCarry: null }],
      prior: { asOf: '2026-10-06', points: [{ label: 'Dec 26', days: 69, price: 420.5 }] },
      live: null,
      liveNote: null,
      provenance: { source: 'Databento', asOf: '2026-11-06' },
    }
    const cs = quantCurveSummary(c)
    expect(cs.label).toBe('Term structure · ZC')
    expect(cs.summary).toContain('regime contango; front carry +3.1% annualized')
    expect(cs.summary).toContain('Dec 26 442.250 (38 d), volume 99,116, OI 720,380')
    expect(cs.summary).toContain('A month earlier (2026-10-06): Dec 26 420.500')
    const b = {
      metal: 'corn',
      mode: 'conservative',
      start: '2012-01-03',
      end: '2026-11-06',
      horizonDays: 20,
      dollarsAtRisk: 10_000,
      costPerTrade: 25,
      totals: { decisions: 120, buys: 30, modelPnl: 42_000, passivePnl: -3_000, modelAvg: 1_400, passiveAvg: -25, modelWinRate: 0.6, passiveWinRate: 0.48, maxDrawdown: -8_000, verdict: 'made money' },
      equity: [],
      histogram: [],
      byInstrument: [{ instrumentId: 'ZC.fly.0-1-2', label: 'Corn butterfly', decisions: 40, buys: 10, modelPnl: 20_000, passivePnl: 0, modelAvg: 2_000, passiveAvg: 0, modelWinRate: 0.7 }],
      decisions: [],
      provenance: { source: 'engine', asOf: '2026-11-06' },
    } as unknown as BacktestView
    const bs = backtestSummary(b, { metal: 'corn', decisions: 120, note: '', provenance: { source: 'x', asOf: null }, rows: [{ gate: 'ou', label: 'OU gate', keptTrades: 25, removedTrades: 5, keptAvg: 1_600, removedAvg: 400, allAvg: 1_400, upliftPerTrade: 1_200, exShockUplift: 1_100, verdict: 'helps' }] })
    expect(bs.summary.startsWith('MODELED backtest of the conservative verdicts for Corn, 2012-01-03 → 2026-11-06')).toBe(true)
    expect(bs.summary).toContain('model P&L $42,000 (made money) vs passive −$3,000; 30 trades of 120 decisions')
    expect(bs.summary).toContain('Corn butterfly $20,000 over 10/40, win 70%')
    expect(bs.summary).toContain('OU gate helps (kept 25 at $1,600 avg')
  })

  it('comparison, technicals and runs', () => {
    const cmp = comparisonSummary(['GC=F', 'SI=F', 'SPY'], [{ symbol: 'GC=F', r: { '1M': 0.021, '1Y': 0.3 } }], [[1, 0.82, 0.1], [0.82, 1, -0.05], [0.1, -0.05, 1]], '2026-11-06')
    expect(cmp.summary).toContain('GC=F 1M +2.1%, 1Y +30.0%')
    expect(cmp.summary).toContain('Strongest correlations of daily returns: GC=F/SI=F +0.82, GC=F/SPY +0.10, SI=F/SPY −0.05')
    const tech = technicalsSummary({ price: 441.5, asOf: '2026-11-06', cross: { date: '2026-09-02', type: 'golden' }, signals: [{ name: 'RSI (14)', value: 58.2, signal: 'neutral' }, { name: 'SMA-50', value: 430.1, signal: 'bullish' }], aggregate: 'bullish' }, 'ZC=F')
    expect(tech.summary).toContain('last 441.50 as of 2026-11-06; aggregate signal bullish')
    expect(tech.summary).toContain('RSI (14) 58.20 (neutral); SMA-50 430.10 (bullish)')
    expect(tech.summary).toContain('golden on 2026-09-02')
    const runs: MlRunSummary[] = [{ id: 39, metal: 'wheat', startedAt: '2026-11-08T11:20:00Z', finishedAt: '2026-11-08T11:27:00Z', status: 'succeeded', validationStatus: 'passed', auc: 0.531, pValue: 0.0042, folds: 12, dataThrough: '2026-11-06', error: null, durationSec: 420 }]
    const rs = runsSummary(runs)
    expect(rs.label).toBe('ML runs · Wheat')
    expect(rs.summary).toContain('#39 Wheat: succeeded · validation passed; AUC 0.531, permutation p 0.0042, folds 12, data through 2026-11-06, started 2026-11-08, 420 s')
    noClock(rs.summary)
  })
})

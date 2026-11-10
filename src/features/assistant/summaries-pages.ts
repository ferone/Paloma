import type { CotResponse, CorrelationResponse } from '@shared/macro'
import type { LiquiditySnapshot } from '@shared/markets'
import type { MlRunSummary } from '@shared/ml'
import type { OverviewResponse } from '@shared/overview'
import type { HoldingsResponse, PerformanceResponse, PortfolioSummary, RiskResponse } from '@shared/portfolio'
import type { BacktestView, CurveView, GatesResponse, InstrumentDetail, QuantEmpty, QuantMode } from '@shared/quant'
import { UNIVERSE, type AssetId } from '@shared/universe'
import { fmtNum, fmtPct, fmtPctSigned, fmtSigned, fmtUsd } from '../../design/format'
import type { Period } from '../markets/lib/series'
import type { PageContextValue } from './context'
import { clip, holdingsSummary, instrumentSummary, performanceSummary } from './summaries'

// Page contexts for the pages that had none: Overview, Positioning, Correlations,
// Liquidity, Spreads, quant Term structure, Backtest, Comparison, Technicals, ML
// runs and the Investor report. PURE: built only from data the page rendered;
// no wall-clock text (fmtAge) so the summary digest stays stable between visits.

const lines = (...xs: (string | null | false | undefined)[]) => clip(xs.filter((x): x is string => !!x).join('\n'))
const n = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? 'n/a' : fmtNum(v, d))
const pc = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? 'n/a' : fmtPctSigned(v, d))

/** Landing page: market strip, fund figures, top opportunities, macro regime and ML signals. */
export function overviewSummary(d: OverviewResponse): PageContextValue {
  const p = d.portfolio?.data
  const ops = (d.quant?.data.opportunities ?? []).filter((o) => o.tier !== 'AVOID').slice(0, 5)
  return {
    label: 'Overview',
    summary: lines(
      `Overview as of ${d.asOf}.`,
      d.markets.length ? `Markets: ${d.markets.map((m) => `${m.label} ${n(m.price, 2)} (${fmtSigned(m.changePercent, 2)}%, ${m.marketState})`).join('; ')}.` : 'Markets: no quotes.',
      p
        ? `Fund: NAV ${fmtUsd(p.nav, 0)}; NAV per unit ${n(p.navPerUnit, 2)}; returns day ${pc(p.dayReturn)}, MTD ${pc(p.mtdReturn)}, YTD ${pc(p.ytdReturn)}, since inception ${pc(p.sinceInceptionReturn)}; allocation ${p.allocation.map((a) => `${a.sleeve} ${fmtPct(a.weight, 0)}`).join(', ')}.`
        : 'Fund: no portfolio summary published.',
      ops.length
        ? `Opportunities (top ${ops.length}, as of ${d.quant?.data.asOf ?? 'n/a'}): ${ops.map((o) => `${o.label} — ${o.verdict} ${o.side}, tier ${o.tier}, QT rank ${n(o.qtRank, 1)}, z ${o.z == null ? 'n/a' : fmtSigned(o.z, 2)}, OOS ${o.oosStatus}`).join('; ')}.`
        : 'Opportunities: none published.',
      d.macro ? `Macro regime: ${d.macro.data.regime} (as of ${d.macro.data.asOf}); drivers ${d.macro.data.drivers.map((x) => `${x.label} ${n(x.value, 2)} (${x.stance})`).join(', ')}.` : 'Macro: not published.',
      d.ml
        ? `ML 20-day signals (as of ${d.ml.data.asOf}): ${d.ml.data.predictions.map((x) => `${UNIVERSE[x.asset].label} ${x.pUp != null ? `P(up) ${fmtPct(x.pUp, 0)}` : x.pConverge != null ? `P(converge) ${fmtPct(x.pConverge, 0)}` : 'n/a'} · validation ${x.validationStatus}`).join('; ')}.`
        : 'ML: not published.',
    ),
  }
}

/** One CFTC market section of the Positioning page. */
export function positioningSummary(asset: AssetId, d: CotResponse): PageContextValue {
  const label = `Positioning · ${UNIVERSE[asset].label}`
  const l = d.latest
  if (!l) return { label, summary: `COT ${d.market}: no report stored.` }
  return {
    label,
    summary: lines(
      `CFTC COT ${d.marketName} (${d.report === 'tff' ? 'Traders in Financial Futures' : 'disaggregated'} report), positions as of ${l.reportDate}, published ${(l.publishedAt ?? 'n/a').slice(0, 10)}; open interest ${n(l.openInterest, 0)} (${fmtSigned(l.changeOpenInterest, 0)} week on week).`,
      `Speculators (${d.speculator.label}): net ${fmtPct(l.specNetPctOi, 1)} of open interest; 3-year percentile ${fmtPct(l.specPercentile3y, 0)}; z ${fmtSigned(l.specZ3y, 2)}.`,
      `By category: ${l.categories.map((c) => `${c.name} long ${n(c.long, 0)}, short ${n(c.short, 0)}, net ${fmtSigned(c.net, 0)} (${fmtSigned(c.changeNet, 0)} w/w, ${fmtPct(c.netPctOi, 1)} of OI)`).join('; ')}.`,
      `${d.history.length} weekly reports stored.`,
    ),
  }
}

export function correlationsSummary(d: CorrelationResponse, window: number): PageContextValue {
  const last = d.rolling.at(-1)
  const names = new Map<string, string>(d.factors.map((f) => [f.id, f.label]))
  const name = (id: string) => names.get(id) ?? id
  return {
    label: `Correlations · ${UNIVERSE[d.asset].label}`,
    summary: lines(
      `Rolling ${window}-day correlations of ${UNIVERSE[d.asset].label} daily returns, as of ${d.asOf}.`,
      last ? `Latest (${last.date}): ${Object.entries(last.values).map(([k, v]) => `${name(k)} ${fmtSigned(v, 2)}`).join(', ')}.` : 'No rolling values.',
      `Matrix (${d.matrix.factors.length} factors, order ${d.matrix.factors.map(name).join(', ')}): ${d.matrix.factors.map((f, i) => `${name(f)}: ${d.matrix.values[i].map((v) => fmtSigned(v, 2)).join(' / ')}`).join('; ')}.`,
      d.betas.length ? `Betas: ${d.betas.map((b) => `${name(b.factor)} β ${fmtSigned(b.beta, 3)} (ρ ${fmtSigned(b.correlation, 2)}, n ${b.n})`).join('; ')}.` : '',
    ),
  }
}

export function liquiditySummary(s: LiquiditySnapshot): PageContextValue {
  const fut = s.instruments.filter((i) => i.kind === 'future').reduce((a, i) => a + i.dollarVolume, 0)
  return {
    label: `Liquidity · ${UNIVERSE[s.metal].label}`,
    summary: lines(
      `Session dollar volume ${fmtUsd(s.totalDollarVolume, 0)} as of ${s.provenance.asOf ?? 'n/a'}; futures share ${s.totalDollarVolume > 0 ? fmtPct(fut / s.totalDollarVolume, 1) : 'n/a'}${s.futuresSymbol ? ` (${s.futuresSymbol} front month)` : ' (no listed futures)'}.`,
      s.instruments.length ? `By instrument: ${s.instruments.map((i) => `${i.symbol} ${fmtUsd(i.dollarVolume, 0)} (${n(i.volume, 0)} × ${n(i.price, 2)}, ${i.kind})`).join('; ')}.` : 'No instrument volumes.',
      s.futuresVolume.length ? `Futures contract volume, last session ${n(s.futuresVolume.at(-1)?.volume, 0)} (${s.futuresVolume.length} sessions stored).` : '',
      s.split
        ? 'MODELED: the participant and country splits are fixed shares derived from World Gold Council demand data, applied to the observed total — a sense of scale, not observed flows.'
        : 'No modeled source split for this asset: observed instrument volumes only.',
    ),
  }
}

/** Spreads & flies: the selected instrument's detail, labelled for the page. */
export function spreadsSummary(d: InstrumentDetail, mode: QuantMode): PageContextValue {
  return { label: `Spreads & flies · ${d.id}`, summary: instrumentSummary(d, mode).summary }
}

/** One root's term structure block on the quant Term structure page. */
export function quantCurveSummary(c: CurveView): PageContextValue {
  return {
    label: `Term structure · ${c.root}`,
    summary: lines(
      `${UNIVERSE[c.metal].label} (${c.root}) futures curve from stored settlements, as of ${c.asOf ?? 'n/a'}: regime ${c.regime}; front carry ${c.frontCarry == null ? 'n/a' : fmtPctSigned(c.frontCarry, 1)} annualized.`,
      c.points.length
        ? `Points: ${c.points.map((p) => `${p.label} ${n(p.price, 3)}${p.days != null ? ` (${p.days} d)` : ''}${p.annualizedCarry != null ? ` carry ${fmtPctSigned(p.annualizedCarry, 1)}` : ''}${p.active ? '' : ' inactive'}, volume ${n(p.volume, 0)}, OI ${n(p.openInterest, 0)}`).join('; ')}.`
        : 'No curve points.',
      c.prior ? `A month earlier (${c.prior.asOf}): ${c.prior.points.map((p) => `${p.label} ${n(p.price, 3)}`).join(', ')}.` : '',
      c.live ? `Yahoo live (${c.live.asOf}): ${c.live.points.map((p) => `${p.label} ${n(p.price, 3)}`).join(', ')}.` : (c.liveNote ?? ''),
    ),
  }
}

export function backtestSummary(b: BacktestView, gatesOrEmpty?: GatesResponse | QuantEmpty | null): PageContextValue {
  const t = b.totals
  const gates = gatesOrEmpty && 'rows' in gatesOrEmpty ? gatesOrEmpty : undefined
  return {
    label: `Backtest · ${UNIVERSE[b.metal].label} (${b.mode})`,
    summary: lines(
      `MODELED backtest of the ${b.mode} verdicts for ${UNIVERSE[b.metal].label}, ${b.start} → ${b.end}, ${b.horizonDays}-day horizon, ${fmtUsd(b.dollarsAtRisk, 0)} at risk per trade, ${fmtUsd(b.costPerTrade, 0)} cost per trade.`,
      `Totals: model P&L ${fmtUsd(t.modelPnl, 0)} (${t.verdict}) vs passive ${fmtUsd(t.passivePnl, 0)}; ${t.buys} trades of ${t.decisions} decisions; average per trade ${fmtUsd(t.modelAvg, 0)} vs ${fmtUsd(t.passiveAvg, 0)}; win rate ${fmtPct(t.modelWinRate, 0)} vs ${fmtPct(t.passiveWinRate, 0)}; max drawdown ${fmtUsd(t.maxDrawdown, 0)}.`,
      b.byInstrument.length
        ? `By instrument (top ${Math.min(8, b.byInstrument.length)}): ${b.byInstrument.slice(0, 8).map((r) => `${r.label} ${fmtUsd(r.modelPnl, 0)} over ${r.buys}/${r.decisions}, win ${fmtPct(r.modelWinRate, 0)}`).join('; ')}.`
        : '',
      gates?.rows.length
        ? `Gate ablation (${gates.decisions} decisions): ${gates.rows.map((g) => `${g.label} ${g.verdict} (kept ${g.keptTrades} at ${fmtUsd(g.keptAvg, 0)} avg, removed ${g.removedTrades} at ${fmtUsd(g.removedAvg, 0)} avg, uplift ${fmtUsd(g.upliftPerTrade, 0)} per trade)`).join('; ')}.`
        : '',
    ),
  }
}

export function comparisonSummary(symbols: readonly string[], rows: { symbol: string; r: Partial<Record<Period, number | null>> }[], matrix: (number | null)[][], asOf: string | null): PageContextValue {
  const pairs: { a: string; b: string; c: number }[] = []
  symbols.forEach((a, i) =>
    symbols.forEach((b, j) => {
      const c = matrix[i]?.[j]
      if (j > i && c != null && Number.isFinite(c)) pairs.push({ a, b, c })
    }),
  )
  pairs.sort((x, y) => Math.abs(y.c) - Math.abs(x.c))
  return {
    label: `Comparison · ${symbols.join(', ')}`,
    summary: lines(
      `Comparing ${symbols.join(', ')} on Yahoo daily closes (1Y), as of ${asOf ?? 'n/a'}.`,
      rows.length ? `Period returns: ${rows.map((r) => `${r.symbol} ${Object.entries(r.r).map(([p, v]) => `${p} ${pc(v)}`).join(', ')}`).join('; ')}.` : '',
      pairs.length ? `Strongest correlations of daily returns: ${pairs.slice(0, 6).map((p) => `${p.a}/${p.b} ${fmtSigned(p.c, 2)}`).join(', ')}.` : '',
    ),
  }
}

export interface TechnicalsLike {
  price: number
  asOf: string
  cross: { date: string; type?: string; kind?: string } | null
  signals: { name: string; value: number | null; signal: string | null }[]
  aggregate: unknown
}

export function technicalsSummary(ind: TechnicalsLike, symbol: string): PageContextValue {
  const agg = typeof ind.aggregate === 'string' ? ind.aggregate : ind.aggregate == null ? 'n/a' : JSON.stringify(ind.aggregate)
  return {
    label: `Technicals · ${symbol}`,
    summary: lines(
      `${symbol} technicals on Yahoo daily closes: last ${n(ind.price, 2)} as of ${ind.asOf}; aggregate signal ${agg}.`,
      `Indicators: ${ind.signals.map((s) => `${s.name} ${n(s.value, 2)}${s.signal ? ` (${s.signal})` : ''}`).join('; ')}.`,
      ind.cross ? `Last SMA-50/200 cross: ${ind.cross.type ?? ind.cross.kind ?? 'cross'} on ${ind.cross.date}.` : 'No SMA-50/200 cross in the window.',
    ),
  }
}

export function runsSummary(runs: MlRunSummary[]): PageContextValue {
  const top = runs.slice(0, 10)
  return {
    label: `ML runs · ${runs[0] ? UNIVERSE[runs[0].metal].label : 'none'}`,
    summary: lines(
      `${runs.length} training run(s) stored.`,
      top.length
        ? top
            .map(
              (r) =>
                `#${r.id} ${UNIVERSE[r.metal].label}: ${r.status}${r.validationStatus ? ` · validation ${r.validationStatus}` : ''}; AUC ${n(r.auc, 3)}, permutation p ${n(r.pValue, 4)}, folds ${r.folds ?? 'n/a'}, data through ${r.dataThrough ?? 'n/a'}, started ${r.startedAt.slice(0, 10)}${r.durationSec != null ? `, ${n(r.durationSec, 0)} s` : ''}${r.error ? `, error: ${r.error}` : ''}`,
            )
            .join('\n')
        : 'No runs yet.',
    ),
  }
}

/** Investor report: the holdings and performance contexts the portfolio pages already publish, joined. */
export function investorSummary(s?: PortfolioSummary, p?: PerformanceResponse, r?: RiskResponse, h?: HoldingsResponse): PageContextValue {
  return { label: 'Investor report', summary: clip(`${holdingsSummary(s, h).summary}\n${performanceSummary(p, r).summary}`) }
}

// Human labels for datasets and sources shown across the Data Center.
import { DATABENTO_ROOTS, DATABENTO_SOURCE_LABEL } from '@shared/marketdata'

export const DATASET_LABEL: Record<string, { label: string; detail: string }> = {
  prices_daily: { label: 'Daily prices', detail: 'Futures fronts, ETFs, miners, macro references; Databento continuous front months; FRED cash series (barley)' },
  contracts: { label: 'Futures contracts', detail: `${DATABENTO_ROOTS.join(' · ')} contract months with last-trade and first-notice dates` },
  contract_bars: { label: 'Contract bars', detail: 'Daily OHLCV per contract month; open interest only from when the daily job began collecting it' },
  macro_series: { label: 'Macro series', detail: 'FRED and derived series (real yields, dollar, ratios)' },
  cot_reports: { label: 'CFTC positioning', detail: 'Commitments of Traders (disaggregated, or TFF for financial futures), weekly' },
  pf_transactions: { label: 'Transactions', detail: 'Portfolio ledger' },
  pf_nav_snapshots: { label: 'NAV snapshots', detail: 'Daily fund NAV' },
  pf_physical_items: { label: 'Physical holdings', detail: 'Allocated bullion items' },
  pf_fund_units: { label: 'Fund units', detail: 'Unit issues and cancellations at NAV/unit' },
  cot_positions: { label: 'COT positions', detail: 'CFTC positioning by trader category, disaggregated and TFF reports' },
  ai_reports: { label: 'AI reports', detail: 'Generated briefs and commentary' },
  ml_predictions: { label: 'ML predictions', detail: 'Model outputs per instrument' },
  ml_runs: { label: 'ML runs', detail: 'Training and validation runs' },
}

export function datasetLabel(name: string): string {
  return DATASET_LABEL[name]?.label ?? name
}

export const SOURCE_LABEL: Record<string, string> = {
  yahoo: 'Yahoo Finance',
  databento: DATABENTO_SOURCE_LABEL,
  fred: 'FRED',
  cftc: 'CFTC',
  derived: 'Derived',
}

export function sourceLabel(s: string): string {
  return s === '—' ? '—' : (SOURCE_LABEL[s] ?? s)
}

export const ARTIFACT_LABEL: Record<string, string> = {
  'portfolio:summary': 'Portfolio summary',
  'quant:snapshot': 'Quant snapshot',
  'ml:predictions': 'ML predictions',
  'macro:dashboard': 'Macro dashboard',
}

import { describe, expect, it } from 'vitest'
import { UNIVERSE } from '@shared/universe'
import reportViewSource from '../../../server/procurement/report.ts?raw'
import strategyServiceSource from '../../../server/procurement/strategy/service.ts?raw'
import viewsSource from '../../../server/procurement/views.ts?raw'
import { plainRemedies, plainReportText } from './remedies'

/** A one-line single-quoted string constant of a server file, read as text ('const MARK_FIX = '…''). */
function serverConstant(source: string, name: string): string {
  const m = new RegExp(`const ${name} = '([^']*)'`).exec(source)
  if (!m) throw new Error(`${name} is no longer a one-line string constant: update this test`)
  return m[1]
}

/** Developer text the committee must never read: a table, a job, a code reference, a command, an API path, the FRED id. */
const DEVELOPER = /\bproc_|\bprocurement\.[a-z]|\.ts\b|npm run|\/api\/|CPIAUCSL|\bwinRate\b|ladder_model|\bcontract_bars\b|\bprices_daily\b|landedCost@/

describe('plainRemedies', () => {
  it('says where a budget is built instead of the API path, in each phrasing the server writes', () => {
    expect(plainRemedies('Sugar (domestic, SRA-regulated): no budget row for 2026-12 set on or before 2026-11-13 — POST /api/procurement/budgets/from-strip')).toBe(
      'Sugar (domestic, SRA-regulated): no budget row for 2026-12 set on or before 2026-11-13 — build the budget in Settings › Procurement policy › Budgets from the strip',
    )
    expect(plainRemedies('corn: C-DEL: no budget row for corn 2026-10 set on or before 2026-11-12 — run POST /api/procurement/budgets/from-strip or PUT /api/procurement/budgets')).toBe(
      'corn: C-DEL: no budget row for corn 2026-10 set on or before 2026-11-12 — build the budget in Settings › Procurement policy › Budgets from the strip',
    )
    expect(plainRemedies('corn: PPV split against the all-in budget of 2026-10 (no components: the price effect carries the whole landed difference, basis and freight 0 — POST /api/procurement/budgets/from-strip builds component budgets)')).toBe(
      'corn: PPV split against the all-in budget of 2026-10 (no components: the price effect carries the whole landed difference, basis and freight 0 — a budget built in Settings › Procurement policy › Budgets from the strip carries components)',
    )
  })

  it('names the Data Center job for a command, its arguments dropped, and drops a catalog series id the sentence already names', () => {
    expect(plainRemedies('Sugar (domestic, SRA-regulated) PH 2026-12: landed cost missing millsite, domestic — no SRA millsite point (PH_SUGAR_MILLSITE_COMPOSITE) on or before 2026-11-13 — run npm run proc:data')).toBe(
      'Sugar (domestic, SRA-regulated) PH 2026-12: landed cost missing millsite, domestic — no SRA millsite point on or before 2026-11-13 — refresh the procurement data (Data Center › Jobs)',
    )
    expect(plainRemedies('no live forecast of corn on or before 2026-11-13 — run npm run proc:forecast -- line=corn')).toBe('no live forecast of corn on or before 2026-11-13 — run the monthly forecast (Data Center › Jobs)')
    expect(plainRemedies('no forecast backtest of sugar yet — run npm run proc:backtest -- line=sugar')).toBe('no forecast backtest of sugar yet — run the forecast backtest (Data Center › Jobs)')
    expect(plainRemedies('Gulf corn basis: no IMF PMAIZMTUSDM or Yahoo ZC=F history stored — run npm run macro:refresh and npm run data:yahoo')).toBe(
      'Gulf corn basis: no IMF PMAIZMTUSDM or Yahoo ZC=F history stored — refresh the macro data and the market prices (Data Center › Jobs)',
    )
    expect(plainRemedies('no AUD/PHP cross stored on or before 2026-11-13 (Yahoo AUDPHP=X or AUDUSD=X) — run npm run data:yahoo, or lock the FX rate on the contract')).toBe(
      'no AUD/PHP cross stored on or before 2026-11-13 (Yahoo AUDPHP=X or AUDUSD=X) — refresh the market prices (Data Center › Jobs), or lock the FX rate on the contract',
    )
  })

  it('says an administrator sets the inputs that have no form', () => {
    expect(plainRemedies('no landed-cost parameters for corn:US or corn:* — PUT /api/procurement/landed-params')).toBe('no landed-cost parameters for corn:US or corn:* — an administrator sets the landed-cost parameters')
    expect(plainRemedies('no tariff row for corn from US (in_quota) valid in 2026-12 — PUT /api/procurement/tariffs')).toBe('no tariff row for corn from US (in_quota) valid in 2026-12 — an administrator enters the tariff')
    expect(plainRemedies('no freight route from BR — PUT /api/procurement/freight-routes')).toBe('no freight route from BR — an administrator enters the freight route')
  })

  it('leaves a sentence without a remedy, and an id that is not a catalog series, unchanged', () => {
    for (const s of ['No contract delivered in FY2026 up to 2026-11 — the PPV bridge starts with the first delivery', 'BSP weighted average (USD/PHP)', 'the KE–ZW basis (KC HRW)']) expect(plainRemedies(s)).toBe(s)
  })

  it('keeps the developer text the report alone says in words (the Overview reads plainRemedies)', () => {
    for (const s of ['proc_marks_group (2026-11-11)', 'after procurement.mark runs', '(CPIAUCSL through Sep-26)', 'proc_requirements, resolved per month (requirements.ts resolveRequirements)']) expect(plainRemedies(s)).toBe(s)
  })
})

describe('plainReportText (the committee report only)', () => {
  it("says the report's data sources in words: no table, code reference, job or catalog id (the demo database's, 13 Nov 2026)", () => {
    const sources: [string, string][] = [
      ['proc_requirements, resolved actual > plan > modeled per business unit and month (requirements.ts resolveRequirements)', 'requirements, resolved actual > plan > modeled per business unit and month'],
      ['USDA WASDE-677 (proc_releases, public from 10 Nov 2026 17:00 UTC)', 'USDA WASDE-677 (public from 10 Nov 2026 17:00 UTC)'],
      ['USD/PHP spot: BSP weighted average (USDPHP_BSP)', 'USD/PHP spot: BSP weighted average'],
      ['proc_marks_group: the group mark of 2026-11-11 (procurement.mark, 10,000 paths, seed 20261108)', 'the group risk mark of 2026-11-11 (the daily mark job, 10,000 paths, seed 20261108)'],
      ['proc_forecast_scores: backtest #1 of Yellow corn (expanding window)', 'forecast scores: backtest #1 of Yellow corn (expanding window)'],
      ['proc_strategy_runs #8: the Soybean meal recommend run', 'strategy run #8: the Soybean meal recommend run'],
      ['proc_strategy_runs #18: the Yellow corn recommend run', 'strategy run #18: the Yellow corn recommend run'],
      // a derivation input's source (the collapsed list under a requirement figure)
      ['proc_requirements · modeled (2 business-unit rows)', 'requirements · modeled (2 business-unit rows)'],
    ]
    for (const [served, said] of sources) expect(plainReportText(served), served).toBe(said)
    // sources already in words stay as served
    for (const s of ['MODELED from public anchors (DEMO seed): replace with the client plan or actuals', 'Analyst estimate (Feed seasonality (monthly index))', 'FXEmpire indicative mids (indicative)', 'Sep–Dec +10 %, Q2 dip']) expect(plainReportText(s)).toBe(s)
  })

  it("says the footer's provenance list in words, one run or several", () => {
    const served =
      'proc_requirements · coverage ladder v1 · proc_budgets · landedCost@v1 · proc_hedges · proc_contracts · proc_fixations · contract_bars · prices_daily · proc_price_snapshots · BSP weighted average (USDPHP_BSP) · proc_marks_group (2026-11-11) · proc_strategy_runs #8, #7, #5 · proc_recommendations · proc_forecast_scores · proc_releases WASDE · proc_fx_forwards'
    expect(plainReportText(served)).toBe(
      'requirements · coverage ladder v1 · budgets · landed cost v1 · hedges · contracts · fixations · futures settlements · daily prices · price snapshots · BSP weighted average · group risk mark (2026-11-11) · strategy runs #8, #7, #5 · recommendations · forecast scores · WASDE releases · FX forwards',
    )
    expect(plainReportText('proc_strategy_runs #18, #7 · proc_marks_group (none) · proc_strategy_runs')).toBe('strategy runs #18, #7 · group risk mark (none) · strategy runs')
  })

  it("says a decision card's evidence in words: the FRED deflator, the engine's fields, a strategy id, a settings key, a COT market written as an id", () => {
    expect(
      plainReportText(
        '27th percentile: 176.47 USD/t (ZCZ26 settle, 2026-11-11) vs the 48 months Nov-22 → Oct-26 in real terms (CPIAUCSL through Sep-26); buy at or below the 30th, hold the minimum at or above the 80th',
      ),
    ).toBe('27th percentile: 176.47 USD/t (ZCZ26 settle, 2026-11-11) vs the 48 months Nov-22 → Oct-26 in real terms (US CPI through Sep-26); buy at or below the 30th, hold the minimum at or above the 80th')
    expect(plainReportText('Not judged: ZM instrument walk-forward (seasonal-window strategy) failed: OOS edge insufficient (winRate 67%, avg $357.5, t=0.4828) — no window counts')).toBe(
      'Not judged: ZM instrument walk-forward (seasonal-window strategy) failed: OOS edge insufficient (win rate 67%, avg $357.5, t=0.4828) — no window counts',
    )
    expect(plainReportText('Strategy backtest (ladder_model vs ratable)')).toBe('Strategy backtest (policy ladder + signal tilt vs ratable)')
    expect(plainReportText('budget_lock, ladder_time and perfect_foresight')).toBe('budget lock, policy ladder, time triggers and perfect foresight')
    expect(plainReportText('no CPIAUCSL value usable on 2026-11-12 stamped on or before 2022-10-01')).toBe('no US CPI value usable on 2026-11-12 stamped on or before 2022-10-01')
    // the hover source of an evidence row
    expect(plainReportText('contract_bars ZWZ26/ZWH27 2026-11-11 · policy.carry (wacc 9.0 %/yr, storage ₱150/t/month) · BSP weighted average (USDPHP_BSP) 2026-11-11 · quant curve read 2026-11-11')).toBe(
      'futures settlements ZWZ26/ZWH27 2026-11-11 · carry policy (wacc 9.0 %/yr, storage ₱150/t/month) · BSP weighted average 2026-11-11 · quant curve read 2026-11-11',
    )
    expect(plainReportText('proc_forecast_scores backtest #3 (expanding) · proc_forecast_live origin 2026-10-31')).toBe('forecast scores backtest #3 (expanding) · live forecast origin 2026-10-31')
    expect(plainReportText('proc_strategy_backtests run #4 (2015-06 → 2026-11)')).toBe('decision backtest run #4 (2015-06 → 2026-11)')
    expect(plainReportText('policy.substitution · SPECIES_MIX (modeled)')).toBe('substitution policy · species mix (modeled)')
    // a COT market written as an id reads as its words in both COT phrases (strategy/cot.ts: the row's label and its source)
    expect(plainReportText('Managed-money net position (WHEAT_SRW)')).toBe('Managed-money net position (SRW wheat)')
    expect(plainReportText('CFTC COT disaggregated, managed money (WHEAT_SRW) · Feed wheat reads the SRW market')).toBe('CFTC COT disaggregated, managed money (SRW wheat) · Feed wheat reads the SRW market')
    // a market the CFTC names by a word stays as named, and the id outside the two COT phrases is left alone
    for (const s of ['Managed-money net position (SOYMEAL)', 'CFTC COT disaggregated, managed money (CORN)', 'the WHEAT_SRW market key']) expect(plainReportText(s)).toBe(s)
    // every COT market of the universe whose name reads as an id has its words (a new one must be added to COT_MARKET_WORDS)
    const idMarkets = Object.values(UNIVERSE).flatMap((a) => (a.cot && /_/.test(a.cot.market) ? [a.cot.market] : []))
    expect(idMarkets).toContain('WHEAT_SRW')
    for (const m of idMarkets) {
      expect(plainReportText(`Managed-money net position (${m})`), m).not.toContain(m)
      expect(plainReportText(`CFTC COT disaggregated, managed money (${m})`), m).not.toContain(m)
    }
  })

  it("says the server's job remedies once, in words (read from the server's own constants, so a reworded one fails here)", () => {
    // every remedy the report says reads with the remedies' one arrow, '(Data Center › Jobs)'
    const said: [string, string][] = [
      [serverConstant(reportViewSource, 'MARK_FIX'), 'run the daily mark job (Data Center › Jobs)'],
      [serverConstant(reportViewSource, 'BACKTEST_FIX'), 'run the forecast backtest job (Data Center › Jobs)'],
      [serverConstant(reportViewSource, 'WASDE_FIX'), 'refresh the procurement data (Data Center › Jobs)'],
      [serverConstant(strategyServiceSource, 'STRATEGY_RUN_FIX'), 'run the strategy job (Data Center › Jobs)'],
      [serverConstant(strategyServiceSource, 'STRATEGY_BACKTEST_FIX'), 'run the decision backtest (Data Center › Jobs: the forecast backtest job’s Decision backtest variant)'],
    ]
    for (const [served, words] of said) {
      expect(plainReportText(served), served).toBe(words)
      expect(plainReportText(served)).not.toMatch(DEVELOPER)
      expect(plainReportText(served)).not.toContain('Data Center →')
    }
    // the group mark's own sentence (views.ts groupMarkAsOf) and the P(over budget) one (report.ts noBudgetReason)
    expect(viewsSource).toContain('cost-at-risk and spend appear after procurement.mark runs (Data Center → Jobs)')
    expect(plainReportText('No group mark on or before 2026-11-12 (the earliest mark is 2026-12-01): cost-at-risk and spend appear after procurement.mark runs (Data Center → Jobs)')).toBe(
      'No group mark on or before 2026-11-12 (the earliest mark is 2026-12-01): cost-at-risk and spend appear after the daily mark job runs (Data Center › Jobs)',
    )
    expect(reportViewSource).toContain('so the next procurement.mark computes it')
    expect(plainReportText('not computed — every requirement month now has a budget, so the next procurement.mark computes it')).toBe('not computed — every requirement month now has a budget, so the next daily mark job computes it')
    expect(plainReportText('Cost at risk: no group mark on or before 2026-11-12 — run procurement.mark (Data Center → Jobs); the mark simulates the open book.')).toBe(
      'Cost at risk: no group mark on or before 2026-11-12 — run the daily mark job (Data Center › Jobs); the mark simulates the open book.',
    )
    // the alert-set sentence (views.ts ALERTS_NOTE, which the Overview prints): 'the latest' is the job's determiner
    expect(plainReportText(serverConstant(viewsSource, 'ALERTS_NOTE'))).toBe('Alerts are the live open set the latest daily mark job raised, not filtered to the as-of')
    // a job alone keeps the sentence's own full stop; a sentence opening with a job reads 'The …'
    expect(plainReportText('no line has a scored backtest — run procurement.backtest.')).toBe('no line has a scored backtest — run the forecast backtest job.')
    expect(plainReportText('The procurement.forecast job writes it; a procurement.score run scores it')).toBe('The monthly forecast job writes it; a forecast scoring job run scores it')
  })

  it('reads a table or a job it does not name as words, keeps the command remedies plainRemedies says, and is idempotent', () => {
    expect(plainReportText('proc_window_checks and proc_release_calendar')).toBe('window checks and release calendar')
    expect(plainReportText('after procurement.audit.trail runs')).toBe('after the audit trail job runs')
    expect(plainReportText('Sugar (domestic, SRA-regulated): no budget row for 2026-12 set on or before 2026-11-13 — POST /api/procurement/budgets/from-strip')).toBe(
      'Sugar (domestic, SRA-regulated): no budget row for 2026-12 set on or before 2026-11-13 — build the budget in Settings › Procurement policy › Budgets from the strip',
    )
    expect(plainReportText('no SRA millsite point (PH_SUGAR_MILLSITE_COMPOSITE) on or before 2026-11-13 — run npm run proc:data')).toBe('no SRA millsite point on or before 2026-11-13 — refresh the procurement data (Data Center › Jobs)')
    const served = [
      'proc_marks_group: the group mark of 2026-11-11 (procurement.mark, 10,000 paths, seed 20261108)',
      'Strategy backtest (ladder_model vs ratable)',
      'run procurement.strategy (Data Center → Jobs) or npm run proc:strategy',
      '(CPIAUCSL through Sep-26), winRate 67%',
    ]
    for (const s of served) {
      const once = plainReportText(s)
      expect(once).not.toMatch(DEVELOPER)
      expect(plainReportText(once), s).toBe(once)
    }
    for (const s of ['No contract delivered in FY2026 up to 2026-11 — the PPV bridge starts with the first delivery', 'Commodity Procurement. The next mark', '']) expect(plainReportText(s)).toBe(s)
  })

  it('says the Data Center path with one arrow: a served → path reads as the remedies’ ›, its next step included; any other arrow stays', () => {
    // a job remedy, a command remedy and a served path in one sentence: never two arrows
    const mixed = plainReportText('no group mark — run procurement.mark (Data Center → Jobs); no SRA millsite point — run npm run proc:data')
    expect(mixed).toBe('no group mark — run the daily mark job (Data Center › Jobs); no SRA millsite point — refresh the procurement data (Data Center › Jobs)')
    expect(plainReportText('no live fan yet (Data Center → Jobs → procurement.forecast writes it)')).toBe('no live fan yet (Data Center › Jobs › the monthly forecast job writes it)')
    expect(plainReportText('the scores (Data Center → Jobs: the forecast backtest job)')).toBe('the scores (Data Center › Jobs: the forecast backtest job)')
    // a month span or a strip keeps its arrow
    for (const s of ['vs the 48 months Nov-22 → Oct-26 in real terms', 'decision backtest run #4 (2015-06 → 2026-11)', '455.25¢ → 441.50¢']) expect(plainReportText(s)).toBe(s)
    // idempotent
    expect(plainReportText(mixed)).toBe(mixed)
    // the Overview's plainRemedies keeps a served arrow (its rule set has no job or path rule)
    expect(plainRemedies('after procurement.mark runs (Data Center → Jobs)')).toBe('after procurement.mark runs (Data Center → Jobs)')
  })
})

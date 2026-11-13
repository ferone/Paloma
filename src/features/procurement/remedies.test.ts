import { describe, expect, it } from 'vitest'
import { plainRemedies } from './remedies'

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
})

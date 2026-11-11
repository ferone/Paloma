// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { DEFAULT_POLICY, monthRange, type Contract, type Fixation, type ResolvedRequirement } from '@shared/procurement'
import { coverageLadder } from '@shared/procurement/coverage'
import type { BridgeLeg, LadderMonth, WaterfallLeg } from '@shared/procurement-views'
import { CoverageLadder, Waterfall, coverageStatus, effectiveCorridor } from './index'
import { ladderStacks, monthLabel, waterfallCumulative, waterfallTie } from './procurement-util'
import fixture from '../features/procurement/__fixtures__/smc-demo.json'

// JSON modules widen literal unions to string, so the fixture is cast to the view types it was generated from.
const corn = fixture['/views/book'].ladders.find((l) => l.commodity === 'corn')!.cells as unknown as LadderMonth[]
const legs = fixture['/views/strategy?asset=corn'].landed!.legs as unknown as WaterfallLeg[]
const total = fixture['/views/strategy?asset=corn'].landed!.totalPhpT
const bridge = fixture['/views/report'].ppvBridge as unknown as { legs: BridgeLeg[]; totalPhp: number }
// 3- to 8-digit hex (#fff, #ffffff, #ffffff80): colours come from CSS variables only
const HEX = /#[0-9a-f]{3,8}\b/i

// A counted corn contract with every hub field, for a synthetic run of the real engine.
const contract = (o: Pick<Contract, 'id' | 'deliveryMonth' | 'quantityT' | 'priceType'> & Partial<Contract>): Contract => ({
  entityId: 'bmeg',
  commodity: 'corn',
  supplierId: null,
  origin: 'US',
  loadPort: null,
  dischargePort: null,
  incoterm: 'CFR',
  tolerancePct: 0.05,
  shipmentStart: '2027-01-15',
  shipmentEnd: '2027-02-05',
  currency: 'USD',
  fixedPrice: null,
  basis: null,
  futuresRoot: null,
  futuresMonth: null,
  indexRef: null,
  fxRateLocked: null,
  quotaBucket: 'in',
  status: 'open',
  approvalId: null,
  vessel: null,
  notes: null,
  tag: 'DEMO',
  createdAt: '2026-11-06T00:00:00Z',
  updatedAt: '2026-11-06T00:00:00Z',
  ...o,
})

describe('ladderStacks (PURE)', () => {
  it('splits every fixture cell into layers that tie to the engine: inventory + fixed + derivatives = price-protected and inventory + fixed + contracted-open = volume secured', () => {
    for (const c of corn) {
      const s = ladderStacks(c)
      expect(s.inventory + s.fixedPhysical + s.derivatives).toBeCloseTo(c.priceProtectedT, 9)
      expect(s.inventory + s.fixedPhysical + s.contractedOpen).toBeCloseTo(c.volumeSecuredT, 9)
      expect(s.covered).toBeCloseTo(c.volumeSecuredT + Math.max(0, c.derivativeT), 9)
      expect(s.open).toBeCloseTo(Math.max(0, c.r50 - s.covered), 9)
      for (const v of Object.values(s)) expect(v).toBeGreaterThanOrEqual(0)
    }
    // February: 42,500 t fixed on a 50,000 t basis contract (7,500 t still open on price) plus 19,051 t of delta-adjusted futures
    const feb = ladderStacks(corn.find((c) => c.month === '2027-02')!)
    expect(feb.inventory).toBe(0)
    expect(feb.fixedPhysical).toBeCloseTo(42_500, 6)
    expect(feb.contractedOpen).toBeCloseTo(7_500, 6)
    expect(feb.derivatives).toBeCloseTo(19_050.86, 2)
    expect(feb.open).toBeCloseTo(85_500 - 69_050.86, 2)
    const nov = corn.find((c) => c.month === '2026-11')!
    expect(ladderStacks(nov)).toMatchObject({ inventory: 90_000, fixedPhysical: 0, contractedOpen: 0, derivatives: 0 })
    // a net short derivative book and NaN inputs never produce a negative layer
    expect(ladderStacks({ r50: 100, inventoryT: 10, volumeSecuredT: Number.NaN, priceProtectedT: 10, derivativeT: -40 })).toEqual({ inventory: 10, fixedPhysical: 0, contractedOpen: 0, derivatives: 0, covered: 10, open: 90 })
    expect(monthLabel('2027-07')).toBe('Jul ’27')
    expect(monthLabel('bad')).toBe('bad')
  })

  it('ties to the real engine on a month holding a basis contract and a to-be-fixed contract: the open-price layer keeps both unfixed balances', () => {
    // March 2027: a 50,000 t basis contract with 42,500 t fixed and a 20,000 t tbf contract with 10,000 t fixed.
    // Engine rules: fixedT counts the fixations of BOTH (52,500 t), basisFixedT only the basis contract's volume (50,000 t):
    // no chart-side split of basisFixedT ties, so the layer is the engine's contractT − fixedT = 7,500 + 10,000 t.
    const requirements: ResolvedRequirement[] = monthRange('2027-01', 12).map((month) => ({ commodity: 'corn', entityId: 'all', month, p10: 90_000, p50: 100_000, p90: 110_000, sourceUsed: 'modeled', lineIds: [] }))
    const contracts = [
      contract({ id: 'C-BASIS', deliveryMonth: '2027-03', quantityT: 50_000, priceType: 'basis', basis: 50, futuresRoot: 'ZC', futuresMonth: '2027-03' }),
      contract({ id: 'C-TBF', deliveryMonth: '2027-03', quantityT: 20_000, priceType: 'tbf' }),
    ]
    const fixations: Fixation[] = [
      { id: 'F-BASIS', contractId: 'C-BASIS', fixedAt: '2026-11-06', tonnes: 42_500, futuresPrice: 448, note: null },
      { id: 'F-TBF', contractId: 'C-TBF', fixedAt: '2026-11-06', tonnes: 10_000, futuresPrice: 450, note: null },
    ]
    const ladder = coverageLadder({ asOf: '2026-11-08', commodity: 'corn', requirements, contracts, fixations, hedges: [], inventory: [], policy: DEFAULT_POLICY, policyVersion: 1, referenceUsdT: {} })
    const march = ladder.cells.find((c) => c.month === '2027-03')!
    expect(march).toMatchObject({ volumeSecuredT: 70_000, priceProtectedT: 52_500, basisFixedT: 50_000, derivativeT: 0 })
    const s = ladderStacks(march)
    expect(s.fixedPhysical).toBeCloseTo(42_500 + 10_000, 9)
    expect(s.contractedOpen).toBeCloseTo(50_000 - 42_500 + (20_000 - 10_000), 9)
    expect(s.covered).toBeCloseTo(march.volumeSecuredT, 9)
    expect(s.open).toBeCloseTo(30_000, 9)
    // the status and corridor the chart reads are the engine's one implementation, re-exported under the contract's names
    expect(coverageStatus({ r50: march.r50, band: march.band, p10CapPct: march.p10CapPct, priceProtectedPct: march.pct.priceProtected })).toBe(march.status)
    expect(effectiveCorridor(march.band, march.p10CapPct)).toEqual({ effectiveMinPct: march.effectiveMinPct, effectiveMaxPct: march.effectiveMaxPct })
  })
})

describe('CoverageLadder', () => {
  it('renders the corn ladder as an accessible image: one group per month, text markers for the capped and below-min cells, no hex colours', () => {
    const { container } = render(<CoverageLadder months={corn} unit="tonnes" />)
    const svg = screen.getByRole('img', { name: /Coverage ladder, 11 months Nov ’26 to Sep ’27/ })
    // three breach months (July is capped AND below the lowered minimum), one capped
    expect(svg.getAttribute('aria-label')).toMatch(/3 months with a breach \(Jan ’27, Apr ’27, Jul ’27\)/)
    expect(svg.getAttribute('aria-label')).toMatch(/1 capped by the P10 rule \(Jul ’27\)/)
    expect(screen.getByText('capped')).toBeTruthy()
    expect(screen.getAllByText('below min')).toHaveLength(2)
    expect(screen.queryByText('above max')).toBeNull()
    // the binding cap tick carries its title; July's corridor is 25–25 % (P10 cap below the band minimum)
    expect(container.querySelector('title')?.textContent).toMatch(/Policy max capped at P10\/P50 = \d+%/)
    expect(container.innerHTML).not.toMatch(HEX)
    expect(container.querySelectorAll('rect[style*="series"]').length).toBeGreaterThan(10)
    // the Modeled hue is spent on the cap tick only, never on a data layer
    expect(container.querySelector('rect[style*="--modeled"]')).toBeNull()
    expect(container.querySelector('line[style*="--modeled"]')).not.toBeNull()
    expect(screen.getByText('Contracted, price open')).toBeTruthy()
  })

  it('shows the engine corridor, cap and status in the hover read-out and switches to percent of P50', () => {
    const { container } = render(<CoverageLadder months={corn} unit="pct" />)
    const svg = screen.getByRole('img', { name: /in percent of P50/ })
    fireEvent.pointerMove(svg, { clientX: 36, clientY: 50 })
    const tip = container.querySelector('[role="presentation"]') as HTMLElement
    expect(within(tip).getByText('Price-protected')).toBeTruthy()
    expect(within(tip).getByText('Basis-fixed')).toBeTruthy()
    expect(within(tip).getByText('Corridor (effective)')).toBeTruthy()
    expect(within(tip).getByText('90–95%')).toBeTruthy()
    // November: 90,000 t of stock against a 96,300 t P50 — the inventory layer (in % of P50), price-protected and volume-secured all read 93.5 %
    expect(within(tip).getAllByText('93.5%')).toHaveLength(3)
    expect(within(tip).getByText('P10 cap')).toBeTruthy()
    expect(within(tip).getByText('Nov ’26 · M0-2')).toBeTruthy()
    fireEvent.pointerLeave(svg)
    expect(container.querySelector('[role="presentation"]')).toBeNull()
  })

  it('prints em dashes, not zeros, for the layers of a month without a requirement in percent mode', () => {
    const none: LadderMonth = { ...corn[0], month: '2028-01', r10: 0, r50: 0, r90: 0, inventoryT: 0, volumeSecuredT: 0, priceProtectedT: 0, basisFixedT: 0, derivativeT: 0, pct: { inventory: null, volumeSecured: null, priceProtected: null, basisFixed: null, fxCovered: null, derivative: null }, status: 'no_requirement', breaches: [], band: null, p10CapPct: null, effectiveMinPct: null, effectiveMaxPct: null }
    const { container } = render(<CoverageLadder months={[none]} unit="pct" />)
    fireEvent.pointerMove(screen.getByRole('img'), { clientX: 300, clientY: 50 })
    const tip = container.querySelector('[role="presentation"]') as HTMLElement
    const value = (label: string) => within(tip).getByText(label).nextElementSibling!.textContent
    for (const label of ['Inventory on hand', 'Fixed physical', 'Contracted, price open', 'Derivatives (delta)', 'Open to P50', 'Price-protected', 'Volume secured']) expect(value(label)).toBe('—')
    expect(within(tip).queryByText('0.0%')).toBeNull()
  })

  it('becomes a group of keyboard-reachable month buttons when onSelect is given (an img hides its children), and shows an empty state without cells', () => {
    const onSelect = vi.fn()
    const { container, rerender } = render(<CoverageLadder months={corn} unit="tonnes" onSelect={onSelect} />)
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.getByRole('group', { name: /Coverage ladder, 11 months/ })).toBeTruthy()
    const buttons = screen.getAllByRole('button')
    expect(buttons).toHaveLength(11)
    expect(screen.getByRole('button', { name: 'Jul ’27: capped' })).toBe(buttons[8])
    fireEvent.click(buttons[8])
    expect(onSelect).toHaveBeenLastCalledWith('2027-07')
    fireEvent.keyDown(buttons[2], { key: 'Enter' })
    expect(onSelect).toHaveBeenLastCalledWith('2027-01')
    fireEvent.keyDown(buttons[3], { key: ' ' })
    expect(onSelect).toHaveBeenLastCalledWith('2027-02')
    rerender(<CoverageLadder months={corn} unit="tonnes" />)
    expect(container.querySelectorAll('g[role="button"]')).toHaveLength(0)
    expect(screen.getByRole('img')).toBeTruthy()
    rerender(<CoverageLadder months={[]} unit="tonnes" />)
    expect(screen.getByText(/No coverage months to show/)).toBeTruthy()
    expect(screen.queryByRole('img')).toBeNull()
  })
})

describe('waterfallCumulative and waterfallTie (PURE)', () => {
  it('runs the legs to the stored total within 1e-6 and keeps a USD view honest about unquoted legs', () => {
    const bars = waterfallCumulative(legs)
    expect(bars).toHaveLength(legs.length)
    expect(Math.abs(bars[bars.length - 1].to - total)).toBeLessThanOrEqual(1e-6)
    expect(waterfallTie(bars, total)).toMatchObject({ tied: true, unquoted: 0 })
    bars.forEach((b, i) => {
      expect(b.from).toBeCloseTo(i === 0 ? 0 : bars[i - 1].to, 9)
      expect(b.to).toBeCloseTo(b.from + (b.value ?? 0), 9)
    })
    expect(bars.find((b) => b.key === 'freight')).toMatchObject({ modeled: true, derivationId: 'freight_us_gulf_manila' })
    const usd = waterfallCumulative([{ key: 'a', label: 'A', phpT: 630, usdT: 10, modeled: false }, { key: 'b', label: 'B', phpT: 63, usdT: null, modeled: true }], 'USD')
    expect(usd[1]).toMatchObject({ value: null, from: 10, to: 10, derivationId: null, note: null })
    expect(waterfallTie(usd, 693)).toEqual({ legSum: 10, diff: -683, tied: false, unquoted: 1 })
    // negative legs (a variance bridge) walk the running total down
    const signed = waterfallCumulative([{ key: 'p', label: 'P', phpT: 10, modeled: false }, { key: 'q', label: 'Q', phpT: 5, modeled: false }, { key: 'r', label: 'R', phpT: -3, modeled: true }])
    expect(signed.map((b) => b.to)).toEqual([10, 15, 12])
    expect(signed[2]).toMatchObject({ from: 15, to: 12, value: -3 })
    expect(waterfallTie(signed, 12 + 5e-7)).toMatchObject({ tied: true })
    expect(waterfallTie(signed, 12.01)).toMatchObject({ tied: false })
    expect(waterfallTie([], 0)).toEqual({ legSum: 0, diff: 0, tied: true, unquoted: 0 })
    const ppv = waterfallCumulative(bridge.legs)
    expect(Math.abs(ppv[ppv.length - 1].to - bridge.totalPhp)).toBeLessThanOrEqual(1e-6)
  })
})

describe('Waterfall', () => {
  it('draws the corn landed cost: n + 1 bars, hatched modeled legs with their title, a reference line, no hex', () => {
    const { container } = render(<Waterfall legs={legs} total={total} currency="PHP" refLine={{ label: 'Budget', value: 21_400 }} totalLabel="Landed (DDP mill)" />)
    const svg = screen.getByRole('img', { name: /Cost waterfall: Contract price \(FOB\) ₱14,132, Ocean freight ₱5,531 \(modeled\)/ })
    expect(svg.getAttribute('aria-label')).toMatch(/landed \(ddp mill\) ₱21,968; Budget ₱21,400\./)
    const pattern = container.querySelector('pattern')!
    expect(pattern.id).toMatch(/^wf-hatch-/)
    const hatched = container.querySelectorAll(`rect[fill="url(#${pattern.id})"]`)
    expect(hatched).toHaveLength(legs.filter((l) => l.modeled).length)
    expect(hatched[0].querySelector('title')?.textContent).toBe('Ocean freight (Modeled)')
    expect(screen.getByText('Budget ₱21,400')).toBeTruthy()
    expect(container.innerHTML).not.toMatch(HEX)
    // the total bar is labelled on the axis and in the legend; narrow bands rotate and truncate the leg labels, the full text stays in the <title>
    expect(screen.getAllByText('Landed (DDP mill)')).toHaveLength(2)
    expect(screen.getByText('Contract price (FOB)', { selector: 'title' })).toBeTruthy()
  })

  it('totals the quoted USD legs in the USD view instead of printing the peso total as dollars', () => {
    const { container } = render(<Waterfall legs={legs} total={total} currency="USD" totalLabel="Landed" />)
    const svg = screen.getByRole('img', { name: /Cost waterfall: Contract price \(FOB\) \$223\.8, Ocean freight \$87\.6 \(modeled\)/ })
    expect(svg.getAttribute('aria-label')).toMatch(/; landed \$347\.9 \(sum of the 15 quoted legs\)\.$/)
    expect(svg.getAttribute('aria-label')).not.toContain('₱')
    expect(screen.getByText('Landed (sum of the quoted legs)')).toBeTruthy()
    // a leg with no USD quote is named, never summed as 0 silently
    const { container: partial } = render(<Waterfall legs={[{ key: 'a', label: 'A', phpT: 630, usdT: 10, modeled: false }, { key: 'b', label: 'B', phpT: 63, usdT: null, modeled: true }]} total={693} currency="USD" />)
    expect(partial.querySelector('svg')!.getAttribute('aria-label')).toBe('Cost waterfall: A $10.0, B not quoted (modeled); total $10.0 (sum of the 1 quoted leg; 1 not quoted in USD).')
    expect(container.innerHTML).not.toMatch(HEX)
  })

  it('names a stored peso total the legs do not reach instead of drawing it silently', () => {
    const { container } = render(<Waterfall legs={[{ key: 'a', label: 'A', phpT: 10, modeled: false }]} total={999} currency="PHP" />)
    const svg = screen.getByRole('img')
    expect(svg.getAttribute('aria-label')).toBe('Cost waterfall: A ₱10; total ₱999 (stored) — the legs sum to ₱10, ₱989 off.')
    const title = screen.getByText('Total: stored ₱999, legs sum to ₱10', { selector: 'title' })
    fireEvent.pointerEnter(title.parentElement!)
    const tip = container.querySelector('[role="presentation"]') as HTMLElement
    expect(within(tip).getByText('Total (stored)')).toBeTruthy()
    expect(within(tip).getByText('Legs sum to')).toBeTruthy()
    expect(within(tip).getByText('−₱989')).toBeTruthy()
    // a tied total keeps the plain wording and carries no gap title
    const { container: tied } = render(<Waterfall legs={[{ key: 'a', label: 'A', phpT: 10, modeled: false }]} total={10} currency="PHP" />)
    expect(tied.querySelector('svg')!.getAttribute('aria-label')).toBe('Cost waterfall: A ₱10; total ₱10.')
    expect(within(tied).queryByText(/^Total: stored/, { selector: 'title' })).toBeNull()
  })

  it('opens a leg derivation by click and keyboard, only for legs that have one, exposes them as buttons in a group, and names the modeled leg in the tooltip', () => {
    const onSelectLeg = vi.fn()
    const { container } = render(<Waterfall legs={legs} total={total} currency="PHP" onSelectLeg={onSelectLeg} />)
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.getByRole('group', { name: /Cost waterfall/ })).toBeTruthy()
    const buttons = screen.getAllByRole('button')
    expect(buttons).toHaveLength(1)
    expect(buttons[0].getAttribute('aria-label')).toBe('Ocean freight: ₱5,531 (modeled) — show derivation')
    fireEvent.click(buttons[0])
    expect(onSelectLeg).toHaveBeenCalledWith('freight', expect.objectContaining({ derivationId: 'freight_us_gulf_manila' }))
    fireEvent.keyDown(buttons[0], { key: 'Enter' })
    expect(onSelectLeg).toHaveBeenCalledTimes(2)
    fireEvent.pointerEnter(buttons[0])
    const tip = container.querySelector('[role="presentation"]') as HTMLElement
    expect(within(tip).getByText('Ocean freight')).toBeTruthy()
    expect(within(tip).getByText('Modeled')).toBeTruthy()
    expect(within(tip).getByText('yes · hatched')).toBeTruthy()
    expect(within(tip).getByText('Running total')).toBeTruthy()
  })

  it('colours a signed variance bridge by sign (adverse neg, favourable pos) and formats peso totals compactly', () => {
    const { container } = render(<Waterfall legs={bridge.legs} total={bridge.totalPhp} currency="PHP" signed totalLabel="PPV YTD" />)
    const svg = screen.getByRole('img', { name: /Futures price vs budget −₱610M/ })
    expect(svg.getAttribute('aria-label')).toMatch(/Basis vs budget \+?₱45M \(modeled\)/)
    const fills = [...container.querySelectorAll('rect[style]')].map((r) => (r as HTMLElement).style.fill)
    expect(fills.some((f) => f.includes('--pos'))).toBe(true)
    expect(fills.some((f) => f.includes('--neg'))).toBe(true)
    expect(fills.some((f) => f.includes('--series-2'))).toBe(false)
    expect(screen.getByText('Adverse (cost up)')).toBeTruthy()
    expect(container.querySelectorAll('g[role="button"]')).toHaveLength(0)
    expect(container.innerHTML).not.toMatch(HEX)
  })

  it('shows an empty state without legs', () => {
    render(<Waterfall legs={[]} total={0} currency="USD" />)
    expect(screen.getByText('No cost legs to show.')).toBeTruthy()
    expect(screen.queryByRole('img')).toBeNull()
  })
})

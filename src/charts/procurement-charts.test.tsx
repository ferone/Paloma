// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { DEFAULT_POLICY, monthRange, type Contract, type CoverageStatus, type Fixation, type ResolvedRequirement } from '@shared/procurement'
import { coverageLadder } from '@shared/procurement/coverage'
import type { BridgeLeg, LadderMonth, WaterfallLeg } from '@shared/procurement-views'
import { CoverageLadder, Waterfall, coverageStatus, effectiveCorridor } from './index'
import { CoverageLadderLegend } from './CoverageLadder'
import { AXIS_CHAR_PX, LABEL_GAP, MARKER_CHAR_PX, columnLabels, ladderStacks, monthLabel, statusRuns, waterfallCumulative, waterfallTie, wrapWords } from './procurement-util'
import fixture from '../features/procurement/__fixtures__/smc-demo.json'

// JSON modules widen literal unions to string, so the fixture is cast to the view types it was generated from.
const corn = fixture['/views/book'].ladders.find((l) => l.commodity === 'corn')!.cells as unknown as LadderMonth[]
const legs = fixture['/views/strategy?asset=corn'].landed!.legs as unknown as WaterfallLeg[]
const total = fixture['/views/strategy?asset=corn'].landed!.totalPhpT
const bridge = fixture['/views/report'].ppvBridge as unknown as { legs: BridgeLeg[]; totalPhp: number }
// 3- to 8-digit hex (#fff, #ffffff, #ffffff80): colours come from CSS variables only
const HEX = /#[0-9a-f]{3,8}\b/i

// Label layout at a phone's width and at the desktop's. jsdom has no ResizeObserver and measures no text: the charts get
// their width from a stub observer (the FVA stair test's), and every line of text is boxed from its anchor point at the
// advance the charts estimate (6.2 px a character for the 10 px mono axis font, 5.6 px for the 9 px status markers) and a
// glyph box around its baseline. Widths: the drawing of the Strategy page's landed-cost panel at 1366 and 1440 px desktops
// (1036, 1110) and on 412 and 320 px phones (354, 262), as measured on the demo database. The Book's ladder panel draws
// 8 px narrower on those phones (346, 254), so the ladder cases run at both pairs, 254 px the narrowest.
const WIDTHS = [1036, 1110, 354, 262]
const realObserver = globalThis.ResizeObserver
afterEach(() => {
  globalThis.ResizeObserver = realObserver
})

/** useChartWidth measures its container with a ResizeObserver: this one reports `width` as soon as it observes. */
function chartWidth(width: number): void {
  class Reporting {
    private readonly cb: ResizeObserverCallback
    constructor(cb: ResizeObserverCallback) {
      this.cb = cb
    }
    observe(target: Element) {
      this.cb([{ target, contentRect: { width } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver)
    }
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = Reporting as unknown as typeof ResizeObserver
}

/** The drawn text of a <text>: its own text nodes (never its <title>), or its tspans joined by a space. */
function drawnText(t: Element): string {
  const spans = [...t.querySelectorAll('tspan')]
  if (spans.length) return spans.map((s) => s.textContent ?? '').join(' ')
  return [...t.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent ?? '').join('')
}
const drawnNames = (svg: Element): string[] => [...svg.querySelectorAll('text')].map(drawnText)

interface TextBox {
  text: string
  left: number
  right: number
  top: number
  bottom: number
}

/** Every line of text in the svg (a <text>, or each <tspan>), boxed as the header says. */
function textBoxes(svg: Element): TextBox[] {
  return [...svg.querySelectorAll('text')].flatMap((t) => {
    const anchor = t.getAttribute('text-anchor') ?? 'start'
    const small = (t as SVGElement).style.fontSize === '9px'
    const charPx = small ? MARKER_CHAR_PX : AXIS_CHAR_PX
    const spans = [...t.querySelectorAll('tspan')]
    const lines = spans.length ? spans.map((s) => ({ text: s.textContent ?? '', x: Number(s.getAttribute('x')), y: Number(s.getAttribute('y')) })) : [{ text: drawnText(t), x: Number(t.getAttribute('x')), y: Number(t.getAttribute('y')) }]
    return lines.map((l) => {
      const w = l.text.length * charPx
      const left = anchor === 'middle' ? l.x - w / 2 : anchor === 'end' ? l.x - w : l.x
      return { text: l.text, left, right: left + w, top: l.y - (small ? 8 : 9), bottom: l.y + 3 }
    })
  })
}

/** Every pair of boxes that intersect, and every box that runs past the drawing. */
function labelFaults(svg: Element): { overlaps: string[]; outside: string[] } {
  const boxes = textBoxes(svg)
  const w = Number(svg.getAttribute('width'))
  const h = Number(svg.getAttribute('height'))
  const overlaps: string[] = []
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]
      const b = boxes[j]
      if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5) overlaps.push(`${a.text} × ${b.text}`)
    }
  }
  const outside = boxes.filter((b) => b.left < -0.5 || b.right > w + 0.5 || b.top < -0.5 || b.bottom > h + 0.5).map((b) => b.text)
  return { overlaps, outside }
}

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
    // the total bar is labelled beside its bar and in the legend; sixteen bars do not fit 640 px as columns, so the legs are
    // drawn as rows, each name in full (never cut with an ellipsis), the full text also in its <title>
    expect(screen.getAllByText('Landed (DDP mill)')).toHaveLength(2)
    expect(screen.getByText('Contract price (FOB)', { selector: 'title' })).toBeTruthy()
    expect(svg.getAttribute('data-layout')).toBe('rows')
    expect(drawnNames(svg)).toEqual(expect.arrayContaining([...legs.map((l) => l.label), 'Landed (DDP mill)']))
    expect(svg.textContent).not.toContain('…')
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
    const svg = screen.getByRole('img', { name: /Price vs budget −₱610M/ })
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

describe('label layout (PURE): names wrap, never cut', () => {
  it('wraps at spaces and never cuts a word; a waterfall draws columns only while every name fits its band on three lines', () => {
    expect(wrapWords('Import VAT 12% (exempt)', 14)).toEqual(['Import VAT 12%', '(exempt)'])
    expect(wrapWords('Demurrage (expected)', 6)).toEqual(['Demurrage', '(expected)'])
    expect(wrapWords('Landed', 3)).toEqual(['Landed'])
    // a 94 px band: 14 characters a line, three lines at most
    expect(columnLabels(['Volume and other landed legs', 'PPV YTD'], 94)).toEqual([['Volume and', 'other landed', 'legs'], ['PPV YTD']])
    // a word wider than its band, or a fourth line, sends the chart to rows
    expect(columnLabels(['Demurrage (expected)'], 60)).toBeNull()
    expect(columnLabels(['a b c d e f g h'], 12)).toBeNull()
    expect(columnLabels(['x'], 3)).toBeNull()
  })
})

describe('Waterfall at phone and desktop widths: every leg name in full, no label over another', () => {
  const total = fixture['/views/strategy?asset=corn'].landed!.totalPhpT
  const split = [
    { key: 'price', label: 'Price', phpT: 1_200_000, modeled: true },
    { key: 'basis', label: 'Basis', phpT: 0, modeled: true },
    { key: 'freight', label: 'Freight', phpT: -300_000, modeled: true },
    { key: 'fx', label: 'FX vs budget', phpT: 450_000, modeled: true },
    { key: 'volume', label: 'Volume', phpT: -80_000, modeled: true },
  ]

  it.each(WIDTHS)('the fifteen-leg landed cost at %i px is drawn as rows: names, bars and values side by side, nothing overlaps or runs past the drawing', (width) => {
    chartWidth(width)
    render(<Waterfall legs={legs} total={total} currency="PHP" refLine={{ label: 'Budget', value: 21_400 }} totalLabel="Landed PHP/t" />)
    const svg = screen.getByRole('img', { name: /^Cost waterfall: Contract price \(FOB\)/ })
    expect(svg.getAttribute('width')).toBe(String(width))
    expect(svg.getAttribute('data-layout')).toBe('rows')
    expect(labelFaults(svg)).toEqual({ overlaps: [], outside: [] })
    expect(drawnNames(svg)).toEqual(expect.arrayContaining([...legs.map((l) => l.label), 'Landed PHP/t', 'Budget ₱21,400']))
    expect(svg.textContent).not.toContain('…')
    // each row prints its leg's value beside the bar
    expect(drawnNames(svg)).toEqual(expect.arrayContaining(['₱14,132', '₱5,531', '₱21,968']))
  })

  it('a few legs stand as columns while their names fit (wrapped under the bars), and turn to rows on a phone', () => {
    chartWidth(1036)
    const { unmount } = render(<Waterfall legs={split} total={1_270_000} currency="PHP" signed totalLabel="Physical variance" />)
    const wide = screen.getByRole('img')
    expect(wide.getAttribute('data-layout')).toBe('columns')
    expect(labelFaults(wide)).toEqual({ overlaps: [], outside: [] })
    expect(drawnNames(wide)).toEqual(expect.arrayContaining(['Price', 'FX vs budget', 'Physical variance']))
    unmount()
    for (const width of [354, 262]) {
      chartWidth(width)
      const { unmount: off } = render(<Waterfall legs={split} total={1_270_000} currency="PHP" signed totalLabel="Physical variance" />)
      const narrow = screen.getByRole('img')
      expect(narrow.getAttribute('data-layout')).toBe('rows')
      expect(labelFaults(narrow)).toEqual({ overlaps: [], outside: [] })
      expect(drawnNames(narrow)).toEqual(expect.arrayContaining(['Price', 'FX vs budget', 'Physical variance']))
      off()
    }
    // the report's bridge at its 640 px paper width: columns, the long name on three lines under its bar
    chartWidth(640)
    render(<Waterfall legs={bridge.legs} total={bridge.totalPhp} currency="PHP" signed totalLabel="PPV YTD" />)
    const ppv = screen.getByRole('img', { name: /Price vs budget/ })
    expect(ppv.getAttribute('data-layout')).toBe('columns')
    expect(labelFaults(ppv)).toEqual({ overlaps: [], outside: [] })
    expect(drawnNames(ppv)).toEqual(expect.arrayContaining(bridge.legs.map((l) => l.label)))
  })

  it('as rows, a leg is one target across the whole row, so a ₱0 leg (no bar) still opens its derivation', () => {
    chartWidth(354)
    const onSelectLeg = vi.fn()
    // the served FX leg is ₱0 at the budget rate; give it the derivation the hub serves there
    const zeroFx = legs.map((l) => (l.key === 'fx' ? { ...l, phpT: 0, derivationId: 'fx_budget_rate' } : l))
    const { container } = render(<Waterfall legs={zeroFx} total={total} currency="PHP" onSelectLeg={onSelectLeg} />)
    const fx = screen.getByRole('button', { name: /^FX to pesos: ₱0 — show derivation$/ })
    const hit = fx.querySelector('rect')!
    expect([hit.getAttribute('x'), hit.getAttribute('width'), hit.getAttribute('fill')]).toEqual(['0', '354', 'transparent'])
    fireEvent.click(hit)
    expect(onSelectLeg).toHaveBeenCalledWith('fx', expect.objectContaining({ derivationId: 'fx_budget_rate' }))
    expect(container.querySelector('svg')!.getAttribute('role')).toBe('group')
  })
})

describe('CoverageLadder status labels: one per run of months, never over one another', () => {
  /** A ladder of `statuses.length` months from Nov ’26: the corn cells, recycled, each with the status given. */
  const ladderOf = (statuses: CoverageStatus[]): LadderMonth[] => monthRange('2026-11', statuses.length).map((month, i) => ({ ...corn[i % corn.length], month, status: statuses[i] }))
  /**
   * A synthetic 25-month ladder, the demo book's corn with its two-month run a month earlier: below min in Jan, Apr, Sep and
   * Oct ’27, capped in Jul ’27, so the capped month has a single clear month on its right (the harder case).
   */
  const demo25: CoverageStatus[] = Array.from({ length: 25 }, (_, i) => ([2, 5, 10, 11].includes(i) ? 'below_min' : i === 8 ? 'capped' : 'in_band'))
  /** The demo database's Book ladders, 25 months from Nov ’26: corn below min in Jan, Apr, Oct and Nov ’27 and capped in Jul ’27; malt capped Nov ’26 – Jan ’27, then below min Feb – Nov ’27. */
  const bookCorn: CoverageStatus[] = Array.from({ length: 25 }, (_, i) => ([2, 5, 11, 12].includes(i) ? 'below_min' : i === 8 ? 'capped' : 'in_band'))
  const bookMalt: CoverageStatus[] = Array.from({ length: 25 }, (_, i) => (i < 3 ? 'capped' : i < 13 ? 'below_min' : 'in_band'))
  const alternating: CoverageStatus[] = Array.from({ length: 25 }, (_, i) => (i % 2 ? 'capped' : 'below_min'))
  const geometry = (width: number, n: number) => ({ x0: 56, bandW: (width - 68) / n, plotLeft: 56, plotRight: width - 12 })
  /** Labels of the same row closer than the clear space, or outside the plot. */
  const crowded = (runs: ReturnType<typeof statusRuns>, g: ReturnType<typeof geometry>): string[] => {
    const out: string[] = []
    const box = (r: (typeof runs)[number]) => ({ l: r.cx - (r.text.length * MARKER_CHAR_PX) / 2, r: r.cx + (r.text.length * MARKER_CHAR_PX) / 2 })
    runs.forEach((a, i) => {
      const ba = box(a)
      if (ba.l < g.plotLeft - 0.01 || ba.r > g.plotRight + 0.01) out.push(`${a.text} outside`)
      for (const b of runs.slice(i + 1)) if (b.row === a.row && box(b).l < ba.r + LABEL_GAP - 0.01) out.push(`${a.text} × ${b.text}`)
    })
    return out
  }

  it('merges a run of months into one label over a rule, picks one wording per ladder and keeps each label over its run (PURE)', () => {
    // the corn ladder at the 640 px fallback: three isolated months, the long words
    const wide = statusRuns(corn.map((c) => c.status), geometry(640, corn.length))
    expect(wide.map((r) => [r.text, r.first, r.last])).toEqual([
      ['below min', 2, 2],
      ['below min', 5, 5],
      ['capped', 8, 8],
    ])
    // words where they fit: on a 262 or 254 px drawing this ladder's lone capped month, between two others, leaves no room for 'CAP'
    for (const [width, cap] of [
      [354, 'CAP'],
      [346, 'CAP'],
      [262, 'C'],
      [254, 'C'],
    ] as const) {
      const g = geometry(width, 25)
      const runs = statusRuns(demo25, g)
      // Sep and Oct ’27 make one run, one label
      expect(runs.map((r) => [r.first, r.last])).toEqual([
        [2, 2],
        [5, 5],
        [8, 8],
        [10, 11],
      ])
      expect(runs.map((r) => r.text)).toEqual(['LOW', 'LOW', cap, 'LOW'])
      expect(crowded(runs, g)).toEqual([])
      // every label covers the centre of its own run
      for (const r of runs) {
        const centre = g.x0 + ((r.first + r.last + 1) / 2) * g.bandW
        expect(Math.abs(r.cx - centre)).toBeLessThanOrEqual((r.text.length * MARKER_CHAR_PX) / 2)
      }
    }
    // the demo database's Book ladders at the panel's own phone widths (346 and 254 px): corn's capped month, two clear months
    // on each side, keeps 'CAP'; malt reads one label per run
    for (const width of [346, 254]) {
      const g = geometry(width, 25)
      for (const [statuses, texts] of [
        [bookCorn, ['LOW', 'LOW', 'CAP', 'LOW']],
        [bookMalt, ['CAP', 'LOW']],
      ] as const) {
        const runs = statusRuns(statuses, g)
        expect(runs.map((r) => r.text)).toEqual(texts)
        expect(crowded(runs, g)).toEqual([])
        for (const r of runs) expect(Math.abs(r.cx - (g.x0 + ((r.first + r.last + 1) / 2) * g.bandW))).toBeLessThanOrEqual((r.text.length * MARKER_CHAR_PX) / 2)
      }
    }
    // words are never mixed: on a 12-month ladder 280 px wide 'capped' has room but one 'below min' has not, so every label is short
    expect(statusRuns(demo25.slice(0, 12), geometry(280, 12)).map((r) => r.text)).toEqual(['LOW', 'LOW', 'CAP', 'LOW'])
    // a status change every month on a 262 or 254 px drawing: letters, alternating between two rows, none crowded
    for (const width of [262, 254]) {
      const g = geometry(width, 25)
      const tight = statusRuns(alternating, g)
      expect(tight).toHaveLength(25)
      expect(tight.every((r) => r.form === 'letter')).toBe(true)
      expect(tight.map((r) => r.text).slice(0, 4)).toEqual(['L', 'C', 'L', 'C'])
      expect(tight.some((r) => r.row === 1)).toBe(true)
      expect(crowded(tight, g)).toEqual([])
    }
  })

  it.each([
    [354, null],
    [346, null],
    [262, 'Status letters: C capped by the P10 rule.'],
    [254, 'Status letters: C capped by the P10 rule.'],
  ])('draws the 25-month ladder at %i px with its status strip above the plot: no label over another, every month still a button', (width, key) => {
    chartWidth(width)
    const onSelect = vi.fn()
    const months = ladderOf(demo25)
    const { container } = render(<CoverageLadder months={months} unit="tonnes" onSelect={onSelect} />)
    const svg = screen.getByRole('group', { name: /^Coverage ladder, 25 months Nov ’26 to Nov ’28/ })
    expect(labelFaults(svg)).toEqual({ overlaps: [], outside: [] })
    // four runs, four labels, one wording; the months keep their button names
    const strip = [...svg.querySelectorAll('text')].filter((t) => (t as SVGElement).style.fontSize === '9px')
    expect(strip.map(drawnText)).toHaveLength(4)
    expect(new Set(strip.map(drawnText)).size).toBeLessThanOrEqual(2)
    expect(screen.getAllByRole('button')).toHaveLength(25)
    expect(screen.getByRole('button', { name: 'Jul ’27: capped' })).toBeTruthy()
    // the strip sits above the plot, outside every month's click target
    const top = Math.min(...[...svg.querySelectorAll('g[role="button"] > rect')].map((r) => Number(r.getAttribute('y'))))
    for (const t of strip) expect(Number(t.getAttribute('y')) + 3).toBeLessThanOrEqual(top)
    // the run of two months carries one label over a rule spanning both bars; the title names the months
    expect(container.querySelector('title')?.textContent).toMatch(/Policy max capped at P10\/P50/)
    expect([...svg.querySelectorAll('text > title')].map((t) => t.textContent)).toContain('Price-protected cover below the effective minimum: Sep ’27 – Oct ’27')
    // a letter is keyed under the drawing; words need no key
    if (key) expect(screen.getByText(key)).toBeTruthy()
    else expect(screen.queryByText(/^Status letters/)).toBeNull()
  })

  it('keys the status letters under the drawing when only letters fit, and drops the legend for a page that draws one for all its ladders', () => {
    chartWidth(262)
    const { container, unmount } = render(<CoverageLadder months={ladderOf(alternating)} unit="pct" legend={false} />)
    const svg = screen.getByRole('img', { name: /^Coverage ladder, 25 months/ })
    expect(labelFaults(svg)).toEqual({ overlaps: [], outside: [] })
    expect(screen.getByText('Status letters: L below the effective minimum · C capped by the P10 rule.')).toBeTruthy()
    expect(screen.queryByText('Inventory on hand')).toBeNull()
    expect(container.querySelectorAll('figure > div').length).toBe(1)
    unmount()
    // the shared legend: the nine items of a ladder's own legend, once
    render(<CoverageLadderLegend />)
    for (const label of ['Inventory on hand', 'Fixed physical', 'Contracted, price open', 'Derivatives (delta)', 'Open to P50 (dashed)', 'P50 requirement', 'P10–P90 band', 'Policy corridor (effective, capped at P10)', 'Cap binding (P10 rule)']) {
      expect(screen.getAllByText(label)).toHaveLength(1)
    }
  })
})

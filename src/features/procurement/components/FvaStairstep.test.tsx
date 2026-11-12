// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import type { FvaStep } from '@shared/procurement/forecast'
import fixture from '../__fixtures__/smc-demo.json'
import { FvaStairstep } from './FvaStairstep'

// The stair at a phone's width against the desktop layout. On the visual run's Pixel 7 (412 px) the Outlook › Scorecard
// panel draws it about 354 px wide, so seven steps get about 43 px each; a 360 px phone leaves about 302 px and a 320 px
// phone, the narrowest in use, about 262 px. jsdom has no ResizeObserver and measures no text: the chart gets its width from
// a stub observer, and every line of text is boxed from its anchor point at 6.2 px a character (the advance of the 10 px
// mono axis font, 0.6 em, with a little room) and a 12 px glyph box around its baseline — the same no-overlap rule the
// visual run checks on the measured boxes.

const fva = fixture['/views/outlook?asset=corn'].fva as unknown as FvaStep[]
/** The served steps with the committee step scored and the override not. */
const loneOverride = fva.map((s) => (s.step === 'committee' ? { ...s, value: 7.1, deltaVsPrev: -0.3, n: 30 } : s))
/** The served steps with every step scored. */
const allScored = fva.map((s) => (s.step === 'override' ? { ...s, value: 7.2, deltaVsPrev: -0.2, n: 30 } : s.step === 'committee' ? { ...s, value: 7.1, deltaVsPrev: -0.1, n: 30 } : s))
const NAMES = ['Naive', 'Futures', 'Stat', 'ML/TSFM', 'Ensemble', 'Override', 'Committee']
const CHAR_PX = 6.2

const realObserver = globalThis.ResizeObserver
afterEach(() => {
  globalThis.ResizeObserver = realObserver
})

/**
 * useChartWidth measures its container with a ResizeObserver: this one reports `width` as soon as it observes, and the
 * function returned reports a new width to the chart last observed, as a resized container would.
 */
function chartWidth(width: number): (next: number) => void {
  let report: ((next: number) => void) | null = null
  class Reporting {
    private readonly cb: ResizeObserverCallback
    constructor(cb: ResizeObserverCallback) {
      this.cb = cb
    }
    observe(target: Element) {
      report = (next) => this.cb([{ target, contentRect: { width: next } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver)
      report(width)
    }
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = Reporting as unknown as typeof ResizeObserver
  return (next) => act(() => report?.(next))
}

interface TextBox {
  text: string
  x: number
  y: number
  left: number
  right: number
  top: number
  bottom: number
}

/** Every line of text in the stair (a <text>, or each <tspan> of a two-line one), boxed as the header says. */
function textBoxes(svg: Element): TextBox[] {
  return [...svg.querySelectorAll('text')].flatMap((t) => {
    const anchor = t.getAttribute('text-anchor') ?? 'start'
    const spans = [...t.querySelectorAll('tspan')]
    const lines = (spans.length ? spans : [t]).map((e) => ({ text: e.textContent ?? '', x: Number(e.getAttribute('x')), y: Number(e.getAttribute('y')) }))
    return lines.map((l) => {
      const w = l.text.length * CHAR_PX
      const left = anchor === 'middle' ? l.x - w / 2 : anchor === 'end' ? l.x - w : l.x
      return { ...l, left, right: left + w, top: l.y - 9, bottom: l.y + 3 }
    })
  })
}

/** Every pair of boxes that intersect. */
function overlaps(boxes: readonly TextBox[]): string[] {
  const out: string[] = []
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]
      const b = boxes[j]
      if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) out.push(`"${a.text}" × "${b.text}"`)
    }
  }
  return out
}

const stair = () => screen.getByRole('img', { name: /^Forecast value added, h1-3, MAE in USD\/t: / })
const names = (svg: Element) => textBoxes(svg).filter((b) => NAMES.includes(b.text))

describe('FvaStairstep at a phone width', () => {
  it('alternates the step names between two rows and grows the drawing by that row, the plot keeping its height', () => {
    chartWidth(354)
    render(<FvaStairstep steps={fva} unit="USD/t" />)
    const svg = stair()
    expect(svg).toHaveAttribute('width', '354')
    expect(svg).toHaveAttribute('height', String(160 + 14))
    const steps = names(svg)
    expect(steps.map((b) => b.text)).toEqual(NAMES)
    const upper = steps.filter((_, i) => i % 2 === 0)
    const lower = steps.filter((_, i) => i % 2 === 1)
    expect(new Set(upper.map((b) => b.y)).size).toBe(1)
    expect(new Set(lower.map((b) => b.y)).size).toBe(1)
    expect(lower[0].y - upper[0].y).toBe(14)
    // The lower row sits where the single row sits on a wide chart: 8 px above the bottom edge.
    expect(lower[0].y).toBe(160 + 14 - 8)
    // On one row, the names would collide: the fix is needed at this width, not incidental.
    expect(overlaps(steps.map((b) => ({ ...b, top: lower[0].top, bottom: lower[0].bottom })))).not.toEqual([])
  })

  it.each([
    [354, 'a Pixel 7 (412 px)'],
    [302, 'a 360 px phone'],
    [262, 'a 320 px phone'],
  ])('leaves no two labels overlapping at %i px, %s: names, values, deltas, ticks and the not-scored mark', (width) => {
    chartWidth(width)
    render(<FvaStairstep steps={fva} unit="USD/t" />)
    const boxes = textBoxes(stair())
    expect(boxes.length).toBeGreaterThan(NAMES.length)
    expect(overlaps(boxes)).toEqual([])
    // Nothing runs past the drawing (within the estimate's own room: 0.2 px a character is not ink).
    expect(Math.min(...boxes.map((b) => b.left))).toBeGreaterThanOrEqual(0)
    expect(Math.max(...boxes.map((b) => b.right))).toBeLessThanOrEqual(width + 1)
  })

  it('writes one "not scored" across the run of unscored steps, centred between override and committee, and keeps every step in the aria-label', () => {
    chartWidth(354)
    render(<FvaStairstep steps={fva} unit="USD/t" />)
    const svg = stair()
    expect(screen.getAllByText('not scored')).toHaveLength(1)
    const mark = textBoxes(svg).find((b) => b.text === 'not scored')!
    const steps = names(svg)
    const override = steps.find((b) => b.text === 'Override')!
    const committee = steps.find((b) => b.text === 'Committee')!
    expect(mark.x).toBeCloseTo((override.x + committee.x) / 2, 6)
    expect(svg.getAttribute('aria-label')).toMatch(/Ensemble 7\.4 \(−0\.2\) → Override not scored → Committee not scored\.$/)
  })

  it('splits a lone unscored step, too narrow for the mark on one line, over two lines inside its band', () => {
    chartWidth(354)
    // The committee step scored and the override not: the run is one band (about 43 px), narrower than "not scored".
    render(<FvaStairstep steps={loneOverride} unit="USD/t" />)
    const svg = stair()
    expect(screen.queryByText('not scored')).toBeNull()
    const lines = textBoxes(svg).filter((b) => b.text === 'not' || b.text === 'scored')
    expect(lines.map((b) => b.text)).toEqual(['not', 'scored'])
    const override = names(svg).find((b) => b.text === 'Override')!
    const band = names(svg)[1].x - names(svg)[0].x
    for (const l of lines) {
      expect(l.x).toBe(override.x)
      expect(l.right - l.left).toBeLessThanOrEqual(band)
    }
    expect(overlaps(textBoxes(svg))).toEqual([])
    expect(svg.getAttribute('aria-label')).toMatch(/→ Override not scored → Committee 7\.1 \(−0\.3\)\.$/)
  })

  it('moves "Committee" in until it ends at the drawing\'s edge on a 320 px phone, clear of "Ensemble" on its row', () => {
    chartWidth(262)
    render(<FvaStairstep steps={fva} unit="USD/t" />)
    const steps = names(stair())
    const ensemble = steps.find((b) => b.text === 'Ensemble')!
    const committee = steps.find((b) => b.text === 'Committee')!
    const w = committee.right - committee.left
    // The plot runs from 44 to 252 px (margins 44 and 10) in seven bands of 208/7 px: at the last band's centre, about
    // 237 px, the name would end about 3 px past the edge, so it moves in until it ends exactly at the edge.
    const centre = 44 + 6.5 * (208 / 7)
    expect(centre + w / 2).toBeGreaterThan(262)
    expect(committee.x).toBeLessThan(centre)
    expect(committee.right).toBeCloseTo(262, 6)
    // The drawing's edge, not the plot's: ending at 252 px would cross Ensemble, which shares its row.
    expect(committee.y).toBe(ensemble.y)
    expect(ensemble.right).toBeLessThan(committee.left)
    expect(ensemble.right).toBeGreaterThan(252 - w)
  })
})

describe('FvaStairstep at a desktop width', () => {
  it('keeps one row of names, the drawing at its height and one mark per unscored step', () => {
    chartWidth(1040)
    render(<FvaStairstep steps={fva} unit="USD/t" />)
    const svg = stair()
    expect(svg).toHaveAttribute('height', '160')
    expect(new Set(names(svg).map((b) => b.y)).size).toBe(1)
    expect(screen.getAllByText('not scored')).toHaveLength(2)
    expect(overlaps(textBoxes(svg))).toEqual([])
  })
})

describe('FvaStairstep across chart widths', () => {
  // From a 320 px phone's chart (262 px) to a wide desktop panel: every whole width up to 640 px, where the staggered names,
  // the merged and the split "not scored" marks and the last name kept inside the drawing switch on or off (all below
  // 520 px), then every 10 px up to 1200 px, where the layout only scales.
  const widths = [...Array.from({ length: 640 - 262 + 1 }, (_, i) => 262 + i), ...Array.from({ length: 56 }, (_, i) => 650 + 10 * i)]

  it.each<[string, FvaStep[]]>([
    ['as served: override and committee not scored', fva],
    ['the override alone not scored', loneOverride],
    ['every step scored', allScored],
  ])('leaves no two labels overlapping and none past the drawing from 262 to 1200 px, %s', (_, steps) => {
    const resize = chartWidth(262)
    const { container } = render(<FvaStairstep steps={steps} unit="USD/t" />)
    const bad: string[] = []
    for (const width of widths) {
      resize(width)
      const svg = container.querySelector('svg[role="img"]')
      if (svg?.getAttribute('width') !== String(width)) {
        bad.push(`${width} px: the stair is not drawn at this width`)
        continue
      }
      const boxes = textBoxes(svg)
      const clash = overlaps(boxes)
      const left = Math.min(...boxes.map((b) => b.left))
      const right = Math.max(...boxes.map((b) => b.right))
      if (clash.length > 0 || left < 0 || right > width + 1e-6) bad.push(`${width} px: ${[...clash, `left ${left.toFixed(1)}`, `right ${right.toFixed(1)}`].join(', ')}`)
    }
    expect(bad).toEqual([])
  })
})

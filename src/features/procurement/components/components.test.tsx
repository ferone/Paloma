// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { FvaStep } from '@shared/procurement/forecast'
import type { RecommendationView, SkillGrid, WindowCalendarView } from '@shared/procurement-views'
import { AssistantCtx, createRegistry } from '../../assistant/context'
import fixture from '../__fixtures__/smc-demo.json'
import { FvaStairstep } from './FvaStairstep'
import { PersonaChip } from './PersonaChip'
import { RangeBars } from './RangeBars'
import { RecommendationCard } from './RecommendationCard'
import { SkillHeatmap } from './SkillHeatmap'
import { WindowCalendar } from './WindowCalendar'
import { agreementTone, fmtByUnit, pickEvidence } from './units'

const outlook = fixture['/views/outlook?asset=corn']
const strategy = fixture['/views/strategy?asset=corn']
const futuresGrid = outlook.skill.find((g) => g.benchmark === 'futures') as unknown as SkillGrid
const naiveGrid = outlook.skill.find((g) => g.benchmark === 'naive') as unknown as SkillGrid
const calendar = strategy.calendar as unknown as WindowCalendarView
const layer = strategy.recommendations[0] as unknown as RecommendationView
const fva = outlook.fva as unknown as FvaStep[]
const cfar = strategy.cfar!
// 3- to 8-digit hex (#fff, #ffffff, #ffffff80): colours come from CSS variables only
const HEX = /#[0-9a-f]{3,8}\b/i
/** Matches the innermost element whose whole text (its children's included) is `text`: a term whose figures sit in spans of their own. */
const wholeText =
  (text: string) =>
  (_: string, el: Element | null): boolean =>
    el != null && el.textContent === text && [...el.children].every((c) => c.textContent !== text)
/** Matches the innermost element whose whole text matches `re`: a server sentence whose figures sit in spans of their own. */
const textMatching =
  (re: RegExp) =>
  (_: string, el: Element | null): boolean =>
    el != null && re.test(el.textContent ?? '') && [...el.children].every((c) => !re.test(c.textContent ?? ''))
/** The figure spans (a no-break span and nothing else) under an element, in reading order. */
const figuresIn = (el: Element): string[] => [...el.querySelectorAll('span[class="whitespace-nowrap"]')].map((s) => s.textContent ?? '')

describe('units (PURE)', () => {
  it('formats a derivation value in its own unit and ranks evidence with the contradicting chip first', () => {
    expect(fmtByUnit(1_080_000, 't')).toBe('1,080,000 t')
    expect(fmtByUnit(87.6, 'USD/t')).toBe('$87.6 /t')
    expect(fmtByUnit(21_944.4, 'PHP/t')).toBe('₱21,944 /t')
    expect(fmtByUnit(63.65, '₱/$')).toBe('63.65 ₱/$')
    expect(fmtByUnit(2.7, 'Mt')).toBe('2.70 Mt')
    expect(fmtByUnit(900, 't/h')).toBe('900 t/h')
    expect(fmtByUnit(0.4, 'share')).toBe('0.400 share')
    expect(fmtByUnit(null, 'Mt')).toBe('—')
    const { shown, hidden } = pickEvidence(layer.evidence)
    expect(shown).toHaveLength(3)
    expect(shown[0].stance).toBe('contradicts')
    expect(hidden).toHaveLength(2)
    expect(agreementTone(0.8)).toEqual({ tone: 'strong', label: 'strong agreement' })
    expect(agreementTone(0.5).tone).toBe('moderate')
    expect(agreementTone(0.2).tone).toBe('watch')
  })
})

describe('SkillHeatmap', () => {
  it('hatches insignificant cells with an SVG pattern plus a text marker, colours the rest, and shows n only below the origin floor', () => {
    const thin: SkillGrid = { ...futuresGrid, cells: [...futuresGrid.cells, { line: 'malt', target: 'price_usd', h: 1, value: null, ciLow: null, ciHigh: null, dmP: null, n: 7 }] }
    const { container } = render(<SkillHeatmap grid={thin} />)
    const pattern = container.querySelector('pattern')!
    expect(pattern.id).toMatch(/^skill-hatch-/)
    // h1–h4 are significant (DM p ≤ 0.08), h5–h12 are not: eight hatched cells, each with the "ns" marker
    const hatched = container.querySelectorAll(`rect[fill="url(#${pattern.id})"]`)
    expect(hatched).toHaveLength(8)
    expect(screen.getAllByText('ns')).toHaveLength(8)
    expect(screen.queryByText('nt')).toBeNull()
    expect(container.querySelector('[style*="background-image"]')).toBeNull()
    expect(screen.getByText('0.90')).toBeInTheDocument()
    expect(screen.getByTitle(/Corn · USD\/t h1: Relative RMSE 0\.90 \[0\.85, 0\.95\] · DM p 0\.03 · n 96$/)).toBeInTheDocument()
    expect(screen.getByTitle(/h12: Relative RMSE 1\.04.*· not significant$/)).toBeInTheDocument()
    expect(screen.getByText('n 7')).toBeInTheDocument()
    expect(screen.getByTitle(/Malt · USD\/t h1: 7 of 24 origins scored — track record building/)).toBeInTheDocument()
    expect(screen.getByText(/Hatched · ns: not distinguishable from the benchmark/)).toBeInTheDocument()
    expect(container.innerHTML).not.toMatch(HEX)
  })

  it('marks a cell whose Diebold–Mariano test has not run as "nt", distinct from an insignificant one', () => {
    // the CRPS grid against the no-change forecast carries no p-value in any cell
    expect(naiveGrid.cells.every((c) => c.dmP == null)).toBe(true)
    const { container } = render(<SkillHeatmap grid={naiveGrid} />)
    const pattern = container.querySelector('pattern')!
    expect(container.querySelectorAll(`rect[fill="url(#${pattern.id})"]`)).toHaveLength(naiveGrid.cells.length)
    expect(screen.getAllByText('nt')).toHaveLength(naiveGrid.cells.length)
    expect(screen.queryByText('ns')).toBeNull()
    expect(screen.getAllByTitle(/· DM p — · n \d+ · DM test not run$/)).toHaveLength(naiveGrid.cells.length)
    expect(screen.queryByTitle(/not significant/)).toBeNull()
    expect(screen.getByText(/nt: DM test not run yet/)).toBeInTheDocument()
  })
})

describe('FvaStairstep', () => {
  it('draws one bucket as a stair with deltas and names the unscored steps', () => {
    render(<FvaStairstep steps={fva} unit="USD/t" />)
    const svg = screen.getByRole('img', { name: /Forecast value added, h1-3, MAE in USD\/t: Naive 9\.8 → Futures 8\.1 \(−1\.7\) → Stat 7\.9 \(−0\.2\)/ })
    expect(svg.getAttribute('aria-label')).toMatch(/Override not scored → Committee not scored\./)
    expect(screen.getAllByText('not scored')).toHaveLength(2)
    expect(screen.getByText('−1.7')).toBeInTheDocument()
    expect(screen.getByText('Ensemble')).toBeInTheDocument()
  })

  it('shows an empty state for a bucket without scores', () => {
    render(<FvaStairstep steps={fva} unit="USD/t" bucket="h7-12" />)
    expect(screen.getByText(/No forecast value added scored yet for h7-12/)).toBeInTheDocument()
  })
})

describe('WindowCalendar', () => {
  it('shows a gate reason of several months as its first part and "+N more", the rest one click away and the whole in the row title', () => {
    const reason = 'Nov-26: futures wins at h1: theta rRMSE 1.20, DM p 0.01, 101 origins · Dec-26: futures wins at h2: ets rRMSE 1.10, DM p 0.04, 100 origins · Jan-27: futures wins at h3: ets rRMSE 1.05, DM p 0.2, 99 origins'
    const calendar: WindowCalendarView = { months: ['2026-11', '2026-12', '2027-01'], components: [{ key: 'forecast', label: 'Validated model tilt', weight: 1, scores: [null, null, null], gated: true, gateReason: reason }], total: [null, null, null] }
    render(<WindowCalendar calendar={calendar} />)
    const row = screen.getByRole('row', { name: /Validated model tilt/ })
    const head = row.querySelector('th')!
    expect(head.getAttribute('title')).toBe(reason)
    const summary = head.querySelector('details > summary')!
    expect(summary.textContent).toBe('Nov-26: futures wins at h1: theta rRMSE 1.20, DM p 0.01, 101 origins +2 more')
    expect(head.querySelector('details')).not.toHaveAttribute('open')
    expect(head.querySelector('details > span')!.textContent).toBe('Dec-26: futures wins at h2: ets rRMSE 1.10, DM p 0.04, 100 origins · Jan-27: futures wins at h3: ets rRMSE 1.05, DM p 0.2, 99 origins')
  })

  it('greys the gated COT row with its reason, prints the withheld forecast months as dashes and lets a month header be picked', () => {
    const onSelectMonth = vi.fn()
    render(<WindowCalendar calendar={calendar} onSelectMonth={onSelectMonth} />)
    const cot = screen.getByRole('row', { name: /Positioning \(COT\)/ })
    expect(within(cot).getByText('gated')).toBeInTheDocument()
    expect(within(cot).getByText('COT delayed to Mon 16-Nov (CFTC backlog)')).toBeInTheDocument()
    expect(within(cot).getAllByText('—')).toHaveLength(12)
    const forecast = screen.getByRole('row', { name: /Validated model tilt/ })
    expect(within(forecast).queryByText('gated')).toBeNull()
    expect(within(forecast).getByText(/Validated at h1–h4/)).toBeInTheDocument()
    expect(within(forecast).getAllByText('—')).toHaveLength(8)
    expect(within(forecast).getByText('+0.40')).toBeInTheDocument()
    const total = screen.getByRole('row', { name: /Attractiveness/ })
    expect(within(total).getByText('+0.33')).toBeInTheDocument()
    expect(within(total).getByText('−0.18')).toBeInTheDocument()
    // the legend describes the diverging scale (both hues saturate with the score), not a one-way "darker = better"
    expect(screen.getByText(/A positive score fills in the gain hue \(attractive to buy\), a negative one in the loss hue/)).toBeInTheDocument()
    expect(screen.queryByText(/darker = more attractive/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Mar ’27' }))
    expect(onSelectMonth).toHaveBeenCalledWith('2027-03')
  })

  it('renders a sentence naming the job, not a header-only table, when there are no months or no signals', () => {
    const { rerender } = render(<WindowCalendar calendar={{ ...calendar, months: [], total: [] }} />)
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.getByText(/No purchase-window scores for this line yet — the strategy job \(npm run proc:strategy\)/)).toBeInTheDocument()
    rerender(<WindowCalendar calendar={{ ...calendar, components: [] }} />)
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.getByText(/No purchase-window scores for this line yet/)).toBeInTheDocument()
  })
})

describe('RangeBars', () => {
  it('draws the before/after cost distributions with the budget line and the numbers in the label', () => {
    const rows = [
      { label: 'Before', p5: cfar.before.p5Php, p50: cfar.before.p50Php, p95: cfar.before.p95Php, expected: cfar.before.expectedPhp },
      { label: 'After', p5: cfar.after!.p5Php, p50: cfar.after!.p50Php, p95: cfar.after!.p95Php, expected: cfar.after!.expectedPhp },
    ]
    const { container } = render(<RangeBars rows={rows} budget={cfar.budgetPhp} />)
    const svg = screen.getByRole('img', { name: /Cost distribution against a budget of ₱10\.7B: Before P5 ₱8\.4B, P50 ₱10\.9B, P95 ₱14\.4B, expected ₱11\.1B; After P5/ })
    expect(svg).toBeInTheDocument()
    expect(screen.getByText('Budget')).toBeInTheDocument()
    expect(container.querySelectorAll('circle')).toHaveLength(2)
    expect(container.innerHTML).not.toMatch(HEX)
  })

  it('shows an empty state without rows', () => {
    render(<RangeBars rows={[]} budget={null} />)
    expect(screen.getByText('No cost distribution to show.')).toBeInTheDocument()
  })
})

describe('RecommendationCard', () => {
  it('shows the sized action, three dated evidence rows with the contradicting one, the counter-argument, agreement and validation, and reports the allowed action', () => {
    const onAction = vi.fn()
    render(<RecommendationCard recommendation={layer} onAction={onAction} />)
    expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent('Layer in 12.0 kt · CFR basis contract, fix futures')
    const evidence = screen.getByRole('list', { name: 'Evidence' })
    const rows = within(evidence).getAllByRole('listitem')
    expect(rows).toHaveLength(4) // three evidence rows plus the "+2 more" note
    expect(rows[0]).toHaveTextContent(/contradicts.*Mar → May spread:.*\+\$3\.4\/t \(physical carry ≈ \$4\.9\/t\).*06 Nov 2026.*Modeled/)
    expect(rows[1]).toHaveTextContent(/supports.*ZC 4-year inflation-adjusted percentile:.*27th \(buy below the 30th\)/)
    expect(rows[2]).toHaveTextContent(/supports.*Nov → Mar seasonal move/)
    expect(rows[2]).not.toHaveTextContent('Modeled')
    expect(rows[3]).toHaveTextContent('+2 more')
    // only a short stance chip, a Modeled flag and a figure (a date, an amount, a number with its unit) never wrap: the
    // label and the value's words wrap as text on a phone, and no no-break run is longer than a figure may be (18)
    for (const chip of evidence.querySelectorAll('.whitespace-nowrap')) expect(chip.textContent!.length).toBeLessThanOrEqual(18)
    expect(screen.getByText(textMatching(/^AgainstThe curve carries \$3\.4\/t to May/))).toBeInTheDocument()
    expect(screen.getByText('80%')).toBeInTheDocument()
    expect(screen.getByText('strong agreement')).toBeInTheDocument()
    expect(screen.getByText('Validated')).toBeInTheDocument()
    // the card's Modeled chip, one per modeled evidence row shown (carry, value) and the lock / call / collar comparison's
    expect(screen.getAllByText('Modeled')).toHaveLength(4)
    expect(screen.getByText(/Requires Head of Procurement · Physical procurement authority · policy v1/)).toBeInTheDocument()
    // the figures sit in no-break spans, so a term reads as one text across its elements
    expect(screen.getByText(wholeText('11 Nov 2026 → 15 Dec 2026'))).toBeInTheDocument()
    expect(screen.getByText(wholeText('3 tranches every 10 d, complete by 15 Dec 2026'))).toBeInTheDocument()
    // one signed compact format for the saving, its interval and the worst case
    expect(screen.getByText(/^\+₱9\.6M/)).toBeInTheDocument()
    expect(screen.getByText(wholeText('[−₱4.8M, +₱24M]'))).toBeInTheDocument()
    expect(screen.getByText(wholeText('worst case −₱31.2M'))).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Send to committee' }))
    expect(onAction).toHaveBeenCalledWith('submit')
    // outside the assistant provider (print, tests) there is no "ask" link
    expect(screen.queryByRole('button', { name: /Ask the AI analyst/ })).toBeNull()
  })

  it('reads a capped month at its reachable target: the band target of 100 % over a 94 % P10 cap shows as target 94 %', () => {
    render(<RecommendationCard recommendation={{ ...layer, coverage: { current: 0, target: 100, min: 90, max: 94, p10Cap: 94 } }} />)
    expect(screen.getByText(wholeText('0.0% → target 94%'))).toBeInTheDocument()
    expect(screen.getByText(wholeText('corridor 90–94% · P10 cap 94%'))).toBeInTheDocument()
    expect(screen.queryByText(/target 100%/)).toBeNull()
  })

  it('never breaks a figure inside: every figure of the term list is a no-break span, each range one atomic unit, the columns sized by the card (never narrower than 11rem)', () => {
    render(<RecommendationCard recommendation={layer} onAction={vi.fn()} />)
    const card = screen.getByRole('article')
    const terms = card.querySelector(':scope > dl')!
    // (a chip is a no-wrap span too: the figure spans carry that one class only)
    const figures = figuresIn(terms)
    // a sign and its currency, a number and its unit, a date: each one span (on paper '+₱513.2K' once broke after its sign)
    expect(figures).toEqual(['12.0 kt', '8.0 kt', '16.0 kt', '11 Nov 2026', '15 Dec 2026', '10 d', '15 Dec 2026', '₱237.9M', '$3.7M', '63.65', '+₱9.6M', '−₱4.8M', '+₱24M', '−₱31.2M', '71.8%', '85%', '70–91%', '91%'])
    // The columns follow the card, never the viewport: the card is a size container (the assistant panel or a narrow
    // column narrows the card, not the screen) and its term list takes one column below 24rem, two from 24rem and three
    // from 36rem — never one narrower than 11rem, the widest range — where viewport columns once overlapped the next term.
    expect(card.className.split(' ')).toContain('@container')
    expect(terms.className.split(' ')).toEqual(expect.arrayContaining(['grid', 'grid-cols-1', '@sm:grid-cols-2', '@xl:grid-cols-3']))
    expect(terms.className).not.toMatch(/(^|\s)(sm|md|lg|xl):grid-cols-/)
    // the ranges: muted and atomic (an inline block), so a range moves whole to the next line instead of splitting, on
    // screen and on paper; never a no-wrap run that could outgrow its term
    const ranges = [...terms.querySelectorAll('span.inline-block')]
    expect(ranges.map((s) => s.textContent)).toEqual(['(8.0 kt – 16.0 kt)', '($3.7M at 63.65)', '[−₱4.8M, +₱24M]'])
    for (const s of ranges) expect(s.className.split(' ').sort()).toEqual(['inline-block', 'text-muted'])
    // the terms read exactly as before: only the markup changed
    expect([...terms.querySelectorAll('dd')].map((d) => d.textContent)).toEqual([
      '12.0 kt (8.0 kt – 16.0 kt)',
      '11 Nov 2026 → 15 Dec 2026',
      '3 tranches every 10 d, complete by 15 Dec 2026',
      '₱237.9M ($3.7M at 63.65)',
      '+₱9.6M [−₱4.8M, +₱24M]',
      'worst case −₱31.2M',
      '71.8% → target 85%',
      'corridor 70–91% · P10 cap 91%',
      '80%strong agreement',
    ])
    // the heading's tonnes and each evidence row's date hold together too, and so do the figures of each row's value
    // (the server's sentence: '+$3.4/t', '63 %', '16 y'); the labels are left as served
    expect(card.querySelector('h3 .num')!.className.split(' ')).toContain('whitespace-nowrap')
    expect(card.querySelector('h3 .num')!.textContent).toBe('12.0 kt')
    const evidence = within(card).getByRole('list', { name: 'Evidence' })
    expect(figuresIn(evidence)).toEqual(['+$3.4/t', '$4.9/t', '06 Nov 2026', '06 Nov 2026', '+4.1 %', '63 %', '16 y', '06 Nov 2026'])
  })

  it('holds every figure inside the server’s four sentences on one line, each sentence reading exactly as served, its words wrapping as text', () => {
    // the demo database's own sentences (milling wheat's committee card, Jan-27), the ones that broke mid-figure on paper
    const served: RecommendationView = {
      ...layer,
      text: 'Layer in 47,226 t of Jan-27 milling wheat (M+2) at a fixed price (physical) in 2 tranches over 14 days; confidence low; expected saving vs ratable −PHP 196/t (CI −400…+11, n=138); worst case −PHP 986/t.',
      counterArgument: 'ZCZ26 → ZCH27 spread vs physical carry — +5.12 USD/t over 3 months vs physical carry 12.43 USD/t (4.14 a month at USD/PHP 63.040): buy deferred paper',
      evidence: [{ ...layer.evidence[0], label: 'Managed-money net position (SOYMEAL)', value: 'crowded long: net long 18.8 % of open interest, 81st percentile of 3 years (report 2026-11-03, published 2026-11-06)' }],
      clips: [{ rule: 'authority', before: 47_226, after: 47_226, reason: '₱1.15 B notional (47,226 t × 383.34 USD/t, the budget known at the as-of, × 63.65 PHP/USD) needs the CFO: above the Head of Procurement’s ₱320.0 M limit; the M0-2 band names the Desk (buyer)' }],
      allowedActions: [],
      blockedReason: 'Barley malt has no listed future: no reference settle to price a draft (it is priced by supplier contract) — 2026-11-03',
    }
    render(<RecommendationCard recommendation={served} onAction={vi.fn()} />)
    const card = screen.getByRole('article')
    const text = screen.getByText(wholeText(served.text))
    expect(figuresIn(text)).toEqual(['47,226 t', 'Jan-27', '2 tranches', '14 days', '−PHP 196/t', '−400…+11', '−PHP 986/t'])
    const against = screen.getByText(wholeText(`Against${served.counterArgument}`))
    expect(figuresIn(against)).toEqual(['+5.12 USD/t', '3 months', '12.43 USD/t', 'USD/PHP 63.040'])
    const value = screen.getByText(wholeText(served.evidence[0].value))
    expect(figuresIn(value)).toEqual(['18.8 %', '3 years', '2026-11-03', '2026-11-06'])
    const clip = screen.getByText(wholeText(`Clipped by authority: 47.2 kt → 47.2 kt — ${served.clips[0].reason}`))
    expect(figuresIn(clip)).toEqual(['₱1.15 B', '47,226 t', '383.34 USD/t', '63.65 PHP/USD', '₱320.0 M', 'M0-2'])
    // every no-break run is a figure: short, never a phrase (the words between still wrap)
    for (const s of figuresIn(card)) expect(s.length, s).toBeLessThanOrEqual(18)
    // the label and the blocked reason are left as served: one text each, no spans
    expect(screen.getByText('Managed-money net position (SOYMEAL):').children).toHaveLength(0)
    expect(screen.getByText(served.blockedReason!).children).toHaveLength(0)
  })

  it('leaves a sentence without figures, a long unbroken string and an over-long match as plain text', () => {
    const LONG = `proc_strategy_runs_7_${'ZCH27ZCK27ZCN27'.repeat(14)}_end`
    render(<RecommendationCard recommendation={{ ...layer, text: `Layer in ${LONG}`, counterArgument: 'Hold: 1,234,567,890,123.5 USD/t is no figure to hold whole', evidence: [{ ...layer.evidence[0], value: LONG }], clips: [] }} />)
    expect(screen.getByText(`Layer in ${LONG}`).children).toHaveLength(0)
    expect(screen.getByText(LONG).children).toHaveLength(0)
    // a match past 18 characters stays plain text, so a no-break run never outgrows a phone's card
    expect(figuresIn(screen.getByText(wholeText('AgainstHold: 1,234,567,890,123.5 USD/t is no figure to hold whole')))).toEqual([])
  })

  it('holds a clip’s tonnes on one line, its reason (the server’s sentence) wrapping as text around its figures', () => {
    const clipped = strategy.recommendations.find((r) => r.clips.length > 0) as unknown as RecommendationView
    render(<RecommendationCard recommendation={clipped} onAction={vi.fn()} />)
    const clip = screen.getByText(wholeText('Clipped by liquidity: 15.0 kt → 15.0 kt — not judged: no margin facility recorded'))
    expect([...clip.querySelectorAll('span.whitespace-nowrap')].map((s) => s.textContent)).toEqual(['15.0 kt', '15.0 kt'])
  })

  it('printable (the committee report): every evidence row is on the page for paper, the rows past three hidden on screen, "+N more" screen-only, no row cut in two', () => {
    const { container, rerender } = render(<RecommendationCard recommendation={layer} printable />)
    const evidence = screen.getByRole('list', { name: 'Evidence' })
    const items = [...evidence.children] as HTMLElement[]
    // three rows shown, the two past them, then the "+2 more" line: in the order the hover list names them
    const { shown, hidden } = pickEvidence(layer.evidence)
    expect(items).toHaveLength(shown.length + hidden.length + 1)
    const rows = items.slice(0, -1)
    expect(rows.map((li) => li.textContent?.split(':')[0].replace(/^(contradicts|supports|neutral|absent)/, ''))).toEqual([...shown, ...hidden].map((e) => e.label))
    // on screen: the first three as before (flex), the others display none until printed (print:flex); never a no-wrap run
    for (const li of rows.slice(0, 3)) expect(li.className.split(' ')).toEqual(expect.arrayContaining(['flex', 'break-inside-avoid']))
    for (const li of rows.slice(3)) {
      expect(li.className.split(' ')).toEqual(expect.arrayContaining(['hidden', 'print:flex', 'break-inside-avoid']))
      expect(li.className.split(' ')).not.toContain('flex')
    }
    // the "+N more" line stands for them on screen, with its hover list, and is screen-only
    const more = items[items.length - 1]
    expect(more).toHaveTextContent('+2 more')
    expect(more).toHaveClass('no-print')
    expect(more.getAttribute('title')).toBe(hidden.map((e) => `${e.stance} · ${e.label}: ${e.value}`).join('\n'))
    // the counter-argument is never cut in two; the footer keeps with the text above it
    expect(screen.getByText(textMatching(/^AgainstThe curve carries/))).toHaveClass('break-inside-avoid')
    expect(container.querySelector('article > footer')).toHaveClass('break-before-avoid')
    // the card prints the text it is given, exactly: the report says its words before it hands the card over
    rerender(<RecommendationCard recommendation={{ ...layer, evidence: [{ ...layer.evidence[0], value: 'in real terms (CPIAUCSL through Sep-26)', label: 'Strategy backtest (ladder_model vs ratable)' }] }} printable />)
    expect(screen.getByText('Strategy backtest (ladder_model vs ratable):')).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Evidence' })).toHaveTextContent('in real terms (CPIAUCSL through Sep-26)')
  })

  it('without printable (the Strategy page) renders as before: the rows past three are not on the page at all, "+N more" prints, nothing is held on paper', () => {
    const { container } = render(<RecommendationCard recommendation={layer} onAction={vi.fn()} />)
    const items = [...screen.getByRole('list', { name: 'Evidence' }).children] as HTMLElement[]
    expect(items).toHaveLength(4)
    expect(items[3]).toHaveTextContent('+2 more')
    expect(items[3].className).toBe('text-2xs text-muted')
    for (const li of items.slice(0, 3)) expect(li.className).toBe('flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-xs')
    expect(container.querySelector('article > footer')!.className).toBe('mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-3')
    expect(container.innerHTML).not.toMatch(/print:flex|no-print|break-(?:inside|before)-avoid/)
  })

  it('says so instead of rendering an empty list when a recommendation carries no evidence', () => {
    render(<RecommendationCard recommendation={{ ...layer, evidence: [] }} onAction={vi.fn()} />)
    expect(screen.queryByRole('list', { name: 'Evidence' })).toBeNull()
    expect(screen.getByText('No evidence attached to this recommendation.')).toBeInTheDocument()
  })

  it('offers to ask the AI analyst about the window when the assistant is mounted', () => {
    const open = vi.fn()
    render(
      <AssistantCtx.Provider value={{ isOpen: false, open, close: vi.fn(), toggle: vi.fn(), registry: createRegistry() }}>
        <RecommendationCard recommendation={layer} onAction={vi.fn()} />
      </AssistantCtx.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Discuss this card with the assistant' }))
    expect(open).toHaveBeenCalledWith(expect.stringMatching(/whether the layer in window for Mar ’27 corn still holds given the WASDE and COT release dates/))
  })

  it('renders the persona-computed buttons for a submitted item and the blocked reason when there are none', () => {
    const onAction = vi.fn()
    const submitted: RecommendationView = { ...layer, approvalId: 12, state: 'submitted', allowedActions: ['approve', 'reject', 'escalate'] }
    const { rerender } = render(<RecommendationCard recommendation={submitted} onAction={onAction} pending />)
    expect(screen.getByText('submitted')).toBeInTheDocument()
    for (const name of ['Approve', 'Reject', 'Escalate']) expect(screen.getByRole('button', { name })).toBeDisabled()
    rerender(<RecommendationCard recommendation={{ ...submitted, allowedActions: [], blockedReason: 'The approver must differ from the maker (maker-checker)' }} onAction={onAction} />)
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    expect(screen.getByText('The approver must differ from the maker (maker-checker)')).toBeInTheDocument()
  })

  it('is read-only without onAction (the committee report): no action button and no "Discuss" link, even inside the assistant provider with actions allowed', () => {
    const open = vi.fn()
    const actionable: RecommendationView = { ...layer, approvalId: 12, state: 'submitted', allowedActions: ['approve', 'reject', 'escalate'] }
    render(
      <AssistantCtx.Provider value={{ isOpen: false, open, close: vi.fn(), toggle: vi.fn(), registry: createRegistry() }}>
        <RecommendationCard recommendation={actionable} />
      </AssistantCtx.Provider>,
    )
    // the card itself still reads in full: sized action, validation, the authority it needs
    expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent('Layer in 12.0 kt')
    expect(screen.getByText('Validated')).toBeInTheDocument()
    expect(screen.getByText(/Requires Head of Procurement · Physical procurement authority · policy v1/)).toBeInTheDocument()
    expect(screen.getByText('submitted')).toBeInTheDocument()
    // no control of any kind: no Approve / Reject / Escalate, no "Discuss this card with the assistant"
    expect(screen.queryAllByRole('button')).toEqual([])
    expect(screen.queryByText('Discuss this card with the assistant')).toBeNull()
    expect(open).not.toHaveBeenCalled()
  })
})

describe('PersonaChip', () => {
  it('names the persona and says it is a demo persona, not authenticated', () => {
    render(<PersonaChip persona="treasury" />)
    expect(screen.getByText('Treasury')).toBeInTheDocument()
    expect(screen.getByText('Demo persona · not authenticated')).toHaveAttribute('title', expect.stringContaining('X-Persona'))
  })
})

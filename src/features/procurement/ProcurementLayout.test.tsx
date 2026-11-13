// @vitest-environment jsdom
// The layout's two asset decisions: entering the section with a fund asset in focus writes the
// clamp back, so the AI analyst's reading is keyed by the commodity the header shows; and the
// layout summary names the commodity only on the asset-scoped pages, so a switch on a group page
// (overview, book) never marks their shared reading stale.
import '@testing-library/jest-dom/vitest'
import { useSyncExternalStore } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModuleId } from '@shared/modules'
import type { AssetId } from '@shared/universe'
import { SettingsProvider, useSettings } from '../../store/settings-context'
import { AssistantProvider } from '../assistant/AssistantProvider'
import { resolveContext, useAssistant, useAssistantContext } from '../assistant/context'
import { ProcurementLayout } from './ProcurementLayout'
import { FADE_PX, fadeMask, revealScroll, scrollEdges } from './tabs'

const modules = { enabled: ['fund', 'procurement'] as ModuleId[], assets: ['gold', 'corn', 'wheat', 'soymeal', 'sugar', 'barley'] as AssetId[] }
vi.mock('../../store/modules-context', () => ({
  useModules: () => ({ ...modules, isEnabled: (m: ModuleId) => modules.enabled.includes(m), loading: false }),
}))

const get = vi.fn()
vi.mock('../../api/client', () => ({ api: { get: (...a: unknown[]) => get(...a), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }))

/** A page that publishes a page context at once (so the analyst is ready in the first frame) and prints the global asset and the resolved summary. */
function ProbePage() {
  useAssistantContext(() => ({ label: 'Probe page', summary: 'Requirement 12M: 1,080,000 t' }), [])
  const { asset } = useSettings()
  const a = useAssistant()!
  const entries = useSyncExternalStore(a.registry.subscribe, a.registry.getSnapshot, a.registry.getSnapshot)
  return (
    <>
      <output data-testid="asset">{asset}</output>
      <pre data-testid="summary">{resolveContext(entries, { label: '', summary: '' }).summary}</pre>
    </>
  )
}

const routes = [
  {
    path: '/procurement',
    element: <ProcurementLayout />,
    children: [
      { index: true, element: <ProbePage /> },
      { path: 'requirements', element: <ProbePage /> },
      { path: 'outlook', element: <ProbePage /> },
      { path: 'strategy', element: <ProbePage /> },
      { path: 'book/coverage', element: <ProbePage /> },
    ],
  },
]

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  return render(
    <QueryClientProvider client={qc}>
      <SettingsProvider>
        <AssistantProvider>
          <RouterProvider router={router} />
        </AssistantProvider>
      </SettingsProvider>
    </QueryClientProvider>,
  )
}

/** The `asset` parameter of every GET /ai/analyst/read so far, in call order. */
const readAssets = () => get.mock.calls.filter(([path]) => path === '/ai/analyst/read').map(([, config]) => (config as { params: { asset?: string } }).params.asset)

const settle = () => new Promise((r) => setTimeout(r, 30))

describe('ProcurementLayout', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    get.mockReset()
    get.mockImplementation(async (path: string) => {
      if (path === '/ai/assistant/usage') return { data: { monthSpendUsd: 0, capUsd: 10, model: 'm', fallbackModel: 'f', configured: true, state: 'ok' } }
      if (path === '/ai/analyst/read') return { data: { status: 'nothing', message: 'Nothing to read yet' } }
      return { data: {} }
    })
  })
  afterEach(cleanup)

  it('writes the clamp back on entry, so the analyst reads the page for the commodity shown and never for the fund asset', async () => {
    localStorage.setItem('gid.asset', 'gold')
    renderAt('/procurement/requirements')
    expect(await screen.findByTestId('asset')).toHaveTextContent('corn')
    expect(localStorage.getItem('gid.asset')).toBe('corn')
    await waitFor(() => expect(readAssets().length).toBeGreaterThan(0))
    expect(readAssets().every((a) => a === 'corn')).toBe(true)
    expect(get).toHaveBeenCalledWith('/ai/analyst/read', { params: expect.objectContaining({ route: '/procurement/requirements', asset: 'corn' }) })
    expect(screen.getByTestId('summary')).toHaveTextContent('Commodity in focus: Corn (requirement lines: Yellow corn)')
    // a switch on an asset-scoped page re-keys the reading
    fireEvent.click(screen.getByRole('button', { name: 'Wheat' }))
    await waitFor(() => expect(readAssets()).toContain('wheat'))
    expect(screen.getByTestId('summary')).toHaveTextContent('Commodity in focus: Wheat (requirement lines: Milling wheat, Feed wheat)')
  })

  it('keeps a procurement asset in focus as it is', async () => {
    localStorage.setItem('gid.asset', 'wheat')
    renderAt('/procurement/requirements')
    expect(await screen.findByTestId('asset')).toHaveTextContent('wheat')
    expect(localStorage.getItem('gid.asset')).toBe('wheat')
  })

  describe('section tabs on a phone', () => {
    // jsdom has no layout, so the bar is laid out by hand: the five labels at their measured widths (px), the phone gap,
    // a 288 px screen (320 less the gutters). The bar is 370 px wide and scrolls by up to 82 px.
    const WIDTH: Record<string, number> = { Overview: 60, Requirements: 89, 'Price outlook': 85, Strategy: 54, Book: 34 }
    const GAP = 12
    let saved: [object, string, PropertyDescriptor | undefined][] = []
    const define = (proto: object, prop: string, desc: PropertyDescriptor) => {
      saved.push([proto, prop, Object.getOwnPropertyDescriptor(proto, prop)])
      Object.defineProperty(proto, prop, { configurable: true, ...desc })
    }
    function layOut() {
      const scrolled = new WeakMap<Element, number>()
      const links = (nav: Element) => Array.from(nav.querySelectorAll('a'))
      const width = (el: Element) => WIDTH[el.textContent ?? ''] ?? 0
      define(Element.prototype, 'scrollWidth', { get(this: Element) { return this.tagName === 'NAV' ? links(this).reduce((s, a) => s + width(a), 0) + GAP * (links(this).length - 1) : 0 } })
      define(Element.prototype, 'clientWidth', { get(this: Element) { return this.tagName === 'NAV' ? 288 : 0 } })
      // as in a browser, the setter clamps to the bar's range and a change fires a scroll event
      define(Element.prototype, 'scrollLeft', {
        get(this: Element) {
          return scrolled.get(this) ?? 0
        },
        set(this: Element, v: number) {
          const next = Math.min(Math.max(0, this.scrollWidth - this.clientWidth), Math.max(0, v))
          if (next === (scrolled.get(this) ?? 0)) return
          scrolled.set(this, next)
          this.dispatchEvent(new Event('scroll'))
        },
      })
      define(HTMLElement.prototype, 'offsetWidth', { get(this: HTMLElement) { return this.tagName === 'A' ? width(this) : 0 } })
      define(HTMLElement.prototype, 'offsetLeft', {
        get(this: HTMLElement) {
          const nav = this.closest('nav')
          if (this.tagName !== 'A' || !nav) return 0
          const before = links(nav).slice(0, links(nav).indexOf(this as HTMLAnchorElement))
          return before.reduce((s, a) => s + width(a) + GAP, 0)
        },
      })
    }
    afterEach(() => {
      for (const [proto, prop, desc] of saved.reverse()) {
        if (desc) Object.defineProperty(proto, prop, desc)
        else delete (proto as Record<string, unknown>)[prop]
      }
      saved = []
    })
    const bar = () => screen.getByRole('navigation', { name: 'Section' })
    /** The chevrons drawn on the bar's hidden edges ('left', 'right'), in document order. */
    const cues = () => Array.from(bar().parentElement!.parentElement!.querySelectorAll('[data-edge]'), (b) => b.getAttribute('data-edge'))
    const cue = (side: 'left' | 'right') => bar().parentElement!.parentElement!.querySelector(`[data-edge="${side}"]`)!

    it('fades the bar out on the side that hides a tab, and scrolls the active tab into full view', async () => {
      layOut()
      renderAt('/procurement/book/coverage')
      await screen.findByTestId('asset')
      // Book is the last tab: the bar scrolls to its end (82 px) and fades on the left only
      expect(bar().querySelector('[aria-current="page"]')).toHaveTextContent('Book')
      expect(bar().scrollLeft).toBe(82)
      expect(bar().parentElement).toHaveAttribute('data-hidden', 'left')
      // the fade leaves a 12 px strip fully transparent under the chevron
      expect(bar().parentElement!.style.maskImage).toBe('linear-gradient(to right, transparent 12px, black 32px, black)')
      // a chevron on the hidden edge only, out of the tab order and hidden from assistive tech (the links stay the way in)
      expect(cues()).toEqual(['left'])
      expect(cue('left')).toHaveAttribute('aria-hidden', 'true')
      expect(cue('left')).toHaveAttribute('tabindex', '-1')
      // a tap pages the bar back by its width less the two fades: here to its start, where the left edge hides nothing
      fireEvent.click(cue('left'))
      expect(bar().scrollLeft).toBe(0)
      expect(bar().parentElement).toHaveAttribute('data-hidden', 'right')
      expect(cues()).toEqual(['right'])
      cleanup()
      renderAt('/procurement')
      await screen.findByTestId('asset')
      // Overview is the first: nothing to scroll, the bar fades where Strategy and Book are hidden (jsdom's CSS parser
      // drops a gradient with calc(), so the right-hand fade is read from data-hidden)
      expect(bar().scrollLeft).toBe(0)
      expect(bar().parentElement).toHaveAttribute('data-hidden', 'right')
      expect(bar().parentElement).toHaveClass('max-sm:[&>nav]:gap-3')
      expect(cues()).toEqual(['right'])
      // the right chevron pages forward: 288 less the two 32 px fades, clamped to the bar's 82 px of scroll
      fireEvent.click(cue('right'))
      expect(bar().scrollLeft).toBe(82)
      expect(bar().parentElement).toHaveAttribute('data-hidden', 'left')
      expect(cues()).toEqual(['left'])
    })

    it('scrolls the active tab clear of the fade, not only into view, and no further than needed', async () => {
      layOut()
      // Strategy (270–324 px) is in view at 0 but ends inside the right fade (256–288 px): the bar moves by just enough,
      // with a 1 px margin for a rounded offset, so both fades and both chevrons stay
      renderAt('/procurement/strategy')
      await screen.findByTestId('asset')
      expect(bar().querySelector('[aria-current="page"]')).toHaveTextContent('Strategy')
      expect(bar().scrollLeft).toBe(69)
      expect(bar().parentElement).toHaveAttribute('data-hidden', 'left right')
      expect(cues()).toEqual(['left', 'right'])
      cleanup()
      // Price outlook (173–258 px) ends 2 px inside the right fade: the bar moves 3 px, no more
      renderAt('/procurement/outlook')
      await screen.findByTestId('asset')
      expect(bar().scrollLeft).toBe(3)
      expect(bar().parentElement).toHaveAttribute('data-hidden', 'left right')
      cleanup()
      // Requirements (72–161 px) is already clear of the fade: the bar stays at its start
      renderAt('/procurement/requirements')
      await screen.findByTestId('asset')
      expect(bar().scrollLeft).toBe(0)
      expect(bar().parentElement).toHaveAttribute('data-hidden', 'right')
    })

    it('draws the bar as it is where every tab fits: no fade, nothing scrolled', async () => {
      renderAt('/procurement/book/coverage')
      await screen.findByTestId('asset')
      expect(bar().querySelectorAll('a')).toHaveLength(5)
      expect(bar().parentElement).not.toHaveAttribute('data-hidden')
      expect(bar().parentElement).not.toHaveAttribute('style')
      expect(cues()).toEqual([])
    })
  })

  describe('commodity switch on a phone', () => {
    // The switch laid out by hand at its 320 px touch size: five options (px) after the group's 2 px padding, in a group
    // the header caps at 286 px, so 33 px of it scroll inside itself.
    const WIDTH: Record<string, number> = { Corn: 49, Wheat: 57, 'Soybean meal': 97, Sugar: 55, Barley: 57 }
    let saved: [object, string, PropertyDescriptor | undefined][] = []
    const define = (proto: object, prop: string, desc: PropertyDescriptor) => {
      saved.push([proto, prop, Object.getOwnPropertyDescriptor(proto, prop)])
      Object.defineProperty(proto, prop, { configurable: true, ...desc })
    }
    const GROUP = '[aria-label="Commodity in focus"]'
    const options = (el: Element) => Array.from(el.querySelectorAll('button'))
    const width = (el: Element) => WIDTH[el.textContent ?? ''] ?? 0
    function layOut() {
      const scrolled = new WeakMap<Element, number>()
      define(Element.prototype, 'scrollWidth', { get(this: Element) { return this.matches(GROUP) ? options(this).reduce((s, b) => s + width(b), 4) : 0 } })
      define(Element.prototype, 'clientWidth', { get(this: Element) { return this.matches(GROUP) ? 286 : 0 } })
      define(Element.prototype, 'scrollLeft', {
        get(this: Element) {
          return scrolled.get(this) ?? 0
        },
        set(this: Element, v: number) {
          scrolled.set(this, Math.min(Math.max(0, this.scrollWidth - this.clientWidth), Math.max(0, v)))
        },
      })
      define(HTMLElement.prototype, 'offsetWidth', { get(this: HTMLElement) { return this.tagName === 'BUTTON' && this.closest(GROUP) ? width(this) : 0 } })
      define(HTMLElement.prototype, 'offsetLeft', {
        get(this: HTMLElement) {
          const group = this.closest(GROUP)
          if (this.tagName !== 'BUTTON' || !group) return 0
          const all = options(group)
          return all.slice(0, all.indexOf(this as HTMLButtonElement)).reduce((s, b) => s + width(b), 2)
        },
      })
    }
    afterEach(() => {
      for (const [proto, prop, desc] of saved.reverse()) {
        if (desc) Object.defineProperty(proto, prop, desc)
        else delete (proto as Record<string, unknown>)[prop]
      }
      saved = []
    })
    const group = () => screen.getByRole('group', { name: 'Commodity in focus' })

    it('shows the option in focus whole on load and on every switch, and fades the edge that hides an option', async () => {
      layOut()
      // a reload with Barley in focus (the last option, 260–317 px): the group scrolls to its end and fades on the left
      localStorage.setItem('gid.asset', 'barley')
      renderAt('/procurement/requirements')
      await screen.findByTestId('asset')
      expect(group().scrollLeft).toBe(33)
      expect(group().parentElement).toHaveAttribute('data-hidden', 'left')
      expect(group().parentElement!.style.maskImage).toBe('linear-gradient(to right, transparent, black 20px, black)')
      // the requirement lines under the switch sit outside the faded box
      expect(group().parentElement).not.toContainElement(screen.getByText('Barley malt'))
      // a switch to Corn brings the group back to its start, where Barley is the one hidden
      fireEvent.click(screen.getByRole('button', { name: 'Corn' }))
      expect(group().scrollLeft).toBe(0)
      expect(group().parentElement).toHaveAttribute('data-hidden', 'right')
    })

    it('draws the switch as it is where every option fits', async () => {
      renderAt('/procurement/requirements')
      await screen.findByTestId('asset')
      expect(group().parentElement).not.toHaveAttribute('data-hidden')
      expect(group().parentElement).not.toHaveAttribute('style')
    })
  })

  describe('edges of a bar that scrolls (PURE)', () => {
    const bar = (scrollLeft: number) => ({ scrollLeft, scrollWidth: 370, clientWidth: 288 })

    it('names the edges that hide content, with a pixel of slack for a sub-pixel scroll', () => {
      expect(scrollEdges(bar(0))).toEqual({ left: false, right: true })
      expect(scrollEdges(bar(40))).toEqual({ left: true, right: true })
      expect(scrollEdges(bar(81.5))).toEqual({ left: true, right: false })
      expect(scrollEdges(bar(0.6))).toEqual({ left: false, right: true })
      expect(scrollEdges({ scrollLeft: 0, scrollWidth: 288, clientWidth: 288 })).toEqual({ left: false, right: false })
    })

    it('draws the fade on the hidden edges only, with an optional fully transparent strip at the very edge', () => {
      expect(fadeMask({ left: false, right: false })).toBeNull()
      expect(fadeMask({ left: true, right: false })).toBe('linear-gradient(to right, transparent, black 32px, black)')
      expect(fadeMask({ left: false, right: true }, 20)).toBe('linear-gradient(to right, black, black calc(100% - 20px), transparent)')
      expect(fadeMask({ left: true, right: true }, FADE_PX, 12)).toBe('linear-gradient(to right, transparent 12px, black 32px, black calc(100% - 32px), transparent calc(100% - 12px))')
    })

    it('reveals an item clear of the fade on each edge that stays hidden, moving no further than needed', () => {
      // already clear: the bar stays where it is
      expect(revealScroll(bar(0), { start: 72, end: 161 })).toBe(0)
      expect(revealScroll(bar(40), { start: 173, end: 258 })).toBe(40)
      // in view but inside the right fade: just clear of it (end, a 1 px margin and the 32 px fade, less the 288 px bar)
      expect(revealScroll(bar(0), { start: 270, end: 324 })).toBe(69)
      // inside the left fade: just clear of it
      expect(revealScroll(bar(82), { start: 72, end: 161 })).toBe(39)
      // near an end the bar goes to that end, where no fade is drawn
      expect(revealScroll(bar(0), { start: 336, end: 370 })).toBe(82)
      expect(revealScroll(bar(82), { start: 0, end: 60 })).toBe(0)
      // an item wider than the clear band: its start wins
      expect(revealScroll({ scrollLeft: 0, scrollWidth: 600, clientWidth: 100 }, { start: 200, end: 380 })).toBe(167)
      // nothing to scroll
      expect(revealScroll({ scrollLeft: 0, scrollWidth: 288, clientWidth: 288 }, { start: 250, end: 288 })).toBe(0)
    })
  })

  it('does not name the commodity on the group pages, so a switch there leaves their shared reading alone', async () => {
    localStorage.setItem('gid.asset', 'corn')
    renderAt('/procurement')
    await waitFor(() => expect(readAssets().length).toBeGreaterThan(0))
    expect(readAssets()).toEqual([undefined])
    const summary = screen.getByTestId('summary')
    expect(summary).not.toHaveTextContent('Commodity in focus')
    expect(summary).toHaveTextContent('MODELED. Module: Commodity Procurement')
    expect(summary).toHaveTextContent('DEMO PERSONA: Desk (buyer)')
    fireEvent.click(screen.getByRole('button', { name: 'Wheat' }))
    expect(screen.getByTestId('asset')).toHaveTextContent('wheat')
    await settle()
    expect(summary).not.toHaveTextContent('Commodity in focus')
    expect(readAssets()).toEqual([undefined])
    cleanup()
    renderAt('/procurement/book/coverage')
    expect(await screen.findByTestId('summary')).not.toHaveTextContent('Commodity in focus')
  })
})

import type { TabItem } from '../../ui'

// The sub-tabs of the procurement pages, declared once: routes.tsx derives the nested routes
// from these lists (the first tab is the index route) and a page builds its RouteTabs from the
// same list, so a tab URL and its tab prop can never disagree. Tabs are nested routes, not a
// `:tab` param: a page receives a typed `tab` prop, and an unknown segment falls through to the
// app's 404 instead of rendering an empty page.

export interface TabSpec<T extends string> {
  tab: T
  /** URL segment under the page; '' for the index tab. */
  path: string
  label: string
}

export type RequirementsTab = 'plan' | 'drivers'
export type OutlookTab = 'outlook' | 'scorecard'
export type StrategyTab = 'windows' | 'plan' | 'landed-cost' | 'evidence'
export type BookTab = 'positions' | 'coverage' | 'approvals' | 'governance'

export const REQUIREMENTS_TABS: readonly TabSpec<RequirementsTab>[] = [
  { tab: 'plan', path: '', label: 'Plan' },
  { tab: 'drivers', path: 'drivers', label: 'Drivers' },
]

export const OUTLOOK_TABS: readonly TabSpec<OutlookTab>[] = [
  { tab: 'outlook', path: '', label: 'Outlook' },
  { tab: 'scorecard', path: 'scorecard', label: 'Scorecard' },
]

export const STRATEGY_TABS: readonly TabSpec<StrategyTab>[] = [
  { tab: 'windows', path: '', label: 'Windows & actions' },
  { tab: 'plan', path: 'plan', label: 'Monthly plan' },
  { tab: 'landed-cost', path: 'landed-cost', label: 'Landed cost' },
  { tab: 'evidence', path: 'evidence', label: 'Evidence' },
]

export const BOOK_TABS: readonly TabSpec<BookTab>[] = [
  { tab: 'positions', path: '', label: 'Positions' },
  { tab: 'coverage', path: 'coverage', label: 'Coverage & MTM' },
  { tab: 'approvals', path: 'approvals', label: 'Approvals' },
  { tab: 'governance', path: 'governance', label: 'Audit & policy' },
]

/** RouteTabs items of a page's tabs under its base path ('/procurement/book'). */
export function tabItems<T extends string>(base: string, tabs: readonly TabSpec<T>[]): TabItem[] {
  return tabs.map((t) => ({ to: t.path ? `${base}/${t.path}` : base, label: t.label, end: t.path === '' }))
}

// ── The edges of a bar that scrolls sideways (the tab bars and the commodity switch on a phone) ──────────────
// PURE: each reads three numbers of the scroller and returns what to draw or where to scroll; the components own the DOM.

/** Width of the fade at an edge that hides content, and the margin a revealed item keeps from it (px). */
export const FADE_PX = 32

/** Which edges of a scroller hide content. */
export interface ScrollEdges {
  left: boolean
  right: boolean
}

export const NO_EDGES: ScrollEdges = { left: false, right: false }

/** The scroll state of a horizontal scroller (an element's own scrollLeft, scrollWidth and clientWidth). */
export interface ScrollView {
  scrollLeft: number
  scrollWidth: number
  clientWidth: number
}

/** The edges that hide content: the left once the bar is scrolled, the right until it reaches its end (1 px of slack for sub-pixel scrolls). */
export function scrollEdges(v: ScrollView): ScrollEdges {
  const max = v.scrollWidth - v.clientWidth
  return { left: v.scrollLeft > 1, right: v.scrollLeft < max - 1 }
}

export const sameEdges = (a: ScrollEdges, b: ScrollEdges) => a.left === b.left && a.right === b.right

/**
 * The fade of a bar: transparent at each edge that hides content, so a clipped label reads as a bar that scrolls; `clear`
 * px at the very edge stay fully transparent, so a chevron drawn there never sits on a half-faded letter. Null when
 * nothing is hidden.
 */
export function fadeMask(edges: ScrollEdges, fade = FADE_PX, clear = 0): string | null {
  if (!edges.left && !edges.right) return null
  const start = edges.left ? `${clear ? `transparent ${clear}px` : 'transparent'}, black ${fade}px` : 'black'
  const end = edges.right ? `black calc(100% - ${fade}px), ${clear ? `transparent calc(100% - ${clear}px)` : 'transparent'}` : 'black'
  return `linear-gradient(to right, ${start}, ${end})`
}

/**
 * The scrollLeft that shows an item ([start, end], its offsets inside the scroller) whole and clear of the fade at each
 * edge that stays hidden, moving the bar no further than needed: an item already clear keeps the bar where it is. At either
 * end of the bar there is no fade, so an item near an end is revealed by scrolling to that end. Where the item is wider
 * than the clear band its start wins. Offsets come in whole pixels (offsetLeft and offsetWidth round), so the item is
 * taken 1 px wider on each side: a rounded-down edge never lands inside the fade.
 */
export function revealScroll(v: ScrollView, item: { start: number; end: number }, fade = FADE_PX): number {
  const max = Math.max(0, v.scrollWidth - v.clientWidth)
  const clamp = (x: number) => Math.min(max, Math.max(0, Math.round(x)))
  const start = item.start - 1
  const end = item.end + 1
  let left = clamp(v.scrollLeft)
  if (end > left + v.clientWidth - (left < max ? fade : 0)) left = clamp(end - v.clientWidth + fade)
  if (start < left + (left > 0 ? fade : 0)) left = clamp(start - fade)
  return left
}

// The pages keyed by the commodity in focus. The overview, the book and the report are group
// pages: they span every commodity and share one AI reading, so nothing that depends on the
// asset in focus may enter their summaries. Mirrors ASSET_ROUTE in src/features/assistant/AiAnalyst.tsx.
const ASSET_SCOPED_ROUTE = /^\/procurement\/(requirements|outlook|strategy)(\/|$)/

/** True for a pathname whose page is read per commodity (/procurement/requirements|outlook|strategy and their tabs). PURE. */
export function isAssetScopedRoute(pathname: string): boolean {
  return ASSET_SCOPED_ROUTE.test(pathname)
}

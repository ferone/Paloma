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
export type StrategyTab = 'windows' | 'landed-cost' | 'evidence'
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

// The pages keyed by the commodity in focus. The overview, the book and the report are group
// pages: they span every commodity and share one AI reading, so nothing that depends on the
// asset in focus may enter their summaries. Mirrors ASSET_ROUTE in src/features/assistant/AiAnalyst.tsx.
const ASSET_SCOPED_ROUTE = /^\/procurement\/(requirements|outlook|strategy)(\/|$)/

/** True for a pathname whose page is read per commodity (/procurement/requirements|outlook|strategy and their tabs). PURE. */
export function isAssetScopedRoute(pathname: string): boolean {
  return ASSET_SCOPED_ROUTE.test(pathname)
}

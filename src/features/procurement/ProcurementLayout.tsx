import clsx from 'clsx'
import { Suspense, lazy, useLayoutEffect, useRef, useState } from 'react'
import { RiArrowLeftSLine, RiArrowRightSLine } from 'react-icons/ri'
import { Outlet, useLocation } from 'react-router-dom'
import { PERSONA_LABEL, PROC_ASSETS, PROC_COMMODITIES, commoditiesForAsset, isProcAsset, type Persona } from '@shared/procurement'
import { UNIVERSE, type AssetId } from '@shared/universe'
import { useSettings } from '../../store/settings-context'
import { PageHeader, RouteTabs, type TabItem } from '../../ui'
import { AiAnalyst } from '../assistant/AiAnalyst'
import { useAssistantContext } from '../assistant/context'
import { CommoditySwitch } from './components/CommoditySwitch'
import { DerivationDrawer } from './components/DerivationDrawer'
import { DerivationProvider } from './components/derivation-context'
import { usePersona, useProcurementAsset } from './hooks'
import { FADE_PX, NO_EDGES, fadeMask, isAssetScopedRoute, revealScroll, sameEdges, scrollEdges, type ScrollEdges } from './tabs'

// "Terms on this page" loads with the first procurement page, not with the app: the layout sits in
// the entry chunk and the glossary it reads is long text.
const PageGlossary = lazy(() => import('./components/PageGlossary').then((m) => ({ default: m.PageGlossary })))

// The frame of the five in-layout procurement pages: one header with the commodity switch, the
// section tabs, the page, its "Terms on this page", the AI analyst and the one derivation drawer. Two decisions:
//  - Entering the section with a fund asset in focus (gold is the app default) writes the clamp
//    back to the global setting, because the AI analyst keys, scopes and caches its reading by
//    the settings asset: without the write-back a reading for gold would sit under a header
//    showing corn, and the TopBar's asset picker would disagree with the switch. A layout effect,
//    so the correction lands before the first paint and in the same sync render as the pages'
//    context registrations: no reading is ever requested for the fund asset.
//  - The layout-layer assistant context names the commodity only on the asset-scoped pages
//    (requirements, outlook, strategy). The overview and the book share one reading across
//    commodities, so naming the asset there would mark that reading stale on every switch.
// Both summaries are pure text (no wall-clock) so the reading digest stays stable; each page
// adds its own page-layer context. The drawer takes the persona as a prop so a switch in the
// TopBar re-renders its override form.

const TABS = [
  { to: '/procurement', label: 'Overview', end: true },
  { to: '/procurement/requirements', label: 'Requirements' },
  { to: '/procurement/outlook', label: 'Price outlook' },
  { to: '/procurement/strategy', label: 'Strategy' },
  { to: '/procurement/book', label: 'Book' },
]

/** The strip at a hidden edge that the fade leaves fully transparent, under the chevron's glyph (px). */
const CUE_PX = 12

/** A chevron on an edge of a tab bar that hides a tab: the cue that the bar scrolls, whether or not a label crosses that edge. */
function EdgeCue({ side, onPage }: { side: 'left' | 'right'; onPage: () => void }) {
  const Icon = side === 'left' ? RiArrowLeftSLine : RiArrowRightSLine
  // Hidden from assistive tech and out of the tab order: keyboard focus moves through the links, and a focused link
  // scrolls itself into view. A tap or click pages the bar.
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-hidden
      data-edge={side}
      onClick={onPage}
      className={clsx('absolute inset-y-0 flex w-8 items-start text-muted hover:text-foreground pointer-coarse:pt-2', side === 'left' ? 'left-0 justify-start' : 'right-0 justify-end')}
    >
      <Icon className="h-5 w-4" />
    </button>
  )
}

/**
 * Route tabs that show when they scroll. RouteTabs scrolls sideways where its labels do not fit (a phone), so on each
 * edge that hides a tab the bar fades out and shows a chevron that pages it, and the active tab is scrolled into full
 * view, clear of the fade, on every route change. `tight` narrows the gap between labels on a phone, so the section's
 * five tabs fit a 412 px screen. On a screen wide enough for the bar nothing changes.
 */
export function ScrollTabs({ items, tight = false }: { items: TabItem[]; tight?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const { pathname } = useLocation()
  const [hidden, setHidden] = useState<ScrollEdges>(NO_EDGES)
  useLayoutEffect(() => {
    const nav = ref.current?.querySelector('nav')
    if (!nav) return
    const measure = () => {
      const next = scrollEdges(nav)
      setHidden((prev) => (sameEdges(prev, next) ? prev : next))
    }
    // The active tab in full view, clear of the fade (the nav is its links' offset parent: index.css positions every
    // overflow-x-auto box). Run on each route change and again whenever a label or the bar resizes, because the web font
    // lands after the first layout and widens every label.
    const reveal = () => {
      const active = nav.querySelector<HTMLElement>('[aria-current="page"]')
      if (active) {
        const left = revealScroll(nav, { start: active.offsetLeft, end: active.offsetLeft + active.offsetWidth })
        if (Math.abs(left - nav.scrollLeft) >= 1) nav.scrollLeft = left
      }
      measure()
    }
    reveal()
    nav.addEventListener('scroll', measure, { passive: true })
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reveal)
    if (ro) for (const el of [nav, ...nav.querySelectorAll('a')]) ro.observe(el)
    return () => {
      nav.removeEventListener('scroll', measure)
      ro?.disconnect()
    }
  }, [pathname])
  // A page is the bar's width less the two fades, so the tab that was cut at the edge lands clear of the fade.
  const page = (dir: -1 | 1) => {
    const nav = ref.current?.querySelector('nav')
    if (!nav) return
    const left = nav.scrollLeft + dir * Math.max(FADE_PX, nav.clientWidth - 2 * FADE_PX)
    const still = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (typeof nav.scrollTo === 'function') nav.scrollTo({ left, behavior: still ? 'auto' : 'smooth' })
    else nav.scrollLeft = left
  }
  const mask = fadeMask(hidden, FADE_PX, CUE_PX)
  // data-hidden names the edges that hide a tab ('left', 'right', 'left right'): the fade's state, readable without layout.
  const edges = [hidden.left && 'left', hidden.right && 'right'].filter(Boolean).join(' ')
  // The nav's own margins move to the outer box, so that box is exactly the bar the chevrons sit on; the mask is on the
  // inner box only, so it never fades the chevrons.
  return (
    <div className="relative -mt-2 mb-6">
      <div ref={ref} data-hidden={edges || undefined} className={clsx('[&>nav]:m-0', tight && 'max-sm:[&>nav]:gap-3')} style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}>
        <RouteTabs items={items} />
      </div>
      {hidden.left && <EdgeCue side="left" onPage={() => page(-1)} />}
      {hidden.right && <EdgeCue side="right" onPage={() => page(1)} />}
    </div>
  )
}

function layoutSummary(asset: AssetId, persona: Persona, assetScoped: boolean): string {
  const lines = commoditiesForAsset(asset).map((l) => PROC_COMMODITIES[l].label).join(', ')
  return [
    'MODELED. Module: Commodity Procurement — grains and softs bought for a food and beverage group.',
    assetScoped ? `Commodity in focus: ${UNIVERSE[asset].label} (requirement lines: ${lines}).` : '',
    'Client volumes are modeled from public sources unless a figure is marked Client figure; every modeled figure carries a derivation (formula, inputs, sources, tier A/B/C).',
    `DEMO PERSONA: ${PERSONA_LABEL[persona]} — client-asserted X-Persona header, not authenticated.`,
  ]
    .filter(Boolean)
    .join('\n')
}

export function ProcurementLayout() {
  const asset = useProcurementAsset()
  const persona = usePersona()
  const { asset: focused, setAsset } = useSettings()
  const assetScoped = isAssetScopedRoute(useLocation().pathname)

  useLayoutEffect(() => {
    if (!isProcAsset(focused)) setAsset(PROC_ASSETS[0])
  }, [focused, setAsset])

  useAssistantContext(() => ({ label: 'Commodity Procurement', summary: layoutSummary(asset, persona, assetScoped) }), [asset, persona, assetScoped], 'layout')

  return (
    <DerivationProvider>
      <PageHeader
        eyebrow="Procurement"
        title="Commodity Procurement"
        description="Requirements, coverage, landed cost, price outlook and governance for the grains and softs the group buys. Modeled figures carry their derivation; the persona in the top bar is a demo role."
        actions={<CommoditySwitch />}
      />
      <ScrollTabs items={TABS} tight />
      <Outlet />
      <Suspense fallback={null}>
        <PageGlossary />
      </Suspense>
      <AiAnalyst density="dense" className="mt-4" />
      <DerivationDrawer persona={persona} />
    </DerivationProvider>
  )
}

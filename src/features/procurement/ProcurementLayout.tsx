import { Suspense, lazy, useLayoutEffect } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { PERSONA_LABEL, PROC_ASSETS, PROC_COMMODITIES, commoditiesForAsset, isProcAsset, type Persona } from '@shared/procurement'
import { UNIVERSE, type AssetId } from '@shared/universe'
import { useSettings } from '../../store/settings-context'
import { PageHeader, RouteTabs } from '../../ui'
import { AiAnalyst } from '../assistant/AiAnalyst'
import { useAssistantContext } from '../assistant/context'
import { CommoditySwitch } from './components/CommoditySwitch'
import { DerivationDrawer } from './components/DerivationDrawer'
import { DerivationProvider } from './components/derivation-context'
import { usePersona, useProcurementAsset } from './hooks'
import { isAssetScopedRoute } from './tabs'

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
      <RouteTabs items={TABS} />
      <Outlet />
      <Suspense fallback={null}>
        <PageGlossary />
      </Suspense>
      <AiAnalyst density="dense" className="mt-4" />
      <DerivationDrawer persona={persona} />
    </DerivationProvider>
  )
}

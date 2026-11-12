import { lazy, type ReactNode } from 'react'
import type { RouteObject } from 'react-router-dom'
import { page } from '../../app/page'
import { ModuleGate } from '../../app/ModuleGate'
import { ProcurementLayout } from './ProcurementLayout'
import { BOOK_TABS, OUTLOOK_TABS, REQUIREMENTS_TABS, STRATEGY_TABS, type TabSpec } from './tabs'

// Routes of the Commodity Procurement section. Five pages sit under the layout (header, commodity
// switch, section tabs, derivation drawer, AI analyst); the committee report is a sibling route
// OUTSIDE the layout so it prints clean, still behind the module gate. Page tabs are nested routes
// derived from tabs.ts, each rendering the page with a typed `tab` prop.

const OverviewPage = lazy(() => import('./pages/OverviewPage'))
const RequirementsPage = lazy(() => import('./pages/RequirementsPage'))
const OutlookPage = lazy(() => import('./pages/OutlookPage'))
const StrategyPage = lazy(() => import('./pages/StrategyPage'))
const BookPage = lazy(() => import('./pages/BookPage'))
const ReportPage = lazy(() => import('./pages/CommitteeReportPage'))

function tabRoutes<T extends string>(tabs: readonly TabSpec<T>[], render: (tab: T) => ReactNode): RouteObject[] {
  return tabs.map((t) => (t.path ? { path: t.path, element: page(render(t.tab)) } : { index: true, element: page(render(t.tab)) }))
}

export const routes: RouteObject[] = [
  {
    path: 'procurement',
    element: (
      <ModuleGate module="procurement">
        <ProcurementLayout />
      </ModuleGate>
    ),
    children: [
      { index: true, element: page(<OverviewPage />) },
      { path: 'requirements', children: tabRoutes(REQUIREMENTS_TABS, (tab) => <RequirementsPage tab={tab} />) },
      { path: 'outlook', children: tabRoutes(OUTLOOK_TABS, (tab) => <OutlookPage tab={tab} />) },
      { path: 'strategy', children: tabRoutes(STRATEGY_TABS, (tab) => <StrategyPage tab={tab} />) },
      { path: 'book', children: tabRoutes(BOOK_TABS, (tab) => <BookPage tab={tab} />) },
    ],
  },
  {
    path: 'procurement/report',
    element: <ModuleGate module="procurement">{page(<ReportPage />)}</ModuleGate>,
  },
]

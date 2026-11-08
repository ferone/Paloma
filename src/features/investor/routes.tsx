import { lazy } from 'react'
import type { RouteObject } from 'react-router-dom'
import { page } from '../../app/page'
import { ModuleGate } from '../../app/ModuleGate'

const InvestorReportPage = lazy(() => import('./InvestorReportPage'))

export const routes: RouteObject[] = [
  {
    path: 'investor',
    element: (
      <ModuleGate module="fund">
        {page(<InvestorReportPage />)}
      </ModuleGate>
    ),
  },
]

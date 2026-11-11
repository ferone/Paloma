import type { IconType } from 'react-icons'
import {
  RiDashboardHorizontalLine,
  RiBriefcase4Line,
  RiLineChartLine,
  RiFunctionLine,
  RiGlobalLine,
  RiBrainLine,
  RiDatabase2Line,
  RiFileChartLine,
  RiSettings3Line,
  RiCompass3Line,
  RiStackLine,
  RiBarChartBoxLine,
  RiRouteLine,
  RiBookOpenLine,
  RiPrinterLine,
} from 'react-icons/ri'
import type { ModuleId } from '@shared/modules'

export interface NavItem {
  to: string
  label: string
  icon: IconType
  /** Match only the exact path (for "/"). */
  end?: boolean
  /** Product module that owns the entry; hidden when that module is off. Shared entries have none. */
  module?: ModuleId
}

export interface NavGroup {
  label: string
  items: NavItem[]
}

// Information architecture. Fund = what we own; Procurement = what we buy (module);
// Research = where to act next; System = plumbing. Order is deliberate:
// most-used first within each group. The shared landing page '/' keeps its 'Overview'
// entry beside the Procurement group's own 'Overview' (/procurement) when that module is
// on — a documented UI edge, not a duplicate to dedupe.
export const NAV: NavGroup[] = [
  {
    label: 'Fund',
    items: [
      { to: '/', label: 'Overview', icon: RiDashboardHorizontalLine, end: true },
      { to: '/portfolio', label: 'Portfolio', icon: RiBriefcase4Line, module: 'fund' },
      { to: '/investor', label: 'Investor report', icon: RiFileChartLine, module: 'fund' },
    ],
  },
  {
    label: 'Procurement',
    items: [
      { to: '/procurement', label: 'Overview', icon: RiCompass3Line, end: true, module: 'procurement' },
      { to: '/procurement/requirements', label: 'Requirements', icon: RiStackLine, module: 'procurement' },
      { to: '/procurement/outlook', label: 'Price outlook', icon: RiBarChartBoxLine, module: 'procurement' },
      { to: '/procurement/strategy', label: 'Strategy', icon: RiRouteLine, module: 'procurement' },
      { to: '/procurement/book', label: 'Book', icon: RiBookOpenLine, module: 'procurement' },
      { to: '/procurement/report', label: 'Committee report', icon: RiPrinterLine, module: 'procurement' },
    ],
  },
  {
    label: 'Research',
    items: [
      { to: '/markets', label: 'Markets', icon: RiLineChartLine },
      { to: '/quant', label: 'Quant Lab', icon: RiFunctionLine },
      { to: '/macro', label: 'Macro & AI', icon: RiGlobalLine },
      { to: '/intelligence', label: 'Intelligence', icon: RiBrainLine },
    ],
  },
  {
    label: 'System',
    items: [
      { to: '/data', label: 'Data Center', icon: RiDatabase2Line },
      { to: '/settings', label: 'Settings', icon: RiSettings3Line },
    ],
  },
]

/** The sidebar for a set of enabled modules: module-owned entries drop out, and so do groups left empty. */
export function navFor(enabled: readonly ModuleId[], nav: NavGroup[] = NAV): NavGroup[] {
  return nav.map((g) => ({ ...g, items: g.items.filter((i) => !i.module || enabled.includes(i.module)) })).filter((g) => g.items.length > 0)
}

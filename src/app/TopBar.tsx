import type { ReactNode } from 'react'
import clsx from 'clsx'
import { useLocation } from 'react-router-dom'
import { RiMoonLine, RiSunLine, RiRefreshLine } from 'react-icons/ri'
import { useModules } from '../store/modules-context'
import { useSettings } from '../store/settings-context'
import { useTheme } from './theme'
import { AssetPicker } from './AssetPicker'
import { PersonaPicker } from './PersonaPicker'
import { TickerStrip } from './TickerStrip'
import { AssistantToggle } from '../features/assistant/AssistantProvider'

// From sm up the bar is one row for as long as the main column holds it, whatever width the docked
// assistant (Ctrl+J, 400 px from lg) leaves. The ticker gives way first: it takes only the room the
// controls leave (flex basis 0, so the controls never shrink while it has any), shows each quote whole
// or not at all (a quote that does not fit wraps onto the clipped second line of the strip's <dl>), and
// folds away whole, its gap included, below 16rem, where it could not show one quote beside its "+N"
// and settings buttons. The persona select, its chip and the controls never shrink or clip: when even
// they do not fit (the assistant docked beside a main column under about 700 px, persona shown), the
// bar grows instead, the asset picker and the three buttons moving under the persona as one unit, and
// below that the chip going under its select. Phones (below sm) keep their stacked layout: the
// controls wrap one by one and the ticker scrolls on its own last row.
export function TopBar({ menuButton }: { menuButton: ReactNode }) {
  const { theme, overridden, toggleTheme } = useTheme()
  const { autoRefresh, toggleAutoRefresh } = useSettings()
  const { pathname } = useLocation()
  // The demo persona only means something to the procurement API: the picker shows under
  // /procurement with the module on, nowhere else.
  const showPersona = useModules().isEnabled('procurement') && (pathname === '/procurement' || pathname.startsWith('/procurement/'))

  return (
    <header className="no-print sticky top-0 z-20 flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border bg-background/85 px-4 pt-2 pb-1.5 backdrop-blur sm:min-h-14 sm:flex-nowrap sm:py-1.5 md:px-8">
      {menuButton}

      {/* Phones: the ticker gets its own full-width row under the controls. From sm it takes the leftover room only, and the gap to the controls rides on the strip (-mr-4 here, mr-4 on it), so a folded strip costs the controls nothing. */}
      <div className="@container/ticker order-last flex min-w-0 basis-full sm:order-none sm:@max-[16rem]/ticker:[&>*]:hidden sm:-mr-4 sm:flex-1 sm:basis-0 sm:[&>*]:mr-4 sm:[&_dl]:h-4 sm:[&_dl]:flex-wrap sm:[&_dl]:overflow-hidden">
        <TickerStrip />
      </div>

      <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5 sm:ml-0">
        {/* From sm the persona's chip may go under its select (right-aligned) when the column cannot hold both on one line. */}
        {showPersona && (
          <div className="sm:[&>div]:flex-wrap sm:[&>div]:justify-end">
            <PersonaPicker />
          </div>
        )}
        {/* One unit from sm, so it moves under the persona as a whole; on phones (display: contents) its buttons wrap one by one, as they always have. */}
        <div className="contents sm:flex sm:items-center sm:gap-1.5">
          <AssetPicker />
          <button
            type="button"
            onClick={toggleAutoRefresh}
            aria-pressed={autoRefresh}
            title={autoRefresh ? 'Live refresh on' : 'Live refresh paused'}
            className={clsx(
              'rounded-md p-1.5 transition-colors hover:bg-surface-2 pointer-coarse:p-2.5',
              autoRefresh ? 'text-brand' : 'text-faint',
            )}
          >
            <RiRefreshLine size={16} className={autoRefresh ? 'motion-safe:animate-[spin_6s_linear_infinite]' : ''} />
            <span className="sr-only">Toggle live refresh</span>
          </button>
          <AssistantToggle />
          {/* A page that holds the theme (the committee report shows light for print) leaves nothing for the switch to show: it stands down until the page is left. */}
          <button
            type="button"
            onClick={toggleTheme}
            disabled={overridden}
            title={overridden ? 'The committee report is shown in the light theme for print; the theme switch returns when you leave it' : undefined}
            className="rounded-md p-1.5 text-muted transition-colors hover:bg-surface-2 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted pointer-coarse:p-2.5"
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {theme === 'dark' ? <RiSunLine size={16} /> : <RiMoonLine size={16} />}
          </button>
        </div>
      </div>
    </header>
  )
}

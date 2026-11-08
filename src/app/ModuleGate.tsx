import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { MODULES, type ModuleId } from '@shared/modules'
import { useModules } from '../store/modules-context'
import { EmptyState } from '../ui'

/**
 * Wraps a module-owned section. Routes stay registered (deep links keep working);
 * when the module is off the section renders an honest "switched off" state
 * instead of its pages, and nothing behind it fetches.
 */
export function ModuleGate({ module, children }: { module: ModuleId; children: ReactNode }) {
  const { isEnabled } = useModules()
  return isEnabled(module) ? <>{children}</> : <ModuleDisabledState module={module} />
}

export function ModuleDisabledState({ module }: { module: ModuleId }) {
  return (
    <EmptyState
      title={`${MODULES[module].label} is switched off`}
      action={
        <Link to="/settings" className="text-sm text-brand underline underline-offset-2">
          Open Settings → Modules
        </Link>
      }
    >
      Its pages, assets and nightly jobs are hidden while it is off; the data is kept.
    </EmptyState>
  )
}

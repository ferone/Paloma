import { MODULES, MODULE_IDS, type ModuleId } from '@shared/modules'
import { useModules } from '../../store/modules-context'
import { ErrorNote, Panel } from '../../ui'
import { useGeneralSettings, useSaveGeneral } from './api'

/**
 * Settings → Modules: which product modules this install runs. At least one
 * stays on (the last checked box is disabled). Saving needs the admin PIN (the
 * 401 interceptor opens the dialog and replays the request).
 */
export function ModulesPanel() {
  const general = useGeneralSettings()
  const save = useSaveGeneral()
  const live = useModules()
  const current: ModuleId[] = general.data?.modules ?? live.enabled

  const toggle = (m: ModuleId) => {
    const next = current.includes(m) ? current.filter((x) => x !== m) : MODULE_IDS.filter((x) => x === m || current.includes(x))
    if (next.length) save.mutate({ modules: next })
  }

  return (
    <Panel title="Modules" eyebrow="Platform">
      <ul className="divide-y divide-border/60">
        {MODULE_IDS.map((m) => {
          const on = current.includes(m)
          const last = on && current.length === 1
          return (
            <li key={m} className="flex items-start gap-3 py-3">
              <input
                id={`module-${m}`}
                type="checkbox"
                className="mt-1 size-3.5 accent-brand disabled:opacity-50"
                checked={on}
                disabled={last || save.isPending}
                title={last ? 'At least one module stays on' : undefined}
                onChange={() => toggle(m)}
                aria-describedby={`module-${m}-desc`}
              />
              <div className="min-w-0">
                <label htmlFor={`module-${m}`} className="text-sm font-medium text-foreground">
                  {MODULES[m].label}
                </label>
                <p id={`module-${m}-desc`} className="mt-0.5 text-xs leading-relaxed text-muted">
                  {MODULES[m].description}
                </p>
              </div>
            </li>
          )
        })}
      </ul>
      <p className="mt-3 text-xs leading-relaxed text-muted">
        Switching a module off hides its pages, assets and nightly jobs. Data is kept. Per-customer installs can also set <code className="num">MODULES</code> in
        the environment; a choice saved here wins.
      </p>
      {save.isError && <ErrorNote error={save.error} />}
    </Panel>
  )
}

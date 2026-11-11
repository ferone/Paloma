import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { FxTile, ProcAlert, ProcOverview, RegimeStrip } from '@shared/procurement-views'
import { fmtDate, fmtNum, fmtPctSigned, fmtSigned } from '../../../design/format'
import { signColor } from '../../../design/tokens'
import { useSettings } from '../../../store/settings-context'
import { Chip, EmptyState, Panel, Stat } from '../../../ui'
import { ModeledFigure } from '../components/ModeledFigure'
import * as h from './overview-helpers'

// The three panels under the cockpit: the FX tile, the regime strip and the open alerts, each a
// pure function of its slice of the view. Two decisions: a missing budget rate is an em dash with
// the reason as its hint, never a Modeled chip on a figure that does not exist; and the alerts
// panel's provenance (the latest alert's date, the server's own sentence about the set) comes from
// the view, so the page never restates a server fact that could drift. Every link whose visible
// text repeats ("Open →", "source") carries the item it opens in its accessible name.

export function FxPanel({ fx }: { fx: FxTile }) {
  const spot = h.spotVsBudget(fx)
  return (
    <Panel density="dense" eyebrow="FX" title="USD/PHP" provenance={{ source: fx.source, asOf: fx.bspDate }}>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <Stat size="sm" label="BSP booking rate" value={fmtNum(fx.bspRate, 3)} hint={fx.bspRate == null ? 'No BSP rate stored' : `${h.BSP_SERIES_LABEL[fx.bspSeries]} · ${fmtDate(fx.bspDate)}`} />
        <Stat
          size="sm"
          label="Budget rate"
          value={fx.budgetRate == null ? '—' : <ModeledFigure value={fmtNum(fx.budgetRate, 2)} state="modeled" derivationId={fx.budgetDerivationId} />}
          hint={fx.budgetRate == null ? 'No forward strip stored' : '12-month forward-strip average'}
        />
        <Stat size="sm" label="12M forward" value={fmtNum(fx.forward12m, 3)} hint="Outright, mid" />
        <Stat
          size="sm"
          label="Spot vs budget"
          value={<span className={signColor(spot == null ? null : -spot)}>{fmtPctSigned(spot, 2)}</span>}
          hint={spot == null ? 'Needs both rates' : spot > 0 ? 'Peso weaker than the budget rate' : 'Peso stronger than the budget rate'}
        />
      </div>
    </Panel>
  )
}

export function RegimePanel({ regime: { enso, flags } }: { regime: RegimeStrip }) {
  return (
    <Panel density="dense" eyebrow="Regime" title="ENSO and policy flags" provenance={{ source: enso.source, asOf: enso.asOf }}>
      {enso.oni == null ? (
        <EmptyState compact title="ENSO not loaded">{enso.phase}</EmptyState>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Chip tone={h.ensoTone(enso.oni)}>{enso.phase}</Chip>
          <span className="num text-muted">{`ONI ${fmtSigned(enso.oni, 2)} · RONI ${fmtSigned(enso.roni, 2)} · ${fmtDate(enso.asOf)}`}</span>
        </div>
      )}
      {flags.length === 0 ? (
        <p className="mt-3 text-xs text-muted">No policy flags in the look-ahead window.</p>
      ) : (
        <ul className="mt-3 divide-y divide-border/60 text-xs">
          {flags.map((f) => (
            <li key={f.id} className="py-1.5">
              <span className="font-medium text-foreground">{f.label}</span> <span className="text-muted">— {f.detail}</span> <span className="num whitespace-nowrap text-faint">· {fmtDate(f.asOf)}</span>
              {f.url && (
                <a href={f.url} target="_blank" rel="noreferrer" aria-label={`${f.label} source`} className="ml-1 underline decoration-dotted underline-offset-2 hover:text-brand">
                  source
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

/** Rows shown per severity before the group folds behind "Show all": the cockpit stays one screen on a book with dozens of open alerts. */
export const ALERTS_SHOWN = 5

export function AlertsPanel({ view }: { view: Pick<ProcOverview, 'alerts' | 'provenance'> }) {
  const { setAsset } = useSettings()
  const groups = h.alertGroups(view.alerts)
  const [expanded, setExpanded] = useState<ReadonlySet<ProcAlert['severity']>>(new Set())
  const focus = (a: ProcAlert) => {
    const asset = h.alertAsset(a)
    if (asset) setAsset(asset)
  }
  const toggle = (severity: ProcAlert['severity']) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(severity)) next.delete(severity)
      else next.add(severity)
      return next
    })
  return (
    <Panel density="dense" eyebrow={h.alertCounts(groups) ?? 'Alerts'} title="Open alerts" provenance={h.alertsProvenance(view)}>
      {groups.length === 0 ? (
        <EmptyState compact title="No open alerts">The latest mark raised none; alerts recompute with procurement.mark.</EmptyState>
      ) : (
        groups.map((g) => (
          <section key={g.severity} className="mb-3 last:mb-0">
            <h3 className="label mb-1">{`${g.label} · ${g.items.length}`}</h3>
            <ul className="divide-y divide-border/60 text-xs">
              {(expanded.has(g.severity) ? g.items : g.items.slice(0, ALERTS_SHOWN)).map((a) => (
                <li key={a.id} className="flex items-start gap-2 py-1.5">
                  <Chip tone={g.tone} className="mt-px shrink-0">
                    {g.label}
                  </Chip>
                  <span className="min-w-0 flex-1 text-foreground">{a.text}</span>
                  <Link to={a.route} onClick={() => focus(a)} aria-label={`Open: ${a.text}`} className="shrink-0 whitespace-nowrap text-muted hover:text-foreground">
                    Open →
                  </Link>
                </li>
              ))}
            </ul>
            {g.items.length > ALERTS_SHOWN && (
              <button type="button" onClick={() => toggle(g.severity)} aria-expanded={expanded.has(g.severity)} className="mt-1.5 text-xs text-muted underline-offset-2 hover:text-foreground hover:underline">
                {expanded.has(g.severity) ? `Show the first ${ALERTS_SHOWN}` : `Show all ${g.items.length} ${g.label.toLowerCase()} alerts`}
              </button>
            )}
          </section>
        ))
      )}
    </Panel>
  )
}

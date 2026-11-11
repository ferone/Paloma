import clsx from 'clsx'
import { Link } from 'react-router-dom'
import { isModuleDisabled } from '@shared/api'
import type { ProcOverview } from '@shared/procurement-views'
import { ModuleDisabledState } from '../../app/ModuleGate'
import { fmtNum, fmtPct } from '../../design/format'
import { signColor } from '../../design/tokens'
import { useModules } from '../../store/modules-context'
import { Chip, EmptyState, ErrorNote, NotConfiguredState, Panel, PanelSkeleton, Stat, isNotConfigured } from '../../ui'
import { useAssistantContext } from '../assistant/context'
import { procErrorMessage, useProcOverview } from '../procurement/api'
import { FigureChip } from '../procurement/components/ModeledFigure'
import { policyChip } from '../procurement/pages/overview-helpers'
import { alertBreakdown, alertCounts, breachText, ppvReading, slotGroups, slotNote, slotSummary, type SlotLine } from './procurement-slot'

// The fund landing page's compact procurement panel (S6-8): per commodity the served policy
// status and, per requirement line, the served price-protected share of the next twelve months,
// the group's landed-vs-budget variance, the open alerts and the way into /procurement. Three
// decisions: the outer component only decides whether the module is on, so the view hook (and
// its request) never mounts while it is off; the provenance line is the view's own (source,
// as-of, modeled flag), so an unseeded database reads "no data yet" and never a date or a
// source the server did not state; and the slot publishes its own figures to the assistant on
// the LAYOUT layer, so the landing page keeps its label and the summary order (the analyst's
// cache key) does not depend on which of the two requests resolves first.

const SEED_COMMAND = 'DB_PATH=data/demo.db npm run proc:seed-demo'

export function ProcurementSlot() {
  const { isEnabled } = useModules()
  return isEnabled('procurement') ? <SlotBody /> : null
}

function SlotBody() {
  const q = useProcOverview()
  const view = q.data && !isNotConfigured(q.data) ? q.data : null
  const disabled = isModuleDisabled((q.error as { response?: { data?: unknown } } | null)?.response?.data)
  useAssistantContext(() => (view ? slotSummary(view) : null), [view], 'layout')
  return (
    <Panel
      eyebrow="Procurement"
      title="Cover against policy, next 12 months"
      actions={
        <>
          {view?.demo.seeded && <Chip tone="watch">Demo book</Chip>}
          <Link to="/procurement" className="text-xs text-muted hover:text-foreground">
            Open procurement →
          </Link>
        </>
      }
      provenance={
        view
          ? {
              source: view.provenance.source,
              asOf: view.provenance.asOf,
              modeled: view.provenance.modeled,
              note: view.rows.length > 0 ? slotNote(view) : undefined,
            }
          : undefined
      }
    >
      {q.isLoading ? (
        <PanelSkeleton rows={5} />
      ) : disabled ? (
        <ModuleDisabledState module="procurement" />
      ) : q.error || !q.data ? (
        <ErrorNote error={new Error(procErrorMessage(q.error))} onRetry={() => q.refetch()} />
      ) : isNotConfigured(q.data) ? (
        <NotConfiguredState info={q.data} />
      ) : q.data.rows.length === 0 ? (
        <EmptyState compact title="No procurement requirements loaded">
          Seed the demo book with <code className="num rounded bg-surface-2 px-1 py-px text-foreground">{SEED_COMMAND}</code> and start the server with the same
          DB_PATH, or enter plan volumes in Settings → Procurement policy.
        </EmptyState>
      ) : (
        <SlotFigures view={q.data} />
      )}
    </Panel>
  )
}

const HEAD = 'py-1.5 pr-3 text-left align-top font-normal text-foreground'

function PolicyChip({ status }: { status: SlotLine['status'] }) {
  const chip = policyChip(status)
  return <Chip tone={chip.tone}>{chip.label}</Chip>
}

/** One requirement line: merged into its asset's row when the asset has one line, indented under the asset otherwise. */
function LineRow({ label, line, indent }: { label: string; line: SlotLine; indent?: boolean }) {
  return (
    <tr>
      <th scope="row" className={clsx(HEAD, indent && 'pl-3')}>
        {label}
        {line.note && <span className="block text-2xs font-normal text-muted">{line.note}</span>}
      </th>
      <td className="py-1.5 pr-3 align-top">
        <PolicyChip status={line.status} />
        {line.breaches > 0 && <span className="block text-2xs text-muted">{breachText(line.breaches)}</span>}
      </td>
      <td className="num py-1.5 text-right align-top text-foreground">
        {line.coverPct != null ? fmtPct(line.coverPct / 100, 0) : '—'}
        {line.coverPct != null && line.state !== 'modeled' && <FigureChip state={line.state} className="ml-1.5" />}
      </td>
    </tr>
  )
}

function SlotFigures({ view }: { view: ProcOverview }) {
  const groups = slotGroups(view)
  const ppv = ppvReading(view.totals.ppvYtdPhp, view.provenance.note)
  const alerts = alertCounts(view.alerts)
  return (
    <>
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">Cover against policy by commodity and requirement line, next 12 months</caption>
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className="label py-1.5 pr-3 text-left font-medium">
              Commodity
            </th>
            <th scope="col" className="label py-1.5 pr-3 text-left font-medium">
              Policy
            </th>
            <th scope="col" className="label py-1.5 text-right font-medium">
              Price-protected
            </th>
          </tr>
        </thead>
        {groups.map((g) => (
          // One row group per asset; a multi-line asset heads its lines with the served asset status and no cover of its own.
          <tbody key={g.asset} className="border-b border-border/60 last:border-0">
            {g.lines.length === 1 ? (
              <LineRow label={g.label} line={g.lines[0]} />
            ) : (
              <>
                <tr>
                  <th scope="rowgroup" className={HEAD}>
                    {g.label}
                  </th>
                  <td className="py-1.5 pr-3 align-top">
                    <PolicyChip status={g.status} />
                  </td>
                  <td />
                </tr>
                {g.lines.map((l) => (
                  <LineRow key={l.line} label={l.label} line={l} indent />
                ))}
              </>
            )}
          </tbody>
        ))}
      </table>
      <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-border pt-3">
        <Stat
          size="sm"
          label="Landed vs budget, YTD"
          value={
            <>
              <span className={signColor(ppv.signValue)}>{ppv.text}</span>
              {ppv.word && <span className="ml-1.5 font-sans text-xs text-muted">{ppv.word}</span>}
            </>
          }
          hint={ppv.hint ?? undefined}
        />
        <Stat size="sm" label="Open alerts" value={fmtNum(alerts.open, 0)} hint={alerts.open > 0 ? alertBreakdown(alerts) : 'None raised by the last mark'} />
      </div>
    </>
  )
}

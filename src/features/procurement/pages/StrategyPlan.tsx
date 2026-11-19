import { Link } from 'react-router-dom'
import { PROC_COMMODITIES } from '@shared/procurement'
import { STRATEGY_INSTRUMENT_LABEL } from '@shared/procurement/strategy'
import { EXPIRY_ACTION_LABEL, type ExpiryWindow } from '@shared/procurement/optionLifecycle'
import type { HedgePlanLine, HedgePlanRow, HedgePlanView, PlanExpiry, PlanOption, StrategyView } from '@shared/procurement-views'
import { monthLabel } from '../../../charts/procurement-util'
import { fmtDate, fmtKt, fmtNum, fmtPhp, fmtPhpCompact, fmtUsd } from '../../../design/format'
import { Chip, DataTable, EmptyState, Panel, type Column } from '../../../ui'
import { HedgeComparison } from '../components/HedgeComparison'
import { LAYER_KIND_LABEL, PLAN_SEGMENTS, actionText, pickedOf, planSegments, segmentsText, thisMonthTitle, toDoGroups, toDoText } from './plan-helpers'

// The Monthly plan tab (options program Stage 5): "what do I do this month, how am I covered, and what
// does it cost". A to-do panel for the calendar month (grouped by who moves each item next), then one
// table per line of delivery months: the requirement, how much of it is priced and by which layer
// (physical, futures, options — options at their delta, as the ladder counts them), the month's action,
// who acts next, the option premium and the picked structure's cost if prices fall, stay flat or rise.
// Under each table the booked options (cap, floor, expiry) and, per month, the lock / call / collar
// comparison. Every figure is the server's (shared/procurement/hedgePlan.ts); this file lays them out.

const HATCH = 'repeating-linear-gradient(135deg, transparent 0 3px, var(--surface) 3px 5px)'

function LayerBar({ row }: { row: HedgePlanRow }) {
  const segs = planSegments(row)
  const text = segmentsText(row)
  if (segs.length === 0) return <span className="text-muted">no requirement</span>
  return (
    <div className="flex h-3 w-full min-w-[8rem] overflow-hidden rounded-sm bg-surface-2" role="img" aria-label={text} title={text}>
      {segs.map((s) => (
        <span key={s.key} className="h-full" style={{ width: `${(s.share * 100).toFixed(2)}%`, background: s.hatched ? `${HATCH}, ${s.color}` : s.color, opacity: s.key === 'openT' ? 0.6 : 0.9 }} />
      ))}
    </div>
  )
}

function LayerLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-2xs text-muted" aria-label="Layers">
      {PLAN_SEGMENTS.filter((s) => s.key !== 'otherT').map((s) => (
        <span key={s.key} className="inline-flex items-center gap-1.5">
          <span aria-hidden className="h-2.5 w-4 rounded-sm" style={{ background: s.hatched ? `${HATCH}, ${s.color}` : s.color, opacity: s.key === 'openT' ? 0.6 : 0.9 }} />
          {s.label}
        </span>
      ))}
    </div>
  )
}

const usdT = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '—' : fmtUsd(n, 1))

function CostCell({ row }: { row: HedgePlanRow }) {
  const a = row.action
  if (a == null || !(a.tonnes > 0)) return <span className="text-muted">—</span>
  const h = a.hedge
  if (h == null) return <span className="text-2xs text-muted">{a.noHedgeReason ?? (a.layer === 'physical' ? 'fixed at purchase' : '—')}</span>
  const p = pickedOf(h)
  return (
    <div className="space-y-0.5">
      <div className="text-foreground">{h.pick === 'lock' ? 'No premium' : h.premiumPhpTotal != null ? `${fmtPhpCompact(h.premiumPhpTotal)}${h.premiumPhpPerT != null ? ` · ${fmtPhp(h.premiumPhpPerT)}/t` : ''}` : 'premium not priced'}</div>
      {p && (
        <div className="text-2xs text-muted" title="USD/t of the futures leg if prices fall one standard deviation, stay flat or rise one by the option's expiry">
          {usdT(p.scenarios.downUsdT)} / {usdT(p.scenarios.flatUsdT)} / {usdT(p.scenarios.upUsdT)} vs budget {usdT(h.budgetUsdT)}
        </div>
      )}
    </div>
  )
}

const COLUMNS: Column<HedgePlanRow>[] = [
  {
    key: 'month',
    header: 'Delivery',
    cell: (r) => (
      <div>
        <div className="text-foreground">{monthLabel(r.month)}</div>
        <div className="text-2xs text-muted">{r.bucket ?? '—'}</div>
      </div>
    ),
  },
  { key: 'req', header: 'Need (P50)', numeric: true, cell: (r) => fmtKt(r.requirementT) },
  {
    key: 'layers',
    header: 'How it is priced',
    className: 'min-w-[10rem]',
    cell: (r) => (
      <div className="space-y-1">
        <LayerBar row={r} />
        <div className="text-2xs text-muted">
          <span className="num text-foreground">{r.pricedPct == null ? '—' : `${fmtNum(r.pricedPct, 0)}%`}</span> priced
          {r.band && (
            <>
              {' '}
              · target <span className="num">{fmtNum(r.band.targetPct, 0)}%</span>
            </>
          )}
          {r.layers.netShortT > 0 && <span className="text-foreground"> · net short {fmtKt(r.layers.netShortT)}</span>}
        </div>
      </div>
    ),
  },
  {
    key: 'action',
    header: 'This month’s action',
    cell: (r) =>
      r.action == null ? (
        <span className="text-muted">no recommendation</span>
      ) : (
        <div className="space-y-0.5">
          <div className="text-foreground">{actionText(r.action)}</div>
          {r.action.tonnes > 0 && r.action.layer !== 'options' && <div className="text-2xs text-muted">{STRATEGY_INSTRUMENT_LABEL[r.action.instrument]}</div>}
          {r.action.dueNow && r.action.next.step !== 'done' && r.action.next.step !== 'none' && <Chip tone="watch">Due now</Chip>}
          {r.unwind && <div className="text-2xs text-foreground">Unwind: {r.unwind.why}</div>}
          {r.pending.map((p) => (
            <div key={p.approvalId} className="text-2xs text-muted">
              Awaiting #{p.approvalId}: {fmtKt(p.tonnes)} {LAYER_KIND_LABEL[p.layer].toLowerCase()}
            </div>
          ))}
        </div>
      ),
  },
  {
    key: 'who',
    header: 'Who acts next',
    cell: (r) => {
      const own = r.action != null && r.action.next.step !== 'none' ? `${r.action.state ? `${r.action.state} · ` : ''}${r.action.next.label}` : null
      if (own == null && r.pending.length === 0) return <span className="text-muted">—</span>
      return (
        <div className="space-y-1 text-xs">
          {own && <div>{own}</div>}
          {r.pending.map((p) => (
            <div key={p.approvalId} className="text-muted">
              <span className="text-foreground">#{p.approvalId}</span> {p.state} · {p.next.label}
            </div>
          ))}
        </div>
      )
    },
  },
  { key: 'cost', header: 'Premium · cost fall / flat / rise (USD/t)', cell: (r) => <CostCell row={r} /> },
]

function OptionsBooked({ rows }: { rows: HedgePlanRow[] }) {
  const seen = new Set<string>()
  const list: { o: PlanOption; months: string[] }[] = []
  for (const r of rows)
    for (const o of r.options) {
      const hit = list.find((x) => x.o.hedgeId === o.hedgeId)
      if (hit) hit.months.push(r.month)
      else if (!seen.has(o.hedgeId)) {
        seen.add(o.hedgeId)
        list.push({ o, months: [r.month] })
      }
    }
  if (list.length === 0) return <p className="text-2xs text-muted">No option is booked on these months.</p>
  return (
    <ul className="space-y-0.5 text-xs" aria-label="Options booked">
      {list.map(({ o, months }) => (
        <li key={o.hedgeId}>
          <span className="label mr-1.5">{o.kind}</span>
          <span className="num">
            {o.hedgeId} · {o.lots} lots {o.root} {o.contractMonth}
            {o.capQuote != null && ` · cap ${fmtNum(o.capQuote, 2)} ${o.unit}`}
            {o.floorQuote != null && ` · floor ${fmtNum(o.floorQuote, 2)} ${o.unit}`}
            {` · expires ${o.expiry ? fmtDate(o.expiry) : 'not recorded'}`}
          </span>
          <span className="text-muted"> · {o.status} · covers {months.map(monthLabel).join(', ')}</span>
          {o.watch && o.watch.action !== 'hold' && <span className="text-foreground"> · {EXPIRY_ACTION_LABEL[o.watch.action]}</span>}
        </li>
      ))}
    </ul>
  )
}

function LinePlan({ line, multi }: { line: HedgePlanLine; multi: boolean }) {
  const compared = line.rows.filter((r) => r.action?.hedge != null)
  const label = PROC_COMMODITIES[line.line].label
  return (
    <Panel
      density="dense"
      title={`Month by month${multi ? ` — ${label}` : ''}`}
      eyebrow={`${label} · ${line.runId != null ? `strategy run #${line.runId} (${fmtDate(line.runAsOf)})` : 'no strategy run'} · options counted at their delta`}
      provenance={{ source: `coverage ladder · proc_hedges · proc_recommendations${line.runId != null ? ` run #${line.runId}` : ''}`, modeled: true }}
    >
      <div className="min-w-0 space-y-3">
        <LayerLegend />
        <DataTable dense columns={COLUMNS} rows={line.rows} rowKey={(r) => r.month} caption={`Monthly plan, ${label}`} empty="No delivery month in the ladder." />
        {line.cfar && (
          <p className="text-2xs text-muted">
            Cost at risk (95 %) over the run&rsquo;s horizon: <span className="num text-foreground">{fmtPhpCompact(line.cfar.beforeCfar95Php)}</span> before →{' '}
            <span className="num text-foreground">{fmtPhpCompact(line.cfar.afterCfar95Php)}</span> after the proposed actions (options counted at their delta until the payoff-based risk lands).
          </p>
        )}
        {line.notes.map((n) => (
          <p key={n} className="text-2xs text-muted">
            {n}
          </p>
        ))}
        <div>
          <div className="label mb-1">Options booked</div>
          <OptionsBooked rows={line.rows} />
        </div>
        {compared.length > 0 && (
          <div className="space-y-2">
            <div className="label">Lock, call or collar, month by month</div>
            {compared.map((r) => (
              <details key={r.month} className="rounded border border-border px-3 py-2" open={r.action!.hedge!.pick !== 'lock'}>
                <summary className="cursor-pointer text-xs text-muted hover:text-foreground">
                  {monthLabel(r.month)}: <span className="text-foreground">{actionText(r.action!)}</span>
                </summary>
                <HedgeComparison hedge={r.action!.hedge!} className="mt-2" />
              </details>
            ))}
          </div>
        )}
      </div>
    </Panel>
  )
}

function ThisMonth({ plan }: { plan: HedgePlanView }) {
  const groups = toDoGroups(plan.thisMonth.items)
  return (
    <Panel density="dense" title={thisMonthTitle(plan)} eyebrow={`Grouped by who moves each item next · as of the strategy run, ${fmtDate(plan.asOf)} · physical, futures and options kept apart`} provenance={{ source: 'latest strategy run per line · proc_approvals', asOf: plan.asOf, modeled: true }}>
      {groups.length === 0 ? (
        <EmptyState compact title="Nothing to do this month">
          Every month is inside policy, waits for its window, or is already moving through approval.
        </EmptyState>
      ) : (
        <div className="grid grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-2">
          {groups.map((g) => (
            <section key={g.label} aria-label={g.label} className="min-w-0">
              <h3 className="label text-foreground">{g.label}</h3>
              <ul className="mt-1 space-y-1 text-sm">
                {g.items.map((x) => (
                  <li key={x.recommendationId} className="flex flex-wrap items-baseline gap-x-2">
                    <span>{toDoText(x)}</span>
                    {x.premiumPhp != null && <span className="num text-2xs text-muted">premium {fmtPhpCompact(x.premiumPhp)}</span>}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      <p className="mt-3 text-2xs text-muted">
        Option premium due this month: <span className="num text-foreground">{plan.thisMonth.premiumPhp == null ? 'none' : fmtPhpCompact(plan.thisMonth.premiumPhp)}</span>. Only Treasury, the CFO or the Risk Committee approve and execute options, never the one who approved; the Head of Procurement advises. Physical purchases and futures locks go through the physical ladder: the Head of Procurement, the CFO or the Risk Committee approve and the desk executes.
      </p>
    </Panel>
  )
}

const WINDOW_TONE: Record<ExpiryWindow, 'neutral' | 'watch' | 'avoid'> = { far: 'neutral', watch: 'watch', due: 'avoid', past: 'avoid' }

/** Days left in words, for the screen only (the summaries carry the expiry date). */
function daysLeft(w: PlanExpiry['watch']): string {
  if (w.window === 'past') return 'expired'
  if (w.window === 'due') return 'expires today'
  return `${w.bizDaysLeft} business day${w.bizDaysLeft === 1 ? '' : 's'} left`
}

/** Options program Stage 6: every open option with its expiry decision, nearest first — lapse, sell, exercise or assignment. */
function ExpiryWatchPanel({ plan }: { plan: HedgePlanView }) {
  if (plan.expiries.length === 0) return null
  return (
    <Panel density="dense" title="Expiry watch — exercise, sell or let lapse" eyebrow={`Every open option, judged on ${fmtDate(plan.today)} · decided by Treasury, the CFO or the Risk Committee, never the one who approved`} provenance={{ source: 'proc_hedges · contract settles · Black-76 on the marks’ chain', asOf: plan.today, modeled: true }}>
      <ul className="space-y-3" aria-label="Expiry watch">
        {plan.expiries.map((e) => {
          const w = e.watch
          return (
            <li key={e.hedgeId} className="min-w-0 border-b border-border/60 pb-3 last:border-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <span className="label">{e.kind}</span>
                <span className="num text-foreground">
                  {PROC_COMMODITIES[e.line].short} {e.hedgeId} · {e.lots} lots {e.root} {e.contractMonth}
                  {e.capQuote != null && ` · cap ${fmtNum(e.capQuote, 2)}`}
                  {e.floorQuote != null && ` · floor ${fmtNum(e.floorQuote, 2)}`} {e.unit}
                </span>
                <Chip tone={WINDOW_TONE[w.window]}>
                  {fmtDate(w.expiry)} · {daysLeft(w)}
                </Chip>
                <Chip tone={w.action === 'hold' ? 'neutral' : 'strong'}>{EXPIRY_ACTION_LABEL[w.action]}</Chip>
              </div>
              <p className="mt-1 text-xs text-foreground/90">{w.why}</p>
              <p className="mt-0.5 text-2xs text-muted">
                Value now <span className="num">{fmtPhpCompact(w.valuePhp)}</span> = intrinsic <span className="num">{fmtPhpCompact(w.intrinsicPhp)}</span> + time value <span className="num">{fmtPhpCompact(w.timeValuePhp)}</span> · covers {e.months.map(monthLabel).join(', ')} · {e.next.label}
                {w.action !== 'hold' && (
                  <>
                    {' '}
                    ·{' '}
                    <Link to="/procurement/book" className="text-foreground underline decoration-dotted underline-offset-2 hover:text-brand">
                      act on Book › Positions
                    </Link>
                  </>
                )}
              </p>
            </li>
          )
        })}
      </ul>
    </Panel>
  )
}

export function PlanTab({ view }: { view: StrategyView }) {
  const plan = view.plan
  const multi = plan.lines.length > 1
  return (
    <>
      <ThisMonth plan={plan} />
      <ExpiryWatchPanel plan={plan} />
      {plan.lines.map((l) => (
        <LinePlan key={l.line} line={l} multi={multi} />
      ))}
      <p className="text-2xs text-muted">
        Rows are delivery months; &ldquo;this month&rdquo; is the calendar month of the as-of. A futures lock is a CFR basis contract whose futures leg is fixed; an option buys no grain — the physical tonnes are bought later on basis.
      </p>
    </>
  )
}

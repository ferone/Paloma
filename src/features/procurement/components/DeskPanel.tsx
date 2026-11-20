import { Link } from 'react-router-dom'
import { PERSONA_LABEL, PROC_COMMODITIES, type Persona } from '@shared/procurement'
import { fmtNum, fmtPhpCompact } from '../../../design/format'
import { Chip, Panel } from '../../../ui'
import { useApprovals } from '../api'
import { EXPIRY_ACTION_LABEL } from '@shared/procurement/optionLifecycle'
import type { PlanExpiry } from '@shared/procurement-views'
import { DESK_KIND_LABEL, deskExpiries, deskItems, type DeskItem } from '../deskQueue'
import { usePersona } from '../hooks'

// "Waiting on you" (options program Stage 3): what the persona in the top bar must decide, execute,
// submit or advise on, from the approvals the server computed for its X-Persona header, and the option
// expiries it must decide (exercise, sell, let lapse or settle: the Monthly plan's Expiry watch). Shown on the
// Overview only when something waits; otherwise a single line says nothing does. The rule lives in
// deskQueue.ts, shared with the Approvals tab's "Needs me" filter.

const KIND_TONE: Record<DeskItem['kind'], 'brand' | 'watch' | 'neutral'> = { decide: 'brand', execute: 'watch', submit: 'neutral', advise: 'neutral' }

function itemLine(i: DeskItem): string {
  const r = i.row
  if (i.kind === 'advise') return 'Advice asked: you hold no derivative authority; the signatories decide'
  if (i.kind === 'execute') return 'Approved: place it and record the fill'
  if (i.kind === 'submit') return 'Draft: submit it to the approval ladder'
  return `${r.state === 'escalated' ? 'Escalated' : 'Submitted'}: ${i.actions.join(', ')}`
}

/** When the decision falls, on the chip (the line below says the date); for the screen only. */
function expiryWhen(w: PlanExpiry['watch']): string {
  if (w.window === 'past') return 'Expired'
  if (w.window === 'due') return 'Expires today'
  return `Expiry · ${w.bizDaysLeft} business day${w.bizDaysLeft === 1 ? '' : 's'}`
}

function ExpiryItem({ e }: { e: PlanExpiry }) {
  const w = e.watch
  return (
    <li className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-sm">
      <Chip tone={w.window === 'watch' ? 'watch' : 'avoid'}>{expiryWhen(w)}</Chip>
      <span className="num text-muted">{e.hedgeId}</span>
      <span className="min-w-0 flex-1 text-foreground">
        {e.kind} · {e.lots} lots {e.root} {e.contractMonth}
        {e.capQuote != null && ` · cap ${fmtNum(e.capQuote, 2)}`}
        {e.floorQuote != null && ` · floor ${fmtNum(e.floorQuote, 2)}`} — {EXPIRY_ACTION_LABEL[w.action]}
      </span>
      <span className="text-2xs text-muted">{PROC_COMMODITIES[e.line].short}</span>
      <span className="num text-xs">{fmtPhpCompact(w.valuePhp)}</span>
      <span className="basis-full text-2xs text-muted">
        {w.why} ·{' '}
        <Link to="/procurement/book" className="text-foreground underline decoration-dotted underline-offset-2 hover:text-brand">
          act on Book › Positions
        </Link>
      </span>
    </li>
  )
}

export function DeskPanel() {
  const persona: Persona = usePersona()
  const q = useApprovals()
  if (!q.data) return null
  // The rows were computed for the persona the server answered for, not a picker value still refreshing.
  const served = q.data.persona
  const items = deskItems(q.data.rows, served)
  const expiries = deskExpiries(q.data.expiries, served)
  const n = items.length + expiries.length
  if (!n) {
    return <p className="text-xs text-muted">Nothing waits on {PERSONA_LABEL[served]} in the approvals queue or at an option expiry.</p>
  }
  return (
    <Panel
      density="dense"
      eyebrow={`${n} waiting on ${PERSONA_LABEL[served]}${persona !== served ? ' · refreshing…' : ''}`}
      title="Waiting on you"
      actions={
        <Link to="/procurement/book/approvals?filter=mine" className="text-xs text-foreground hover:text-brand">
          Open the queue →
        </Link>
      }
      provenance={{
        source: `proc_approvals · the actions are computed by the server for the X-Persona header${expiries.length ? ' · option expiries: proc_hedges, contract settles, Black-76 (modeled)' : ''}`,
        asOf: q.data.asOf,
        note: 'Demo persona: client-asserted, not authenticated',
      }}
    >
      <ul className="divide-y divide-border">
        {expiries.map((e) => (
          <ExpiryItem key={e.hedgeId} e={e} />
        ))}
        {items.map((i) => (
          <li key={i.row.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-sm">
            <Chip tone={KIND_TONE[i.kind]}>{DESK_KIND_LABEL[i.kind]}</Chip>
            <span className="num text-muted">#{i.row.id}</span>
            <span className="min-w-0 flex-1 text-foreground">{i.row.title}</span>
            <span className="text-2xs text-muted">{PROC_COMMODITIES[i.row.line].short}</span>
            <span className="num text-xs">{fmtPhpCompact(i.row.notionalPhp)}</span>
            <span className="basis-full text-2xs text-muted">{itemLine(i)}</span>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

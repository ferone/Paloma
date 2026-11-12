import clsx from 'clsx'
import { LADDER_LABEL, PERSONA_LABEL, PROC_COMMODITIES, type ProcAction } from '@shared/procurement'
import { RECOMMENDATION_ACTION_LABEL, STRATEGY_INSTRUMENT_LABEL, type EvidenceChip } from '@shared/procurement/strategy'
import type { RecommendationView } from '@shared/procurement-views'
import { Button, Chip } from '../../../ui'
import { VALIDATION_CHIP } from '../../../design/tokens'
import { fmtDate, fmtKt, fmtNum, fmtPhpCompact, fmtPhpCompactSigned, fmtUsdCompact } from '../../../design/format'
import { monthLabel } from '../../../charts/procurement-util'
import { askPrompt, useAssistant } from '../../assistant/context'
import { ACTION_LABEL, STANCE_TONE, agreementTone, pickEvidence } from './units'

// One purchase-window recommendation: the action sized in tonnes and pesos, three dated
// evidence rows (every contradicting one is kept so the card never hides the case against),
// the counter-argument, the agreement score, the validation gate and the governance buttons the
// server allows this persona (`allowedActions`); when it allows none, the server's reason is
// printed. Decisions: an evidence row is led by a short stance chip and wraps as text (a chip
// never wraps, and a 100-character chip overflows a phone), with a Modeled chip where the figure
// is one; the saving, its interval and the worst case share one signed compact format. The
// buttons only report the action — the page owns the mutation and its errors. The "ask the AI
// analyst" link appears only inside the assistant provider (never in print or tests). Without
// `onAction` the card is read-only (the committee report): no action button and no "ask" link,
// whatever the server allows.

const VALIDATION_LABEL = { passed: 'Validated', failed: 'Not validated', untested: 'Untested' } as const

function EvidenceList({ items }: { items: EvidenceChip[] }) {
  if (items.length === 0) return <p className="text-xs text-muted">No evidence attached to this recommendation.</p>
  const { shown, hidden } = pickEvidence(items)
  return (
    <ul className="space-y-1" aria-label="Evidence">
      {shown.map((e) => (
        <li key={`${e.kind}-${e.label}`} className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-xs" title={e.source}>
          <Chip tone={STANCE_TONE[e.stance]}>{e.stance}</Chip>
          <span className="text-muted">{e.label}:</span>
          <span className="num text-foreground">{e.value}</span>
          <span className="text-faint">· {fmtDate(e.asOf)}</span>
          {e.modeled && <Chip tone="modeled">Modeled</Chip>}
        </li>
      ))}
      {hidden.length > 0 && (
        <li className="text-2xs text-muted" title={hidden.map((e) => `${e.stance} · ${e.label}: ${e.value}`).join('\n')}>
          +{hidden.length} more
        </li>
      )}
    </ul>
  )
}

const BUTTON_VARIANT: Partial<Record<ProcAction, 'primary' | 'secondary' | 'danger'>> = { submit: 'primary', approve: 'primary', reject: 'danger' }

export function RecommendationCard({ recommendation: r, onAction, pending = false }: { recommendation: RecommendationView; onAction?: (action: ProcAction) => void; pending?: boolean }) {
  const ctx = useAssistant()
  // Read-only without a handler: the "ask" link and the action buttons are both part of acting on the card.
  const assistant = onAction ? ctx : null
  const agreement = agreementTone(r.agreementScore)
  const saving = r.expectedSavingVsRatablePhp
  return (
    <article className="rounded-lg border border-border bg-surface p-4" aria-label={`${RECOMMENDATION_ACTION_LABEL[r.action]} ${fmtKt(r.sizeT)} ${PROC_COMMODITIES[r.line].short} ${monthLabel(r.deliveryMonth)}`}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <div className="label">
            {PROC_COMMODITIES[r.line].label} · {monthLabel(r.deliveryMonth)} delivery
          </div>
          <h3 className="mt-1 text-[15px] font-medium text-foreground">
            {RECOMMENDATION_ACTION_LABEL[r.action]}
            {r.sizeT > 0 && (
              <>
                {' '}
                <span className="num">{fmtKt(r.sizeT)}</span>
              </>
            )}
            {r.instrument !== 'none' && <span className="text-muted"> · {STRATEGY_INSTRUMENT_LABEL[r.instrument]}</span>}
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Chip tone="modeled">Modeled</Chip>
          <span className={clsx(VALIDATION_CHIP[r.validation], 'inline-flex items-center rounded px-1.5 py-px text-2xs font-medium uppercase tracking-wider ring-1 ring-inset')}>{VALIDATION_LABEL[r.validation]}</span>
          <Chip tone="neutral">{r.confidence} confidence</Chip>
        </div>
      </header>

      <p className="mt-3 text-sm leading-relaxed text-foreground/90">{r.text}</p>

      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
        <div>
          <dt className="label">Size</dt>
          <dd className="num text-foreground">
            {fmtKt(r.sizeT)} <span className="text-muted">({fmtKt(r.sizeRangeT[0])} – {fmtKt(r.sizeRangeT[1])})</span>
          </dd>
        </div>
        <div>
          <dt className="label">Window</dt>
          <dd className="num text-foreground">
            {fmtDate(r.window.from)} → {fmtDate(r.window.to)}
          </dd>
          {r.tranches.count > 1 && (
            <dd className="text-2xs text-muted">
              {r.tranches.count} tranches every {r.tranches.cadenceDays} d, complete by {fmtDate(r.tranches.completeBy)}
            </dd>
          )}
        </div>
        <div>
          <dt className="label">Notional</dt>
          <dd className="num text-foreground">
            {fmtPhpCompact(r.notionalPhp)} <span className="text-muted">({fmtUsdCompact(r.notionalUsd)} at {fmtNum(r.fxRate, 2)})</span>
          </dd>
        </div>
        <div>
          <dt className="label">Expected saving vs ratable</dt>
          <dd className="num text-foreground">
            {fmtPhpCompactSigned(saving.value)}
            {saving.ciLow != null && saving.ciHigh != null && (
              <span className="text-muted">
                {' '}
                [{fmtPhpCompactSigned(saving.ciLow)}, {fmtPhpCompactSigned(saving.ciHigh)}]
              </span>
            )}
          </dd>
          <dd className="text-2xs text-muted">worst case {fmtPhpCompactSigned(r.worstCasePhp)}</dd>
        </div>
        <div>
          <dt className="label">Coverage</dt>
          <dd className="num text-foreground">
            {fmtNum(r.coverage.current, 1)}% → target {fmtNum(r.coverage.target, 0)}%
          </dd>
          <dd className="text-2xs text-muted">
            corridor {fmtNum(r.coverage.min, 0)}–{fmtNum(r.coverage.max, 0)}% · P10 cap {fmtNum(r.coverage.p10Cap, 0)}%
          </dd>
        </div>
        <div>
          <dt className="label">Agreement</dt>
          <dd className="flex flex-wrap items-center gap-1.5 text-foreground">
            <span className="num">{fmtNum(r.agreementScore * 100, 0)}%</span>
            <Chip tone={agreement.tone}>{agreement.label}</Chip>
          </dd>
        </div>
      </dl>

      <div className="mt-3">
        <EvidenceList items={r.evidence} />
      </div>

      <p className="mt-3 text-sm leading-relaxed text-muted">
        <span className="label mr-1.5">Against</span>
        {r.counterArgument}
      </p>
      {assistant && (
        <button
          type="button"
          onClick={() => assistant.open(askPrompt(`whether the ${RECOMMENDATION_ACTION_LABEL[r.action].toLowerCase()} window for ${monthLabel(r.deliveryMonth)} ${PROC_COMMODITIES[r.line].short.toLowerCase()} still holds given the WASDE and COT release dates`))}
          className="no-print mt-1.5 text-2xs text-faint underline decoration-dotted underline-offset-2 hover:text-brand"
        >
          Discuss this card with the assistant
        </button>
      )}

      {r.clips.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-2xs text-muted">
          {r.clips.map((c) => (
            <li key={c.rule}>
              Clipped by {c.rule.replace('_', ' ')}: <span className="num">{fmtKt(c.before)}</span> → <span className="num">{fmtKt(c.after)}</span> — {c.reason}
            </li>
          ))}
        </ul>
      )}

      <footer className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-3">
        {r.state && <Chip tone="neutral">{r.state}</Chip>}
        <span className="text-2xs text-muted">
          Requires {PERSONA_LABEL[r.requiredTier]} · {LADDER_LABEL[r.ladder]} · policy v{r.policyVersion}
        </span>
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {onAction &&
            r.allowedActions.map((a) => (
              <Button key={a} size="sm" variant={BUTTON_VARIANT[a] ?? 'secondary'} disabled={pending} onClick={() => onAction(a)}>
                {ACTION_LABEL[a]}
              </Button>
            ))}
          {r.allowedActions.length === 0 && r.blockedReason && <span className="text-2xs text-muted">{r.blockedReason}</span>}
        </span>
      </footer>
    </article>
  )
}

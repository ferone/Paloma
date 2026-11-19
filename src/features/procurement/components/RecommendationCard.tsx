import clsx from 'clsx'
import type { ReactNode } from 'react'
import { LADDER_LABEL, PERSONA_LABEL, PROC_COMMODITIES, type ProcAction } from '@shared/procurement'
import { RECOMMENDATION_ACTION_LABEL, STRATEGY_INSTRUMENT_LABEL, reachableCoverage, type EvidenceChip } from '@shared/procurement/strategy'
import type { RecommendationView } from '@shared/procurement-views'
import { Button, Chip } from '../../../ui'
import { VALIDATION_CHIP } from '../../../design/tokens'
import { fmtDate, fmtKt, fmtNum, fmtPhpCompact, fmtPhpCompactSigned, fmtUsdCompact } from '../../../design/format'
import { monthLabel } from '../../../charts/procurement-util'
import { askPrompt, useAssistant } from '../../assistant/context'
import { STRUCTURE_LABEL } from '@shared/procurement/hedgeStructure'
import { HedgeComparison } from './HedgeComparison'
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
// whatever the server allows. A figure never breaks inside ('−₱9.2M', '44.7 kt', '12 Nov 2026',
// '63.65 PHP/USD': a sign and a currency, a number and its unit, a date stay on one line): the
// card's own figures, and those inside the server's four sentences — the card text, an evidence
// row's value, a clip's reason and the counter-argument (Figures) — whose words still wrap as
// text. The term list is sized by the card, never by the viewport (the card is a size container:
// the assistant panel or a narrow column narrows the card, not the screen): its columns are never
// narrower than 11rem — one below 24rem, two from 24rem, three from 36rem — so a range
// ('[−₱18.9M, +₱513.2K]', '(42.9 kt – 44.7 kt)') fits its term and stays one unit, moved whole to
// the next line rather than split, on screen and on paper. `printable` (the committee report's
// cards only): on paper every evidence row prints — the rows past the first three are in the page
// but hidden on screen, where the "+N more" line (and its hover list) still stands for them, and
// that line is screen-only — and neither an evidence row nor the counter-argument is split across
// two sheets, the card's footer keeping with the text above it. Without it the card renders exactly
// as before, on screen and on paper (the Strategy page's cards).

const VALIDATION_LABEL = { passed: 'Validated', failed: 'Not validated', untested: 'Untested' } as const

/** A figure that never breaks inside; the line may break only around it. */
function Fig({ children }: { children: ReactNode }) {
  return <span className="whitespace-nowrap">{children}</span>
}

/** A figure's range or equivalent, muted and atomic: whole on the figure's line or the next, never split (a range wider than its term would wrap between its figures, never overflow). */
function Range({ children }: { children: ReactNode }) {
  return <span className="inline-block text-muted">{children}</span>
}

const NUM = String.raw`\d+(?:,\d{3})*(?:\.\d+)?`
const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)'
/**
 * The figures inside the server's sentences, each held on one line: a currency pair and its rate ('USD/PHP 63.040',
 * '63.65 PHP/USD'), an amount ('−PHP 486/t', '₱320.0 M', '+$3.4/t'), an interval ('−225…+17'), a number and its unit
 * ('176.47 USD/t', '42,870 t', '18.8 %', '7 days', '16 y'), an ISO date ('2026-11-03'), a month or a day ('Nov-22',
 * '10-Nov-2026', '11-Nov', 'Nov ’26'), a policy band ('M3-4') and a time with its zone ('01:00 PHT'). Explicit and
 * bounded, with no lookbehind (older Safari cannot parse one); a match longer than MAX_FIGURE stays plain text, so a
 * no-break run never outgrows a phone's card.
 */
const FIGURE = new RegExp(
  [
    String.raw`(?:USD\/PHP|PHP\/USD)\s${NUM}`,
    String.raw`${NUM}\s(?:USD\/PHP|PHP\/USD)`,
    String.raw`[+−-]?(?:PHP|USD)\s${NUM}(?:\/t)?`,
    String.raw`[+−-]?[₱$][+−-]?${NUM}(?:\s?[KMB](?![A-Za-z]))?(?:\s?\/t)?`,
    String.raw`[+−-]?${NUM}…[+−-]?${NUM}`,
    String.raw`[+−-]?${NUM}\s(?:%|(?:USD\/t|PHP\/t|kt|t|d|days?|months?|years?|tranches?|y)(?![\w/]))`,
    String.raw`\d{4}-\d{2}-\d{2}`,
    String.raw`\b\d{1,2}-${MONTH}(?:-\d{2}(?:\d{2})?)?(?!\w)`,
    String.raw`\b${MONTH}(?:-\d{2}(?:\d{2})?|\s’\d{2})(?!\d)`,
    String.raw`\bM\d{1,2}-\d{1,2}\b`,
    String.raw`\b\d{1,2}:\d{2}(?::\d{2})?\s(?:UTC|PHT)\b`,
  ].join('|'),
  'g',
)
const MAX_FIGURE = 18

/** One of the server's sentences with each figure in it held on one line (Fig); the words between wrap as text. */
function Figures({ text }: { text: string }) {
  const parts: ReactNode[] = []
  let at = 0
  for (const m of text.matchAll(FIGURE)) {
    if (m[0].length > MAX_FIGURE) continue
    if (m.index > at) parts.push(text.slice(at, m.index))
    parts.push(<Fig key={m.index}>{m[0]}</Fig>)
    at = m.index + m[0].length
  }
  if (at < text.length) parts.push(text.slice(at))
  return <>{parts}</>
}

function EvidenceList({ items, printable = false }: { items: EvidenceChip[]; printable?: boolean }) {
  if (items.length === 0) return <p className="text-xs text-muted">No evidence attached to this recommendation.</p>
  const { shown, hidden } = pickEvidence(items)
  /** One evidence row; a paper-only row (printable, past the first three) is hidden on screen and prints as the others do. */
  const row = (e: EvidenceChip, paperOnly: boolean) => (
    <li
      key={`${e.kind}-${e.label}`}
      className={clsx(paperOnly ? 'hidden print:flex' : 'flex', 'flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-xs', printable && 'break-inside-avoid')}
      title={e.source}
    >
      <Chip tone={STANCE_TONE[e.stance]}>{e.stance}</Chip>
      <span className="text-muted">{e.label}:</span>
      <span className="num text-foreground">
        <Figures text={e.value} />
      </span>
      <span className="text-faint">
        · <Fig>{fmtDate(e.asOf)}</Fig>
      </span>
      {e.modeled && <Chip tone="modeled">Modeled</Chip>}
    </li>
  )
  return (
    <ul className="space-y-1" aria-label="Evidence">
      {shown.map((e) => row(e, false))}
      {printable && hidden.map((e) => row(e, true))}
      {hidden.length > 0 && (
        <li className={clsx('text-2xs text-muted', printable && 'no-print')} title={hidden.map((e) => `${e.stance} · ${e.label}: ${e.value}`).join('\n')}>
          +{hidden.length} more
        </li>
      )}
    </ul>
  )
}

const BUTTON_VARIANT: Partial<Record<ProcAction, 'primary' | 'secondary' | 'danger'>> = { submit: 'primary', approve: 'primary', reject: 'danger' }

export function RecommendationCard({
  recommendation: r,
  onAction,
  pending = false,
  printable = false,
}: {
  recommendation: RecommendationView
  onAction?: (action: ProcAction) => void
  pending?: boolean
  /** The committee report's paper rules (header): every evidence row prints, "+N more" stays on screen, no row or footer is cut off. */
  printable?: boolean
}) {
  const ctx = useAssistant()
  // Read-only without a handler: the "ask" link and the action buttons are both part of acting on the card.
  const assistant = onAction ? ctx : null
  const agreement = agreementTone(r.agreementScore)
  // The corridor the engine applies: the stored coverage holds the band's own target and floor, which can sit above the cap.
  const cover = reachableCoverage(r.coverage)
  const saving = r.expectedSavingVsRatablePhp
  return (
    <article className="@container rounded-lg border border-border bg-surface p-4" aria-label={`${RECOMMENDATION_ACTION_LABEL[r.action]} ${fmtKt(r.sizeT)} ${PROC_COMMODITIES[r.line].short} ${monthLabel(r.deliveryMonth)}`}>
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
                <span className="num whitespace-nowrap">{fmtKt(r.sizeT)}</span>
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

      <p className="mt-3 text-sm leading-relaxed text-foreground/90">
        <Figures text={r.text} />
      </p>

      <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 text-sm @sm:grid-cols-2 @xl:grid-cols-3">
        <div>
          <dt className="label">Size</dt>
          <dd className="num text-foreground">
            <Fig>{fmtKt(r.sizeT)}</Fig>{' '}
            <Range>
              (<Fig>{fmtKt(r.sizeRangeT[0])}</Fig> – <Fig>{fmtKt(r.sizeRangeT[1])}</Fig>)
            </Range>
          </dd>
        </div>
        <div>
          <dt className="label">Window</dt>
          <dd className="num text-foreground">
            <Fig>{fmtDate(r.window.from)}</Fig> → <Fig>{fmtDate(r.window.to)}</Fig>
          </dd>
          {r.tranches.count > 1 && (
            <dd className="text-2xs text-muted">
              {r.tranches.count} tranches every <Fig>{r.tranches.cadenceDays} d</Fig>, complete by <Fig>{fmtDate(r.tranches.completeBy)}</Fig>
            </dd>
          )}
        </div>
        <div>
          <dt className="label">Notional</dt>
          <dd className="num text-foreground">
            <Fig>{fmtPhpCompact(r.notionalPhp)}</Fig>{' '}
            <Range>
              (<Fig>{fmtUsdCompact(r.notionalUsd)}</Fig> at <Fig>{fmtNum(r.fxRate, 2)}</Fig>)
            </Range>
          </dd>
        </div>
        <div>
          <dt className="label">Expected saving vs ratable</dt>
          <dd className="num text-foreground">
            <Fig>{fmtPhpCompactSigned(saving.value)}</Fig>
            {saving.ciLow != null && saving.ciHigh != null && (
              <>
                {' '}
                <Range>
                  [<Fig>{fmtPhpCompactSigned(saving.ciLow)}</Fig>, <Fig>{fmtPhpCompactSigned(saving.ciHigh)}</Fig>]
                </Range>
              </>
            )}
          </dd>
          <dd className="text-2xs text-muted">
            worst case <Fig>{fmtPhpCompactSigned(r.worstCasePhp)}</Fig>
          </dd>
        </div>
        <div>
          <dt className="label">Coverage</dt>
          <dd className="num text-foreground">
            <Fig>{fmtNum(cover.current, 1)}%</Fig> → target <Fig>{fmtNum(cover.target, 0)}%</Fig>
          </dd>
          <dd className="text-2xs text-muted">
            corridor{' '}
            <Fig>
              {fmtNum(cover.min, 0)}–{fmtNum(cover.max, 0)}%
            </Fig>{' '}
            · P10 cap <Fig>{fmtNum(cover.p10Cap, 0)}%</Fig>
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

      {r.hedge && (
        // Options program: lock, call or collar compared for the month — open when an option was picked, and always on paper.
        <details className={clsx('mt-3 rounded border border-border px-3 py-2', printable && 'break-inside-avoid')} open={printable || r.hedge.pick !== 'lock'}>
          <summary className="cursor-pointer text-xs text-muted hover:text-foreground">
            Lock, call or collar: <span className="text-foreground">{STRUCTURE_LABEL[r.hedge.pick].toLowerCase()}</span> picked
          </summary>
          <HedgeComparison hedge={r.hedge} className="mt-2" />
        </details>
      )}

      <div className="mt-3">
        <EvidenceList items={r.evidence} printable={printable} />
      </div>

      <p className={clsx('mt-3 text-sm leading-relaxed text-muted', printable && 'break-inside-avoid')}>
        <span className="label mr-1.5">Against</span>
        <Figures text={r.counterArgument} />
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
              Clipped by {c.rule.replace('_', ' ')}: <span className="num whitespace-nowrap">{fmtKt(c.before)}</span> → <span className="num whitespace-nowrap">{fmtKt(c.after)}</span> — <Figures text={c.reason} />
            </li>
          ))}
        </ul>
      )}

      <footer className={clsx('mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-3', printable && 'break-before-avoid')}>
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

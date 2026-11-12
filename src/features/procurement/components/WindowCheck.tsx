import { useCallback, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  WINDOW_CHECK_ADVISORY_TEXT,
  WINDOW_CHECK_NOT_CONFIGURED_TEXT,
  WINDOW_CHECK_STANCE_PHRASE,
  WINDOW_CHECK_VERDICT_LABEL,
  windowCheckCappedMessage,
  type WindowCheck as Check,
  type WindowCheckConfidence,
  type WindowCheckResponse,
  type WindowCheckVerdict,
} from '@shared/procurement/windowCheck'
import { RECOMMENDATION_ACTION_LABEL, type RecommendationAction } from '@shared/procurement/strategy'
import { Button, Chip, Skeleton, type ChipTone } from '../../../ui'
import { fmtDate, fmtNum, fmtUsd } from '../../../design/format'
import { useAssistantUsage } from '../../assistant/api'
import { fmtCost, shortModel } from '../../macro/ai/labels'
import { procErrorMessage, useRequestWindowCheck, useWindowCheck } from '../api'

// "Is this window aligned?" — the advisory AI window check of one strategy card (Stage 10; server:
// server/procurement/ai/windowCheck.ts). Mounted once in the card body (StrategyPage CardBlock): the
// featured card and every later month's card once its row is opened. Decisions: (1) the lookup is free
// and runs only once the card is on screen (a closed <details> around it defers it); a paid check runs
// only on a click, never on mount; (2) without an OpenRouter key the card says so
// (WINDOW_CHECK_NOT_CONFIGURED_TEXT, its settings part a link) and offers no paid button; a card the
// check is not offered on says why in one muted line; (3) a check shows its verdict, the stance the AI
// would take against the card's own action, the thesis, the supporting points each marked in or not in
// the data, the risks, the strongest case against, what would change the call and its confidence, with
// the model, the cost and the data date; (4) a stale check is dimmed with Regenerate and its cost, a
// failed one says why with Regenerate — a fresh one offers none (A1); (5) once the month's AI budget is
// used up — the assistant's usage reads 'capped' (the page's AI panel already loads it; this card reads
// it only when it would draw a paid button) or a click answered 402 — the capped line with the way to
// Settings → Assistant replaces every paid button, a stale check staying on screen, dimmed; (6) a click's
// fresh answer is written into the card's lookup (api.ts), so from then on the lookup is the source and
// a later stale lookup shows dimmed with Regenerate; a capped answer yields to the lookup too, its
// message in place of every paid button (a stale check stays on screen, dimmed); a failed answer is the
// click's own and stays until the next click; (7) it never changes the card and never enters the page's AI summary; (8)
// no role="status" or "alert" here: the card's own outcome line owns the status role, and screen-wide
// alert lookups stay the page's; updates are announced through aria-live instead; (9) an answer this
// component does not know renders nothing, so a page test that serves no fixture for it keeps passing.

const VERDICT_TONE: Record<WindowCheckVerdict, ChipTone> = { aligned: 'strong', partly: 'moderate', not_aligned: 'avoid' }
const CONFIDENCE_TONE: Record<WindowCheckConfidence, ChipTone> = { high: 'strong', moderate: 'moderate', low: 'watch' }
const KNOWN_STATUS = new Set<string>(['fresh', 'stale', 'ineligible', 'failed', 'capped', 'not_configured'])

/** A response this component can draw (anything else renders nothing). */
const isKnown = (x: unknown): x is WindowCheckResponse => typeof x === 'object' && x !== null && KNOWN_STATUS.has(String((x as { status?: unknown }).status))

/** The part of WINDOW_CHECK_NOT_CONFIGURED_TEXT that links to Settings, and the text around it. */
const KEYS_LINK = 'Settings → API keys'
const [NOT_CONFIGURED_LEAD, NOT_CONFIGURED_TAIL] = ((): [string, string] => {
  const at = WINDOW_CHECK_NOT_CONFIGURED_TEXT.indexOf(KEYS_LINK)
  return at < 0 ? [`${WINDOW_CHECK_NOT_CONFIGURED_TEXT} · `, ''] : [WINDOW_CHECK_NOT_CONFIGURED_TEXT.slice(0, at), WINDOW_CHECK_NOT_CONFIGURED_TEXT.slice(at + KEYS_LINK.length)]
})()

/**
 * Whether the card is on screen: always, unless it sits in a closed <details> (a later month's row);
 * then from the moment that row is first opened. A callback ref, so nothing reads a ref during render.
 */
function useOnScreen(): { shown: boolean; ref: (el: HTMLElement | null) => (() => void) | undefined } {
  const [shown, setShown] = useState(false)
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el) return undefined
    const host = el.parentElement?.closest('details') ?? null
    if (!host) {
      setShown(true)
      return undefined
    }
    const sync = () => setShown((s) => s || host.open)
    sync()
    host.addEventListener('toggle', sync)
    return () => host.removeEventListener('toggle', sync)
  }, [])
  return { shown, ref }
}

const costText = (usd: number | null | undefined): string | null => (usd == null ? null : `≈ ${fmtUsd(usd, usd < 0.01 ? 3 : 2)}`)

function AskButton({ label, estimateUsd, model, onClick }: { label: string; estimateUsd: number | null; model: string | null; onClick: () => void }) {
  const cost = costText(estimateUsd)
  return (
    <Button variant="secondary" size="sm" onClick={onClick} title={model ? `OpenRouter · ${model}` : undefined}>
      {label}
      {cost ? ` ${cost}` : ''}
    </Button>
  )
}

/** The month's AI budget is used up: the message and the way to raise the cap. */
const SETTINGS_ASSISTANT = 'Settings → Assistant'

/** The cap message with its "Settings → Assistant" turned into the link (appended when the message does not name it). */
function CappedLine({ message }: { message: string }) {
  const at = message.indexOf(SETTINGS_ASSISTANT)
  const link = (
    <Link to="/settings" className="text-brand underline underline-offset-2">
      {SETTINGS_ASSISTANT}
    </Link>
  )
  return (
    <p className="text-neg-text">
      {at < 0 ? (
        <>
          {message} {link}
        </>
      ) : (
        <>
          {message.slice(0, at)}
          {link}
          {message.slice(at + SETTINGS_ASSISTANT.length)}
        </>
      )}
    </p>
  )
}

function Points({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-2">
      <p className="label">{title}</p>
      <div className="mt-0.5">{children}</div>
    </div>
  )
}

/** One check, as decision 29 lists it. */
function CheckBody({ check, action }: { check: Check; action: RecommendationAction | null }) {
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {check.verdict && <Chip tone={VERDICT_TONE[check.verdict]}>{WINDOW_CHECK_VERDICT_LABEL[check.verdict]}</Chip>}
        {check.stance && (
          <span className="text-foreground">
            AI would {WINDOW_CHECK_STANCE_PHRASE[check.stance]}
            <span className="text-muted"> · {check.agrees ? 'agrees with the card' : `differs from the card${action ? ` (${RECOMMENDATION_ACTION_LABEL[action]})` : ''}`}</span>
          </span>
        )}
      </div>
      {check.thesis && <p className="mt-1.5 text-sm leading-relaxed text-foreground/90">{check.thesis}</p>}
      {check.supporting.length > 0 && (
        <Points title="Supporting">
          <ul className="space-y-1" aria-label="Supporting points">
            {check.supporting.map((p, i) => (
              <li key={i} className="leading-relaxed text-foreground/90">
                {p.text}
                {p.evidence && <span className="text-muted"> — {p.evidence}</span>}{' '}
                {p.onData ? (
                  <Chip tone="neutral" className="align-middle">
                    in the data
                  </Chip>
                ) : (
                  <Chip tone="watch" className="align-middle" title="A figure of this point is not in the server's data or the card">
                    not found in the data
                  </Chip>
                )}
              </li>
            ))}
          </ul>
        </Points>
      )}
      {check.risks.length > 0 && (
        <Points title="Risks">
          <ul className="list-disc space-y-0.5 pl-4 text-muted">
            {check.risks.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </Points>
      )}
      {check.dissent && (
        <Points title="Strongest case against">
          <p className="leading-relaxed text-foreground/90">{check.dissent}</p>
        </Points>
      )}
      {check.watch.length > 0 && (
        <Points title="What would change the call">
          <ul className="list-disc space-y-0.5 pl-4 text-muted">
            {check.watch.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </Points>
      )}
      <p className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-2xs text-muted">
        {check.confidence && <Chip tone={CONFIDENCE_TONE[check.confidence]}>confidence {check.confidence}</Chip>}
        <span className="num">{shortModel(check.model)}</span>
        {check.fallback && (
          <Chip tone="moderate" title="The month's AI spend is over 80% of the cap, so the cheaper fallback model answered">
            Fallback
          </Chip>
        )}
        <span className="num">· cost {fmtCost(check.costUsd)}</span>
        <span>· data through {fmtDate(check.serverAsOf)}</span>
        {check.unsupportedCount > 0 && <span>· {fmtNum(check.unsupportedCount, 0)} not found in the data</span>}
        <span>· {WINDOW_CHECK_ADVISORY_TEXT}</span>
      </p>
    </div>
  )
}

/** The AI window check of one card (header). `action` is the card's, named when the AI's stance differs. */
export function WindowCheck({ recommendationId, action = null }: { recommendationId: number; action?: RecommendationAction | null }) {
  const { shown, ref } = useOnScreen()
  const read = useWindowCheck(recommendationId, shown)
  const gen = useRequestWindowCheck(recommendationId)
  // A click's fresh answer is the lookup's too (header, 6): the lookup wins over it, so a later stale answer shows. The
  // lookup wins over a capped answer as well, so a stale check stays on screen with the capped line in Regenerate's place.
  const clickCapped = gen.data?.status === 'capped' ? gen.data : null
  const data: unknown = gen.data && gen.data.status !== 'fresh' && !clickCapped ? gen.data : (read.data ?? gen.data)
  const known = isKnown(data) ? data : null
  // The budget is read only when the card would draw a paid button (header, 5).
  const offersPaid = shown && (gen.isError || known?.status === 'stale' || known?.status === 'failed')
  const usage = useAssistantUsage(offersPaid)
  const cappedLine = clickCapped ? (
    <CappedLine message={clickCapped.message} />
  ) : offersPaid && usage.data?.state === 'capped' ? (
    <CappedLine message={windowCheckCappedMessage(usage.data.monthSpendUsd, usage.data.capUsd)} />
  ) : null
  // What a click costs and which model answers it: the lookup's stale answer carries both.
  const offer = read.data && isKnown(read.data) && read.data.status === 'stale' ? read.data : null
  const ask = () => gen.mutate({})
  /** A paid button, or the capped line in its place. */
  const paid = (label: string, estimateUsd: number | null, model: string | null): ReactNode => cappedLine ?? <AskButton label={label} estimateUsd={estimateUsd} model={model} onClick={ask} />
  const regenerate = paid('Regenerate', offer?.estimateUsd ?? null, offer?.model ?? null)

  let body: ReactNode = null
  if (!shown) body = null
  else if (gen.isPending) body = <p className="text-muted">Checking this window against the server’s data… usually 10–30 s.</p>
  else if (gen.isError)
    body = (
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-neg-text">The check could not run: {procErrorMessage(gen.error)}</p>
        {paid('Is this window aligned?', offer?.estimateUsd ?? null, offer?.model ?? null)}
      </div>
    )
  else if (data === undefined) body = read.isError ? <p className="text-muted">The window check is unavailable: {procErrorMessage(read.error)}</p> : <Skeleton className="h-3 w-40" />
  else if (known) {
    switch (known.status) {
      case 'not_configured':
        body = (
          <p className="text-muted">
            {NOT_CONFIGURED_LEAD}
            <Link to="/settings" className="text-brand underline underline-offset-2">
              {KEYS_LINK}
            </Link>
            {NOT_CONFIGURED_TAIL}
          </p>
        )
        break
      case 'ineligible':
        body = <p className="text-muted">Not offered: {known.reason}</p>
        break
      case 'capped':
        body = <CappedLine message={known.message} />
        break
      case 'failed':
        body = (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-neg-text">The check failed: {known.check.error ?? 'no reason stored'}</p>
            {regenerate}
          </div>
        )
        break
      case 'fresh':
        body = <CheckBody check={known.check} action={action} />
        break
      case 'stale':
        body = known.check ? (
          <div>
            <div className="mb-1.5 flex flex-wrap items-center gap-2">
              <Chip tone="watch">Stale · data changed since</Chip>
              {regenerate}
            </div>
            <div className="opacity-70">
              <CheckBody check={known.check} action={action} />
            </div>
          </div>
        ) : (
          cappedLine ?? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <AskButton label="Is this window aligned?" estimateUsd={known.estimateUsd} model={known.model} onClick={ask} />
              <span className="text-muted">An AI reading of this card against the server’s data, on a click; advisory, it never changes the card.</span>
            </div>
          )
        )
        break
    }
  }

  return (
    <section ref={ref} aria-label={`AI window check, recommendation ${recommendationId}`} className="no-print ml-2 min-w-0 border-l-2 border-border pl-3 text-xs">
      <p className="label">AI window check</p>
      <div aria-live="polite" className="mt-1 min-w-0">
        {body}
      </div>
    </section>
  )
}

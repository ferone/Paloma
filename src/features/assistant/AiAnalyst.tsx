import { useSyncExternalStore } from 'react'
import { Link, useLocation } from 'react-router-dom'
import clsx from 'clsx'
import { isAxiosError } from 'axios'
import { normalizeRoute, summaryDigest, type AiAnalysis, type AnalystReadResponse } from '@shared/analyst'
import type { NotConfigured } from '@shared/api'
import { useSettings } from '../../store/settings-context'
import { Button, Chip, ErrorNote, NotConfiguredState, Panel, PanelSkeleton, isNotConfigured } from '../../ui'
import { fmtDate, fmtDateTime, fmtNum, fmtUsd } from '../../design/format'
import { fmtCost, shortModel } from '../macro/ai/labels'
import { useAnalystRead, useAssistantUsage, useReadPage } from './api'
import { resolveContext, useAssistant } from './context'
import { fallbackContext } from './starters'

// "What the data says": one panel per page, mounted once per section after the
// page content. It reads the page context the page publishes (the assistant's
// registry) plus the asset in focus; a free lookup on mount shows a cached
// reading, a paid generation happens only on click. Renders nothing outside
// <AssistantProvider> (tests, print views).

export interface AiAnalystProps {
  density?: 'comfortable' | 'dense'
  /**
   * Print a fresh reading (internal committee material only): the reading and its advisory line print,
   * every button and every other state (not configured, waiting, reading, no reading, stale, capped,
   * failed) stays on screen only, so without a fresh reading the printed page has no AI section.
   * Default: the whole panel is no-print.
   */
  printable?: boolean
  className?: string
}

/**
 * Sections whose readings are keyed by the asset in focus; group pages (overview, portfolio, procurement book/report) share
 * one reading — except the Book's Coverage & MTM tab, whose summary reads the ladder of the line in focus (A6).
 */
const ASSET_ROUTE = /^\/(markets|quant|macro|intelligence|procurement\/(requirements|outlook|strategy|book\/coverage))/

export function AiAnalyst(props: AiAnalystProps) {
  const a = useAssistant()
  if (!a) return null
  return <AiAnalystInner {...props} />
}

function AiAnalystInner({ density = 'comfortable', printable = false, className }: AiAnalystProps) {
  const a = useAssistant()!
  const { pathname } = useLocation()
  const { asset } = useSettings()
  const entries = useSyncExternalStore(a.registry.subscribe, a.registry.getSnapshot, a.registry.getSnapshot)
  const ready = entries.some((e) => e.layer === 'page')
  const ctx = resolveContext(entries, fallbackContext(pathname, '', asset))
  const route = normalizeRoute(pathname)
  const assetParam = ASSET_ROUTE.test(route) ? asset : null
  const digest = summaryDigest(ctx.summary)
  const usage = useAssistantUsage()
  const read = useAnalystRead(route, assetParam, digest, ready)
  const gen = useReadPage()

  const request = (force: boolean) => gen.mutate({ route, asset: assetParam ?? undefined, page: { label: ctx.label, summary: ctx.summary }, force })
  // The mutation keeps one result whatever it was asked for; it speaks for this panel only while its request
  // was for the reading on screen (same route, asset and summary). Otherwise a reading generated for gold
  // would stay up after the asset in focus changes to bitcoin.
  const v = gen.variables
  const genIsCurrent = v != null && normalizeRoute(v.route) === route && (v.asset ?? null) === assetParam && summaryDigest(v.page.summary) === digest
  const genData = genIsCurrent ? gen.data : undefined
  const genPending = genIsCurrent && gen.isPending
  const genError = genIsCurrent ? gen.error : null
  const data: AnalystReadResponse | NotConfigured | undefined = genData ?? read.data
  const notConfigured = (data && isNotConfigured(data) && data) || (usage.data && usage.data.configured === false ? { status: 'not_configured' as const, missing: ['OPENROUTER_API_KEY'], message: 'The AI analyst needs an OpenRouter API key. Every figure on this page works without it.' } : null)
  const capped = genError && isAxiosError(genError) && genError.response?.status === 402 ? (genError.response.data as { message?: string; monthSpendUsd?: number; capUsd?: number }) : null
  const analysis: AiAnalysis | null = data && !isNotConfigured(data) && data.status !== 'nothing' ? data.analysis : null
  const stale = data && !isNotConfigured(data) && data.status === 'stale' ? data : null
  const canRead = !notConfigured && ready && !gen.isPending
  // The body below shows a fresh reading exactly when none of the branches ahead of it applies and the
  // answer is 'fresh'; only then does a printable panel print. A stale reading never prints: on paper,
  // without its marker, it would cite figures the page may no longer show.
  const printsReading = printable && !notConfigured && ready && !genPending && !capped && data != null && !isNotConfigured(data) && data.status === 'fresh'

  return (
    <Panel
      density={density}
      eyebrow="AI analyst"
      title="What the data says"
      className={clsx(!printsReading && 'no-print', className)}
      actions={
        analysis && !genPending && !notConfigured ? (
          <Button variant="ghost" size="sm" onClick={() => request(true)} disabled={!canRead} className={printable ? 'no-print' : undefined}>
            Regenerate
          </Button>
        ) : undefined
      }
      provenance={{
        source: 'AI-written from the figures on this page and the platform data behind it · advisory only',
        asOf: analysis?.serverAsOf ?? null,
        note: analysis ? `read ${fmtDateTime(analysis.createdAt)}` : undefined,
      }}
    >
      {notConfigured ? (
        <NotConfiguredState info={notConfigured} />
      ) : !ready ? (
        <p className="text-xs text-muted">Waiting for the page’s data…</p>
      ) : genPending ? (
        <div className="space-y-3">
          <PanelSkeleton rows={4} />
          <p className="text-xs text-muted">Reading this page… usually 10–30 s.</p>
        </div>
      ) : capped ? (
        <p className="text-sm text-neg-text">
          {capped.message ?? 'Monthly AI budget used up.'}{' '}
          <Link to="/settings" className="text-brand underline underline-offset-2">
            Settings → Assistant
          </Link>
        </p>
      ) : data && !isNotConfigured(data) && data.status === 'nothing' ? (
        <p className="text-sm text-muted">{data.message}</p>
      ) : data && !isNotConfigured(data) && data.status === 'failed' ? (
        <ErrorNote error={new Error(data.analysis.error ?? 'The reading failed')} onRetry={() => request(true)} />
      ) : analysis ? (
        <div className={clsx(stale && 'opacity-70')}>
          {stale && (
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Chip tone="watch">Stale · data changed</Chip>
              <ReadButton onClick={() => request(false)} disabled={!canRead} estimateUsd={stale.estimateUsd} model={stale.model} />
            </div>
          )}
          <Reading a={analysis} />
        </div>
      ) : read.isLoading ? (
        <PanelSkeleton rows={3} />
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <ReadButton onClick={() => request(false)} disabled={!canRead} estimateUsd={stale?.estimateUsd ?? null} model={stale?.model ?? usage.data?.model ?? null} />
          <span className="text-xs text-muted">A plain-English reading of the figures on this page, cached until the data changes.</span>
        </div>
      )}
    </Panel>
  )
}

function ReadButton({ onClick, disabled, estimateUsd, model }: { onClick: () => void; disabled: boolean; estimateUsd: number | null; model: string | null }) {
  const cost = estimateUsd != null ? `≈ ${fmtUsd(estimateUsd, estimateUsd < 0.01 ? 3 : 2)}` : null
  return (
    <Button variant="secondary" size="sm" onClick={onClick} disabled={disabled} title={model ? `OpenRouter · ${model}` : undefined}>
      Read this page{cost ? ` ${cost}` : ''}
      {model ? <span className="ml-1 text-muted">with {shortModel(model)}</span> : null}
    </Button>
  )
}

const CONF_TONE = { high: 'strong', medium: 'moderate', low: 'watch' } as const

function Reading({ a }: { a: AiAnalysis }) {
  return (
    <div>
      <p className="text-[15px] font-medium leading-snug text-foreground">{a.headline}</p>
      {a.reading.length > 0 && (
        <ol className="mt-3 space-y-2">
          {a.reading.map((r, i) => (
            <li key={i} className="border-l-2 border-border pl-3 text-sm leading-relaxed text-foreground/90">
              {r.text}
              {(r.numbers.length > 0 || !r.supported) && (
                <span className="ml-1.5 inline-flex flex-wrap gap-1 align-middle">
                  {r.numbers.map((n, j) =>
                    n.onPage ? (
                      <Chip key={j} tone="neutral" className="num normal-case tracking-normal">
                        {n.text}
                      </Chip>
                    ) : (
                      <Chip key={j} tone="watch" title="Not found on this page or in the server data">
                        {n.text} · not on page
                      </Chip>
                    ),
                  )}
                  {!r.supported && <Chip tone="watch">Unsupported</Chip>}
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
      {a.caveats.length > 0 && (
        <div className="mt-3">
          <h3 className="label">Caveats</h3>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs leading-relaxed text-muted">
            {a.caveats.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        </div>
      )}
      {a.watch.length > 0 && (
        <div className="mt-3">
          <h3 className="label">What would change the picture</h3>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs leading-relaxed text-muted">
            {a.watch.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted">
        <Chip tone={CONF_TONE[a.confidence]}>confidence {a.confidence}</Chip>
        <span className="num">{shortModel(a.model)}</span>
        {a.fallback && (
          <Chip tone="moderate" title="Monthly spend is over 80% of the cap, so the cheaper fallback model answered">
            Fallback
          </Chip>
        )}
        {a.serverAsOf && <span>· data through {fmtDate(a.serverAsOf)}</span>}
        <span>· read {fmtDateTime(a.createdAt)}</span>
        <span className="num">· cost {fmtCost(a.costUsd)}</span>
        {a.unsupportedCount > 0 && <span>· {fmtNum(a.unsupportedCount, 0)} unsupported</span>}
        <span>· AI-written, advisory only; cites only figures on this page.</span>
      </div>
    </div>
  )
}

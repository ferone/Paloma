import { useMemo, useState, type ReactNode } from 'react'
import { isModuleDisabled } from '@shared/api'
import { OUTLOOK_HEADLINE_BUCKET, type HorizonBucket, type ValidationStatus } from '@shared/procurement/forecast'
import type { FanView, LeaderboardRow, OutlookView } from '@shared/procurement-views'
import { ModuleDisabledState } from '../../../app/ModuleGate'
import { ChartEmpty, ChartLegend, TimeSeriesChart, monthLabel, type LegendItem, type TBand, type TRefLine, type TSeries, type TooltipRow } from '../../../charts'
import { fmtDate, fmtNum, fmtPct, fmtPerTonne, fmtSigned } from '../../../design/format'
import { ASSET_COLOR, PALETTE } from '../../../design/tokens'
import { Chip, DataTable, EmptyState, ErrorNote, NotConfiguredState, Panel, PanelSkeleton, Segmented, Stat, isNotConfigured, type Column } from '../../../ui'
import { useAssistantContext } from '../../assistant/context'
import { outlookSummary } from '../../assistant/summaries-procurement'
import { procErrorMessage, useOutlook } from '../api'
import { FvaStairstep } from '../components/FvaStairstep'
import { SkillHeatmap } from '../components/SkillHeatmap'
import { useProcurementAsset } from '../hooks'
import { ScrollTabs } from '../ProcurementLayout'
import { OUTLOOK_TABS, tabItems, type OutlookTab } from '../tabs'
import { provenanceNotes } from './book-helpers'
import * as h from './outlook-helpers'

// The Price outlook page: the Outlook tab (the twelve-month fan in USD/t or landed PHP/t with its
// bands, the futures strip and the budget; the reliability read; the regime) and the Scorecard tab
// (skill by horizon, the method leaderboard, forecast value added, the hedgehog of past vintages).
// The layout owns the header, the commodity switch and the AI analyst; the page adds its sub-tabs,
// a strip (the line, origin, data-through date, run, headline gate and the server's notes, the
// lite-mode sentence among them, all as visible text) and the tab body, a pure function of the
// outlook view. Four decisions: every state the server can answer is a sentence in place of the
// chart, never a blank axis — no run, fewer than 96 months, malt (no listed future: a cost
// build-up, so no origin, gate or track record either), no live fan, no landed fan — read from the
// view's structure by outlook-helpers and worded with the server's own sentence; the gate is
// worded as the contract defines it (a bucket's lowest-rRMSE model, pooled) and "futures wins" is
// the finding it is, never alarm copy, while the fan is said to be chosen horizon by horizon with
// the run notes naming what each horizon shows; a figure scored over fewer origins than the gate
// needs is withheld — n only — in the leaderboard as in the heatmap; and the Modeled chip follows
// the landed fan only, the one figure built from modeled legs, so the USD/t fan and the scorecard
// never carry it.

/** A sentence whose backtick spans are commands, rendered as code. */
function Sentence({ text }: { text: string }) {
  return (
    <>
      {h.codeSpans(text).map((part, i) =>
        part.code ? (
          <code key={i} className="num rounded bg-surface-2 px-1 py-px text-foreground">
            {part.text}
          </code>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </>
  )
}

/** The view's own notes (the lite-mode sentence among them), every one visible. */
/** The run's notes: one inline, several behind a disclosure (the Book page's pattern), so the fan leads the page; the gate's finding is restated under the fan. */
function ServerNotes({ notes }: { notes: string[] }) {
  if (notes.length === 0) return null
  const list = (
    <ul aria-label="Run notes" className="space-y-0.5">
      {notes.map((n, i) => (
        <li key={i}>
          <Sentence text={n} />
        </li>
      ))}
    </ul>
  )
  if (notes.length === 1) return <div className="basis-full text-2xs">{list}</div>
  return (
    <details className="basis-full text-2xs">
      <summary className="cursor-pointer hover:text-foreground">Run notes ({notes.length})</summary>
      <div className="mt-1">{list}</div>
    </details>
  )
}

function GateChip({ status, bucket }: { status: ValidationStatus; bucket: HorizonBucket }) {
  return (
    <Chip tone={h.GATE_TONE[status]} title={h.gateTitle(status, bucket)}>
      {`${h.BUCKET_LABEL[bucket]} · ${h.GATE_LABEL[status]}`}
    </Chip>
  )
}

/** The gate of every served bucket and the one-paragraph finding. */
function GateRow({ view }: { view: OutlookView }) {
  const gate = h.gateRead(view)
  return (
    <div className="space-y-1.5">
      {gate.buckets.length > 0 && (
        <div className="flex flex-wrap gap-1.5" aria-label="Promotion gate by horizon bucket" role="group">
          {gate.buckets.map((b) => (
            <GateChip key={b.bucket} status={b.status} bucket={b.bucket} />
          ))}
        </div>
      )}
      <p className="text-xs text-foreground">{gate.finding}</p>
    </div>
  )
}

/** A state in place of a chart: the page's title and the server's sentences. */
function StateBody({ title, body }: { title: string; body: string[] }) {
  return (
    <EmptyState compact title={title}>
      {body.map((s, i) => (
        <p key={i} className="mt-1 first:mt-0">
          <Sentence text={s} />
        </p>
      ))}
    </EmptyState>
  )
}

/** The strip under the page tabs. A line whose asset lists no future (malt) has no forecast origin and no gate: neither is shown. */
function OutlookStrip({ view }: { view: OutlookView }) {
  const shared = h.sharedRunLines(view)
  const contract = h.contractName(view.asset)
  const forecast = h.hasListedFuture(view.asset)
  const origin = forecast ? h.originMonth(view.origin) : null
  const stray = h.strayReason(view)
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted">
      <span className="label">{origin ? `${h.lineLabel(view.line)} · origin ${monthLabel(origin)}` : h.lineLabel(view.line)}</span>
      <span>
        Data through <span className="num text-foreground">{fmtDate(view.dataThrough)}</span>
      </span>
      <span>{contract ?? 'No listed future'}</span>
      {view.runId != null && <span className="num">{`run #${view.runId}`}</span>}
      {view.ensembleVersion && (
        <span className="num break-all" title={view.ensembleVersion}>
          {h.ensembleVersionLabel(view.ensembleVersion)}
        </span>
      )}
      {shared.length > 0 && <span>{`${shared.map(h.lineLabel).join(', ')} ${shared.length === 1 ? 'reads' : 'read'} the same run`}</span>}
      {forecast && <GateChip status={view.validation} bucket={OUTLOOK_HEADLINE_BUCKET} />}
      <ServerNotes notes={[...provenanceNotes(view.provenance.note), ...(stray ? [stray] : [])]} />
    </div>
  )
}

// ── Outlook tab ─────────────────────────────────────────────────────────────

/** `showUnit`: the eyebrow carries something else (sugar's world-reference note), so the caption names the unit. */
function FanChart({ view, fan, unit, showUnit }: { view: OutlookView; fan: FanView; unit: h.FanUnit; showUnit: boolean }) {
  const color = ASSET_COLOR[view.asset]
  const fmt = h.fanFormat(unit)
  const axis = h.fanAxisFormat(unit)
  const q = fan.forecast
  const landed = unit === 'landedPhpT'
  const stripLabel = landed ? 'Futures strip, landed' : 'Futures strip'
  const series: TSeries[] = [
    { key: 'history', label: 'Observed', values: fan.history, color, width: 1.6 },
    { key: 'p50', label: 'P50 forecast', values: q.p50, color, dash: '5 3' },
  ]
  if (fan.futuresStrip) series.push({ key: 'strip', label: stripLabel, values: fan.futuresStrip, color: PALETTE.muted, dash: '2 3' })
  const bands: TBand[] = [
    { key: 'p10p90', upper: q.p90, lower: q.p10, color, opacity: 0.1 },
    { key: 'p25p75', upper: q.p75, lower: q.p25, color, opacity: 0.18 },
  ]
  const refLines: TRefLine[] = fan.budget != null ? [{ value: fan.budget, label: 'Budget', color: PALETTE.brand }] : []
  const range = (lo: number | null, hi: number | null) => (lo != null && hi != null ? `${axis(lo)} – ${axis(hi)}` : null)
  const tooltipExtra = (i: number): TooltipRow[] => {
    const rows: TooltipRow[] = []
    const outer = range(q.p10[i], q.p90[i])
    const inner = range(q.p25[i], q.p75[i])
    if (outer) rows.push({ label: 'P10 – P90', value: outer })
    if (inner) rows.push({ label: 'P25 – P75', value: inner })
    return rows
  }
  const start = h.forecastStart(fan, view.origin)
  const months = h.forecastMonths(fan, view.origin)
  const legend: LegendItem[] = [
    { label: 'Observed', color },
    { label: 'P50 forecast', color, dash: true },
    { label: 'P10–P90 and P25–P75 bands', color, area: true },
    ...(fan.futuresStrip ? [{ label: stripLabel, color: PALETTE.muted, dash: true }] : []),
    ...(fan.budget != null ? [{ label: `Budget ${fmt(fan.budget)}`, color: PALETTE.brand, dash: true }] : []),
  ]
  const ariaLabel = `${h.assetLabel(view.asset)} in ${h.FAN_UNIT_LABEL[unit]}: ${h.observedMonths(fan)} observed months, then a ${months}-month fan${months > 0 ? ` from ${monthLabel(fan.dates[start])} to ${monthLabel(fan.dates[fan.dates.length - 1])}` : ''}`
  return (
    <figure>
      <TimeSeriesChart dates={h.chartDates(fan.dates)} series={series} bands={bands} refLines={refLines} height={260} yFormat={axis} tooltipExtra={tooltipExtra} ariaLabel={ariaLabel} />
      <ChartLegend items={legend} />
      <figcaption className="mt-2 space-y-1 text-2xs text-muted">
        {showUnit && <p>{fan.unit}</p>}
        <p className="text-xs text-foreground">{h.coverageSentence(fan)}</p>
        {fan.budget == null && <p>{h.budgetMissing(unit)}</p>}
        {!fan.futuresStrip && <p>No futures strip is served for these months.</p>}
        {landed && <p>{h.LANDED_NOTE}</p>}
      </figcaption>
    </figure>
  )
}

function FanPanel({ view, unit, onUnit }: { view: OutlookView; unit: h.FanUnit; onUnit: (u: h.FanUnit) => void }) {
  const read = h.fanRead(view, unit)
  const world = h.worldReferenceNote(view)
  const anyFan = view.fans.usdT != null || view.fans.landedPhpT != null
  const eyebrow = world ?? (read.kind === 'fan' ? read.fan.unit : (h.contractName(view.asset) ?? 'No listed future'))
  return (
    <Panel
      density="dense"
      title="Twelve-month fan"
      eyebrow={eyebrow}
      actions={
        anyFan ? (
          <>
            <Segmented ariaLabel="Fan unit" value={unit} onChange={onUnit} options={h.FAN_UNITS} />
            {unit === 'landedPhpT' && read.kind === 'fan' && (
              <Chip tone="modeled" title={h.LANDED_NOTE}>
                Landed legs modeled
              </Chip>
            )}
          </>
        ) : undefined
      }
      provenance={{ source: view.provenance.source, asOf: view.dataThrough }}
    >
      {read.kind === 'fan' ? <FanChart view={view} fan={read.fan} unit={unit} showUnit={world != null} /> : <StateBody title={read.title} body={read.body} />}
      {read.kind === 'fan' && (
        <div className="mt-3 border-t border-border pt-2">
          <GateRow view={view} />
          <p className="mt-1 text-2xs text-muted">{h.FAN_RULE}</p>
        </div>
      )}
    </Panel>
  )
}

function ReliabilityPanel({ view }: { view: OutlookView }) {
  const read = h.reliabilityRead(view)
  const r = view.reliability
  return (
    <Panel density="dense" title="Reliability" eyebrow={`At h = ${r.h} months · USD/t · rolling-origin backtest`} provenance={{ source: view.provenance.source, asOf: view.dataThrough }}>
      {read.kind === 'none' ? (
        <EmptyState compact title={read.title}>
          {read.text}
        </EmptyState>
      ) : read.kind === 'building' ? (
        <EmptyState compact title={read.title}>
          {h.buildingText(view.requiredOrigins, r.h)}
        </EmptyState>
      ) : read.kind === 'missing' ? (
        <EmptyState compact title={read.title}>
          Enough origins are scored, but the view carries no reliability figure for the method shown at h = {r.h}.
        </EmptyState>
      ) : (
        <>
          {read.sentence && <p className="text-[15px] font-medium text-foreground">{read.sentence}</p>}
          <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
            <Stat size="sm" label="RMSE" value={fmtPerTonne(r.rmse, 'USD')} hint={`Out of sample at h = ${r.h}`} />
            <Stat size="sm" label="90% band" value={r.band90 == null ? '—' : `±${fmtPerTonne(r.band90, 'USD')}`} hint="Mean half-width of the 5–95% band" />
            <Stat size="sm" label="Years above · below" value={h.yearsText(r) ?? '—'} hint="December outcomes above P95 · below P5" />
          </div>
        </>
      )}
    </Panel>
  )
}

const REGIME_COLUMNS: Column<OutlookView['regime']['errorByRegime'][number]>[] = [
  { key: 'regime', header: 'ENSO regime', cell: (r) => h.regimeLabel(r.regime), sortValue: (r) => r.regime },
  { key: 'mae', header: 'MAE, USD/t', numeric: true, cell: (r) => fmtPerTonne(r.mae, 'USD'), sortValue: (r) => r.mae },
  { key: 'n', header: 'n', numeric: true, cell: (r) => fmtNum(r.n, 0), sortValue: (r) => r.n },
]

/**
 * The market state as of the view's as-of date: the server reads ENSO, the stocks-to-use tercile and the release calendar
 * at the as-of, after the forecast origin, so the panel never calls it the state the forecast starts from. The error table
 * under it is the backtest's track record by the ENSO phase at each origin, captioned apart from that state.
 */
function RegimePanel({ view }: { view: OutlookView }) {
  const { enso, stocksToUseTercile, flags, errorByRegime } = view.regime
  return (
    <Panel density="dense" title="Regime" eyebrow={h.regimeEyebrow(view)} provenance={{ source: h.regimeSource(view) }}>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs">
        <dt className="label pt-px">ENSO</dt>
        <dd className="text-foreground">{enso || '—'}</dd>
        <dt className="label pt-px">US stocks-to-use</dt>
        <dd>
          {stocksToUseTercile ? (
            <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <Chip tone="neutral">{h.TERCILE_LABEL[stocksToUseTercile]}</Chip>
              <span className="text-muted">latest WASDE vintage within its own history</span>
            </span>
          ) : (
            <span className="text-muted">{h.NO_TERCILE_TEXT}</span>
          )}
        </dd>
      </dl>
      {flags.length > 0 ? (
        <ul className="mt-3 divide-y divide-border/60 text-xs" aria-label="Release and policy flags">
          {flags.map((f, i) => (
            <li key={i} className="py-1.5 text-foreground">
              {f}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-xs text-muted">{h.noRegimeFlagText(view)}</p>
      )}
      <div className="mt-3">
        <DataTable dense columns={REGIME_COLUMNS} rows={errorByRegime} rowKey={(r) => r.regime} caption="Backtest error by ENSO regime" empty="No error by regime scored yet." />
        {errorByRegime.length > 0 && <p className="mt-1.5 text-2xs text-muted">{h.REGIME_ERROR_NOTE}</p>}
      </div>
    </Panel>
  )
}

function OutlookTabBody({ view, unit, onUnit }: { view: OutlookView; unit: h.FanUnit; onUnit: (u: h.FanUnit) => void }) {
  return (
    <>
      <FanPanel view={view} unit={unit} onUnit={onUnit} />
      <div className="grid gap-4 lg:grid-cols-2">
        <ReliabilityPanel view={view} />
        <RegimePanel view={view} />
      </div>
    </>
  )
}

// ── Scorecard tab ───────────────────────────────────────────────────────────

function SkillPanel({ view }: { view: OutlookView }) {
  const [benchmark, setBenchmark] = useState<h.SkillBenchmark>('futures')
  const [metric, setMetric] = useState<h.SkillMetric>('rrmse')
  const grid = h.skillGridOf(view, benchmark, metric)
  const served = h.servedGrids(view)
  return (
    <Panel
      density="dense"
      title="Skill by horizon"
      eyebrow="The ensemble out of sample · one row per line with a run"
      actions={
        <>
          <Segmented ariaLabel="Skill benchmark" value={benchmark} onChange={setBenchmark} options={h.SKILL_BENCHMARKS} />
          <Segmented ariaLabel="Skill metric" value={metric} onChange={setMetric} options={h.SKILL_METRICS} />
        </>
      }
      provenance={{ source: view.provenance.source, asOf: view.dataThrough }}
    >
      {grid ? (
        <SkillHeatmap grid={grid} minOrigins={view.requiredOrigins} />
      ) : served ? (
        <EmptyState compact title={`No ${h.gridName(benchmark, metric)} grid is served`}>
          The view serves {served}.
        </EmptyState>
      ) : (
        <EmptyState compact title="No skill scored yet">
          A line gets a row once its backtest is stored: each cell is the ensemble scored out of sample against the benchmark at that horizon.
        </EmptyState>
      )}
      <div className="mt-3">{h.hasListedFuture(view.asset) ? <GateRow view={view} /> : <p className="text-xs text-muted">{h.noForecastText(view)}</p>}</div>
    </Panel>
  )
}

/**
 * The leaderboard's columns at the view's floor of scored origins: a row scored over fewer origins
 * shows its method and n only — every figure a dash with the count on hover, sorted last (the
 * heatmap's rule for a thin cell, and the one ordering rule of outlook-helpers byRrmse).
 */
function leaderboardColumns(required: number): Column<LeaderboardRow>[] {
  const thin = (r: LeaderboardRow) => h.isThin(r.n, required)
  const figure = (r: LeaderboardRow, node: ReactNode): ReactNode =>
    thin(r) ? (
      <span className="text-faint" title={`Withheld: ${r.n} of ${required} origins scored — track record building`}>
        —
      </span>
    ) : (
      node
    )
  const sortable = (r: LeaderboardRow, v: number | null): number | null => (thin(r) ? null : v)
  return [
    {
      key: 'method',
      header: 'Method',
      cell: (r) => (
        <div>
          <div className="whitespace-nowrap text-foreground">{h.methodLabel(r.method)}</div>
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-2xs text-faint">
            <span className="num">{r.method}</span>
            <span>· {h.FAMILY_LABEL[r.family] ?? r.family}</span>
            {r.family === 'tsfm' &&
              (r.cleanWindow ? (
                <Chip tone="strong" title="Every origin is after the weights’ release">
                  Clean window
                </Chip>
              ) : (
                <Chip tone="watch" title="Origins before the weights’ release may sit inside the model’s training data">
                  Before release
                </Chip>
              ))}
          </div>
        </div>
      ),
      sortValue: (r) => r.method,
    },
    {
      key: 'rrmse',
      header: 'rRMSE vs futures',
      numeric: true,
      cell: (r) =>
        figure(
          r,
          <span className="whitespace-nowrap" title={r.method === 'futures' ? 'The benchmark itself: rRMSE 1 by definition' : undefined}>
            {fmtNum(r.rrmseVsFutures, 2)}
            {r.ci && <span className="text-faint">{` [${fmtNum(r.ci[0], 2)}, ${fmtNum(r.ci[1], 2)}]`}</span>}
          </span>,
        ),
      sortValue: (r) => h.leaderSortValue(r, required),
    },
    { key: 'crps', header: 'CRPS skill', numeric: true, cell: (r) => figure(r, fmtSigned(r.crpsSkill, 2)), sortValue: (r) => sortable(r, r.crpsSkill) },
    {
      key: 'cover',
      header: 'Cover 80 / 90',
      numeric: true,
      cell: (r) => figure(r, <span className="whitespace-nowrap">{`${fmtPct(r.coverage80, 0)} / ${fmtPct(r.coverage90, 0)}`}</span>),
      sortValue: (r) => sortable(r, r.coverage80),
    },
    { key: 'winkler', header: 'Winkler 90', numeric: true, cell: (r) => figure(r, fmtNum(r.winkler90, 1)), sortValue: (r) => sortable(r, r.winkler90) },
    {
      key: 'hit',
      header: 'Hit rate (PT p)',
      numeric: true,
      cell: (r) =>
        figure(
          r,
          <span className="whitespace-nowrap">
            {fmtPct(r.hitRate, 0)}
            {r.ptP != null && <span className="text-faint">{` (${fmtNum(r.ptP, 2)})`}</span>}
          </span>,
        ),
      sortValue: (r) => sortable(r, r.hitRate),
    },
    { key: 'dm', header: 'DM p (HLN)', numeric: true, cell: (r) => figure(r, fmtNum(r.dmP, 2)), sortValue: (r) => sortable(r, r.dmP) },
    { key: 'n', header: 'n', numeric: true, cell: (r) => <span className={thin(r) ? 'text-muted' : undefined}>{fmtNum(r.n, 0)}</span>, sortValue: (r) => r.n },
  ]
}

function LeaderboardPanel({ view }: { view: OutlookView }) {
  const required = view.requiredOrigins
  const columns = useMemo(() => leaderboardColumns(required), [required])
  const rows = useMemo(() => h.byRrmse(view.leaderboard, required), [view.leaderboard, required])
  const noChronos = view.leaderboard.length > 0 && !view.leaderboard.some((r) => r.method === 'chronos')
  const anyThin = view.leaderboard.some((r) => h.isThin(r.n, required))
  return (
    <Panel
      density="dense"
      title="Method leaderboard"
      eyebrow={`${h.BUCKET_LABEL[OUTLOOK_HEADLINE_BUCKET]} bucket · expanding window · sorted by rRMSE vs futures`}
      provenance={{ source: view.provenance.source, asOf: view.dataThrough }}
    >
      <DataTable dense columns={columns} rows={rows} rowKey={(r) => r.method} initialSort={{ key: 'rrmse', dir: 'asc' }} caption="Method leaderboard" empty="No method scored yet." />
      <p className="mt-2 text-2xs text-muted">{h.OVERLAP_NOTE}</p>
      {anyThin && <p className="mt-1 text-2xs text-muted">{`A row scored over fewer than ${required} origins shows n only: its figures are withheld until its own count reaches ${required}.`}</p>}
      {view.leaderboard.length > 0 && <p className="mt-1 text-2xs text-muted">{`Licences: ${h.licenceLine(view.leaderboard, required)}.`}</p>}
      {noChronos && <p className="mt-1 text-2xs text-muted">No Chronos-2 row: the foundation model was not run.</p>}
      {view.trackRecordBuilding && (
        <p className="mt-1 text-2xs text-foreground">{`Track record building: ${view.scoredOrigins} of ${required} origins scored at h = ${view.reliability.h} — a model is promoted only at a horizon with at least ${required} scored origins.`}</p>
      )}
    </Panel>
  )
}

function FvaPanel({ view }: { view: OutlookView }) {
  const buckets = h.fvaBuckets(view.fva)
  const [picked, setPicked] = useState<HorizonBucket | null>(null)
  const bucket = picked && buckets.includes(picked) ? picked : h.defaultFvaBucket(buckets)
  return (
    <Panel
      density="dense"
      title="Forecast value added"
      eyebrow="MAE of each step of the process · USD/t · expanding window"
      actions={buckets.length > 1 && bucket ? <Segmented ariaLabel="Value-added horizon bucket" value={bucket} onChange={setPicked} options={buckets.map((b) => ({ value: b, label: h.BUCKET_LABEL[b] }))} /> : undefined}
      provenance={{ source: view.provenance.source, asOf: view.dataThrough }}
    >
      <FvaStairstep steps={view.fva} unit="USD/t" bucket={bucket ?? undefined} />
      {view.fva.length > 0 && <p className="mt-1 text-2xs text-muted">{h.FVA_NOTE}</p>}
    </Panel>
  )
}

/** The hedgehog: the latest backtest vintages (at most HEDGEHOG_BACKTEST_MAX) and every live vintage — said in the eyebrow, the label and the caption, never "every vintage". */
function HedgehogPanel({ view }: { view: OutlookView }) {
  const hh = view.hedgehog
  const color = ASSET_COLOR[view.asset]
  const drawable = hh.dates.length > 1 && hh.vintages.length > 0
  const n = hh.vintages.length
  return (
    <Panel
      density="dense"
      title="Track record (hedgehog)"
      eyebrow={`P50 paths of up to ${h.HEDGEHOG_BACKTEST_MAX} latest backtest vintages and every live vintage · USD/t`}
      provenance={{ source: view.provenance.source, asOf: view.dataThrough }}
    >
      {drawable ? (
        <figure>
          <TimeSeriesChart
            dates={h.chartDates(hh.dates)}
            series={[
              ...hh.vintages.map((v, i): TSeries => ({ key: `vintage-${i}`, label: `Vintage ${monthLabel(v.origin)}`, values: v.values, color: PALETTE.muted, opacity: 0.45, width: 1, quiet: true })),
              { key: 'realised', label: 'Realised', values: hh.realised, color, width: 1.8 },
            ]}
            height={240}
            yFormat={h.fanAxisFormat('usdT')}
            ariaLabel={`${n} forecast ${n === 1 ? 'vintage' : 'vintages'} (${h.HEDGEHOG_SCOPE}) against the realised path, ${monthLabel(hh.dates[0])} to ${monthLabel(hh.dates[hh.dates.length - 1])}`}
          />
          <ChartLegend
            items={[
              { label: 'Realised', color },
              { label: `${n} forecast ${n === 1 ? 'vintage' : 'vintages'} (P50 paths)`, color: PALETTE.muted, faint: true },
            ]}
          />
          <figcaption className="mt-1 text-2xs text-muted">{`The chart holds ${h.HEDGEHOG_SCOPE}; the run notes give the counts. Systematic bias shows as vintages fanning to one side of the realised path.`}</figcaption>
        </figure>
      ) : (
        <ChartEmpty height={160}>No forecast vintage yet: each backtest origin and each live forecast adds one P50 path here.</ChartEmpty>
      )}
    </Panel>
  )
}

function ScorecardTabBody({ view }: { view: OutlookView }) {
  const state = h.lineState(view)
  return (
    <>
      <SkillPanel view={view} />
      {state.kind === 'blocked' ? (
        <Panel density="dense" title="Method leaderboard" eyebrow={h.lineLabel(view.line)} provenance={{ source: view.provenance.source, asOf: view.dataThrough }}>
          <StateBody title={state.title} body={state.body} />
          {!state.noFuture && <p className="text-center text-2xs text-muted">{`Track record: ${view.scoredOrigins} of ${view.requiredOrigins} origins scored. The value-added stairstep and the hedgehog follow the backtest.`}</p>}
        </Panel>
      ) : (
        <>
          <LeaderboardPanel view={view} />
          <FvaPanel view={view} />
          <HedgehogPanel view={view} />
        </>
      )}
    </>
  )
}

export default function OutlookPage({ tab }: { tab: OutlookTab }) {
  const asset = useProcurementAsset()
  const q = useOutlook(asset)
  const view = h.isOutlookView(q.data) ? q.data : null
  const [picked, setPicked] = useState<h.FanUnit | null>(null)
  const unit = picked ?? (view ? h.defaultFanUnit(view) : 'usdT')
  useAssistantContext(() => (view ? outlookSummary(view, unit, tab) : null), [view, unit, tab])

  let body: ReactNode
  if (q.isPending) body = <PanelSkeleton rows={8} />
  else if (q.isError) {
    const data = (q.error as { response?: { data?: unknown } } | null)?.response?.data
    body = isModuleDisabled(data) ? <ModuleDisabledState module="procurement" /> : <ErrorNote error={new Error(procErrorMessage(q.error))} onRetry={() => q.refetch()} />
  } else if (isNotConfigured(q.data)) body = <NotConfiguredState info={q.data} />
  else if (!view) body = <ErrorNote error={new Error('The server answered without an outlook view')} onRetry={() => q.refetch()} />
  else body = tab === 'outlook' ? <OutlookTabBody view={view} unit={unit} onUnit={setPicked} /> : <ScorecardTabBody view={view} />

  return (
    <div className="space-y-4">
      <ScrollTabs items={tabItems('/procurement/outlook', OUTLOOK_TABS)} tight />
      {view && <OutlookStrip view={view} />}
      {body}
    </div>
  )
}

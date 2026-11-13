import { PROC_COMMODITIES, TIER_LABEL, type SourceRef } from '@shared/procurement'
import type { CoefficientView, DemandScorecardRow, DriverSeries, RequirementsView, SeasonalityPrior } from '@shared/procurement-views'
import { UNIVERSE } from '@shared/universe'
import { ChartEmpty, TimeSeriesChart } from '../../../charts'
import { fmtDate, fmtNum, fmtPct, fmtPctSigned } from '../../../design/format'
import { PALETTE } from '../../../design/tokens'
import { Chip, DataTable, EmptyState, Panel, type Column } from '../../../ui'
import { ModeledFigure } from '../components/ModeledFigure'
import { TIER_TONE, fmtByUnit } from '../components/units'
import { SCORECARD_MIN_QUARTERS, driverFormat, driverNotesOf, driverThrough, driversEmpty, priorProfile } from './requirements-helpers'

// The Drivers tab of the Requirements page: the seasonal priors of the volume model, the driver
// series stored for the commodity's lines, the technical coefficients with their "Ask SMC"
// questions (each value opens its own derivation, coef:<id>, where the CFO override lives) and
// the demand scorecard. Four decisions: a prior's state is text chips (Applied / Not applied /
// Unverified), not a checkbox — no endpoint toggles a prior and a dead control would lie; the
// scorecard stays an explicit "track record building" sentence below the quarter floor rather
// than a table of em dashes; a driver series is charted only when the server serves it, and
// everything else is said in the server's own sentences (view.driverNotes: what is not loaded
// with the command that loads it, what a refresh that ran left empty, what is stored only after
// the as-of, which line has no free series and why) as visible text — the body of the empty
// state when no panel is served (its title and footer worded by those sentences, so "no data
// yet" never stands beside "later points are stored"), a note under the grid otherwise — never
// as an empty chart (a series holding a single observation prints that figure in words, because
// a line needs two points and blank axes would read as missing data); and a driver panel is
// dated on its own last observation, never on the view's as-of, while the copy makes no claim
// about what the requirement model reads: the charts are the stored series, nothing more.

export function SourceLine({ s }: { s: SourceRef }) {
  return (
    <span className="text-2xs text-muted">
      {s.url ? (
        <a href={s.url} target="_blank" rel="noreferrer" className="underline decoration-dotted underline-offset-2 hover:text-brand">
          {s.name}
        </a>
      ) : (
        s.name
      )}
      {s.date && <span className="text-faint"> · {fmtDate(s.date)}</span>}
    </span>
  )
}

function TierChip({ tier }: { tier: SeasonalityPrior['tier'] }) {
  return (
    <Chip tone={TIER_TONE[tier]} title={TIER_LABEL[tier]}>
      {tier}
    </Chip>
  )
}

const PRIOR_COLUMNS: Column<SeasonalityPrior>[] = [
  {
    key: 'prior',
    header: 'Prior',
    cell: (p) => (
      <div>
        <div className="text-foreground">{p.label}</div>
        <div className="num text-2xs text-faint">{p.id}</div>
      </div>
    ),
  },
  {
    key: 'profile',
    header: 'Index profile',
    cell: (p) => {
      const profile = priorProfile(p)
      if (!profile) return <span className="text-faint">—</span>
      return (
        <span className="num flex flex-wrap gap-x-2 text-2xs text-muted">
          {profile.heads.map((h, i) => (
            <span key={h} className="whitespace-nowrap">
              {h} <span className="text-foreground">{fmtNum(profile.values[i], 3)}</span>
            </span>
          ))}
        </span>
      )
    },
  },
  { key: 'source', header: 'Source', cell: (p) => <SourceLine s={p.source} /> },
  { key: 'tier', header: 'Tier', cell: (p) => <TierChip tier={p.tier} /> },
  {
    key: 'state',
    header: 'State',
    cell: (p) => (
      <span className="inline-flex flex-wrap gap-1">
        <Chip tone="neutral">{p.enabled ? 'Applied' : 'Not applied'}</Chip>
        {p.unverified && (
          <Chip tone="watch" title="Unverified — an analyst assumption until it is sourced; verify before relying on it">
            Unverified
          </Chip>
        )}
      </span>
    ),
  },
]

function DriverPanel({ d, index }: { d: DriverSeries; index: number }) {
  const points = d.points
  return (
    <Panel density="dense" title={d.label} eyebrow={`${d.unit} · ${d.frequency}`} provenance={{ source: d.source.name, asOf: driverThrough(d), note: d.job ? `refreshed by ${d.job}` : 'static input' }}>
      {points.length === 0 ? (
        <ChartEmpty height={200}>Not fetched yet · Data Center → Jobs → {d.job ?? 'static input'}</ChartEmpty>
      ) : points.length === 1 ? (
        <ChartEmpty height={200}>
          <span>
            One observation so far: <span className="num text-foreground">{fmtByUnit(points[0].value, d.unit)}</span> on {fmtDate(points[0].date)} · charted from the second
          </span>
        </ChartEmpty>
      ) : (
        <TimeSeriesChart
          dates={points.map((p) => p.date)}
          series={[{ key: d.id, label: `${d.label} (${d.unit})`, values: points.map((p) => p.value), color: PALETTE.series[index % PALETTE.series.length] }]}
          height={200}
          yFormat={driverFormat}
          ariaLabel={`${d.label}, ${d.unit}, ${d.frequency}, ${points.length} points through ${fmtDate(points[points.length - 1].date)}`}
        />
      )}
      {d.source.url && (
        <p className="mt-1">
          <SourceLine s={d.source} />
        </p>
      )}
    </Panel>
  )
}

const COEFFICIENT_COLUMNS: Column<CoefficientView>[] = [
  {
    key: 'coefficient',
    header: 'Coefficient',
    cell: (c) => (
      <div>
        <div className="flex flex-wrap items-center gap-1.5 text-foreground">
          {c.label}
          {c.askSmc && (
            <Chip tone="watch" title={c.askSmcQuestion ?? 'The client can replace this estimate with its own figure'}>
              Ask SMC
            </Chip>
          )}
        </div>
        <div className="num text-2xs text-faint">{c.id}</div>
        {c.askSmc && c.askSmcQuestion && <div className="mt-0.5 max-w-sm text-2xs text-muted">{c.askSmcQuestion}</div>}
      </div>
    ),
  },
  {
    key: 'value',
    header: 'Value',
    numeric: true,
    // The same shape on every row: the value over its chip, both right-aligned, the value never broken. The parent's
    // child variants restack ModeledFigure's own row (they outrank its classes), so its button and chip are unchanged.
    cell: (c) => (
      <span className="inline-block whitespace-nowrap [&>span]:flex-col [&>span]:items-end [&>span]:gap-1">
        <ModeledFigure value={c.profile ? `${c.profile.length}-point index` : fmtByUnit(c.value, c.unit)} state={c.state} derivationId={`coef:${c.id}`} />
      </span>
    ),
    sortValue: (c) => c.value,
  },
  { key: 'range', header: 'Range', numeric: true, cell: (c) => (c.range ? <span className="whitespace-nowrap">{`${fmtByUnit(c.range[0], c.unit)} – ${fmtByUnit(c.range[1], c.unit)}`}</span> : '—') },
  { key: 'tier', header: 'Tier', cell: (c) => <TierChip tier={c.tier} />, sortValue: (c) => c.tier },
  { key: 'source', header: 'Source', cell: (c) => <SourceLine s={c.source} /> },
]

const SCORECARD_COLUMNS: Column<DemandScorecardRow>[] = [
  { key: 'line', header: 'Line · horizon', cell: (r) => `${PROC_COMMODITIES[r.line].short} · ${r.horizonQ}Q ahead`, sortValue: (r) => `${r.line}-${r.horizonQ}` },
  { key: 'wape', header: 'WAPE', numeric: true, cell: (r) => fmtPct(r.wape, 1), sortValue: (r) => r.wape },
  { key: 'bias', header: 'Bias', numeric: true, cell: (r) => fmtPctSigned(r.bias, 1), sortValue: (r) => r.bias },
  {
    key: 'mase',
    header: 'MASE vs seasonal naive',
    numeric: true,
    cell: (r) => (
      <span className="inline-flex items-center gap-1.5">
        {fmtNum(r.maseVsSeasonalNaive, 2)}
        {r.maseVsSeasonalNaive != null && r.maseVsSeasonalNaive < 1 && <Chip tone="strong">Beats naive</Chip>}
      </span>
    ),
    sortValue: (r) => r.maseVsSeasonalNaive,
  },
  { key: 'cov', header: '80% band coverage', numeric: true, cell: (r) => fmtPct(r.coverage80, 0), sortValue: (r) => r.coverage80 },
  { key: 'n', header: 'Origins', numeric: true, cell: (r) => fmtNum(r.nOrigins, 0), sortValue: (r) => r.nOrigins },
]

/** The server's sentences for what is not charted, one per line, as plain visible text. */
function DriverNotes({ notes }: { notes: readonly string[] }) {
  return (
    <div className="space-y-1">
      {notes.map((n) => (
        <p key={n}>{n}</p>
      ))}
    </div>
  )
}

export function RequirementsDrivers({ view }: { view: RequirementsView }) {
  const { asOf } = view
  const notes = driverNotesOf(view)
  const empty = driversEmpty(view.lines, UNIVERSE[view.asset]?.label ?? view.asset, notes)
  return (
    <>
      <Panel density="dense" title="Seasonality priors" eyebrow="Index profiles of the volume model" provenance={{ source: 'Seasonal indices of the volume model (coefficient profiles)', asOf, modeled: true }}>
        <DataTable dense columns={PRIOR_COLUMNS} rows={view.priors} rowKey={(p) => p.id} caption="Seasonality priors" empty="No seasonal prior applies to this commodity's lines." />
      </Panel>

      {view.drivers.length === 0 ? (
        <Panel density="dense" title="Driver series" eyebrow="Demand drivers" provenance={empty.provenance}>
          <EmptyState compact title={empty.title}>
            {notes.length > 0 ? <DriverNotes notes={notes} /> : "No series and no note were served for this commodity's lines."}
          </EmptyState>
        </Panel>
      ) : (
        <div>
          <div className="grid gap-4 md:grid-cols-2">
            {view.drivers.map((d, i) => (
              <DriverPanel key={d.id} d={d} index={i} />
            ))}
          </div>
          {notes.length > 0 && (
            <div role="note" aria-label="Driver series not shown" className="mt-2 text-2xs text-muted">
              <DriverNotes notes={notes} />
            </div>
          )}
        </div>
      )}

      <Panel density="dense" title="Technical coefficients" eyebrow="Open a value for its derivation and the client-figure form" provenance={{ source: 'proc_coefficients · seeded once, edited by persona override', asOf, modeled: true }}>
        <DataTable dense columns={COEFFICIENT_COLUMNS} rows={view.coefficients} rowKey={(c) => c.id} caption="Technical coefficients" empty="No coefficient applies to this commodity's lines." />
      </Panel>

      <Panel density="dense" title="Demand forecast scorecard" eyebrow="Against the seasonal naive, by quarter ahead" provenance={{ source: 'Stored demand forecast vintages against recorded actual offtake', asOf }}>
        {view.scoredQuarters < SCORECARD_MIN_QUARTERS ? (
          <EmptyState compact title={`Track record building: ${view.scoredQuarters} of ${SCORECARD_MIN_QUARTERS} quarters scored`}>
            No skill figure yet. A quarter is scored only against the actual offtake the business records, from a demand forecast stored before that quarter, and none is backdated: no demand forecast vintage is stored yet (the forecast jobs store price forecasts). Once quarters are scored, the WAPE, bias, MASE against the seasonal naive and band coverage appear here.
          </EmptyState>
        ) : (
          <DataTable dense columns={SCORECARD_COLUMNS} rows={view.scorecard} rowKey={(r) => `${r.line}-${r.horizonQ}`} caption="Demand forecast scorecard" empty="No scored line yet." />
        )}
      </Panel>
    </>
  )
}

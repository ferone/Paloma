import { PROC_COMMODITIES, TIER_LABEL, type SourceRef } from '@shared/procurement'
import type { CoefficientView, DemandScorecardRow, DriverSeries, RequirementsView, SeasonalityPrior } from '@shared/procurement-views'
import { ChartEmpty, TimeSeriesChart } from '../../../charts'
import { fmtDate, fmtNum, fmtPct, fmtPctSigned } from '../../../design/format'
import { PALETTE } from '../../../design/tokens'
import { Chip, DataTable, EmptyState, Panel, type Column } from '../../../ui'
import { ModeledFigure } from '../components/ModeledFigure'
import { TIER_TONE, fmtByUnit } from '../components/units'
import { DRIVERS_EMPTY, SCORECARD_MIN_QUARTERS, driverFormat, priorProfile } from './requirements-helpers'

// The Drivers tab of the Requirements page: the seasonal priors of the volume model, the driver
// series the Stage 7 adapters fill, the technical coefficients with their "Ask SMC" questions
// (each value opens its own derivation, coef:<id>, where the CFO override lives) and the demand
// scorecard. Two decisions: a prior's state is text chips (Applied / Not applied / Unverified),
// not a checkbox — no endpoint toggles a prior in this stage and a dead control would lie; and
// the scorecard stays an explicit "track record building" sentence below the quarter floor
// rather than a table of em dashes.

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

function DriverPanel({ d, index, asOf }: { d: DriverSeries; index: number; asOf: string }) {
  const points = d.points
  return (
    <Panel density="dense" title={d.label} eyebrow={`${d.unit} · ${d.frequency}`} provenance={{ source: d.source.name, asOf: d.source.date ?? asOf, note: d.job ? `refreshed by ${d.job}` : 'static input' }}>
      {points.length === 0 ? (
        <ChartEmpty height={200}>Not fetched yet · Data Center → Jobs → {d.job ?? 'static input'}</ChartEmpty>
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
    cell: (c) => <ModeledFigure value={c.profile ? `${c.profile.length}-point index` : fmtByUnit(c.value, c.unit)} state={c.state} derivationId={`coef:${c.id}`} />,
    sortValue: (c) => c.value,
  },
  { key: 'range', header: 'Range', numeric: true, cell: (c) => (c.range ? `${fmtByUnit(c.range[0], c.unit)} – ${fmtByUnit(c.range[1], c.unit)}` : '—') },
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

export function RequirementsDrivers({ view }: { view: RequirementsView }) {
  const { asOf } = view
  return (
    <>
      <Panel density="dense" title="Seasonality priors" eyebrow="Index profiles of the volume model" provenance={{ source: 'Seasonal indices of the volume model (coefficient profiles)', asOf, modeled: true }}>
        <DataTable dense columns={PRIOR_COLUMNS} rows={view.priors} rowKey={(p) => p.id} caption="Seasonality priors" empty="No seasonal prior applies to this commodity's lines." />
      </Panel>

      {view.drivers.length === 0 ? (
        <Panel density="dense" title="Driver series" eyebrow="Demand drivers" provenance={{ source: 'procurement.data.refresh (Stage 7 adapters)', asOf: null }}>
          <EmptyState compact title={DRIVERS_EMPTY}>
            Excise-implied beer volumes, PSA hog and broiler inventories and farmgate prices feed the demand model once the data adapters land.
          </EmptyState>
        </Panel>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {view.drivers.map((d, i) => (
            <DriverPanel key={d.id} d={d} index={i} asOf={asOf} />
          ))}
        </div>
      )}

      <Panel density="dense" title="Technical coefficients" eyebrow="Open a value for its derivation and the client-figure form" provenance={{ source: 'proc_coefficients · seeded once, edited by persona override', asOf, modeled: true }}>
        <DataTable dense columns={COEFFICIENT_COLUMNS} rows={view.coefficients} rowKey={(c) => c.id} caption="Technical coefficients" empty="No coefficient applies to this commodity's lines." />
      </Panel>

      <Panel density="dense" title="Demand forecast scorecard" eyebrow="Against the seasonal naive, by quarter ahead" provenance={{ source: 'Demand forecasts scored by procurement.score', asOf }}>
        {view.scoredQuarters < SCORECARD_MIN_QUARTERS ? (
          <EmptyState compact title={`Track record building: ${view.scoredQuarters} of ${SCORECARD_MIN_QUARTERS} quarters scored`}>
            No skill figure until then — each quarter the model's requirement forecasts are scored against the seasonal naive (npm run proc:score), and the WAPE, bias, MASE and band coverage appear here.
          </EmptyState>
        ) : (
          <DataTable dense columns={SCORECARD_COLUMNS} rows={view.scorecard} rowKey={(r) => `${r.line}-${r.horizonQ}`} caption="Demand forecast scorecard" empty="No scored line yet." />
        )}
      </Panel>
    </>
  )
}

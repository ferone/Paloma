// Shared SVG chart library (ported from CommodityFutures components/charts).
// Colours come only from PALETTE (CSS variables via `style`), widths are
// responsive (ResizeObserver), and every chart has a hover read-out.
export { TimeSeriesChart, type TSeries, type TBand, type TRefLine } from './TimeSeriesChart'
export { SpreadChart, type BandPoint } from './SpreadChart'
export { RegimeGateChart, type GatePoint } from './RegimeGateChart'
export { EquityCurve, type EquityPoint } from './EquityCurve'
export { OutcomeHistogram, type HistBin } from './OutcomeHistogram'
export { SeasonalPattern, BandCrossingChart, type EnvelopeRow, type DoyPath, type WindowSpan } from './SeasonalPattern'
export { PerYearOverlay } from './PerYearOverlay'
export { SeasonalReturnsHeatmap, type MonthlyCell, type MonthlySummaryRow } from './SeasonalReturnsHeatmap'
export { ForwardCurveChart, type CurveNode, type CurveSeries } from './ForwardCurveChart'
export { WindowStatsTable, type WindowRow } from './WindowStatsTable'
export { ChartLegend, ChartTooltip, ChartEmpty, useChartWidth, type LegendItem, type TooltipRow } from './frame'
export { CoverageLadder, type CoverageLadderProps } from './CoverageLadder'
export { Waterfall, type WaterfallProps } from './Waterfall'
export { ladderStacks, monthLabel, waterfallCumulative, waterfallTie, STATUS_MARKER, type LadderStacks, type WaterfallBar, type WaterfallChartLeg, type WaterfallTie } from './procurement-util'
// The ladder's status and corridor are the engine's one implementation, re-exported under the contract's names (never recomputed chart-side).
export { cellStatus as coverageStatus, effectiveCorridor } from '@shared/procurement/coverage'

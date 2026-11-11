import { EmptyState, PageHeader } from '../../../ui'

// Stage 11 page, mounted OUTSIDE the procurement layout so the printed report carries no tabs,
// switch or analyst panel. Until then it owns a minimal header and an honest empty state.

export default function ReportPage() {
  return (
    <>
      <PageHeader eyebrow="Procurement" title="Committee report" description="Six numbers, three decisions, the ladders per asset, the PPV bridge, exposure and the scorecard — printable to PDF." />
      <EmptyState title="Committee report arrives with Stage 11">The report template forces the light theme, prints the AI reading and closes with a sources-and-methodology page listing every derivation.</EmptyState>
    </>
  )
}

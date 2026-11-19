import clsx from 'clsx'
import { STRUCTURE_LABEL, type StructureMetrics } from '@shared/procurement/hedgeStructure'
import type { RecommendationHedge } from '@shared/procurement-views'
import { Chip } from '../../../ui'
import { fmtDate, fmtNum, fmtPhp, fmtPhpCompact, fmtUsd } from '../../../design/format'

// Lock, call or collar for one month (options program Stage 4): the three ways to protect the price
// compared on the same tonnes — the cash paid now, the worst and best case, and the cost if prices fall,
// stay flat or rise by the option's expiry — with the pick marked and the rule's sentence. Every figure
// is the futures leg in USD/t (the basis, freight and FX are the same for the three and left out); the
// premium is also shown in pesos when the run had a rate. A structure that is not available says why
// instead of showing numbers. All modeled (Black-76 on the realised-vol chain, or a broker's quote once
// booked).

const usdT = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '—' : fmtUsd(n, 1))

function PaidNow({ c, usdPhp }: { c: StructureMetrics; usdPhp: number | null }) {
  if (c.kind === 'lock') return <span className="text-muted">none</span>
  if (Math.abs(c.premiumUsdT) < 0.05) return <span>≈ 0</span>
  return <span>{usdPhp != null ? fmtPhp(c.premiumUsdT * usdPhp) : usdT(c.premiumUsdT)}</span>
}

export function HedgeComparison({ hedge: h, className }: { hedge: RecommendationHedge; className?: string }) {
  const call = h.legs.find((l) => l.kind === 'call')
  const put = h.legs.find((l) => l.kind === 'put')
  return (
    <section className={clsx('min-w-0 space-y-2 text-xs', className)} aria-label={`Lock, call or collar, ${h.contract}`}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="label">Lock, call or collar</span>
        <span className="num text-muted">
          {h.contract} · options expire <span className="whitespace-nowrap">{fmtDate(h.optionExpiry)}</span>
        </span>
        <Chip tone="modeled">Modeled</Chip>
        <Chip tone="neutral">{h.outlook.source === 'model' ? 'Outlook: model fan' : 'Outlook: futures (same average cost)'}</Chip>
      </div>
      <p className="text-foreground/90">{h.why}</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] text-right" aria-label="Structures compared">
          <thead className="label">
            <tr>
              <th className="py-1 pr-3 text-left font-normal">Structure</th>
              <th className="px-2 font-normal">Paid now{h.usdPhp != null ? ' (₱/t)' : ' (USD/t)'}</th>
              <th className="px-2 font-normal">Worst</th>
              <th className="px-2 font-normal">Best</th>
              <th className="px-2 font-normal">Prices fall</th>
              <th className="px-2 font-normal">Flat</th>
              <th className="px-2 font-normal">Rise</th>
              <th className="pl-2 font-normal">Margin</th>
            </tr>
          </thead>
          <tbody className="num">
            {h.candidates.map((c) => {
              const picked = c.kind === h.pick
              return (
                <tr key={c.kind} className={clsx('border-t border-border', picked ? 'text-foreground' : 'text-muted')} aria-current={picked ? 'true' : undefined}>
                  <th scope="row" className="py-1 pr-3 text-left font-normal">
                    <span className={clsx(picked && 'font-medium')}>{STRUCTURE_LABEL[c.kind]}</span>
                    {picked && (
                      <Chip tone="strong" className="ml-1.5">
                        Picked
                      </Chip>
                    )}
                  </th>
                  {c.available ? (
                    <>
                      <td className="px-2">
                        <PaidNow c={c} usdPhp={h.usdPhp} />
                      </td>
                      <td className="px-2">{usdT(c.worstUsdT)}</td>
                      <td className="px-2">{c.bestUsdT == null ? 'no floor' : usdT(c.bestUsdT)}</td>
                      <td className="px-2">{usdT(c.scenarios.downUsdT)}</td>
                      <td className="px-2">{usdT(c.scenarios.flatUsdT)}</td>
                      <td className="px-2">{usdT(c.scenarios.upUsdT)}</td>
                      <td className="pl-2">{c.margined ? 'yes' : 'no'}</td>
                    </>
                  ) : (
                    <td colSpan={7} className="px-2 text-left font-sans text-muted">
                      Not available: {c.unavailable}
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="text-2xs text-muted">
        USD/t of the futures leg: forward <span className="num whitespace-nowrap">{usdT(h.forwardUsdT)}</span>, budget leg <span className="num whitespace-nowrap">{usdT(h.budgetUsdT)}</span>. A fall or rise is one standard deviation by the option&rsquo;s expiry; basis, freight and FX are the same for the three.
        {call && (
          <>
            {' '}
            Legs: buy the <span className="num whitespace-nowrap">{fmtNum(call.strikeQuote, 2)} {h.unit}</span> call
            {put && (
              <>
                , sell the <span className="num whitespace-nowrap">{fmtNum(put.strikeQuote, 2)} {h.unit}</span> put (margined)
              </>
            )}
            .
          </>
        )}
        {h.premiumPhpTotal != null && (
          <>
            {' '}
            Net premium <span className="num whitespace-nowrap">{fmtPhpCompact(h.premiumPhpTotal)}</span>
            {h.premiumPhpPerT != null && (
              <>
                {' '}
                (<span className="num whitespace-nowrap">{fmtPhp(h.premiumPhpPerT)} /t</span> of option notional)
              </>
            )}
            .
          </>
        )}
      </p>
    </section>
  )
}

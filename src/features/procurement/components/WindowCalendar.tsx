import clsx from 'clsx'
import type { WindowCalendarView } from '@shared/procurement-views'
import { Chip } from '../../../ui'
import { fmtNum, fmtSigned } from '../../../design/format'
import { divergingColor } from '../../../charts/util'
import { monthLabel } from '../../../charts/procurement-util'

// Purchase-window calendar: one row per signal (score −1 … +1 per month, weighted) and the
// attractiveness total on a diverging scale — a positive score fills in the gain hue (attractive
// to buy), a negative one in the loss hue, and a stronger colour is a larger score either way;
// the figure is always printed. A gated signal is withheld: its row is greyed, carries a "gated"
// chip and prints the gate reason as text (a validated tilt withheld beyond its horizon shows
// the reason too, with em dashes where it is silent). A calendar without months or signals is a
// sentence naming the job that fills it, never an empty table.

/** A gate reason as text: one part in full; several (one per month, ' · '-joined) as the first part and "+N more", the rest one click away — the row's title holds the whole. */
function GateReason({ text }: { text: string }) {
  const parts = text.split(' · ')
  if (parts.length <= 1) return <span className="mt-0.5 block max-w-64 text-2xs text-faint">{text}</span>
  return (
    <details className="mt-0.5 max-w-64 text-2xs text-faint">
      <summary className="cursor-pointer hover:text-muted">
        {parts[0]} <span className="text-muted">+{parts.length - 1} more</span>
      </summary>
      <span className="block">{parts.slice(1).join(' · ')}</span>
    </details>
  )
}

function ScoreCell({ value, muted, strong }: { value: number | null; muted: boolean; strong?: boolean }) {
  return (
    <td className={clsx('num px-1 py-0.5 text-right', muted ? 'text-faint' : 'text-foreground', strong && 'font-medium')} style={value == null || muted ? undefined : { background: divergingColor(value, 1) }}>
      {value == null ? '—' : fmtSigned(value, 2)}
    </td>
  )
}

export function WindowCalendar({ calendar, onSelectMonth }: { calendar: WindowCalendarView; onSelectMonth?: (month: string) => void }) {
  const { months, components, total } = calendar
  if (months.length === 0 || components.length === 0) return <p className="text-xs text-muted">No purchase-window scores for this line yet — the strategy job (npm run proc:strategy) has not scored it.</p>
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-px text-2xs">
        <caption className="sr-only">Purchase-window scores by signal and month; the last row is the weighted attractiveness</caption>
        <thead>
          <tr>
            <th scope="col" className="label px-1.5 py-1 text-left font-medium">
              Signal
            </th>
            {months.map((m) => (
              <th key={m} scope="col" className="label px-1 py-1 text-right font-medium">
                {onSelectMonth ? (
                  <button type="button" className="uppercase hover:text-foreground" onClick={() => onSelectMonth(m)}>
                    {monthLabel(m)}
                  </button>
                ) : (
                  monthLabel(m)
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {components.map((c) => (
            <tr key={c.key}>
              <th scope="row" className="px-1.5 py-0.5 text-left font-normal" title={c.gateReason ?? undefined}>
                <span className={clsx('flex flex-wrap items-center gap-1.5', c.gated ? 'text-faint' : 'text-muted')}>
                  {c.label}
                  <span className="num text-faint">w {fmtNum(c.weight, 1)}</span>
                  {c.gated && <Chip tone="neutral">gated</Chip>}
                </span>
                {c.gateReason && <GateReason text={c.gateReason} />}
              </th>
              {months.map((m, i) => (
                <ScoreCell key={m} value={c.scores[i] ?? null} muted={c.gated} />
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className="label px-1.5 pt-2 text-left font-medium text-foreground">
              Attractiveness
            </th>
            {months.map((m, i) => (
              <ScoreCell key={m} value={total[i] ?? null} muted={false} strong />
            ))}
          </tr>
        </tfoot>
      </table>
      <p className="mt-1.5 text-2xs text-muted">
        Score −1 … +1 per signal (inflation-adjusted value percentile, seasonal window, validated forecast tilt, curve carry, COT positioning), weighted into the attractiveness total. A positive score fills in the gain hue (attractive to buy), a negative one in the loss hue (unattractive); a stronger colour is a larger score, and the figure is always printed. A gated signal is withheld and says why.
      </p>
    </div>
  )
}

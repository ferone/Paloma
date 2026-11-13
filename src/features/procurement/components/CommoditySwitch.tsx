import { useLayoutEffect, useRef, useState } from 'react'
import { PROC_ASSETS, PROC_COMMODITIES, commoditiesForAsset } from '@shared/procurement'
import { UNIVERSE } from '@shared/universe'
import { useSettings } from '../../../store/settings-context'
import { Segmented } from '../../../ui'
import { useProcurementAsset } from '../hooks'
import { NO_EDGES, fadeMask, revealScroll, sameEdges, scrollEdges, type ScrollEdges } from '../tabs'

// The commodity in focus of the procurement pages: a segmented control over the procurement
// assets that writes the global asset in focus (one setting for the whole app). The requirement
// lines priced off the asset are named under the control — visible text rather than only a
// tooltip, since Segmented carries no per-option title and touch has no hover. On a narrow phone
// the control scrolls inside itself (the page never scrolls sideways): it fades out on each edge
// that hides an option, and the option in focus is scrolled into full view, clear of the fade, on
// load and on every switch — a reload with Barley in focus shows Barley, not 'Ba'.

const OPTIONS = PROC_ASSETS.map((a) => ({ value: a, label: UNIVERSE[a].label }))

/** The switch's fade (px): narrower than a tab bar's, since only part of one option is ever hidden on a phone. */
const SWITCH_FADE_PX = 20

export function CommoditySwitch() {
  const asset = useProcurementAsset()
  const { setAsset } = useSettings()
  const lines = commoditiesForAsset(asset).map((l) => PROC_COMMODITIES[l].label)
  const ref = useRef<HTMLDivElement>(null)
  const [hidden, setHidden] = useState<ScrollEdges>(NO_EDGES)
  useLayoutEffect(() => {
    const group = ref.current?.querySelector<HTMLElement>('[role="group"]')
    if (!group) return
    const measure = () => {
      const next = scrollEdges(group)
      setHidden((prev) => (sameEdges(prev, next) ? prev : next))
    }
    // The group is its buttons' offset parent (index.css positions every overflow-x-auto box). Its scrollLeft is set
    // directly, never scrollIntoView, which would also scroll the page. Again whenever the group or an option resizes: the
    // web font lands after the first layout and widens every option, while the group itself stays capped at the header's width.
    const reveal = () => {
      const pressed = group.querySelector<HTMLElement>('[aria-pressed="true"]')
      if (pressed) {
        const left = revealScroll(group, { start: pressed.offsetLeft, end: pressed.offsetLeft + pressed.offsetWidth }, SWITCH_FADE_PX)
        if (Math.abs(left - group.scrollLeft) >= 1) group.scrollLeft = left
      }
      measure()
    }
    reveal()
    group.addEventListener('scroll', measure, { passive: true })
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reveal)
    if (ro) for (const el of [group, ...group.querySelectorAll('button')]) ro.observe(el)
    return () => {
      group.removeEventListener('scroll', measure)
      ro?.disconnect()
    }
  }, [asset])
  const mask = fadeMask(hidden, SWITCH_FADE_PX)
  return (
    <div className="flex min-w-0 max-w-full flex-col items-start gap-1 sm:items-end" title={`Requirement lines: ${lines.join(', ')}`}>
      {/* min-w-0 + max-w-full: the control shrinks to the header's width and scrolls inside itself. The mask fades only the control, never the lines under it. */}
      <div ref={ref} className="min-w-0 max-w-full" data-hidden={[hidden.left && 'left', hidden.right && 'right'].filter(Boolean).join(' ') || undefined} style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}>
        <Segmented ariaLabel="Commodity in focus" value={asset} onChange={setAsset} options={OPTIONS} />
      </div>
      <span className="text-2xs text-muted">{lines.join(' · ')}</span>
    </div>
  )
}

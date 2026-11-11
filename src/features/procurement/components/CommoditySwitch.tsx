import { PROC_ASSETS, PROC_COMMODITIES, commoditiesForAsset } from '@shared/procurement'
import { UNIVERSE } from '@shared/universe'
import { useSettings } from '../../../store/settings-context'
import { Segmented } from '../../../ui'
import { useProcurementAsset } from '../hooks'

// The commodity in focus of the procurement pages: a segmented control over the procurement
// assets that writes the global asset in focus (one setting for the whole app). The requirement
// lines priced off the asset are named under the control — visible text rather than only a
// tooltip, since Segmented carries no per-option title and touch has no hover.

const OPTIONS = PROC_ASSETS.map((a) => ({ value: a, label: UNIVERSE[a].label }))

export function CommoditySwitch() {
  const asset = useProcurementAsset()
  const { setAsset } = useSettings()
  const lines = commoditiesForAsset(asset).map((l) => PROC_COMMODITIES[l].label)
  return (
    <div className="flex max-w-full flex-col items-start gap-1 sm:items-end" title={`Requirement lines: ${lines.join(', ')}`}>
      <Segmented ariaLabel="Commodity in focus" value={asset} onChange={setAsset} options={OPTIONS} />
      <span className="text-2xs text-muted">{lines.join(' · ')}</span>
    </div>
  )
}

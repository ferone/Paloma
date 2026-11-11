import { useCallback, useSyncExternalStore } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { DEFAULT_PERSONA, PROC_ASSETS, isProcAsset, type Persona } from '@shared/procurement'
import type { AssetId } from '@shared/universe'
import { getPersona, setPersona, subscribePersona } from '../../api/persona'
import { useSettings } from '../../store/settings-context'
import { procKeys } from './api'

// Shell hooks of the procurement section: the demo persona as React state and the commodity in
// focus. Two decisions: a persona switch invalidates the whole module's queries, because every
// view is persona-scoped (allowedActions, blockedReason, the override gate) and a stale answer
// for the previous persona would misstate what the new one may do; and the commodity in focus is
// the global asset in focus CLAMPED by a pure read — a fund asset (gold) in focus reads as the
// first procurement asset here, and this hook never writes. ProcurementLayout writes that clamp
// back to the setting on entering the section, so the TopBar's asset picker, the switch and the
// AI analyst (which keys its reading by the settings asset) agree; the CommoditySwitch writes the
// settings asset too, so a choice made here is global.

/** Origins the landed-cost and book surfaces know (ISO codes and labels), for an origin switch. */
export { ORIGINS, ORIGIN_LABEL } from '@shared/procurement'

export function usePersona(): Persona {
  return useSyncExternalStore(subscribePersona, getPersona, () => DEFAULT_PERSONA)
}

export function useSetPersona(): (p: Persona) => void {
  const qc = useQueryClient()
  return useCallback(
    (p: Persona) => {
      setPersona(p)
      void qc.invalidateQueries({ queryKey: procKeys.all })
    },
    [qc],
  )
}

/** The asset in focus clamped to a procurement asset: a fund asset in focus reads as the first procurement asset (corn). */
export function useProcurementAsset(): AssetId {
  const { asset } = useSettings()
  return isProcAsset(asset) ? asset : PROC_ASSETS[0]
}

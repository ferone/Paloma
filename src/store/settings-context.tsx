import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { ASSETS, parseAssetId, type AssetId } from '@shared/universe'
import { useModules } from './modules-context'

interface SettingsContextType {
  autoRefresh: boolean
  toggleAutoRefresh: () => void
  /** Asset in focus for asset-parameterized views (Markets, Quant Lab, Macro, Intelligence); always an enabled module's asset. */
  asset: AssetId
  setAsset: (a: AssetId) => void
}

const SettingsContext = createContext<SettingsContextType | null>(null)
const ASSET_KEY = 'gid.asset'
const LEGACY_METAL_KEY = 'gid.metal'

function readAsset(): AssetId {
  try {
    return parseAssetId(localStorage.getItem(ASSET_KEY) ?? localStorage.getItem(LEGACY_METAL_KEY))
  } catch {
    return parseAssetId(null)
  }
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [stored, setAsset] = useState<AssetId>(readAsset)
  // A stored asset whose module is off falls back to the first enabled asset (the
  // stored choice is kept, so switching the module back on restores it).
  const { assets } = useModules()
  const asset = assets.includes(stored) ? stored : (assets[0] ?? ASSETS[0])

  useEffect(() => {
    try {
      localStorage.setItem(ASSET_KEY, stored)
      localStorage.removeItem(LEGACY_METAL_KEY)
    } catch {
      // non-persistent is fine
    }
  }, [stored])

  return (
    <SettingsContext.Provider
      value={{
        autoRefresh,
        toggleAutoRefresh: () => setAutoRefresh((p) => !p),
        asset,
        setAsset,
      }}
    >
      {children}
    </SettingsContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export function useSettings() {
  const ctx = useContext(SettingsContext)
  if (!ctx) throw new Error('useSettings must be used inside SettingsProvider')
  return ctx
}

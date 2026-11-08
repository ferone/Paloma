import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { IntegrationStatus } from '@shared/api'
import { MODULE_IDS, assetsOf, parseModules, type ModuleId } from '@shared/modules'
import type { AssetId } from '@shared/universe'
import { api } from '../api/client'

// Which product modules are on, as the server reports it (/api/status). The
// sidebar, asset picker, ticker strip and ModuleGate all read this. Until the
// first status arrives the last known set (localStorage) applies, so the shell
// never flickers; a first-ever load shows both modules (the default).

export interface ModulesValue {
  enabled: ModuleId[]
  /** Assets of every enabled module, in universe order. */
  assets: AssetId[]
  isEnabled: (m: ModuleId) => boolean
  loading: boolean
}

const STORAGE_KEY = 'gid.modules'

function readCached(): ModuleId[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? parseModules(JSON.parse(raw)) : [...MODULE_IDS]
  } catch {
    return [...MODULE_IDS]
  }
}

function valueFor(enabled: ModuleId[], loading: boolean): ModulesValue {
  return { enabled, assets: assetsOf(enabled), isEnabled: (m) => enabled.includes(m), loading }
}

/** Everything on: what the app assumes when no provider is mounted (tests, isolated renders). */
const ALL_ON = valueFor([...MODULE_IDS], false)

const ModulesContext = createContext<ModulesValue | null>(null)

export function ModulesProvider({ children }: { children: ReactNode }) {
  const status = useQuery({ queryKey: ['status'], queryFn: async () => (await api.get<IntegrationStatus>('/status')).data })
  const fromServer = status.data?.modules?.enabled
  const enabled = useMemo(() => (fromServer ? parseModules(fromServer) : readCached()), [fromServer])

  useEffect(() => {
    if (!fromServer) return
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(enabled))
    } catch {
      // non-persistent is fine
    }
  }, [fromServer, enabled])

  const value = useMemo(() => valueFor(enabled, !fromServer && status.isLoading), [enabled, fromServer, status.isLoading])
  return <ModulesContext.Provider value={value}>{children}</ModulesContext.Provider>
}

/** Enabled modules and their assets. Outside the provider every module counts as on. */
// eslint-disable-next-line react-refresh/only-export-components
export function useModules(): ModulesValue {
  return useContext(ModulesContext) ?? ALL_ON
}

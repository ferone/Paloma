// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { AssetId } from '@shared/universe'
import type { ModuleId } from '@shared/modules'

const modules = { enabled: ['fund', 'procurement'] as ModuleId[], assets: ['gold', 'silver', 'platinum', 'palladium', 'copper', 'btc'] as AssetId[] }
vi.mock('./modules-context', () => ({
  useModules: () => ({ ...modules, isEnabled: (m: ModuleId) => modules.enabled.includes(m), loading: false }),
}))

import { SettingsProvider, useSettings } from './settings-context'

function Probe() {
  const { asset } = useSettings()
  return <output>{asset}</output>
}

describe('asset in focus vs enabled modules', () => {
  beforeEach(() => {
    localStorage.clear()
    modules.enabled = ['fund', 'procurement']
    modules.assets = ['gold', 'silver', 'platinum', 'palladium', 'copper', 'btc']
  })

  it('keeps the stored asset when its module is on', () => {
    localStorage.setItem('gid.asset', 'silver')
    render(
      <SettingsProvider>
        <Probe />
      </SettingsProvider>,
    )
    expect(screen.getByRole('status').textContent).toBe('silver')
  })

  it("falls back to the first enabled asset when the stored one's module is off, without overwriting the choice", () => {
    localStorage.setItem('gid.asset', 'gold')
    modules.enabled = ['procurement']
    modules.assets = ['silver', 'btc'] // stands in for the procurement assets until they exist
    render(
      <SettingsProvider>
        <Probe />
      </SettingsProvider>,
    )
    expect(screen.getByRole('status').textContent).toBe('silver')
    expect(localStorage.getItem('gid.asset')).toBe('gold')
  })
})

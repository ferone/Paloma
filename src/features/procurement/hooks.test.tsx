// @vitest-environment jsdom
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setPersona } from '../../api/persona'
import { SettingsProvider } from '../../store/settings-context'
import { ORIGINS, ORIGIN_LABEL, usePersona, useProcurementAsset, useSetPersona } from './hooks'
import { isAssetScopedRoute } from './tabs'

function PersonaProbe() {
  const persona = usePersona()
  const set = useSetPersona()
  return (
    <>
      <output>{persona}</output>
      <button type="button" onClick={() => set('cfo')}>
        be cfo
      </button>
    </>
  )
}

function AssetProbe() {
  return <output>{useProcurementAsset()}</output>
}

function wrap(node: ReactNode, qc = new QueryClient()) {
  return render(
    <QueryClientProvider client={qc}>
      <SettingsProvider>{node}</SettingsProvider>
    </QueryClientProvider>,
  )
}

describe('usePersona / useSetPersona', () => {
  beforeEach(() => {
    sessionStorage.clear()
    setPersona('desk')
  })

  it('reads the store and re-renders when it changes from outside', () => {
    wrap(<PersonaProbe />)
    expect(screen.getByRole('status').textContent).toBe('desk')
    act(() => setPersona('treasury'))
    expect(screen.getByRole('status').textContent).toBe('treasury')
  })

  it('setting through the hook invalidates the module queries so persona-scoped views refetch', () => {
    const qc = new QueryClient()
    const spy = vi.spyOn(qc, 'invalidateQueries')
    wrap(<PersonaProbe />, qc)
    act(() => screen.getByRole('button', { name: 'be cfo' }).click())
    expect(screen.getByRole('status').textContent).toBe('cfo')
    expect(sessionStorage.getItem('gid.persona')).toBe('cfo')
    expect(spy).toHaveBeenCalledWith({ queryKey: ['procurement'] })
  })
})

describe('useProcurementAsset', () => {
  beforeEach(() => localStorage.clear())

  it('clamps a fund asset in focus to the first procurement asset as a pure read (the layout, not the hook, writes the clamp back)', () => {
    localStorage.setItem('gid.asset', 'gold')
    wrap(<AssetProbe />)
    expect(screen.getByRole('status').textContent).toBe('corn')
    expect(localStorage.getItem('gid.asset')).toBe('gold')
  })

  it('keeps a procurement asset in focus', () => {
    localStorage.setItem('gid.asset', 'wheat')
    wrap(<AssetProbe />)
    expect(screen.getByRole('status').textContent).toBe('wheat')
  })
})

describe('ORIGINS', () => {
  it('re-exports the hub origins with their labels', () => {
    expect(ORIGINS).toContain('PH')
    expect(ORIGIN_LABEL.PH).toBe('Philippines (domestic)')
  })
})

describe('isAssetScopedRoute', () => {
  it('keys requirements, outlook and strategy (with their tabs) by the commodity; the overview, the book and the report are group pages', () => {
    expect(isAssetScopedRoute('/procurement/requirements')).toBe(true)
    expect(isAssetScopedRoute('/procurement/outlook/scorecard')).toBe(true)
    expect(isAssetScopedRoute('/procurement/strategy/landed-cost')).toBe(true)
    expect(isAssetScopedRoute('/procurement')).toBe(false)
    expect(isAssetScopedRoute('/procurement/book/coverage')).toBe(false)
    expect(isAssetScopedRoute('/procurement/report')).toBe(false)
    expect(isAssetScopedRoute('/procurement/requirementsx')).toBe(false)
  })
})

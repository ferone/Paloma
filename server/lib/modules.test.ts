import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Request, Response } from 'express'
import { useTestDb } from '../db/client.js'
import { setSetting } from '../db/repo.js'
import { MODULES_KEY, enabledAssets, enabledModules, isModuleEnabled, requireModule, setEnabledModules } from './modules.js'

function fakeRes() {
  const res = { statusCode: 200, body: undefined as unknown, status(code: number) { res.statusCode = code; return res }, json(b: unknown) { res.body = b; return res } }
  return res as unknown as Response & { statusCode: number; body: unknown }
}

describe('enabled modules', () => {
  beforeEach(() => {
    useTestDb()
    delete process.env.MODULES
  })
  afterEach(() => {
    delete process.env.MODULES
  })

  it('defaults to both modules', () => {
    expect(enabledModules()).toEqual({ enabled: ['fund', 'procurement'], source: 'default' })
    expect(isModuleEnabled('fund')).toBe(true)
    expect(isModuleEnabled('procurement')).toBe(true)
  })

  it('reads the environment when nothing is saved', () => {
    process.env.MODULES = 'fund'
    expect(enabledModules()).toEqual({ enabled: ['fund'], source: 'env' })
    expect(isModuleEnabled('procurement')).toBe(false)
    expect(enabledAssets()).toEqual(['gold', 'silver', 'platinum', 'palladium', 'copper', 'btc'])
  })

  it('a saved setting wins over the environment and applies on the next read', () => {
    process.env.MODULES = 'fund'
    setSetting(MODULES_KEY, ['procurement'])
    expect(enabledModules()).toEqual({ enabled: ['procurement'], source: 'settings' })
    setEnabledModules(['fund', 'procurement'])
    expect(enabledModules().enabled).toEqual(['fund', 'procurement'])
    expect(() => setEnabledModules([])).toThrow(/at least one/i)
  })

  it('requireModule lets an enabled module through and answers 403 module_disabled otherwise', () => {
    setSetting(MODULES_KEY, ['procurement'])
    const next = vi.fn()
    const res = fakeRes()
    requireModule('fund')({} as Request, res, next)
    expect(next).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(403)
    expect(res.body).toMatchObject({ status: 'module_disabled', module: 'fund' })
    expect((res.body as { message: string }).message).toMatch(/switched off/)

    const ok = fakeRes()
    const next2 = vi.fn()
    requireModule('procurement')({} as Request, ok, next2)
    expect(next2).toHaveBeenCalledOnce()
    expect(ok.statusCode).toBe(200)
  })
})

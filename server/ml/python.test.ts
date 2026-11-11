import { afterEach, describe, expect, it, vi } from 'vitest'
import { __resetPythonForTests, pythonStatus, resolvePython } from './python.js'

// The probes spawn real processes; ML_PYTHON points at Node itself so the "interpreter" exists,
// starts fast and fails the pipeline's version call — the failure path, exercised without Python.

afterEach(() => {
  vi.unstubAllEnvs()
  __resetPythonForTests()
})

describe('ml python resolver and status', () => {
  it('resolves ML_PYTHON without probing PATH and caches it for the process', async () => {
    vi.stubEnv('ML_PYTHON', process.execPath)
    expect(await resolvePython()).toBe(process.execPath)
    vi.stubEnv('ML_PYTHON', 'C:/nowhere/python.exe')
    expect(await resolvePython()).toBe(process.execPath) // cached
  })

  it('keeps the event loop free while the version probe runs, shares one probe between concurrent callers and caches the result', async () => {
    vi.stubEnv('ML_PYTHON', process.execPath)
    let ticks = 0
    const timer = setInterval(() => {
      ticks++
    }, 5)
    const a = pythonStatus()
    const b = pythonStatus()
    expect(b).toBe(a) // the in-flight probe is shared
    const status = await a
    clearInterval(timer)
    expect(ticks).toBeGreaterThan(0) // timers fired while the child ran: nothing blocked
    expect(status).toMatchObject({ available: false, interpreter: process.execPath, pythonVersion: null, sklearnVersion: null })
    expect(status.error).toMatch(/^Python found but the pipeline dependencies are missing: .*\(pip install -r ml\/requirements\.txt\)$/)
    expect(status.deviceMode).toBe('auto')
    const again = pythonStatus()
    expect(again).not.toBe(a) // served from the cache, not the finished promise
    expect(await again).toMatchObject({ available: false, interpreter: process.execPath })
  })
})

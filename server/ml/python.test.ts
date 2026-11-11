import type { SpawnOptions } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { __resetPythonForTests, pythonStatus, resolvePython, runPipeline, spawnPipeline } from './python.js'

// The probes spawn real processes; ML_PYTHON points at Node itself so the "interpreter" exists,
// starts fast and fails the pipeline's version call — the failure path, exercised without Python.
// spawn is wrapped only to record each call ([command, ...args]); every child is real.

const spawned = vi.hoisted(() => [] as string[][])
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  const recorded = (cmd: string, args: readonly string[], opts: SpawnOptions) => {
    spawned.push([cmd, ...args])
    return actual.spawn(cmd, args, opts)
  }
  return { ...actual, spawn: recorded }
})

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

// spawnPipeline is the spawn + PROGRESS / RESULT loop runPipeline always had, extracted so the
// procurement bridge (server/procurement/python.ts) runs its own script through the same code.
// The "interpreter" is Node (process.execPath) and the scripts are tiny CommonJS stand-ins, so the
// protocol, the error messages and the timeout are exercised without Python.
describe('spawnPipeline (the protocol runPipeline runs on)', () => {
  let dir = ''
  const standIn = (name: string, source: string): string => {
    const path = join(dir, name)
    writeFileSync(path, source)
    return path
  }

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'paloma-spawn-'))
  })
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('reports every PROGRESS line (one split across two writes, CRLF endings), passes args and the env as given, and resolves with the LAST RESULT path on exit 0', async () => {
    const script = standIn(
      'protocol.cjs',
      [
        "const out = (s) => process.stdout.write(s)",
        "out('starting up\\n')",
        "out('PROGRESS 0.25 Loading data\\n')",
        "out('PROG')",
        'setTimeout(() => {',
        "  out('RESS 0.5 fold 3/6\\r\\n')",
        "  out('RESULT C:/first/ignored.json\\n')",
        "  out('PROGRESS 1 args=' + process.argv.slice(2).join(' ') + ' sentinel=' + process.env.PALOMA_SPAWN_SENTINEL + '\\n')",
        "  out('RESULT C:/data/ml/final result.json\\n')",
        "  out('PROGRESS 0.99 a last line without a newline is never read')",
        '}, 50)',
      ].join('\n'),
    )
    const seen: [number, string][] = []
    let ticks = 0
    const timer = setInterval(() => {
      ticks++
    }, 5)
    const path = await spawnPipeline(process.execPath, script, ['train', '--metal', 'gold'], { ...process.env, PALOMA_SPAWN_SENTINEL: 'kept' }, (f, m) => seen.push([f, m]))
    clearInterval(timer)
    expect(path).toBe('C:/data/ml/final result.json')
    expect(seen).toEqual([
      [0.25, 'Loading data'],
      [0.5, 'fold 3/6'],
      [1, 'args=train --metal gold sentinel=kept'],
    ])
    expect(ticks).toBeGreaterThan(0) // the event loop ran while the child did
  })

  it('rejects a non-zero exit with "<script> <command> exited with <code>: " and the last three non-blank stderr lines, even after a RESULT line', async () => {
    const script = standIn(
      'fail.cjs',
      [
        "process.stderr.write('Traceback (most recent call last):\\n')",
        "process.stderr.write('  File \"pipeline.py\", line 1\\n\\n   \\n')",
        "process.stderr.write('ValueError: bad input\\r\\n')",
        "process.stderr.write('    second detail   \\n')",
        "process.stdout.write('RESULT C:/never/used.json\\n')",
        'process.exitCode = 3',
      ].join('\n'),
    )
    await expect(spawnPipeline(process.execPath, script, ['train', '--metal', 'gold'], process.env, () => {})).rejects.toThrow(
      new Error('fail.cjs train exited with 3: File "pipeline.py", line 1 | ValueError: bad input | second detail'),
    )
  })

  it("rejects an exit 0 without a RESULT line, with 'no output' when stderr stayed empty", async () => {
    const script = standIn('silent.cjs', "process.stdout.write('PROGRESS 0.5 half way\\n')")
    await expect(spawnPipeline(process.execPath, script, ['infer'], process.env, () => {})).rejects.toThrow(new Error('silent.cjs infer exited with 0: no output'))
  })

  it('rejects with the spawn error itself when the interpreter does not exist', async () => {
    const missing = join(dir, 'no-such-python.exe')
    await expect(spawnPipeline(missing, join(dir, 'protocol.cjs'), ['train'], process.env, () => {})).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('kills a child still running after timeoutMs and rejects with "timed out after <s> s" (a silent child: "no output")', async () => {
    const script = standIn('hang-silent.cjs', 'setInterval(() => {}, 1000)')
    const t0 = Date.now()
    await expect(spawnPipeline(process.execPath, script, ['backtest'], process.env, () => {}, { timeoutMs: 300 })).rejects.toThrow(
      new Error('hang-silent.cjs backtest timed out after 0.3 s: no output'),
    )
    expect(Date.now() - t0).toBeLessThan(10_000)
  })

  it('carries the stderr tail into the timeout message (the timer fires only once the line is in the pipe: no race with start-up time)', async () => {
    // The stand-in flushes its stderr line, then says so on stdout: once that PROGRESS line has
    // arrived the stderr line is in the pipe, and a kill cannot lose it. Only setTimeout and
    // clearTimeout are faked, so the timeout fires when the test says; the child's I/O stays real.
    const script = standIn(
      'hang.cjs',
      ["process.stderr.write('waiting for nothing\\n', () => process.stdout.write('PROGRESS 0.5 ready\\n'))", 'setInterval(() => {}, 1000)'].join('\n'),
    )
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      let ready = (): void => {}
      const isReady = new Promise<void>((done) => {
        ready = done
      })
      const outcome = spawnPipeline(process.execPath, script, ['backtest'], process.env, () => ready(), { timeoutMs: 300 }).then(
        () => null,
        (e: unknown) => e as Error,
      )
      await Promise.race([isReady, outcome])
      vi.advanceTimersByTime(300)
      expect((await outcome)?.message).toBe('hang.cjs backtest timed out after 0.3 s: waiting for nothing')
    } finally {
      vi.useRealTimers()
    }
  })

  it('kills nothing without timeoutMs: a child slower than the timers above still resolves', async () => {
    const slow = standIn('slow.cjs', "setTimeout(() => process.stdout.write('RESULT C:/slow.json\\n'), 400)")
    expect(await spawnPipeline(process.execPath, slow, ['backtest'], process.env, () => {})).toBe('C:/slow.json')
  })

  it('refuses a timeoutMs that would kill a healthy child at once (0, negative, NaN, Infinity, null, above 2^31 − 1) with a RangeError, before anything is spawned', async () => {
    const script = standIn('never.cjs', "process.stdout.write('RESULT C:/never.json\\n')")
    spawned.length = 0
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, null, 2 ** 31]) {
      const err = await spawnPipeline(process.execPath, script, ['backtest'], process.env, () => {}, { timeoutMs: bad as number }).then(
        () => null,
        (e: unknown) => e,
      )
      expect(err).toBeInstanceOf(RangeError)
      expect((err as Error).message).toBe(`never.cjs backtest: timeoutMs must be a number of milliseconds above 0 and at most 2147483647, not ${String(bad)}`)
    }
    expect(spawned).toEqual([])
    // the largest delay setTimeout honours is accepted (and cleared when the child exits)
    expect(await spawnPipeline(process.execPath, script, ['backtest'], process.env, () => {}, { timeoutMs: 2 ** 31 - 1 })).toBe('C:/never.json')
  })

  it('runPipeline still runs ml/pipeline.py through it with the same message (ML_PYTHON = Node, which cannot run a .py file)', async () => {
    vi.stubEnv('ML_PYTHON', process.execPath)
    const err = await runPipeline(['version']).then(
      () => null,
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toMatch(/^pipeline\.py version exited with 1: \S/)
  })
})

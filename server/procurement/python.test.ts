import { spawn, type SpawnOptions } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, parse, resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { PROC_COMMODITY_IDS, type ProcCommodityId } from '../../shared/procurement.js'
import { __resetPythonForTests } from '../ml/python.js'
import {
  PROC_IMPORT_PROBE,
  __resetProcPythonForTests,
  procDataDir,
  procDbSegment,
  procPythonStatus,
  resolveProcPython,
  runProcPipeline,
} from './python.js'

// Every spawn is real (Node — process.execPath — stands in for Python, running tiny CommonJS
// scripts written to a temp folder), except the lite import probe when a test sets `probeExit`:
// Node cannot run `-c "import statsmodels, …"` (its -c is a syntax check), so that one spawn is
// swapped for a Node child exiting with the code the test wants. The metals resolver is the real one
// unless a test sets `metals`. The last test runs the machine's real Python, skipped without one.

const mocks = vi.hoisted(() => ({
  probe: 'import statsmodels, xgboost, pandas, numpy, scipy',
  /** Exit code the lite import probe answers; null: the interpreter itself answers. */
  probeExit: null as number | null,
  /** Interpreters the lite import probe ran on. */
  probed: [] as string[],
  /** Every spawn: [command, ...args]. */
  spawned: [] as string[][],
  /** What resolvePython() of the metals module answers; undefined: the real resolver. */
  metals: undefined as string | null | undefined,
}))

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  const fake = (cmd: string, args: readonly string[], opts: SpawnOptions) => {
    mocks.spawned.push([cmd, ...args])
    if (args[0] === '-c' && args[1] === mocks.probe) {
      mocks.probed.push(cmd)
      if (mocks.probeExit !== null) return actual.spawn(process.execPath, ['-e', `process.exitCode = ${mocks.probeExit}`], opts)
    }
    return actual.spawn(cmd, args, opts)
  }
  return { ...actual, spawn: fake }
})

vi.mock('../ml/python.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../ml/python.js')>()
  return { ...actual, resolvePython: () => (mocks.metals !== undefined ? Promise.resolve(mocks.metals) : actual.resolvePython()) }
})

let dir = ''
let n = 0
/** A fresh empty folder under the temp root. */
const folder = (): string => {
  const p = join(dir, `case-${++n}`)
  mkdirSync(p, { recursive: true })
  return p
}
const file = (path: string, content = ''): string => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
  return path
}
/**
 * Point the module at an ml folder (default: a fresh one without a venv) and a pipeline script
 * (default: a path that does not exist), with PROC_PYTHON = `python` (default blank, i.e. unset).
 */
const isolate = (opts: { mlDir?: string; script?: string; python?: string } = {}) => {
  vi.stubEnv('PROC_PYTHON', opts.python ?? '')
  __resetProcPythonForTests({ mlDir: opts.mlDir ?? folder(), script: opts.script ?? join(folder(), 'run.py') })
}
const failure = (p: Promise<unknown>): Promise<Error | null> =>
  p.then(
    () => null,
    (e: unknown) => e as Error,
  )

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'paloma-procpy-'))
})
afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})
afterEach(() => {
  vi.unstubAllEnvs()
  mocks.probeExit = null
  mocks.probed = []
  mocks.spawned = []
  mocks.metals = undefined
  __resetProcPythonForTests()
  __resetPythonForTests()
})

describe('procDataDir and procDbSegment (facts §2.9)', () => {
  it("names the folder after the database file, 'memory-<pid>' under the suite's in-memory database — never a colon in a path", () => {
    expect(process.env.DB_PATH).toBe(':memory:') // the suite's database: never overridden here
    // One folder per process (and worker thread): every test worker opens its own in-memory
    // database, so two workers writing the same line at once never share hand-off files.
    const segment = procDbSegment()
    expect(segment).toMatch(/^memory-\d+(?:-\d+)?$/)
    expect(segment.split('-')[1]).toBe(String(process.pid))
    expect(procDbSegment(':memory:')).toBe(segment) // the same answer for the whole process
    expect(procDataDir()).toBe(resolve('data', 'procurement', segment))
    const corn = procDataDir('corn')
    expect(corn).toBe(resolve('data', 'procurement', segment, 'corn'))
    expect(corn.slice(parse(corn).root.length)).not.toContain(':')
    // A file database, by the absolute path dbPath() answers for it.
    expect(procDbSegment(resolve('data', 'demo.db'))).toBe('demo')
    expect(procDbSegment(resolve('data', 'gold.db'))).toBe('gold')
    expect(procDbSegment(resolve('data', 'scratch', 'stage8', 'gate', 'e2e.db'))).toBe('e2e')
  })

  it('strips the extension and replaces what a folder name cannot hold', () => {
    expect(procDbSegment(join('x', 'demo.db'))).toBe('demo')
    expect(procDbSegment(join('x', 'demo.backup.sqlite'))).toBe('demo.backup')
    expect(procDbSegment(join('x', 'noext'))).toBe('noext')
    expect(procDbSegment(join('x', 'we:ird*name?.db'))).toBe('we_ird_name_')
    expect(procDbSegment(join('x', 'trailing..db'))).toBe('trailing')
  })

  it('builds a folder for every line and refuses anything else rather than building a path from it', () => {
    for (const line of PROC_COMMODITY_IDS) expect(procDataDir(line)).toBe(join(procDataDir(), line))
    expect(() => procDataDir('../gold' as ProcCommodityId)).toThrow(new Error('Unknown procurement line: ../gold'))
  })
})

describe('resolveProcPython: PROC_PYTHON → ml/.venv-proc → the metals interpreter, mode lite', () => {
  it('ties the probe this file fakes to the one the module runs', () => {
    expect(PROC_IMPORT_PROBE).toBe(mocks.probe)
  })

  it('takes PROC_PYTHON as-is (trimmed) over an existing ml/.venv-proc, and probes the lite imports on it', async () => {
    const mlDir = folder()
    file(join(mlDir, '.venv-proc', 'Scripts', 'python.exe'))
    file(join(mlDir, '.venv-proc', 'bin', 'python'))
    isolate({ mlDir, python: '  C:/custom/python.exe  ' })
    mocks.probeExit = 0
    expect(await resolveProcPython()).toEqual({ python: 'C:/custom/python.exe', mode: 'lite', source: 'PROC_PYTHON' })
    expect(mocks.probed).toEqual(['C:/custom/python.exe'])
  })

  it('then ml/.venv-proc/Scripts/python.exe, then ml/.venv-proc/bin/python, then the metals interpreter', async () => {
    mocks.probeExit = 0
    const both = folder()
    const scripts = file(join(both, '.venv-proc', 'Scripts', 'python.exe'))
    file(join(both, '.venv-proc', 'bin', 'python'))
    isolate({ mlDir: both })
    expect(await resolveProcPython()).toEqual({ python: scripts, mode: 'lite', source: 'venv-proc' })

    const posix = folder()
    const bin = file(join(posix, '.venv-proc', 'bin', 'python'))
    isolate({ mlDir: posix })
    expect(await resolveProcPython()).toEqual({ python: bin, mode: 'lite', source: 'venv-proc' })

    isolate()
    mocks.metals = 'C:/metals/python.exe'
    expect(await resolveProcPython()).toEqual({ python: 'C:/metals/python.exe', mode: 'lite', source: 'metals' })
    expect(mocks.probed).toEqual([scripts, bin, 'C:/metals/python.exe'])
  })

  it("falls back through the metals resolver unchanged: ML_PYTHON is that resolver's variable, never read by this file", async () => {
    isolate()
    vi.stubEnv('ML_PYTHON', process.execPath)
    mocks.probeExit = 0
    expect(await resolveProcPython()).toEqual({ python: process.execPath, mode: 'lite', source: 'metals' })
    const source = readFileSync(resolve('server', 'procurement', 'python.ts'), 'utf8')
    expect(source).not.toMatch(/env\s*(?:\.|\[\s*['"`])ML_PYTHON/)
    expect(source).toMatch(/process\.env\.PROC_PYTHON/)
  })

  it('answers null when the chosen interpreter cannot import the lite stack (the real probe, on Node)', async () => {
    isolate({ python: process.execPath })
    expect(await resolveProcPython()).toBeNull()
    expect(mocks.probed).toEqual([process.execPath])
  })

  it('answers null without probing anything when no interpreter resolves', async () => {
    isolate()
    mocks.metals = null
    expect(await resolveProcPython()).toBeNull()
    expect(mocks.probed).toEqual([])
  })

  it('probes once for concurrent callers and serves later callers from the cache', async () => {
    isolate({ python: 'C:/custom/python.exe' })
    mocks.probeExit = 0
    const all = await Promise.all([resolveProcPython(), resolveProcPython(), resolveProcPython()])
    expect(all.map((r) => r?.python)).toEqual(['C:/custom/python.exe', 'C:/custom/python.exe', 'C:/custom/python.exe'])
    expect(await resolveProcPython()).toEqual(all[0])
    expect(mocks.probed).toHaveLength(1)
  })
})

describe('procPythonStatus', () => {
  it('keeps the event loop free while it probes, shares the in-flight probe and caches the answer', async () => {
    isolate({ python: process.execPath })
    let ticks = 0
    const timer = setInterval(() => {
      ticks++
    }, 5)
    const a = procPythonStatus()
    const b = procPythonStatus()
    expect(b).toBe(a) // the in-flight probe is shared
    const status = await a
    clearInterval(timer)
    expect(ticks).toBeGreaterThan(0) // timers fired while the child ran: nothing blocked
    expect(status).toMatchObject({ available: false, interpreter: process.execPath, source: 'PROC_PYTHON', mode: 'lite', versions: null })
    expect(status.error).toMatch(
      /^Python found \(.+\) but it cannot import the lite forecasting stack \(statsmodels, xgboost, pandas, numpy, scipy\): .+ \(pip install -r ml\/procurement\/requirements\.txt, npm run proc:venv, or set PROC_PYTHON\)$/,
    )
    const again = procPythonStatus()
    expect(again).not.toBe(a) // served from the cache, not the finished promise
    expect(await again).toEqual(status)
    expect(mocks.probed).toHaveLength(1)
  })

  it('says so when no interpreter resolves', async () => {
    isolate()
    mocks.metals = null
    expect(await procPythonStatus()).toEqual({
      available: false,
      interpreter: null,
      source: null,
      mode: null,
      versions: null,
      error:
        'No Python interpreter found for the procurement pipeline (set PROC_PYTHON, run npm run proc:venv, or install Python 3 and pip install -r ml/procurement/requirements.txt)',
    })
  })

  it('says so when run.py is not there yet, and reads no version', async () => {
    const script = join(folder(), 'procurement', 'run.py')
    isolate({ script, python: process.execPath })
    mocks.probeExit = 0
    expect(await procPythonStatus()).toEqual({
      available: false,
      interpreter: process.execPath,
      source: 'PROC_PYTHON',
      mode: 'lite',
      versions: null,
      error: `The procurement pipeline script is missing (${script}): ml/procurement/run.py is not in this checkout; versions not read`,
    })
    expect(mocks.spawned.some((s) => s.includes(script))).toBe(false)
  })

  it('reads the versions from `run.py version` when it exists (its last stdout line; mode and non-string values left out)', async () => {
    const script = file(
      join(folder(), 'version-ok.cjs'),
      [
        "if (process.argv[2] !== 'version') process.exitCode = 2",
        'else {',
        "  process.stdout.write('a warning printed first\\n')",
        "  process.stdout.write(JSON.stringify({ python: '3.13.3', numpy: '2.4.4', pandas: '2.2.3', scipy: '1.15.0', statsmodels: '0.14.6', xgboost: '3.1.3', torch: null, mode: 'lite', cores: 16 }) + '\\n')",
        '}',
      ].join('\n'),
    )
    isolate({ script, python: process.execPath })
    mocks.probeExit = 0
    expect(await procPythonStatus()).toEqual({
      available: true,
      interpreter: process.execPath,
      source: 'PROC_PYTHON',
      mode: 'lite',
      versions: { python: '3.13.3', numpy: '2.4.4', pandas: '2.2.3', scipy: '1.15.0', statsmodels: '0.14.6', xgboost: '3.1.3', torch: null },
      error: null,
    })
  })

  it('tells an interpreter that could not be started (no such file, an unrunnable venv python) from one that cannot import, with the remedy of its source', async () => {
    const script = file(join(folder(), 'never-run.cjs'), "process.stdout.write('RESULT C:/x.json\\n')")
    const missing = join(folder(), 'no-such-python.exe')
    isolate({ script, python: missing })
    expect(await resolveProcPython()).toBeNull()
    const status = await procPythonStatus()
    expect(status).toEqual({
      available: false,
      interpreter: missing,
      source: 'PROC_PYTHON',
      mode: 'lite',
      versions: null,
      error: `The procurement interpreter ${missing} (PROC_PYTHON) could not be started: spawn ${missing} ENOENT (point PROC_PYTHON at a Python 3 with the lite stack, or unset it)`,
    })
    expect((await failure(runProcPipeline(['backtest'])))?.message).toBe(status.error)

    const mlDir = folder()
    const broken = file(join(mlDir, '.venv-proc', 'Scripts', 'python.exe')) // an empty file: Windows EFTYPE, POSIX EACCES
    isolate({ mlDir, script })
    expect((await procPythonStatus()).error).toMatch(
      new RegExp(
        `^The procurement interpreter ${broken.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')} \\(ml/\\.venv-proc\\) could not be started: spawn .+ \\(delete the broken ml/\\.venv-proc \\(npm run proc:venv rebuilds it\\), or set PROC_PYTHON\\)$`,
      ),
    )

    const metals = join(folder(), 'metals-python.exe')
    isolate({ script })
    mocks.metals = metals
    expect((await procPythonStatus()).error).toBe(
      `The procurement interpreter ${metals} (the metals interpreter) could not be started: spawn ${metals} ENOENT (set PROC_PYTHON to a Python 3 with the lite stack, or repair the metals interpreter (ML_PYTHON or ml/.venv))`,
    )
    expect(mocks.probed).toEqual([missing, missing, missing, broken, metals]) // resolve, status and run each checked afresh (a failure is not cached)
    expect(mocks.spawned.some((s) => s.includes(script))).toBe(false)
  })

  it('reports a failing or a garbled version call as unavailable, with the reason', async () => {
    mocks.probeExit = 0
    isolate({
      script: file(join(folder(), 'version-fail.cjs'), "process.stderr.write('Traceback\\nModuleNotFoundError: No module named statsmodels\\n')\nprocess.exitCode = 1"),
      python: process.execPath,
    })
    expect(await procPythonStatus()).toMatchObject({ available: false, versions: null, error: 'ml/procurement/run.py version failed: ModuleNotFoundError: No module named statsmodels' })
    isolate({ script: file(join(folder(), 'version-garbled.cjs'), "process.stdout.write('3.13.3 2.4.4\\n')"), python: process.execPath })
    expect(await procPythonStatus()).toMatchObject({ available: false, versions: null, error: 'Unexpected version output from ml/procurement/run.py' })
  })
})

describe('runProcPipeline', () => {
  it('runs the script on the resolved interpreter with the args and the WHOLE environment plus UTF-8 / unbuffered, and resolves with the RESULT path', async () => {
    const out = folder()
    const script = file(
      join(folder(), 'pipeline-ok.cjs'),
      [
        "const say = (s) => process.stdout.write(s + '\\n')",
        "say('PROGRESS 0.1 args ' + process.argv.slice(2).join(' '))",
        "say('PROGRESS 0.9 env ' + [process.env.PYTHONIOENCODING, process.env.PYTHONUNBUFFERED, process.env.PALOMA_PROC_SENTINEL].join(','))",
        `say('RESULT ' + ${JSON.stringify(join(out, 'backtest_price_usd.json'))})`,
      ].join('\n'),
    )
    isolate({ script, python: process.execPath })
    vi.stubEnv('PALOMA_PROC_SENTINEL', 'kept')
    mocks.probeExit = 0
    const seen: [number, string][] = []
    const path = await runProcPipeline(['backtest', '--data-dir', out, '--max-origins', '3'], (f, m) => seen.push([f, m]))
    expect(path).toBe(join(out, 'backtest_price_usd.json'))
    expect(seen).toEqual([
      [0.1, `args backtest --data-dir ${out} --max-origins 3`],
      [0.9, 'env utf-8,1,kept'],
    ])
    expect(mocks.spawned.at(-1)).toEqual([process.execPath, script, 'backtest', '--data-dir', out, '--max-origins', '3'])
  })

  it('rejects before running anything when run.py is missing or no usable interpreter resolves', async () => {
    const missing = join(folder(), 'run.py')
    isolate({ script: missing, python: process.execPath })
    mocks.probeExit = 0
    expect((await failure(runProcPipeline(['backtest'])))?.message).toBe(`The procurement pipeline script is missing (${missing}): ml/procurement/run.py is not in this checkout`)

    const script = file(join(folder(), 'never-run.cjs'), "process.stdout.write('RESULT C:/x.json\\n')")
    isolate({ script, python: process.execPath })
    mocks.probeExit = null // the real probe: Node cannot import statsmodels
    expect((await failure(runProcPipeline(['backtest'])))?.message).toMatch(/^Python found \(.+\) but it cannot import the lite forecasting stack/)

    isolate({ script })
    mocks.metals = null
    expect((await failure(runProcPipeline(['backtest'])))?.message).toMatch(/^No Python interpreter found for the procurement pipeline/)
    expect(mocks.spawned.some((s) => s.includes(script) || s.includes(missing))).toBe(false)
  })

  it('never caches a failed check: once the remedy is applied the next call probes again and runs, and a fresh failing check drops an older pass', async () => {
    const out = folder()
    const script = file(join(folder(), 'pipeline-after-fix.cjs'), `process.stdout.write('RESULT ' + ${JSON.stringify(join(out, 'backtest_price_usd.json'))} + '\\n')`)
    isolate({ script, python: process.execPath })
    mocks.probeExit = 1 // the lite stack is missing
    expect((await failure(runProcPipeline(['backtest'])))?.message).toBe(
      `Python found (${process.execPath}) but it cannot import the lite forecasting stack (statsmodels, xgboost, pandas, numpy, scipy): exit 1 (pip install -r ml/procurement/requirements.txt, npm run proc:venv, or set PROC_PYTHON)`,
    )
    expect(await resolveProcPython()).toBeNull()
    mocks.probeExit = 0 // pip install ran: no reset, no restart
    expect(await runProcPipeline(['backtest'])).toBe(join(out, 'backtest_price_usd.json'))
    expect(await resolveProcPython()).toEqual({ python: process.execPath, mode: 'lite', source: 'PROC_PYTHON' }) // the pass is cached
    expect(mocks.probed).toHaveLength(3)

    mocks.probeExit = 1 // the install broke again: procPythonStatus checks afresh
    expect((await procPythonStatus()).available).toBe(false)
    expect(await resolveProcPython()).toBeNull() // the older pass is gone, not served from the cache
    expect(mocks.probed).toHaveLength(5)
  })

  it('names the script and the command when the pipeline fails, and kills it after opts.timeoutMs', async () => {
    mocks.probeExit = 0
    isolate({ script: file(join(folder(), 'pipeline-fail.cjs'), "process.stderr.write('ValueError: needs 96 months\\n')\nprocess.exitCode = 1"), python: process.execPath })
    expect((await failure(runProcPipeline(['backtest', '--data-dir', 'x'])))?.message).toBe('pipeline-fail.cjs backtest exited with 1: ValueError: needs 96 months')
    isolate({ script: file(join(folder(), 'pipeline-hang.cjs'), 'setInterval(() => {}, 1000)'), python: process.execPath })
    expect((await failure(runProcPipeline(['forecast'], () => {}, { timeoutMs: 300 })))?.message).toBe('pipeline-hang.cjs forecast timed out after 0.3 s: no output')
  })
})

describe("the machine's Python (skipped when there is none with the lite stack)", () => {
  it(
    'passes the real lite import probe and resolves through PROC_PYTHON',
    async (ctx) => {
      const machine = process.platform === 'win32' ? 'python' : 'python3'
      const imports = await new Promise<boolean>((done) => {
        const child = spawn(machine, ['-c', PROC_IMPORT_PROBE], { windowsHide: true, stdio: 'ignore' })
        child.on('error', () => done(false))
        child.on('close', (code) => done(code === 0))
      })
      if (!imports) ctx.skip()
      isolate({ python: machine })
      expect(await resolveProcPython()).toEqual({ python: machine, mode: 'lite', source: 'PROC_PYTHON' })
    },
    240_000,
  )
})

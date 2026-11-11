import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { threadId } from 'node:worker_threads'
import { isProcCommodity, type ProcCommodityId } from '../../shared/procurement.js'
import { MEMORY_DB, dbPath } from '../db/client.js'
import { resolvePython, spawnPipeline } from '../ml/python.js'

// The procurement forecasting bridge (Stage 8, S8-1): which Python runs ml/procurement/run.py, its
// status, the pipeline call (the PROGRESS / RESULT protocol of the metals pipeline, through the
// shared spawnPipeline) and the hand-off folder the export layer writes and Python reads (Python
// never opens the database).
//
// Lite mode only (facts §2.1): statsmodels ETS / Theta / SARIMAX and xgboost quantile regression.
// No statsforecast / LightGBM / MAPIE / Chronos path exists, so the mode is always 'lite'.
//
// The interpreter, in order (ml/procurement/run.mjs picks the same one):
//   1. PROC_PYTHON — a path or a command on PATH, used as-is (blank counts as unset)
//   2. ml/.venv-proc/Scripts/python.exe (Windows venv: npm run proc:venv)
//   3. ml/.venv-proc/bin/python (POSIX venv)
//   4. the metals interpreter: resolvePython() of server/ml/python.ts, unchanged and shared (its own
//      order: ML_PYTHON, ml/.venv, then PATH). This file reads PROC_PYTHON only — the metals variable
//      belongs to the metals resolver, and is never the way to point the procurement pipeline anywhere.
// The chosen interpreter must start and import the lite stack (PROC_IMPORT_PROBE) or it is not
// usable: resolveProcPython() answers null and procPythonStatus() / runProcPipeline() say why — an
// interpreter that could not be started at all (a wrong PROC_PYTHON, a broken venv) is told apart
// from one that started and failed the import.
//
// Every probe spawns asynchronously with one probe in flight shared by concurrent callers: a
// synchronous spawn once froze the whole API for 15 s (server/ml/python.ts). A passing interpreter
// check is cached 10 minutes; a failing one is never cached, and a fresh failing check drops an
// older pass. So the next call sees a fix to what is already chosen (a pip install into it) or a
// newly created ml/.venv-proc without a restart — but not a newly installed Python on PATH (the
// metals resolver keeps its answer, null included, for the process) nor a changed PROC_PYTHON
// (read from this process's environment, which .env sets at boot): those need a restart. The
// status is cached 10 minutes, pass or fail, so it can lag a fix that runProcPipeline already sees.
// resolveProcPython, procPythonStatus and runProcPipeline all spawn Python, so no HTTP read path may
// call them (facts §1: the e2e API runs without Python): only the jobs and the CLI do. A page shows
// the interpreter a run used from the run's stored env instead.

/** The import every procurement interpreter must pass (`python -c <this>`): the lite stack, nothing else. */
export const PROC_IMPORT_PROBE = 'import statsmodels, xgboost, pandas, numpy, scipy'

/** Where the interpreter came from: PROC_PYTHON, the ml/.venv-proc venv, or the metals interpreter. */
export type ProcPythonSource = 'PROC_PYTHON' | 'venv-proc' | 'metals'

/** A usable procurement interpreter (it passed PROC_IMPORT_PROBE). */
export interface ProcPython {
  python: string
  mode: 'lite'
  source: ProcPythonSource
}

/** What procPythonStatus() answers (the shape of MlPythonStatus, for the procurement pipeline). */
export interface ProcPythonStatus {
  /** The interpreter imports the lite stack AND `run.py version` answered. */
  available: boolean
  interpreter: string | null
  source: ProcPythonSource | null
  /** Always 'lite' once an interpreter is found (facts §2.1); null without one. */
  mode: 'lite' | null
  /** From `run.py version` (python, numpy, pandas, scipy, statsmodels, xgboost …; its `mode` key left out); null when not read. */
  versions: Record<string, string | null> | null
  error: string | null
}

const TTL_MS = 600_000
const PROBE_TIMEOUT_MS = 120_000

const defaultPaths = () => ({ mlDir: resolve('ml'), script: resolve('ml', 'procurement', 'run.py') })
let paths = defaultPaths()

/** Each child gets the WHOLE environment (Python finds the user site-packages through it) plus UTF-8, unbuffered output. */
const procEnv = (): NodeJS.ProcessEnv => ({ ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' })

const NO_INTERPRETER =
  'No Python interpreter found for the procurement pipeline (set PROC_PYTHON, run npm run proc:venv, or install Python 3 and pip install -r ml/procurement/requirements.txt)'
const cannotImport = (python: string, why: string) =>
  `Python found (${python}) but it cannot import the lite forecasting stack (statsmodels, xgboost, pandas, numpy, scipy): ${why} (pip install -r ml/procurement/requirements.txt, npm run proc:venv, or set PROC_PYTHON)`
const SOURCE_NAME: Record<ProcPythonSource, string> = { PROC_PYTHON: 'PROC_PYTHON', 'venv-proc': 'ml/.venv-proc', metals: 'the metals interpreter' }
const START_REMEDY: Record<ProcPythonSource, string> = {
  PROC_PYTHON: 'point PROC_PYTHON at a Python 3 with the lite stack, or unset it',
  'venv-proc': 'delete the broken ml/.venv-proc (npm run proc:venv rebuilds it), or set PROC_PYTHON',
  metals: 'set PROC_PYTHON to a Python 3 with the lite stack, or repair the metals interpreter (ML_PYTHON or ml/.venv)',
}
/** The process never started (the spawn failed: ENOENT, EFTYPE, EACCES …): nothing to pip install into. */
const cannotStart = (python: string, source: ProcPythonSource, why: string) =>
  `The procurement interpreter ${python} (${SOURCE_NAME[source]}) could not be started: ${why} (${START_REMEDY[source]})`
const missingScript = (script: string) => `The procurement pipeline script is missing (${script}): ml/procurement/run.py is not in this checkout`

const lastLine = (text: string): string =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .at(-1) ?? ''

interface Finished {
  status: number | null
  stdout: string
  stderr: string
  /** False when the process never started: the spawn failed (ENOENT, EFTYPE, EACCES …). */
  started: boolean
  error?: Error
}

/**
 * Spawn `cmd args` (an argument array, no shell) and wait for it without blocking the event loop;
 * a spawn failure or a timeout is a result, never a throw.
 */
function runToEnd(cmd: string, args: string[], timeoutMs: number): Promise<Finished> {
  return new Promise((done) => {
    let stdout = ''
    let stderr = ''
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(cmd, args, { env: procEnv(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (e) {
      done({ status: null, stdout, stderr, started: false, error: e as Error })
      return
    }
    const timer = setTimeout(() => child.kill(), timeoutMs)
    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (c: string) => {
      stdout += c
    })
    child.stderr?.on('data', (c: string) => {
      stderr += c
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      // pid is undefined when the spawn failed; an 'error' from a started child is a failed kill
      done({ status: null, stdout, stderr, started: child.pid !== undefined, error })
    })
    child.on('close', (status) => {
      clearTimeout(timer)
      done({ status, stdout, stderr, started: true })
    })
  })
}

/** Steps 1–4 of the order, without the import probe. */
async function selectProcPython(): Promise<{ python: string; source: ProcPythonSource } | null> {
  const set = process.env.PROC_PYTHON?.trim()
  if (set) return { python: set, source: 'PROC_PYTHON' }
  for (const venv of [join(paths.mlDir, '.venv-proc', 'Scripts', 'python.exe'), join(paths.mlDir, '.venv-proc', 'bin', 'python')]) {
    if (existsSync(venv)) return { python: venv, source: 'venv-proc' }
  }
  const metals = await resolvePython()
  return metals ? { python: metals, source: 'metals' } : null
}

interface Check {
  python: string | null
  source: ProcPythonSource | null
  ok: boolean
  error: string | null
}

async function inspect(): Promise<Check> {
  const sel = await selectProcPython()
  if (!sel) return { python: null, source: null, ok: false, error: NO_INTERPRETER }
  const r = await runToEnd(sel.python, ['-c', PROC_IMPORT_PROBE], PROBE_TIMEOUT_MS)
  if (r.status === 0) return { ...sel, ok: true, error: null }
  if (!r.started) return { ...sel, ok: false, error: cannotStart(sel.python, sel.source, r.error?.message ?? 'the spawn failed') }
  const why = lastLine(r.stderr) || r.error?.message || (r.status === null ? 'it did not finish' : `exit ${r.status}`)
  return { ...sel, ok: false, error: cannotImport(sel.python, why) }
}

// Bumped by the test reset, so a probe that finishes after a reset never refills a cache.
let generation = 0
let checkCache: { at: number; value: Check } | null = null
let checkInflight: Promise<Check> | null = null

/**
 * The interpreter and its import probe, one probe in flight; `fresh` skips the cache. Only a passing
 * check is cached (10 minutes): a failing one empties the cache, so the next call checks again.
 */
function checkProcPython(fresh = false): Promise<Check> {
  if (!fresh && checkCache && Date.now() - checkCache.at < TTL_MS) return Promise.resolve(checkCache.value)
  if (checkInflight) return checkInflight
  const gen = generation
  const inflight = inspect()
    .then((value) => {
      if (gen === generation) checkCache = value.ok ? { at: Date.now(), value } : null
      return value
    })
    .finally(() => {
      if (checkInflight === inflight) checkInflight = null
    })
  checkInflight = inflight
  return inflight
}

/**
 * The procurement interpreter (PROC_PYTHON → ml/.venv-proc → the metals interpreter), mode 'lite',
 * when it starts and imports the lite stack; null when none resolves or the one that does cannot
 * start or import it (procPythonStatus says which). Asynchronous; a passing answer is cached 10
 * minutes, a null one is not (the next call checks again); concurrent callers share one probe.
 */
export async function resolveProcPython(): Promise<ProcPython | null> {
  const c = await checkProcPython()
  return c.ok && c.python && c.source ? { python: c.python, mode: 'lite', source: c.source } : null
}

let statusCache: { at: number; value: ProcPythonStatus } | null = null
let statusInflight: Promise<ProcPythonStatus> | null = null

async function probeStatus(): Promise<ProcPythonStatus> {
  const c = await checkProcPython(true)
  const base = { interpreter: c.python, source: c.source, mode: c.python ? ('lite' as const) : null }
  if (!c.ok || !c.python) return { available: false, ...base, versions: null, error: c.error ?? NO_INTERPRETER }
  const script = paths.script
  if (!existsSync(script)) return { available: false, ...base, versions: null, error: `${missingScript(script)}; versions not read` }
  const r = await runToEnd(c.python, [script, 'version'], PROBE_TIMEOUT_MS)
  if (r.status !== 0) {
    const why = lastLine(r.stderr) || r.error?.message || (r.status === null ? 'it did not finish' : `exit ${r.status}`)
    return { available: false, ...base, versions: null, error: `ml/procurement/run.py version failed: ${why}` }
  }
  try {
    const parsed: unknown = JSON.parse(lastLine(r.stdout) || 'null')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
    const versions: Record<string, string | null> = {}
    for (const [k, v] of Object.entries(parsed)) {
      if (k !== 'mode' && (typeof v === 'string' || v === null)) versions[k] = v
    }
    return { available: true, ...base, versions, error: null }
  } catch {
    return { available: false, ...base, versions: null, error: 'Unexpected version output from ml/procurement/run.py' }
  }
}

/**
 * Interpreter, mode, source and library versions (from `run.py version`, or the reason they were
 * not read: no interpreter, the import probe failed, run.py missing, the call failed). Asynchronous —
 * never a synchronous spawn; cached 10 minutes; concurrent callers share the in-flight probe.
 */
export function procPythonStatus(): Promise<ProcPythonStatus> {
  if (statusCache && Date.now() - statusCache.at < TTL_MS) return Promise.resolve(statusCache.value)
  if (statusInflight) return statusInflight
  const gen = generation
  const inflight = probeStatus()
    .then((value) => {
      if (gen === generation) statusCache = { at: Date.now(), value }
      return value
    })
    .finally(() => {
      if (statusInflight === inflight) statusInflight = null
    })
  statusInflight = inflight
  return inflight
}

/**
 * Run `ml/procurement/run.py <args>` on the procurement interpreter; resolves with the RESULT path
 * (facts §4). Rejects without running run.py when no usable interpreter resolves (with the status's
 * reason; a failed check is never cached, so a pip install into the chosen interpreter is picked up
 * by the next call — see the header for what still needs a restart) or
 * run.py is missing; then with spawnPipeline's errors (`run.py <command> exited with <code>:
 * <stderr tail>`, `… timed out after <s> s: …` when `opts.timeoutMs` is given — default none; a
 * timeoutMs that is not a finite number above 0 and at most 2^31 − 1 is a RangeError and run.py is
 * not spawned). The child gets the whole environment plus PYTHONIOENCODING=utf-8 and PYTHONUNBUFFERED=1.
 */
export async function runProcPipeline(
  args: string[],
  onProgress: (fraction: number, message: string) => void = () => {},
  opts: { timeoutMs?: number } = {},
): Promise<string> {
  const c = await checkProcPython()
  if (!c.ok || !c.python) throw new Error(c.error ?? NO_INTERPRETER)
  const script = paths.script
  if (!existsSync(script)) throw new Error(missingScript(script))
  return spawnPipeline(c.python, script, args, procEnv(), onProgress, opts)
}

/**
 * The hand-off segment of a database (facts §2.9): its file name without the extension ('demo' for
 * data/demo.db, 'gold' for the default data/gold.db) and, for the in-memory database, 'memory-<pid>'
 * ('memory-<pid>-<threadId>' inside a worker thread): every test worker opens its own in-memory
 * database, so each gets its own folder and two workers never read each other's hand-off files.
 * Never a colon in a path; a character a Windows folder name cannot hold becomes '_'. No I/O; the
 * same answer for the whole process (defaults to the connected database's path, dbPath()).
 */
export function procDbSegment(path: string = dbPath()): string {
  if (path === MEMORY_DB) return threadId === 0 ? `memory-${process.pid}` : `memory-${process.pid}-${threadId}`
  const name = basename(path, extname(path))
  const safe = [...name]
    .map((ch) => (ch.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(ch) ? '_' : ch))
    .join('')
    .replace(/[. ]+$/, '')
  return safe || 'db'
}

/**
 * `data/procurement/<procDbSegment()>/` (absolute), or its `<line>/` folder: where the export layer
 * writes the hand-off files of facts §3 and Python writes its RESULT JSON, so two databases never read
 * each other's files (under the test suite: data/procurement/memory-<pid>/, one per worker). No
 * directory is created. Throws on an unknown line (never a path from unchecked input).
 */
export function procDataDir(line?: ProcCommodityId): string {
  if (line !== undefined && !isProcCommodity(line)) throw new Error(`Unknown procurement line: ${String(line)}`)
  const dir = resolve('data', 'procurement', procDbSegment())
  return line === undefined ? dir : join(dir, line)
}

/**
 * Tests only: forget the interpreter check and the status, and point the module at a temporary ml
 * folder (where `.venv-proc` is looked for) and pipeline script — the repo's ml/ and
 * ml/procurement/run.py when omitted.
 */
export function __resetProcPythonForTests(override: { mlDir?: string; script?: string } = {}): void {
  generation++
  checkCache = null
  checkInflight = null
  statusCache = null
  statusInflight = null
  paths = { ...defaultPaths(), ...override }
}

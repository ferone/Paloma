import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { ML_DEVICE_MODES, type MlDeviceMode, type MlPythonStatus } from '../../shared/ml.js'
import { getSetting } from '../db/repo.js'

// Locates the Python interpreter (same order as ml/run.mjs) and runs
// ml/pipeline.py, streaming its `PROGRESS <f> <msg>` lines. The spawn and the
// PROGRESS / RESULT protocol live in spawnPipeline, which the procurement
// forecasting bridge (server/procurement/python.ts) shares with its own interpreter.
//
// Every probe is asynchronous: importing torch and xgboost takes 10–20 s on a cold machine, and
// a synchronous spawn here once froze the whole API (every other request queued behind it) the
// first time Settings asked for the ML status after boot. The interpreter and the version
// status are cached (the interpreter for the process, the status for 10 minutes) and a probe in
// flight is shared by concurrent callers, so the cost is paid once and never on the event loop.

const ML_DIR = resolve('ml')
const PIPELINE = join(ML_DIR, 'pipeline.py')

const isMode = (v: unknown): v is MlDeviceMode => typeof v === 'string' && (ML_DEVICE_MODES as readonly string[]).includes(v)

/**
 * Device mode passed to the pipeline as ML_DEVICE: the `ml.device` setting when
 * saved, else the ML_DEVICE environment variable, else 'auto' (the pipeline
 * benchmarks both devices per family and falls back to the CPU without CUDA).
 */
export function mlDeviceMode(): MlDeviceMode {
  let saved: unknown = null
  try {
    saved = getSetting<unknown>('ml.device', null)
  } catch {
    // no database (e.g. a bare CLI call): fall through to the environment
  }
  if (isMode(saved)) return saved
  const env = process.env.ML_DEVICE?.trim().toLowerCase()
  return isMode(env) ? env : 'auto'
}

interface RunResult {
  status: number | null
  stdout: string
  stderr: string
  error?: Error
}

/** Run a command to completion without blocking the event loop; a spawn failure or a timeout is a result, never a throw. */
function run(cmd: string, args: string[], opts: { timeoutMs: number; env?: NodeJS.ProcessEnv }): Promise<RunResult> {
  return new Promise((done) => {
    let stdout = ''
    let stderr = ''
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(cmd, args, { env: opts.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (e) {
      done({ status: null, stdout, stderr, error: e as Error })
      return
    }
    const timer = setTimeout(() => child.kill(), opts.timeoutMs)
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
      done({ status: null, stdout, stderr, error })
    })
    child.on('close', (status) => {
      clearTimeout(timer)
      done({ status, stdout, stderr })
    })
  })
}

let cachedPython: string | null | undefined
let pythonInflight: Promise<string | null> | null = null

/**
 * The interpreter: ML_PYTHON, else ml/.venv, else — on PATH — the first Python that imports the
 * pipeline dependencies (several Pythons often coexist), else the first that runs at all.
 * Resolved once per process; concurrent callers share the probe.
 */
export function resolvePython(): Promise<string | null> {
  if (cachedPython !== undefined) return Promise.resolve(cachedPython)
  if (pythonInflight) return pythonInflight
  pythonInflight = (async () => {
    const candidates = [
      process.env.ML_PYTHON,
      join(ML_DIR, '.venv', 'Scripts', 'python.exe'),
      join(ML_DIR, '.venv', 'bin', 'python'),
    ].filter((x): x is string => !!x)
    for (const c of candidates) {
      if (c === process.env.ML_PYTHON || existsSync(c)) return c
    }
    let runnable: string | null = null
    for (const cmd of process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python']) {
      if ((await run(cmd, ['-c', 'import sklearn, pandas, joblib, xgboost, torch'], { timeoutMs: 120_000 })).status === 0) return cmd
      if (!runnable && (await run(cmd, ['--version'], { timeoutMs: 20_000 })).status === 0) runnable = cmd
    }
    return runnable
  })()
    .then((found) => {
      cachedPython = found
      return found
    })
    .finally(() => {
      pythonInflight = null
    })
  return pythonInflight
}

let statusCache: { at: number; value: MlPythonStatus } | null = null
let statusInflight: Promise<MlPythonStatus> | null = null

/** Interpreter + library versions (cached for 10 minutes; one probe at a time, shared by concurrent callers). */
export function pythonStatus(): Promise<MlPythonStatus> {
  if (statusCache && Date.now() - statusCache.at < 600_000) return Promise.resolve({ ...statusCache.value, deviceMode: mlDeviceMode() })
  if (statusInflight) return statusInflight
  statusInflight = probeStatus()
    .then((value) => {
      statusCache = { at: Date.now(), value }
      return { ...value, deviceMode: mlDeviceMode() }
    })
    .finally(() => {
      statusInflight = null
    })
  return statusInflight
}

async function probeStatus(): Promise<MlPythonStatus> {
  const interpreter = await resolvePython()
  if (!interpreter) return { available: false, interpreter: null, pythonVersion: null, sklearnVersion: null, error: 'No Python interpreter found (set ML_PYTHON or create ml/.venv)' }
  const r = await run(interpreter, [PIPELINE, 'version'], { timeoutMs: 60_000, env: pyEnv() })
  if (r.status !== 0) {
    const err = (r.stderr || r.error?.message || '').trim().split('\n').at(-1) || 'python failed'
    return { available: false, interpreter, pythonVersion: null, sklearnVersion: null, error: `Python found but the pipeline dependencies are missing: ${err} (pip install -r ml/requirements.txt)` }
  }
  try {
    const v = JSON.parse(r.stdout.trim().split('\n').at(-1) ?? '{}') as {
      python?: string
      sklearn?: string
      xgboost?: string | null
      torch?: string | null
      cuda?: boolean
      gpu?: string | null
    }
    return {
      available: true,
      interpreter,
      pythonVersion: v.python ?? null,
      sklearnVersion: v.sklearn ?? null,
      xgboostVersion: v.xgboost ?? null,
      torchVersion: v.torch ?? null,
      cuda: v.cuda ?? false,
      gpu: v.gpu ?? null,
      error: null,
    }
  } catch {
    return { available: false, interpreter, pythonVersion: null, sklearnVersion: null, error: 'Unexpected version output' }
  }
}

/** Tests only: forget the resolved interpreter and the status cache. */
export function __resetPythonForTests(): void {
  cachedPython = undefined
  pythonInflight = null
  statusCache = null
  statusInflight = null
}

function pyEnv(device?: MlDeviceMode): NodeJS.ProcessEnv {
  return { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1', ...(device ? { ML_DEVICE: device } : {}) }
}

/**
 * Run `pipeline.py <args>`; resolves with the RESULT path. Rejects with the
 * tail of stderr when the process fails. `device` becomes ML_DEVICE for the
 * child (default: `mlDeviceMode()`).
 */
export async function runPipeline(
  args: string[],
  onProgress: (fraction: number, message: string) => void = () => {},
  opts: { device?: MlDeviceMode } = {},
): Promise<string> {
  const python = await resolvePython()
  if (!python) throw new Error('No Python interpreter found (set ML_PYTHON or create ml/.venv)')
  return spawnPipeline(python, PIPELINE, args, pyEnv(opts.device ?? mlDeviceMode()), onProgress)
}

/** setTimeout's ceiling (2^31 − 1 ms, about 24.8 days): a longer delay fires after 1 ms instead. */
const MAX_TIMEOUT_MS = 2_147_483_647

/**
 * Spawn `<python> <script> <args>` with exactly `env` (pass the whole environment: nothing is
 * added) and follow the pipeline protocol on stdout: every `PROGRESS <0..1> <message>` line calls
 * `onProgress`, and the last `RESULT <path>` line is the value the promise resolves with once the
 * process exits 0. Any other ending rejects: a spawn failure with the spawn error itself, a
 * non-zero exit (or an exit 0 without a RESULT line) with
 * `<script file name> <args[0]> exited with <code>: <the last three stderr lines joined by ' | ', or 'no output'>`.
 * Never blocks the event loop. `timeoutMs` (default none: runPipeline passes none) kills a child
 * still running after that long and rejects with
 * `<script file name> <args[0]> timed out after <s> s: <the same stderr tail>`. It must be a finite
 * number of milliseconds above 0 and at most 2^31 − 1: anything else (0, a negative number, NaN,
 * Infinity, null — which would kill a healthy child at once and call it a timeout) rejects with a
 * RangeError before anything is spawned.
 */
export function spawnPipeline(
  python: string,
  script: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  onProgress: (fraction: number, message: string) => void,
  opts: { timeoutMs?: number } = {},
): Promise<string> {
  const name = basename(script)
  return new Promise((resolvePromise, reject) => {
    const { timeoutMs } = opts
    if (timeoutMs !== undefined && !(Number.isFinite(timeoutMs) && timeoutMs > 0 && timeoutMs <= MAX_TIMEOUT_MS)) {
      reject(new RangeError(`${name} ${args[0]}: timeoutMs must be a number of milliseconds above 0 and at most ${MAX_TIMEOUT_MS}, not ${String(timeoutMs)}`))
      return
    }
    const child = spawn(python, [script, ...args], { env, windowsHide: true })
    let resultPath: string | null = null
    let buf = ''
    let timedOut = false
    const errTail: string[] = []
    const timer =
      timeoutMs === undefined
        ? null
        : setTimeout(() => {
            if (child.exitCode !== null || child.signalCode !== null) return // exited; its pipes are closing
            timedOut = true
            child.kill()
          }, timeoutMs)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      buf += chunk
      let nl: number
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        const pm = /^PROGRESS\s+([\d.]+)\s+(.*)$/.exec(line)
        if (pm) onProgress(Number(pm[1]), pm[2])
        const rm = /^RESULT\s+(.+)$/.exec(line)
        if (rm) resultPath = rm[1]
      }
    })
    child.stderr.on('data', (chunk: string) => {
      errTail.push(...chunk.split(/\r?\n/).map((l) => l.trim()).filter(Boolean))
      if (errTail.length > 20) errTail.splice(0, errTail.length - 20)
    })
    child.on('error', (error) => {
      if (timer) clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      if (timer) clearTimeout(timer)
      const tail = errTail.slice(-3).join(' | ') || 'no output'
      if (timedOut) reject(new Error(`${name} ${args[0]} timed out after ${(timeoutMs ?? 0) / 1000} s: ${tail}`))
      else if (code === 0 && resultPath) resolvePromise(resultPath)
      else reject(new Error(`${name} ${args[0]} exited with ${code}: ${tail}`))
    })
  })
}

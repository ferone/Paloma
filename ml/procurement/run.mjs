#!/usr/bin/env node
/**
 * Entry point of the procurement forecasting pipeline (plain node, no deps). Resolves the
 * interpreter, then runs ml/procurement/run.py (or `--script <python args>`), forwarding argv and
 * the exit code. Lite mode only: statsmodels ETS / Theta / SARIMAX and xgboost quantile regression
 * (ml/procurement/requirements.txt).
 *
 * Interpreter, in order — the server resolves the same one (server/procurement/python.ts):
 *   1. env PROC_PYTHON (a path or a command on PATH, used as-is; blank counts as unset)
 *   2. ml/.venv-proc/Scripts/python.exe   (Windows venv: npm run proc:venv)
 *   3. ml/.venv-proc/bin/python           (POSIX venv)
 *   4. the metals interpreter, in ml/run.mjs's order: env ML_PYTHON, ml/.venv/Scripts/python.exe,
 *      ml/.venv/bin/python, then `python3` / `python` on PATH (`python` first on Windows, where
 *      `python3` is usually the Store alias stub) preferring one that imports the metals pipeline
 *      deps, else the first that runs
 * PROC_PYTHON is the way to point the procurement pipeline at another interpreter: ML_PYTHON moves
 * the metals pipeline too. `.env` is read the way the server reads it (dotenv: from the current
 * folder, never over a variable the shell already set), so a PROC_PYTHON saved there picks the same
 * interpreter here as in the jobs. Whether that interpreter imports the lite stack is for Python to
 * say (a ModuleNotFoundError); the server checks it before every run.
 *
 *   node ml/procurement/run.mjs version
 *   node ml/procurement/run.mjs backtest --data-dir data/procurement/demo/corn --max-origins 6
 *   node ml/procurement/run.mjs --script -m pytest ml/procurement -q -p no:cacheprovider   (npm run proc:pytest)
 *   node ml/procurement/run.mjs --venv [dry-run=yes | --dry-run]                           (npm run proc:venv)
 *
 * --venv creates ml/.venv-proc with the metals interpreter (step 4) when it does not exist, then
 * installs requirements.txt into the venv's own python (network; about 0.4 GB installed). A dry run
 * prints the commands and runs neither: `npm run proc:venv -- dry-run=yes` (the repo's key=value
 * form), `-- --dry-run`, or `npm run proc:venv --dry-run` — npm swallows that flag instead of passing
 * it on, but sets npm_config_dry_run=true, which is read too. Any other argument is refused, so a
 * mistyped switch never starts the install. When creating the venv or the install fails, a venv
 * this call created is removed again: a half-built ml/.venv-proc would win over a working metals
 * interpreter with no fall-through. A folder that was there before is never deleted (and one
 * without a python in it is refused rather than built over); an interrupted run (Ctrl+C) can still
 * leave one behind — delete ml/.venv-proc by hand then.
 *
 * pytest exits 5 when it collects no test. Under `--script -m pytest` that exit is read as success
 * ONLY when every path argument that exists is a folder holding no file pytest would collect by its
 * default names (test_*.py, *_test.py; no pytest.ini / pyproject.toml / setup.cfg / tox.ini in this
 * repo changes them): there is nothing to run yet. A folder holding a test file, a file argument, a
 * symlink, an unreadable folder or no path argument at all keeps the 5 — a real "no tests ran".
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url)) // ml/procurement
const mlDir = dirname(here) // ml
const PATH_COMMANDS = process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python']
const PYTEST_NO_TESTS_COLLECTED = 5
// pytest's default python_files; case-insensitive because its fnmatch is on Windows (and wider is safer).
const DEFAULT_TEST_FILE = /^test_.*\.py$|_test\.py$/i
const VENV_DRY_RUN_ARGS = ['dry-run=yes', '--dry-run']

try {
  process.loadEnvFile() // ./.env, as dotenv/config reads it for the server; existing variables win
} catch {
  // no .env: the shell's environment only
}

function fail(message) {
  console.error(`run.mjs: ${message}`)
  process.exit(1)
}

const succeeds = (cmd, args) => {
  try {
    return spawnSync(cmd, args, { stdio: 'pipe', windowsHide: true }).status === 0
  } catch {
    return false
  }
}

/** ml/run.mjs's resolution (the metals interpreter), unchanged. */
function metalsPython() {
  if (process.env.ML_PYTHON) return process.env.ML_PYTHON
  for (const p of [join(mlDir, '.venv', 'Scripts', 'python.exe'), join(mlDir, '.venv', 'bin', 'python')]) {
    if (existsSync(p)) return p
  }
  let runnable = null
  for (const cmd of PATH_COMMANDS) {
    if (succeeds(cmd, ['-c', 'import sklearn, pandas, joblib, xgboost, torch'])) return cmd
    if (!runnable && succeeds(cmd, ['--version'])) runnable = cmd
  }
  return runnable
}

const venvDir = join(mlDir, '.venv-proc')
const venvCandidates = [join(venvDir, 'Scripts', 'python.exe'), join(venvDir, 'bin', 'python')]

/** Steps 1–4 of the order above. */
function procPython() {
  const set = process.env.PROC_PYTHON?.trim()
  if (set) return { python: set, source: 'PROC_PYTHON' }
  for (const p of venvCandidates) {
    if (existsSync(p)) return { python: p, source: 'ml/.venv-proc' }
  }
  const metals = metalsPython()
  return metals ? { python: metals, source: 'the metals interpreter' } : null
}

/**
 * Run to completion with the terminal attached; `step` echoes the command first, `dryRun` only
 * echoes it. Answers { status } (a missing code, e.g. a signal, reads 1), or { status: 1, error }
 * when the command could not be launched — the caller decides what to do about it.
 */
function run(cmd, args, { step = false, dryRun = false } = {}) {
  if (step || dryRun) console.error(`run.mjs: ${[cmd, ...args].map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}`)
  if (dryRun) return { status: 0 }
  const r = spawnSync(cmd, args, { stdio: 'inherit', env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' } })
  return r.error ? { status: 1, error: r.error } : { status: r.status ?? 1 }
}

/**
 * A failed step of makeVenv: remove the venv when THIS call created it (a half-built one would win
 * over the metals interpreter), never a folder that was there before; then exit with `code`.
 */
function abandonVenv(why, code, creating) {
  if (!creating) {
    console.error(
      `run.mjs: ${why}; ${venvDir} was there before this call and is left as it was: while its python exists it wins over the metals interpreter (fix it, or delete the folder to fall back)`,
    )
  } else if (existsSync(venvDir)) {
    try {
      rmSync(venvDir, { recursive: true, force: true })
      console.error(`run.mjs: ${why}; removed the ${venvDir} this call created (a half-built venv would win over the metals interpreter)`)
    } catch (e) {
      console.error(`run.mjs: ${why}; could not remove the half-built ${venvDir} (${e.message}): delete it by hand, or it wins over the metals interpreter`)
    }
  } else {
    console.error(`run.mjs: ${why}`)
  }
  process.exit(code)
}

/** One step of makeVenv; returns only when it succeeded (or in a dry run). */
function venvStep(cmd, args, { dryRun, creating }) {
  const r = run(cmd, args, { step: true, dryRun })
  if (r.error) abandonVenv(`failed to launch "${cmd}": ${r.error.message}`, 1, creating)
  if (r.status !== 0) abandonVenv(`${[cmd, ...args].join(' ')} exited with ${r.status}`, r.status, creating)
}

/** npm run proc:venv: ml/.venv-proc from the metals interpreter, then requirements.txt into the venv itself. */
function makeVenv(args) {
  const unknown = args.filter((a) => !VENV_DRY_RUN_ARGS.includes(a))
  if (unknown.length > 0) fail(`--venv takes only dry-run=yes or --dry-run, not: ${unknown.join(' ')}`)
  const dryRun = args.length > 0 || process.env.npm_config_dry_run === 'true'
  if (dryRun) console.error('run.mjs: dry run: the commands are printed, none is run')
  let python = venvCandidates.find((p) => existsSync(p))
  // Only a venv this call creates may be removed when a step fails.
  const creating = !python
  if (creating) {
    if (existsSync(venvDir)) fail(`${venvDir} exists but holds no python (a broken or half-deleted venv): delete that folder, then run npm run proc:venv again`)
    const base = metalsPython()
    if (!base) fail('no python interpreter found to create ml/.venv-proc (install Python 3, or set ML_PYTHON)')
    venvStep(base, ['-m', 'venv', venvDir], { dryRun, creating })
    python = dryRun ? venvCandidates[process.platform === 'win32' ? 0 : 1] : venvCandidates.find((p) => existsSync(p))
    if (!python) abandonVenv(`${base} -m venv created no python under ${venvDir}`, 1, creating)
  }
  venvStep(python, ['-m', 'pip', 'install', '-r', join(here, 'requirements.txt')], { dryRun, creating })
  if (process.env.PROC_PYTHON?.trim()) {
    console.error('run.mjs: PROC_PYTHON is set and wins over ml/.venv-proc: unset it to run the pipeline on the venv')
  }
  process.exit(0)
}

/**
 * True when `path` may hold a test pytest collects: anything but a readable folder (a file argument
 * is collected whatever its name), or a folder with a test_*.py / *_test.py anywhere below it (dot
 * folders and __pycache__ skipped, as pytest skips dot folders; a symlink counts as a test).
 */
function mayHoldTests(path) {
  try {
    if (!statSync(path).isDirectory()) return true
    for (const e of readdirSync(path, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name === '__pycache__') continue
      if (e.isSymbolicLink()) return true
      if (e.isDirectory() ? mayHoldTests(join(path, e.name)) : DEFAULT_TEST_FILE.test(e.name)) return true
    }
    return false
  } catch {
    return true
  }
}

const argv = process.argv.slice(2)
if (argv[0] === '--venv') makeVenv(argv.slice(1))

const found = procPython()
if (!found) {
  fail(
    'no python interpreter found for the procurement pipeline.\n' +
      '  Set PROC_PYTHON, or create the venv: npm run proc:venv\n' +
      '  (lite mode needs statsmodels, xgboost, pandas, numpy and scipy: ml/procurement/requirements.txt)',
  )
}
console.error(`run.mjs: ${found.python} (${found.source}); lite mode: statsmodels + xgboost`)

let args
if (argv[0] === '--script') {
  args = argv.slice(1)
} else {
  const script = join(here, 'run.py')
  if (!existsSync(script)) fail(`${script} is missing: the procurement pipeline is not in this checkout`)
  args = [script, ...argv]
}
const r = run(found.python, args)
if (r.error) fail(`failed to launch "${found.python}": ${r.error.message}`)
const status = r.status
if (status === PYTEST_NO_TESTS_COLLECTED && args[0] === '-m' && args[1] === 'pytest') {
  const targets = args.slice(2).filter((a) => !a.startsWith('-') && existsSync(a))
  if (targets.length > 0 && !targets.some(mayHoldTests)) {
    console.error(`run.mjs: pytest collected no tests and ${targets.join(', ')} holds no test file yet (test_*.py, *_test.py): exit 5 read as success`)
    process.exit(0)
  }
}
process.exit(status)

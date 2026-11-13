// Starts the API for the visual run (npm run e2e:visual, playwright.visual.config.ts) on a COPY of the demo database:
// data/demo.db is copied with the better-sqlite3 backup API (a consistent snapshot of a live WAL database, the source
// opened read-only) to data/e2e-visual.db, the only file this script writes, and the API serves that copy on 3902 with the
// scheduler off, Yahoo offline and both paid keys blanked. Three decisions: (1) the copy is taken fresh on every run, so the
// screenshots show the demo book as it stands and never a state an earlier run wrote; (2) a key saved in Settings (the
// secrets table) outranks the environment (server/lib/env.ts) and the copy sits beside data/secret.key, which decrypts it,
// so the copy's saved keys are deleted before the API starts — the run can never bill OpenRouter or Databento, whatever the
// demo database holds; (3) nothing is seeded on top: the pages show what the demo database holds (a synthetic forecast
// seed would have to bypass the live forecast's uncalibrated guard).
import { spawn } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import Database from 'better-sqlite3'

const source = resolve('data/demo.db')
const target = resolve('data/e2e-visual.db')

// The copy goes to data/e2e-visual.db and nowhere else. A DB_PATH inherited from the shell is not a way to pick the
// target (or the source): the script refuses it rather than guess which database was meant.
const inherited = process.env.DB_PATH ? resolve(process.env.DB_PATH) : null
if (basename(target) !== 'e2e-visual.db' || target === source || (inherited != null && inherited !== target)) {
  console.error(`[visual] refusing to run with DB_PATH=${inherited ?? target}: the visual run copies data/demo.db into data/e2e-visual.db and writes nothing else (unset DB_PATH)`)
  process.exit(1)
}
if (!existsSync(source)) {
  console.error('[visual] data/demo.db not found: the visual run screenshots a copy of the demo database. Build it first (docs/procurement/README.md: DB_PATH=data/demo.db npm run proc:seed-demo, then its strategy and forecast runs).')
  process.exit(1)
}

for (const f of [target, `${target}-wal`, `${target}-shm`]) rmSync(f, { force: true })
const demo = new Database(source, { readonly: true, fileMustExist: true })
try {
  // One step after the first: SQLite restarts a stepped backup whenever another connection writes the source, and the
  // demo database is live (the online demo writes it), so the pages are copied in a single pass.
  await demo.backup(target, { progress: () => 0x7fffffff })
} finally {
  demo.close()
}

const copy = new Database(target, { fileMustExist: true })
try {
  const hasSecrets = copy.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'secrets'").get()
  const cleared = hasSecrets ? copy.prepare('DELETE FROM secrets').run().changes : 0
  console.log(`[visual] data/demo.db copied to data/e2e-visual.db${cleared ? `; ${cleared} saved key(s) removed from the copy` : ''}`)
} finally {
  copy.close()
}

// OPENROUTER_API_KEY and DATABENTO_API_KEY are set to '' on purpose: dotenv never overrides a variable that is already
// set, so .env cannot re-inject a real key. MODULES names both modules, so a developer's .env cannot hide procurement.
// API_RATE_LIMIT 0 switches the API's per-address limiter off: the run's one browser outruns 600 requests a minute.
const env = {
  ...process.env,
  DB_PATH: target,
  SCHEDULER: '0',
  OFFLINE: '1',
  OPENROUTER_API_KEY: '',
  DATABENTO_API_KEY: '',
  MODULES: 'fund,procurement',
  API_RATE_LIMIT: '0',
  PORT: process.env.VISUAL_API_PORT || '3902',
}
const api = spawn('npx', ['tsx', 'server/index.ts'], { env, stdio: 'inherit', shell: process.platform === 'win32' })
const stop = () => api.kill()
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
api.on('exit', (code) => process.exit(code ?? 0))

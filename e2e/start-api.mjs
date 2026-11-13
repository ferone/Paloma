// Starts the API for the end-to-end suite against a throwaway database:
// data/e2e.db is recreated and seeded with the demo ledger and the procurement demo
// book on every run, then the strategy engine runs once over it (e2e/run-strategy.ts:
// the decision backtest and the recommend run of every line), the scheduler is off and
// Yahoo runs offline, so the suite never touches the real data/gold.db and never
// triggers a paid data pull. Seeding fetches free Yahoo closes, so the first step
// needs internet access.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'

const db = resolve('data/e2e.db')
for (const f of [db, `${db}-wal`, `${db}-shm`]) rmSync(f, { force: true })

// OPENROUTER_API_KEY is set to '' on purpose: dotenv never overrides a variable that
// is already set, so .env cannot re-inject a real key and the suite can never bill OpenRouter.
// MODULES names both modules explicitly, so the procurement specs never depend on a
// developer's .env having switched one off. API_RATE_LIMIT 0 switches the API's per-address
// limiter off: the suite's one browser outruns 600 requests a minute and would read 429s as failures.
const env = { ...process.env, DB_PATH: db, SCHEDULER: '0', OFFLINE: '1', OPENROUTER_API_KEY: '', MODULES: 'fund,procurement', API_RATE_LIMIT: '0', PORT: process.env.E2E_API_PORT || '3901' }
const shell = process.platform === 'win32'

// The demo seed prices its trades from real Yahoo closes (free), so it runs online;
// the API below then serves those cached closes with Yahoo switched off.
const seedEnv = { ...env }
delete seedEnv.OFFLINE
const seed = spawnSync('npx', ['tsx', 'server/portfolio/seed-demo.ts'], { env: seedEnv, stdio: 'inherit', shell })
if (seed.status !== 0) process.exit(seed.status ?? 1)

// The procurement demo book (contracts, hedges, approvals, the audit chain, the snapshot prices)
// goes into the same throwaway database. The seeder refuses only the real database by name and
// reads nothing from the network, so it runs under the API's own env (OFFLINE kept): the seed
// step never opens a network path the suite does not need. Spawned by its relative path: with a
// shell, Node does not quote an absolute path that carries a space.
const procSeed = 'server/procurement/seed-demo.ts'
if (existsSync(resolve(procSeed))) {
  const proc = spawnSync('npx', ['tsx', procSeed], { env, stdio: 'inherit', shell })
  if (proc.status !== 0) process.exit(proc.status ?? 1)
  // Stage 9: one strategy run over the seeded book (offline, the API's env), so the Strategy specs read stored
  // recommendations and the submit flow sends a real one. It refuses any database but e2e.db.
  const strategy = spawnSync('npx', ['tsx', 'e2e/run-strategy.ts'], { env, stdio: 'inherit', shell })
  if (strategy.status !== 0) process.exit(strategy.status ?? 1)
} else console.warn('[e2e] procurement seeder not found; procurement specs will see the not-seeded state')

const api = spawn('npx', ['tsx', 'server/index.ts'], { env, stdio: 'inherit', shell })
const stop = () => api.kill()
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
api.on('exit', (code) => process.exit(code ?? 0))

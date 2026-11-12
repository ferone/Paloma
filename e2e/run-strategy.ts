// Runs the strategy engine once on the throwaway e2e database (Stage 9, facts §5b B8): the decision
// backtest of every line, then the recommend run of every line, through the engine's own functions
// (never the CLI), so the Strategy specs read real stored runs and the submit flow sends a REAL
// recommendation. e2e/start-api.mjs spawns it after the procurement seed with the API's env
// (DB_PATH=data/e2e.db, OFFLINE=1, SCHEDULER=0). Two decisions: it refuses any database but e2e.db
// BEFORE importing server code (an import can open the database), and it exits non-zero when every
// line of the recommend run failed, so the suite never starts on a store without a run. The e2e store
// holds no contract bars: the backtest stores each line's explicit "no history" state and the
// recommendations rest on the coverage gap, priced off the dated snapshots.
import { basename, resolve } from 'node:path'

const target = process.env.DB_PATH
if (!target || basename(resolve(target)).toLowerCase() !== 'e2e.db') {
  console.error(`[e2e] refusing to run the strategy on ${target ?? '(DB_PATH unset)'}: only data/e2e.db`)
  process.exit(1)
}

const ctx = { progress() {}, log: (m: string) => console.log(`[e2e strategy] ${m}`), runId: null }

async function main(): Promise<void> {
  const { runStrategyBacktest } = await import('../server/procurement/strategy/backtest/engine.js')
  const { runStrategy } = await import('../server/procurement/strategy/service.js')
  const backtest = await runStrategyBacktest(ctx, {})
  console.log(`[e2e] ${backtest.summary}`)
  // 2,000 paths: the CFaR is only rendered here, and the API's startup budget is shared with the seeds.
  const run = await runStrategy(ctx, { paths: 2_000 })
  console.log(`[e2e] ${run.summary}`)
  if (run.lines.length > 0 && run.lines.every((l) => l.status === 'failed')) throw new Error('every line of the strategy run failed')
}

main()
  .then(() => process.exit(0))
  .catch((err: unknown) => {
    console.error(`[e2e] strategy run failed: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  })

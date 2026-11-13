// Operator remedies in the server's sentences, said in words for the committee's surfaces: the Overview cockpit's
// notes and the committee report (screen and print), and the AI page summaries. The server ends a sentence with the exact
// fix an operator types — an API path or an npm command — and the Data Center and the drawers keep it verbatim (the AI
// blocks say it in words too, server/procurement/ai-blocks.ts plainRemedy); a CFO reads where the fix lives instead. Only budgets have a form (Settings › Procurement policy › Budgets from the strip); the
// landed-cost parameters, tariffs and freight routes are set by an administrator; every command is a Data Center job.
// The committee report goes further (plainReportText: the report, and on the Overview the alert-set sentence alone,
// which names the job that raised the alerts — the rest of the Overview keeps plainRemedies): the developer text its
// sources, derivations, methodology, provenance, notes and decision cards carry is said in words too — a code reference
// ('(requirements.ts resolveRequirements)', dropped: the sentence already says what it does), a stored table
// ('proc_requirements' → 'requirements', 'proc_strategy_runs #8' → 'strategy run #8'), a job ('procurement.mark' → 'the
// daily mark job', a job remedy and its command-line twin said once), the FRED deflator ('CPIAUCSL' → 'US CPI'), a
// catalog series id in parentheses after its own words (dropped), a strategy id ('ladder_model' → the Strategy page's
// 'policy ladder + signal tilt'), a settings key ('policy.carry' → 'carry policy'), an engine field ('winRate' → 'win
// rate') and a COT market written as an id ('(WHEAT_SRW)' → '(SRW wheat)'; a market the CFTC names by a word, '(CORN)',
// stays, where plainRemedies' broader id rule drops any underscored capitals in parentheses). The Data Center path reads
// with one arrow, '(Data Center › Jobs)', a served '(Data Center → Jobs)' included.
// PURE: string in, string out, case kept (the page capitalises a list item); a sentence without any comes back
// unchanged, and a sentence already said in words is left as it is (idempotent).

import { PROC_SERIES } from '@shared/procurement/series'
import { STRATEGY_LABEL, type StrategyId } from '@shared/procurement/strategy'

type Rule = readonly [RegExp, string | ((match: string, ...groups: (string | undefined)[]) => string)]

const BUDGET_FORM = 'Settings › Procurement policy › Budgets from the strip'
const JOBS = '(Data Center › Jobs)'

/** The command remedies: specific phrasings first (a remedy used as a subject, two commands in one sentence), then each remedy on its own. */
const COMMANDS: readonly Rule[] = [
  [/POST \/api\/procurement\/budgets\/from-strip builds component budgets/g, `a budget built in ${BUDGET_FORM} carries components`],
  [/\brun npm run macro:refresh and npm run data:yahoo\b/g, `refresh the macro data and the market prices ${JOBS}`],
  [/\b(?:run )?POST \/api\/procurement\/budgets\/from-strip(?: or PUT \/api\/procurement\/budgets)?/g, `build the budget in ${BUDGET_FORM}`],
  [/\b(?:run )?PUT \/api\/procurement\/budgets\b/g, `build the budget in ${BUDGET_FORM}`],
  [/\b(?:run )?PUT \/api\/procurement\/landed-params\b/g, 'an administrator sets the landed-cost parameters'],
  [/\b(?:run )?PUT \/api\/procurement\/tariffs\b/g, 'an administrator enters the tariff'],
  [/\b(?:run )?PUT \/api\/procurement\/freight-routes\b/g, 'an administrator enters the freight route'],
  [/\b(?:run )?npm run proc:data\b(?: -- [\w=,.-]+(?: [\w]+=[\w,.-]+)*)?/g, `refresh the procurement data ${JOBS}`],
  [/\b(?:run )?npm run data:yahoo\b/g, `refresh the market prices ${JOBS}`],
  [/\b(?:run )?npm run macro:refresh\b/g, `refresh the macro data ${JOBS}`],
  [/\b(?:run )?npm run proc:forecast\b(?: -- line=[\w-]+)?/g, `run the monthly forecast ${JOBS}`],
  [/\b(?:run )?npm run proc:backtest\b(?: -- line=[\w-]+)?/g, `run the forecast backtest ${JOBS}`],
]

/**
 * A catalog series id in parentheses ('no SRA millsite point (PH_SUGAR_MILLSITE_COMPOSITE) on or before …'): the
 * sentence already names the series in words. Any underscored capitals: the Overview's and the report notes' rule.
 */
const ANY_SERIES_ID: Rule = [/ \([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\)/g, '']

const apply = (s: string, rules: readonly Rule[]): string => rules.reduce((text, [re, words]) => (typeof words === 'string' ? text.replace(re, words) : text.replace(re, words)), s)

/** A server sentence with its operator remedies said in words (header). */
export function plainRemedies(s: string): string {
  return apply(s, [...COMMANDS, ANY_SERIES_ID])
}

/** The procurement jobs (server/procurement/jobs.ts PROCUREMENT_JOBS) as the report names them, after 'the'. */
const JOB_WORDS: Readonly<Partial<Record<string, string>>> = {
  'procurement.data.refresh': 'procurement data refresh job',
  'procurement.mark': 'daily mark job',
  'procurement.forecast': 'monthly forecast job',
  'procurement.score': 'forecast scoring job',
  'procurement.strategy': 'strategy job',
  'procurement.backtest': 'forecast backtest job',
}
/** A job in words; one the map does not name reads as its name ('procurement.audit.trail' → 'audit trail job'). */
const jobWords = (job: string): string => JOB_WORDS[job] ?? `${job.replace(/^procurement\./, '').replace(/[._]/g, ' ')} job`

/** The stored tables a source, a provenance or an evidence row names, in words. */
const TABLE_WORDS: Readonly<Partial<Record<string, string>>> = {
  proc_requirements: 'requirements',
  proc_budgets: 'budgets',
  proc_contracts: 'contracts',
  proc_hedges: 'hedges',
  proc_fixations: 'fixations',
  proc_inventory: 'inventory',
  proc_price_snapshots: 'price snapshots',
  proc_marks_group: 'group risk mark',
  proc_marks: 'line marks',
  proc_strategy_runs: 'strategy runs',
  proc_strategy_backtests: 'decision backtest',
  proc_recommendations: 'recommendations',
  proc_forecast_scores: 'forecast scores',
  proc_forecast_live: 'live forecast',
  proc_forecast_runs: 'forecast runs',
  proc_releases: 'releases',
  proc_fx_forwards: 'FX forwards',
  proc_landed_params: 'landed-cost parameters',
  proc_tariffs: 'tariffs',
  proc_freight_routes: 'freight routes',
  proc_approvals: 'approvals',
  contract_bars: 'futures settlements',
  prices_daily: 'daily prices',
  macro_series: 'macro series',
}
/** A table in words; one the map does not name reads as its name ('proc_window_checks' → 'window checks'). */
const tableWords = (t: string): string => TABLE_WORDS[t] ?? t.replace(/^proc_/, '').replace(/_/g, ' ')

/** The strategy ids written with an underscore ('ladder_model'; 'ratable' is already a word). */
const STRATEGY_IDS = (Object.keys(STRATEGY_LABEL) as StrategyId[]).filter((id) => id.includes('_'))
/** A strategy id in the Strategy page's words, without its gloss and lower-cased for a sentence: 'policy ladder + signal tilt'. */
function strategyWords(id: string): string {
  const words = STRATEGY_LABEL[id as StrategyId].replace(/ \(.*\)$/, '')
  return `${words.charAt(0).toLowerCase()}${words.slice(1)}`
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The CFTC markets of the COT evidence (shared/universe.ts cot.market) whose name reads as an id, in words. A market whose
 * name is a word ('CORN', 'SOYMEAL', 'SUGAR') is not listed: it prints as the CFTC names it.
 */
const COT_MARKET_WORDS: Readonly<Record<string, string>> = { WHEAT_SRW: 'SRW wheat' }

/** The report's words for its developer text (header), in order: whole remedies before the jobs they name, specific tables before any table. */
const REPORT_WORDS: readonly Rule[] = [
  // A job remedy and its command-line twin ('run procurement.backtest (Data Center → Jobs) or npm run proc:backtest'): the job, once.
  [/\brun (procurement\.[a-z]+(?:\.[a-z]+)*) \(Data Center → Jobs\) or npm run proc:[\w-]+(?: -- [\w=,.-]+(?: [\w]+=[\w,.-]+)*)?/g, (_m, job) => `run the ${jobWords(job ?? '')} ${JOBS}`],
  // The WASDE remedy names the command and the job's path: the data refresh, once.
  [/\b(?:run )?npm run proc:data(?: -- [\w=,.-]+(?: [\w]+=[\w,.-]+)*)? \(Data Center → Jobs → procurement\.data\.refresh\)/g, `refresh the procurement data ${JOBS}`],
  // The decision backtest's remedy (strategy/service.ts STRATEGY_BACKTEST_FIX): the variant an operator picks on the Jobs page.
  [/\b(?:run )?npm run proc:backtest -- kind=strategy or npm run proc:strategy -- backtest=yes(?: \([^)]*\))?/g, 'run the decision backtest (Data Center › Jobs: the forecast backtest job’s Decision backtest variant)'],
  // A code reference in parentheses: the sentence already says what the code does.
  [/ \((?:[\w-]+\/)*[\w-]+\.(?:ts|tsx|js|mjs|py)(?: [\w.]+)*\)/g, ''],
  // Stored tables: the WASDE vintage's store, the group mark, one strategy run, then any table.
  [/\(proc_releases, /g, '('],
  [/\bproc_releases ([A-Z][\w-]*)/g, '$1 releases'],
  [/\bproc_marks_group: the group mark of\b/g, 'the group risk mark of'],
  [/\bproc_strategy_runs (#\d+)(?!\d)(?!,\s*#)/g, 'strategy run $1'],
  [/\b(?:proc_[a-z]+(?:_[a-z]+)*|contract_bars|prices_daily|macro_series)\b/g, (t) => tableWords(t)],
  [/\blandedCost@v(\d+)\b/g, 'landed cost v$1'],
  // A settings key and an engine constant an evidence source names.
  [/\bpolicy\.([a-z]+)\b/g, '$1 policy'],
  [/\bSPECIES_MIX\b/g, 'species mix'],
  // A job, after its determiner or with 'the' ('after procurement.mark runs' → 'after the daily mark job runs'; 'the
  // latest procurement.mark raised' → 'the latest daily mark job raised'); a name already followed by 'job' takes it once.
  [/\b((?:[Tt]he next|[Tt]he latest|[Tt]he|[Nn]ext|[Aa]|[Ee]ach|[Ee]very) )?(procurement\.[a-z]+(?:\.[a-z]+)*)(?: job\b)?/g, (_m, det, job) => `${det ?? 'the '}${jobWords(job ?? '')}`],
  // The FRED deflator of the value signal, the engine's fields and strategy ids.
  [/\bCPIAUCSL\b/g, 'US CPI'],
  [/\bwinRate\b/g, 'win rate'],
  [new RegExp(`\\b(?:${STRATEGY_IDS.map(escapeRe).join('|')})\\b`, 'g'), (id) => strategyWords(id)],
  // A COT market written as an id, in the COT evidence's two phrases ('Managed-money net position (WHEAT_SRW)', 'CFTC COT
  // disaggregated, managed money (WHEAT_SRW)'): its words.
  [new RegExp(`\\b(Managed-money net position|managed money) \\((${Object.keys(COT_MARKET_WORDS).map(escapeRe).join('|')})\\)`, 'g'), (_m, phrase, id) => `${phrase} (${COT_MARKET_WORDS[id ?? ''] ?? id})`],
  // A procurement catalog series id in parentheses after the series' own words ('BSP weighted average (USDPHP_BSP)').
  [new RegExp(` \\((?:${PROC_SERIES.map((s) => escapeRe(s.id)).join('|')})\\)`, 'g'), ''],
  // One arrow: the Data Center path the server writes with '→' ('(Data Center → Jobs)', '(Data Center → Jobs: …)', '(Data
  // Center → Jobs → <job>)') reads as the remedies' own '›'. Last, after every rule that matches the served form above.
  [/\bData Center → Jobs( → )?/g, (_m, step) => `Data Center › Jobs${step ? ' › ' : ''}`],
]

/**
 * A server string as the committee report prints it (header): its developer text and its operator remedies said in
 * words. The report and the AI page summaries only: the drawers and the Data Center keep the exact text.
 */
export function plainReportText(s: string): string {
  return apply(s, [...REPORT_WORDS, ...COMMANDS])
}

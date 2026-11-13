// Operator remedies in the server's sentences, said in words for the committee's surfaces: the Overview cockpit's
// notes and the committee report (screen and print). The server ends a sentence with the exact fix an operator types —
// an API path or an npm command — and the Data Center, the drawers and the AI blocks keep it verbatim; a CFO reads
// where the fix lives instead. Only budgets have a form (Settings › Procurement policy › Budgets from the strip); the
// landed-cost parameters, tariffs and freight routes are set by an administrator; every command is a Data Center job.
// PURE: string in, string out; a sentence without a remedy comes back unchanged.

const BUDGET_FORM = 'Settings › Procurement policy › Budgets from the strip'
const JOBS = '(Data Center › Jobs)'

/** Specific phrasings first (a remedy used as a subject, two commands in one sentence), then each remedy on its own. */
const REMEDIES: readonly (readonly [RegExp, string])[] = [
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
  // A catalog series id in parentheses ('no SRA millsite point (PH_SUGAR_MILLSITE_COMPOSITE) on or before …'): the
  // sentence already names the series in words.
  [/ \([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\)/g, ''],
]

/** A server sentence with its operator remedies said in words (header). */
export function plainRemedies(s: string): string {
  return REMEDIES.reduce((text, [re, words]) => text.replace(re, words), s)
}

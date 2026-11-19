// The platform's glossary: one source for the "How to read this" explainers in
// the UI and for the AI assistant's retrieval corpus. Bodies use a tiny markup
// subset (paragraphs separated by a blank line, **bold**, *italic*) and state the
// engine's exact rules, so the assistant teaches what the app actually does.
//
// `body` is what the on-page explainer shows; `more` is extra detail only the
// assistant sees. `pages` are route prefixes where the term is on screen.
// Template placeholders like {num} are filled by `fillGlossary`.
//
// `more` says what the code does in words (Stage 12, A14): no file, function, constant, table, job or
// command name, so the assistant explains the screen to a buyer or a committee, never the code. The
// one exception is an id the screen itself prints (a strategy id such as ladder_model), given with its
// words; shared/glossary.test.ts checks it.
//
// The Commodity Procurement entries (Stage 10) state the engine's rules from its code first and
// docs/procurement/*.md second. Figures the shared contracts export are interpolated, so they move
// with the code; the server-only constants a text states are pinned, by their values in the words the
// text uses, by server/ai/assistant/retrieve.test.ts and the client-only ones by
// src/features/procurement/components/PageGlossary.test.tsx. Their `pages` are the base paths of
// PROCUREMENT_PAGES where the term is on screen (the in-app "Terms on this page" matches them
// exactly; retrieval matches them as prefixes).

import { MONTH_CODES, RELATIVE_VALUE_PAIRS, UNIVERSE, ASSETS } from './universe.js'
import {
  DEFAULT_DOA,
  DEFAULT_HORIZON_BAND,
  DEFAULT_POLICY,
  FIGURE_STATE_LABEL,
  MIN_SCORED_ORIGINS,
  PERSONAS,
  PERSONA_LABEL,
  PROC_COMMODITIES,
  TIER_LABEL,
  doaLimitPhp,
  lotTonnes,
  type ApprovalLadder,
  type ProcCommodityId,
} from './procurement.js'
import { HEDGEHOG_BACKTEST_VINTAGES, HORIZONS, QUANTILES, RELIABILITY_HORIZON } from './procurement/forecast.js'
import { VAT_RATE } from './procurement/landedCost.js'
import { procSeries } from './procurement/series.js'
import { SIGNAL_WEIGHTS, STRATEGY_LABEL, VALUE_TRIGGER } from './procurement/strategy.js'

export interface GlossaryEntry {
  id: string
  term: string
  /** Lower-case phrases a user might type for this concept. */
  aliases: string[]
  /** Heading of the on-page explainer (defaults to `term`). */
  title?: string
  /** One-sentence definition. */
  short: string
  /** Paragraphs shown on the page (and given to the assistant). */
  body: string
  /** Assistant-only extra detail. */
  more?: string
  /** Route prefixes where this term appears. */
  pages: string[]
  related: string[]
}

const p = (...paras: string[]) => paras.join('\n\n')

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "F Jan · G Feb · …" built from the universe's month codes. */
const MONTH_TABLE = MONTH_CODES.map((c, i) => `${c} ${MONTH_NAMES[i]}`).join(' · ')

/** One line per futures product: root, exchange, size, point value, active months. Built from the universe. */
const PRODUCT_LINES = ASSETS.flatMap((a) =>
  UNIVERSE[a].futures.map(
    (f) =>
      `- **${f.root}** (${f.name}, ${f.exchange}): ${f.contractSize.toLocaleString('en-US')} ${UNIVERSE[a].priceUnit} per contract, $${f.pointValue.toLocaleString('en-US')} per 1.00 move in ${UNIVERSE[a].unitLabel}, ${f.cashSettled ? 'cash-settled' : 'physically delivered'}; active months ${f.activeMonths.map((m) => `${MONTH_CODES[m - 1]} (${MONTH_NAMES[m - 1]})`).join(', ')}.`,
  ),
).join('\n')

const PAIR_LINES = RELATIVE_VALUE_PAIRS.map((r) => `${r.id} = ${r.label.toLowerCase()}`).join(', ')

// ── Procurement figures, read from the shared contracts ───────────────────

/** A "- " list block of a body (renderGlossary draws it as a list). */
const list = (...items: string[]) => items.map((i) => `- ${i}`).join('\n')
/** 0.3 → '30 %' (the procurement docs write a space before the sign). */
const pct = (fraction: number): string => `${+(fraction * 100).toFixed(2)} %`
const ordinal = (n: number): string => {
  const teen = n % 100 >= 11 && n % 100 <= 13
  return `${n}${teen ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`
}
/** ₱320 M, ₱1.6 B; null is an unlimited authority. */
const pesos = (php: number | null): string => (php == null ? 'unlimited' : php >= 1e9 ? `₱${+(php / 1e9).toFixed(2)} B` : `₱${+(php / 1e6).toFixed(1)} M`)

const W = SIGNAL_WEIGHTS
const HARD = DEFAULT_POLICY.hardRules
const HBAND = DEFAULT_HORIZON_BAND
const SUB = DEFAULT_POLICY.substitution
const CARRY = DEFAULT_POLICY.carry
const CEILING = DEFAULT_POLICY.hedgeCeilingPct
const SRA_BAND = DEFAULT_POLICY.ladder.regulated[0]
const BREACH_TIER = PERSONA_LABEL[DEFAULT_DOA.breachRoutesTo]
const POULTRY_SWITCH = +(SUB.meRatio.poultry - SUB.hurdlePct).toFixed(3)
const SRA_LAG_DAYS = procSeries('PH_SUGAR_MILLSITE_COMPOSITE')?.publicationLagDays

/** The generic min/target/max bands of a futures line, one per horizon bucket. */
const FUTURES_BANDS = DEFAULT_POLICY.ladder.futures
  .filter((b) => b.commodity == null)
  .map((b) => `${b.bucket} ${b.minPct}/${b.targetPct}/${b.maxPct} %${b.allowedInstruments.includes('physical_fixed') ? '' : ' (calls and collars only)'}`)
  .join(', ')

/** Tonnes per lot of the commodity hedge roots (the universe tonne factor). */
const LOT_LINE = (['ZC', 'ZW', 'KE', 'ZM', 'SB'] as const).map((r) => `${r} ${lotTonnes(r).toFixed(2)} t`).join(', ')

/** The policy's modeled FOB basis per line and origin, USD/t over the future. */
const BASIS_LINE = Object.entries(DEFAULT_POLICY.defaultBasis)
  .map(([line, byOrigin]) => `${PROC_COMMODITIES[line as ProcCommodityId].label.toLowerCase()} ${Object.entries(byOrigin ?? {}).map(([origin, b]) => `${origin} ${b.usdT}`).join(', ')}`)
  .join('; ')

/** 'Head of Procurement ₱320 M → CFO ₱1.6 B → Risk Committee unlimited'. */
const doaChain = (ladder: ApprovalLadder): string => DEFAULT_DOA.chains[ladder].map((p) => `${PERSONA_LABEL[p]} ${pesos(doaLimitPhp(DEFAULT_DOA, ladder, p))}`).join(' → ')

const QUANTILE_LINE = `${QUANTILES.map((q) => +(q * 100).toFixed(1)).join(', ')} %`

export const GLOSSARY: GlossaryEntry[] = [
  // ── Quant Lab: the explainers shown on the pages ────────────────────────
  {
    id: 'zscore',
    term: 'z-score',
    title: 'What is the z-score?',
    aliases: ['z-score', 'z score', 'zscore', 'z', 'effective z', 'eff. z', 'eff z', 'zeff', 'stretch', 'standard deviation', 'sigma', 'fade'],
    short: 'How many standard deviations today’s value sits from its own 60-day mean; the engine fades the stretch.',
    body: p(
      'The z-score says how far today’s value sits from its own recent average, in standard deviations: (value − 60-day mean) ÷ 60-day σ. A z of +2 means the spread is unusually high; −2 unusually low.',
      'The engine **fades** the stretch: z > 0 ⇒ short the structure, z < 0 ⇒ long it. The score (0–100) rises with |z| and is damped when seasonality disagrees or volatility is blowing up. *Effective z* uses a lookback sized to the spread’s own half-life instead of 60 days.',
    ),
    more: p(
      'The window ends today and includes today, so the z is causal (no look-ahead). With fewer than 60 observations there is no score. z near 0 means no edge. The z is computed on the structure’s own value series (the spread, fly, ratio or basis level), not on returns.',
      'Score base = 100 ÷ (1 + e^(−2·(|z| − 1.5))): about 27 at |z| = 1, 50 at 1.5, 73 at 2, 88 at 2.5, 95 at 3. Seasonality, fundamentals and a volatility dampener then multiply it (each context factor maps to a 0.5–1.2 envelope).',
    ),
    pages: ['/quant'],
    related: ['tiers', 'ou', 'qt-rank'],
  },
  {
    id: 'ou',
    term: 'OU half-life',
    title: 'What is the OU half-life?',
    aliases: ['ou', 'o-u', 'ornstein', 'ornstein-uhlenbeck', 'half-life', 'half life', 'halflife', 'ou fail', 'ou failed', 'ou gate', 'ou pass', 'mean reversion', 'mean-reversion', 'tradable', 'tradability', 'b coefficient', 'ar(1)', 'microstructure noise'],
    short: 'An Ornstein–Uhlenbeck fit of the structure; tradable only when 0 < b < 1 and the half-life is 5–60 trading days.',
    body: p(
      'An Ornstein–Uhlenbeck fit treats the spread as a rubber band: x(t+1) = a + b·x(t). The **half-life** ln 2 ÷ (−ln b) is how many trading days it takes, on average, for half of a deviation to disappear.',
      'Tradable only between 5 and 60 days: faster is microstructure noise, slower won’t converge within the holding horizon, and b ≥ 1 means there is no pull back at all (a random walk). Failing this gate damps the rank and blocks a conservative BUY.',
    ),
    more: p(
      '**"OU fail"** means the gate is not met, for one of four exact reasons the app prints: "insufficient data for an OU fit"; "no mean-reversion structure (AR(1) b ≥ 1 — trending/random walk)"; "half-life X d < 5d — microstructure noise, not a tradable reversion" (b close to 0: the series jumps around its mean day to day, typically roll noise or bid/ask bounce in a thin structure, so there is nothing to wait for); or "half-life X d > 60d — too slow to converge within the holding horizon".',
      'Consequences: the QT rank is multiplied by the gate damp (0.25) and the tradability bonus is 0; in conservative mode the verdict gets the blocker "no mean-reversion structure (OU half-life out of bounds) — the z-fade has no engine". Aggressive mode still shows the signal but lists the gate as context. When OU passes, the tradability bonus is up to 25 points, larger for a shorter half-life within the band, and *expected days* ≈ the time for the current deviation to decay to the target.',
    ),
    pages: ['/quant'],
    related: ['zscore', 'qt-rank', 'verdict', 'structural'],
  },
  {
    id: 'carry',
    term: 'Contango, backwardation and carry',
    title: 'Contango, backwardation and carry',
    aliases: ['contango', 'backwardation', 'carry', 'carry gate', 'carry veto', 'carry conflict', 'trending veto', 'trending', 'slope momentum', 'curve slope', 'lease rate', 'term structure', 'roll yield', 'aligned', 'conflict'],
    short: 'Contango = deferreds above the front (normal for storable assets); backwardation = front above deferreds (scarcity). A trending slope vetoes fading a calendar.',
    body: p(
      '**Contango**: deferred contracts trade above the front, the normal state for storable assets such as gold and silver because holding them costs interest and storage. **Backwardation**: the front trades above deferreds, a sign of immediate scarcity (tight lease market, delivery squeeze).',
      'Annualized carry = (deferred ÷ front − 1) ÷ years between expiries; for gold it tracks short-term USD rates minus the gold lease rate. The engine vetoes fading a calendar when the curve slope itself is trending (momentum z ≥ 2).',
    ),
    more: p(
      'The carry read is built from the stored structures (c0 = front outright, c1 = c0 − cal01, c2 = fly + c0 − 2·cal01). It is a gate and a corroboration, never a score multiplier: *aligned* (the curve supports the fade, e.g. a rich calendar while the slope sits in its bottom quintile over ~3 years) adds a carry bonus of 15 to the QT rank; *conflict* means the slope is trending (20-day slope momentum |z| ≥ 2), which vetoes a conservative BUY with "carry veto: the curve slope is trending — don’t fade a trending curve" and damps the rank. The veto applies to calendars only.',
      'For bitcoin futures (cash-settled, no storage) the curve’s carry is mostly a funding/demand premium rather than storage cost.',
    ),
    pages: ['/quant', '/markets/curve'],
    related: ['calendar', 'basis', 'structural'],
  },
  {
    id: 'butterfly',
    term: 'Butterfly',
    title: 'What is a butterfly?',
    aliases: ['butterfly', 'fly', 'flies', 'butterflies', 'curvature', 'bow', 'wings', 'body', 'c0 − 2·c1 + c2', 'c0-2c1+c2', '1:-2:1', 'buy the fly', 'sell the fly', 'mariposa'],
    short: 'Long the front and back months, short twice the middle: c0 − 2·c1 + c2. It isolates curve shape.',
    body: p(
      'A butterfly is long the front and back months and short twice the middle: c0 − 2·c1 + c2. On a smooth carry curve the middle month sits on the straight line between the wings, so the fly is near zero; its value is −2 × the middle month’s **bow** off that line.',
      'It isolates curve shape from price level and from the overall slope, so it is usually the cleanest mean-reversion structure — unless the curve is being structurally repriced (the regime gate below).',
    ),
    more: p(
      'Legs are 1 : −2 : 1. **Buying (going long) the fly** = buy 1 front (wing), sell 2 middle (body), buy 1 back (wing): it profits when the value c0 − 2·c1 + c2 rises, i.e. the middle month cheapens relative to the wings. **Selling (shorting) the fly** = sell 1 front, buy 2 middle, sell 1 back: it profits when the value falls. The engine fades the z: a rich fly (z > 0) is a SELL, a cheap one (z < 0) a BUY.',
      'Dollar P&L per fly = change in fly value × the product’s point value (e.g. $100 per $1/oz for GC). Because the wings and body offset each other, a fly has little outright price exposure; its risks are curve-shape shocks (delivery squeezes, lease-rate spikes, a flip into backwardation), legging slippage, and the fact that the body is often less liquid than the front.',
      'Curvature (shown for flies) = mid − average of the wings, the bow itself.',
    ),
    pages: ['/quant'],
    related: ['spread-execution', 'calendar', 'structural', 'month-codes'],
  },
  {
    id: 'structural',
    term: 'Structural-move gate',
    title: 'What is the structural-move gate?',
    aliases: ['structural', 'structural move', 'structural gate', 'structural pass', 'structural fail', 'structural-move', 'regime-off', 'regime off', 'regime gate', 'noise band', 'breakout'],
    short: 'Blocks fading a structure when the front outright or the curve slope is more than 2.5σ outside its 60-day noise band.',
    body: p(
      'Spreads bend for real reasons too: a squeeze, a rate shock, a flip into backwardation. The gate measures how many σ the front outright and the curve slope are from their own 60-day noise bands. Beyond ±2.5σ the move is treated as structural and fading it is blocked (“regime-off”).',
    ),
    more: p(
      '**Structural pass** (gate shows no structural move) = both monitored series are inside ±2.5σ, so a mean-reversion trade is allowed. **Structural fail / regime-off** = at least one is outside, so the conservative verdict adds the blocker "regime-OFF — the current period is itself in a structural move (breaking its own noise band); stand aside until it normalizes" and the QT rank is damped (× 0.25). A series with too little history is treated as not structural. The gate applies to butterflies and outrights; null means not applicable.',
    ),
    pages: ['/quant'],
    related: ['butterfly', 'regimes', 'ou'],
  },
  {
    id: 'seasonality',
    term: 'Seasonality',
    title: 'How to read the seasonality',
    aliases: ['seasonality', 'seasonal', 'seasonal window', 'season', 'envelope', 'roll-clean', 'roll clean', 'seasonal pair', 'day of year', 'green band', 'green bands', 'red band', 'red bands', 'vertical band', 'vertical bands', 'shaded window', 'shaded windows', 'shaded band', 'band'],
    short: 'Day-of-year behaviour across past seasons; a window is trusted only after the walk-forward out-of-sample test passes.',
    body: p(
      'The shaded envelope shows, for each day of the year, where the value sat across past years (10–90% and 25–75% ranges); the solid line is the average and the coloured line is this season. Outrights and the ratio are rebased to % change from each season’s start; spreads are shown in the product’s price unit ($/oz for the metals).',
      '**Shaded windows (the green and red vertical bands).** On the envelope chart a vertical band marks a seasonal window: it starts on the entry day and ends on the exit day of a move that recurred across past seasons. **Green = a long window** (the value tended to rise between those dates), **red = a short window** (it tended to fall). By default the top three windows by score are shaded; clicking a row in the “Seasonal windows” table shades only that one, and the checkbox turns shading off. Each window shows its in-sample record: seasons tested, win rate, average and median move, t-stat, profit factor and the average adverse/favourable excursion. A band is an **in-sample candidate, not a signal**: it was found by searching past seasons, so it only earns trust when the instrument’s walk-forward out-of-sample test passes, and the conservative verdict acts only while today is inside a validated window.',
      'Roll-clean pair spreads (e.g. gold Jun–Aug) are rebuilt from the same two contract months every year, so there is no roll splice. Their contract window starts nine months before the front month, so the axis starts where each season starts. Windows are searched on **prior seasons only**, and a window only earns trust when the walk-forward test (pick the window on past years, trade it blind on the next) passes: ≥ 3 out-of-sample years, ≥ 60% wins, positive average, |t| ≥ 1.5.',
    ),
    more: p(
      'Seasonal instruments have ids like GC.seas.M-Q (gold June–August pair, M and Q are month codes). For them the base of the QT rank is 50·min(1, |t|/3) + 20 if out-of-sample passed. The conservative verdict buys a validated window only while inside it ("outside the validated seasonal window — wait for the entry date" otherwise).',
    ),
    pages: ['/quant/seasonality', '/quant'],
    related: ['oos', 'month-codes', 'calendar'],
  },
  {
    id: 'ratio',
    term: 'Ratio trade',
    title: 'The {n}/{d} ratio',
    aliases: ['ratio', 'ratio trade', 'gold/silver', 'gold silver ratio', 'gold-silver', 'gold/platinum', 'palladium/platinum', 'copper/gold', 'bitcoin/gold', 'btc/gold', 'relative value', 'pair trade', 'dollar-neutral', 'dollar neutral', 'hedge ratio', 'vol parity'],
    short: 'Units of the denominator one unit of the numerator buys; traded as a dollar-neutral long/short pair of futures.',
    body: p(
      'Units of {d} one unit of {n} buys ({numRoot} front ÷ {denRoot} front). A high ratio means {d} is cheap relative to {n}. Trading it means a dollar-neutral pair: long $X of {n} and short $X of {d} (or the reverse), sized with the hedge ratio shown.',
      'Bands are the 252-day mean ± 1σ / ± 2σ. The OU half-life of a ratio is usually long — relative value between assets reverts over months, not days — which the gate flags.',
    ),
    more: p(
      `Pairs configured in this platform: ${PAIR_LINES}. Instrument ids are <pair>.ratio and <pair>.spread (e.g. GS.ratio).`,
      'Dollar-neutral sizing uses each product’s point value: notional of one contract = price × point value. Denominator contracts per 1 numerator contract = (numerator price × numerator point value) ÷ (denominator price × denominator point value). Example shape: if one gold contract is worth about the same as N silver contracts, long 1 GC / short N SI is long the gold/silver ratio. Selling the ratio is the reverse. The page also shows a volatility-parity alternative (equal trailing dollar volatility). Micro contracts help get the ratio close to neutral.',
    ),
    pages: ['/quant/relative-value', '/markets'],
    related: ['ou', 'zscore', 'month-codes'],
  },
  {
    id: 'backtest',
    term: 'Backtest',
    title: 'How the backtest works',
    aliases: ['backtest', 'back-test', 'point-in-time', 'replay', 'simulation', 'baseline', 'selection value'],
    short: 'A monthly point-in-time replay of the verdict over ten years, risk-equalized and net of costs.',
    body: p(
      'A point-in-time replay: roughly once a month for the last ten years, the engine is rebuilt with only the data available on that date — including an out-of-sample status computed from completed prior years — and asked for its verdict. The outcome 20 sessions later is booked, risk-equalized so a 1σ favourable move ≈ $1,000, less $30 costs.',
      '**Model** books only its BUY/SELL verdicts; the **baseline** fades every stretch. The gap is the verdict’s selection value. It is an illustration, not a promise: overlapping holding periods and one path of history.',
    ),
    pages: ['/quant/backtest'],
    related: ['verdict', 'oos'],
  },
  {
    id: 'verdict',
    term: 'Verdict modes',
    title: 'Conservative vs aggressive',
    aliases: ['verdict', 'conservative', 'aggressive', 'mode', 'buy', 'sell', 'avoid', 'stand aside', 'blocker', 'blockers', 'reasons', 'why verdict', 'instruction'],
    short: 'Conservative acts only on validated, gated edges; aggressive acts on the live signal (score ≥ WATCH, no AVOID override).',
    body: p(
      '**Conservative** acts only on an edge that passed walk-forward out-of-sample testing, scores ≥ MODERATE, has no AVOID override, is not regime-fragile, has an OU half-life in bounds, no carry veto and no structural move in progress. **Aggressive** acts on the live signal (score ≥ WATCH, no AVOID override) and shows OOS, ML and the gates as context.',
      'BUY = go long the structure, SELL = go short it; the legs are named with the real contracts. Advisory only — nothing is executed.',
    ),
    more: p(
      'Direction comes from the fade (z > 0 ⇒ short, z < 0 ⇒ long) or, for seasonal pairs, from the validated window’s side. Each verdict lists reasons (conditions met) and blockers (conditions failed); a single blocker makes the conservative verdict AVOID. The verdict mode is the toggle at the top of the Quant Lab.',
    ),
    pages: ['/quant'],
    related: ['tiers', 'qt-rank', 'oos', 'ou', 'structural', 'carry'],
  },
  {
    id: 'kelly',
    term: 'Half-Kelly sizing',
    title: 'Half-Kelly sizing (illustrative)',
    aliases: ['kelly', 'half-kelly', 'half kelly', 'position size', 'sizing', 'how many contracts'],
    short: 'f* = p − (1 − p) ÷ b from out-of-sample stats; the app suggests half of it, capped at 25% of the sleeve’s risk capital.',
    body: p(
      'Kelly f* = p − (1 − p) ÷ b, with p the out-of-sample win rate and b the average win ÷ average loss. Full Kelly is famously aggressive and the inputs are noisy with a handful of trades, so the suggestion is half of it, capped at 25% of the risk capital you allocate to this sleeve. Treat it as an upper bound, not a recommendation.',
    ),
    pages: ['/quant'],
    related: ['oos', 'verdict'],
  },

  // ── Quant Lab: assistant-only concepts ──────────────────────────────────
  {
    id: 'qt-rank',
    term: 'QT rank',
    aliases: ['qt rank', 'qtrank', 'rank', 'ranking', 'composite rank', 'scanner rank', 'gate damp', 'gatedamp', 'tradability bonus', 'oos boost', 'ml boost', 'carry boost'],
    short: 'The scanner’s transparent composite: (base + tradability + carry boost + OOS boost + ML boost) × 0.25 if any gate failed.',
    body: p(
      'qtRank = (base + tradability + carryBoost + oosBoost + mlBoost) · (any gate failed ? 0.25 : 1). Gates damp a rank, they never hide an instrument: the scanner shows everything and the verdict decides trade or no trade.',
      '- **base**: the convergence score (0–100); for seasonal pairs 50·min(1, |t|/3) + 20 if out-of-sample passed.\n- **tradability**: up to 25 when the OU gate passes, 25·(1 − (half-life − 5)/(60 − 5)), so shorter in-band half-lives score more; 0 when OU fails.\n- **carryBoost**: +15 when the carry read is aligned with the trade.\n- **oosBoost**: up to +20 when walk-forward passed (20·min(1, Sharpe)), halved if the edge is regime-fragile.\n- **mlBoost**: (p(converge) − 0.5)·40 only when the ML model is validated; otherwise 0.\n- **gates**: OU, carry veto and structural move; any failure multiplies the total by 0.25.',
      'The weights are fixed documented constants, never fitted to P&L.',
    ),
    pages: ['/quant'],
    related: ['tiers', 'ou', 'carry', 'structural', 'oos', 'ml-gate'],
  },
  {
    id: 'tiers',
    term: 'Score tiers',
    aliases: ['tier', 'tiers', 'strong', 'moderate', 'watch', 'avoid override', 'convergence score', 'score', 'season factor', 'fund factor'],
    short: 'STRONG ≥ 70, MODERATE 45–70, WATCH 25–45, AVOID below 25 or when the AVOID override fires.',
    body: p(
      'The convergence score (0–100) maps to tiers: **STRONG** ≥ 70, **MODERATE** 45–70, **WATCH** 25–45, **AVOID** < 25.',
      'The **AVOID override** is checked first: if the seasonal factor and the fundamental factor are both below −0.25 (the stretch runs with the calendar and is fundamentally justified), the tier is AVOID whatever the score. It is the trap the engine refuses: a big deviation everything else says should be there.',
      'Score = base(|z|) × season multiplier × fundamental multiplier (× a volatility dampener), clamped to 0–100. Each factor in [−1, 1] maps to a multiplier from 0.5 (disagrees) through 0.85 (neutral) to 1.2 (agrees). The score is conviction in reversion, not a price forecast and not a backtested return.',
    ),
    pages: ['/quant'],
    related: ['zscore', 'verdict', 'qt-rank'],
  },
  {
    id: 'oos',
    term: 'Walk-forward out-of-sample (OOS) validation',
    aliases: ['oos', 'out-of-sample', 'out of sample', 'walk-forward', 'walk forward', 'oos pass', 'oos passed', 'oos failed', 'untested', 'validated', 't-stat', 't stat', 'win rate', 'regime-fragile', 'regime fragile', 'regime-robust', 'regime robust'],
    short: 'Pick on the past, trade blind on the next year; passes with ≥ 3 trades/years, win rate ≥ 60%, average > 0 and |t| ≥ 1.5.',
    body: p(
      'For each test year the rule (a seasonal window, or the z-fade) is chosen using only prior years, then applied unchanged to the unseen year, net of costs. The trades are pooled into win rate, average P&L, Sharpe and t-stat.',
      'An instrument **passes** with at least 3 out-of-sample trades, a win rate ≥ 60%, a positive average and |t| ≥ 1.5. **Failed** = tested but below the bar; **untested** = not enough history. A 100% in-sample win rate can still fail on too few independent years. The gate is necessary, not sufficient: some instruments pass by chance across a large scan.',
      '**Regime robustness**: the same bar is re-applied after dropping trades that entered during documented shock windows. A passed edge that collapses is flagged **regime-fragile** (conservative mode then abstains, and the OOS boost to the rank is halved); otherwise **regime-robust**. This diagnostic never changes the headline status.',
    ),
    pages: ['/quant'],
    related: ['seasonality', 'regimes', 'verdict', 'kelly'],
  },
  {
    id: 'regimes',
    term: 'Regimes and shock years',
    aliases: ['regime', 'regimes', 'shock', 'shock years', 'shock windows', 'taper', 'taper tantrum', 'silver squeeze', 'efp', 'covid', 'ftx', 'tariff', 'macro regime'],
    short: 'Documented macro-shock windows excluded in the regime-robustness test; separate from the macro dashboard’s regime label.',
    body: p(
      'The shock windows are documented historical events, not fitted to prices. Precious metals: the 2011 silver blow-off and margin-hike crash (Apr–Sep 2011), the 2013 taper-tantrum gold crash (Apr–Jul 2013), the 2020 pandemic COMEX–London EFP blowout (Mar–Sep 2020), the 2021 retail silver squeeze (late Jan–Mar 2021), the 2024–25 US tariff stockpiling into COMEX (Dec 2024–Apr 2025) and the October 2025 London silver liquidity squeeze (mid-Sep–Nov 2025). Bitcoin: the March 2020 liquidation, the May–Jul 2021 China mining ban, the FTX collapse (Nov–Dec 2022) and the US spot-ETF launch (Jan–Feb 2024). Copper: the 2020 pandemic collapse and rebound, the March 2022 LME nickel squeeze, and the 2025 US Section 232 copper tariff episode.',
      'On the Macro page, "regime" means something else: a label built from real yields, the dollar and risk appetite.',
    ),
    pages: ['/quant', '/macro'],
    related: ['oos', 'structural', 'macro'],
  },
  {
    id: 'calendar',
    term: 'Calendar spread',
    aliases: ['calendar', 'calendar spread', 'calendars', 'cal', 'cal01', 'time spread', 'roll spread', 'front spread', 'buy the spread', 'sell the spread', 'c0 − c1'],
    short: 'Front minus back of the same product (c0 − c1); trades the curve slope, not the price level.',
    body: p(
      'A calendar spread is one contract month against another of the same product. In this platform its value is front minus back (c0 − c1, e.g. GC.cal.0-1). **Buying (long) the calendar** = buy the front, sell the back: it gains when the front rises relative to the back (the curve flattens toward backwardation). **Selling (short)** = sell the front, buy the back: it gains when contango widens.',
      'A calendar mostly carries interest-rate and lease-rate (financing) exposure, not price exposure: in contango c0 − c1 is negative and roughly −(price × financing rate × time between expiries). The engine fades its z unless the carry veto (trending slope) or another gate blocks it. Dollar P&L = change in spread × point value.',
    ),
    pages: ['/quant', '/markets/curve'],
    related: ['carry', 'butterfly', 'spread-execution', 'month-codes'],
  },
  {
    id: 'month-codes',
    term: 'Futures month codes and contract symbols',
    aliases: ['month code', 'month codes', 'contract name', 'contract names', 'symbol', 'symbols', 'ticker', 'letters and numbers', 'gcz26', 'z26', 'expiry', 'contract month', 'active months', 'front month', 'c0', 'c1', 'c2', 'point value', 'contract size', 'multiplier', 'micro'],
    short: 'A contract symbol is root + month code + two-digit year: GCZ26 = COMEX gold, December 2026.',
    body: p(
      `A futures symbol is **root + month letter + year**. Month codes (CME convention): ${MONTH_TABLE}. So **GCZ26** = gold (GC) December (Z) 2026, **SIH27** = silver March 2027, **BTCV26** = CME bitcoin October 2026. "Z26" alone means December 2026.`,
      'Continuous legs are numbered from the front: c0 = the front active contract, c1 = the next active one, c2 the one after. Instrument ids combine them: GC.cal.0-1 = gold front-minus-next calendar, GC.fly.0-1-2 = gold c0 − 2·c1 + c2 butterfly, GC.seas.M-Q = gold June–August seasonal pair, GS.ratio = gold/silver ratio, BTC.basis = bitcoin cash-and-carry basis. These ids are this platform’s internal names, not exchange symbols. The trade ticket names the real contracts behind each leg on the as-of date.',
      `Products and active months in this platform (curves and calendars ignore serial months):\n${PRODUCT_LINES}`,
    ),
    pages: ['/quant', '/markets', '/portfolio'],
    related: ['calendar', 'butterfly', 'spread-execution'],
  },
  {
    id: 'spread-execution',
    term: 'Executing spreads and flies on CME',
    aliases: ['how to trade', 'execute', 'execution', 'how would i trade', 'how do i trade', 'leg', 'legging', 'legging in', 'exchange-listed spread', 'listed spread', 'implied', 'spread margin', 'margin offset', 'margin', 'globex', 'cme', 'comex', 'nymex', 'order', 'roll', 'cómo se opera', 'como se opera', 'operar', 'se opera'],
    short: 'Trade the exchange-listed spread or butterfly as one instrument where possible; legging separately risks slippage. Spreads get margin offsets.',
    body: p(
      'CME Globex lists calendar spreads and butterflies on COMEX/NYMEX metals and CME bitcoin as single tradable instruments, identified by their contract months (e.g. a GCZ26–GCG27 calendar), not by this platform’s internal ids such as GC.fly.0-1-2 (one price for the whole package, quoted as the spread value). Trading the listed spread fills all legs at once, so there is no legging risk; liquidity is best in the front active months and thins in the back. Exchange matching also uses *implied* prices between outrights and spreads.',
      'The alternative is **legging**: entering each outright separately. It can be cheaper when the outrights are much more liquid, but the market can move between fills and leave you with an unintended outright position. For ratio trades between products (e.g. gold vs silver) there is usually no single listed instrument, so the legs are placed separately, ideally simultaneously.',
      'Margin: exchanges and brokers recognise that spread legs offset, so a calendar or fly usually needs far less initial margin than the sum of the outright legs (intra-commodity spread credits); inter-commodity pairs get smaller credits. Exact figures change and depend on your clearing broker, so check the current CME SPAN/broker numbers before trading. Physically delivered metals must be rolled or closed before first notice; cash-settled bitcoin futures settle to the CME CF Bitcoin Reference Rate.',
      'This platform is advisory: it names the legs and quantities in the trade ticket but places no orders.',
    ),
    pages: ['/quant'],
    related: ['butterfly', 'calendar', 'ratio', 'month-codes'],
  },
  {
    id: 'basis',
    term: 'Cash-and-carry basis',
    aliases: ['basis', 'cash-and-carry', 'cash and carry', 'carry harvest', 'excess carry', 'annualized basis', 't-bill', 'tbill', 'funding', 'spot vs future'],
    short: 'Long spot, short the front future to earn the annualized basis over the T-bill; one-sided, not a directional bet.',
    body: p(
      'Basis = (future ÷ spot − 1) × 365 ÷ days to expiry, in % p.a. The engine trades the **excess carry** = basis − 13-week T-bill yield, through the same z / OU / walk-forward / verdict machinery as every spread.',
      'The trade is one-sided: when excess carry is rich (z > 0) the harvest is long spot (or a spot ETF) and short the front future, flat the asset, earning the basis as the future converges to spot at expiry. When carry is cheap the engine stands aside rather than reversing (shorting spot is impractical). The page shows $ per bp per contract, the locked-in gross carry, the funding cost at the T-bill and the excess carry to expiry, all per contract.',
    ),
    pages: ['/quant/relative-value', '/quant'],
    related: ['carry', 'month-codes'],
  },

  // ── Markets, macro, intelligence ────────────────────────────────────────
  {
    id: 'cot',
    term: 'COT positioning',
    aliases: ['cot', 'commitments of traders', 'cftc', 'managed money', 'leveraged funds', 'speculators', 'positioning', 'net long', 'open interest', 'disaggregated', 'tff'],
    short: 'CFTC weekly positions: managed money (disaggregated report) for metals, leveraged funds (TFF report) for bitcoin.',
    body: p(
      'The CFTC publishes futures positions every Friday for the prior Tuesday. For the metals the app uses the **disaggregated** report and treats **managed money** (hedge funds, CTAs) as the speculator group; for bitcoin it uses the **Traders in Financial Futures** report and its **leveraged funds** group.',
      'The app shows the speculator net as % of open interest, its 3-year percentile and z. Extremes are contrarian-leaning context (crowded longs can unwind), not timing signals; for bitcoin the reading is informational only.',
    ),
    pages: ['/macro'],
    related: ['macro'],
  },
  {
    id: 'macro',
    term: 'Macro scorecard',
    aliases: ['macro', 'scorecard', 'tailwind', 'headwind', 'real yields', 'real yield', 'dxy', 'dollar', 'tips', 'drivers', 'fred', 'vix'],
    short: 'Per-asset driver scorecard (tailwind/headwind by documented rule) and a regime label from real yields, the dollar and risk.',
    body: p(
      'Each asset class has a driver set (for precious metals: real yields, the dollar, inflation expectations, risk; for copper: growth and the dollar; for bitcoin: liquidity and risk appetite). Every driver row shows its value, 1- and 3-month change, z, and a stance — tailwind, headwind or neutral — from a documented rule printed next to it. Net score = tailwinds − headwinds. Data comes from FRED, Yahoo and the CFTC with dates on every row.',
    ),
    pages: ['/macro'],
    related: ['cot', 'regimes'],
  },
  {
    id: 'ml-gate',
    term: 'ML validation gate',
    aliases: ['ml', 'machine learning', 'model', 'auc', 'permutation', 'p-value', 'p value', 'hit rate', 'calibration', 'calibrated', 'brier', 'baseline', 'logistic', 'p(up)', 'pup', 'p converge', 'validation status', 'signal'],
    short: 'The 20-day direction model counts only if it passes every check out-of-sample: permutation p below 0.05/6 (Bonferroni, six markets), AUC ≥ 0.55, hit rate ≥ 52%, beats a simpler baseline, ≥ 3 test years, and still beats a coin flip over its last 2 test years.',
    body: p(
      'Each asset has a model estimating the probability that its reference price is higher 20 trading days later. It is retrained each year on past data only and tested on the next, unseen year (walk-forward). Each training window chooses its own model family — gradient boosting or logistic regression — from an inner walk-forward over its own last three years, so the test years never influence the choice.',
      'It is **validated** only if all checks pass: (1) the permutation p-value is below **0.05 ÷ 6 ≈ 0.0083** — six markets are tested, so the bar is Bonferroni-corrected (at plain 0.05 one of six would pass by luck about 26% of the time); the null re-runs the whole procedure with the label series circularly shifted against the features by at least a year, which keeps the labels’ autocorrelation; (2) mean out-of-sample AUC ≥ 0.55 (0.5 = coin flip); (3) hit rate ≥ 52%; (4) AUC above the next-simpler baseline (logistic when boosting is chosen, the naive base rate when logistic is chosen); (5) at least 3 test years; (6) **recency** — the mean AUC of the last 2 test years must be ≥ 0.50, so a model whose edge has faded (strong history, coin-flip lately) is not counted. A run failing only the recency check is shown as “recent decay”.',
      'Until a model passes, its probability is shown muted and counts nowhere (the QT rank’s ML boost is 0). **Calibration**: readings near 60% should have come true about 60% of the time out-of-sample; the Brier score (lower is better, 0.25 = coin flip) summarises it.',
    ),
    pages: ['/intelligence', '/quant'],
    related: ['qt-rank', 'oos'],
  },
  {
    id: 'etf-premium',
    term: 'ETF premium/discount',
    aliases: ['premium', 'discount', 'nav premium', 'etf premium', 'etf', 'etfs', 'tracking', 'tracking error', 'tracking difference', 'gld', 'slv', 'phys', 'pslv', 'closed-end', 'expense ratio'],
    short: 'Last price vs the fund’s published NAV (or a modeled NAV for closed-end trusts); tracking vs the front future.',
    body: p(
      'Premium/discount compares the ETF’s last price with the latest NAV the sponsor published (struck at the prior business day’s reference price, the LBMA PM for metals), so small readings (±0.3%) intraday are mostly the underlying’s move since the fix. For closed-end trusts such as PHYS/PSLV the app shows a **Modeled** premium: today’s price vs the trust’s median metal-per-unit ratio over the past year, i.e. rich or cheap relative to its own norm, not to the published NAV.',
      'Tracking difference (1-year ETF return − front-future return) includes fees and the futures roll; tracking error is the annualized standard deviation of weekly return differences.',
    ),
    pages: ['/markets'],
    related: ['nav-unit'],
  },

  // ── Portfolio ───────────────────────────────────────────────────────────
  {
    id: 'nav-unit',
    term: 'NAV per unit',
    aliases: ['nav', 'nav per unit', 'nav/unit', 'units', 'unitization', 'subscription', 'redemption', 'net asset value'],
    short: 'Fund NAV ÷ units outstanding; subscriptions and redemptions buy or cancel units at the day’s NAV/unit, so flows don’t move it.',
    body: p(
      'NAV = cash + market value of ETFs, equities and physical holdings (physical after the haircut) + futures variation P&L (futures add their unrealized P&L, not their notional). Investors subscribe and redeem at the day’s NAV per unit, which is why NAV/unit measures performance and NAV alone does not.',
    ),
    pages: ['/portfolio', '/investor', '/'],
    related: ['twr', 'physical'],
  },
  {
    id: 'twr',
    term: 'TWR and IRR',
    aliases: ['twr', 'time-weighted', 'time weighted', 'irr', 'xirr', 'money-weighted', 'money weighted', 'return', 'mtd', 'ytd', 'since inception', 'attribution', 'contribution'],
    short: 'TWR chain-links daily NAV/unit returns (flow-neutral); IRR is money-weighted and rewards the timing of flows.',
    body: p(
      '**TWR** (time-weighted return) chain-links daily NAV/unit returns, so investor flows don’t distort it; it measures the manager. **IRR** (money-weighted, XIRR) uses subscriptions and redemptions as cash flows with opening and closing NAV, so it rewards or penalises the timing of flows; it measures the investor’s experience.',
      'Contributions are daily P&L divided by prior-day NAV, linked by NAV/unit growth so they sum exactly to TWR.',
    ),
    pages: ['/portfolio', '/investor'],
    related: ['nav-unit', 'risk-ratios'],
  },
  {
    id: 'risk-ratios',
    term: 'Sharpe, Sortino and Calmar',
    aliases: ['sharpe', 'sortino', 'calmar', 'volatility', 'vol', 'risk-adjusted', 'risk adjusted', 'risk-free rate', 'benchmark'],
    short: 'Sharpe = excess return ÷ volatility; Sortino uses downside deviation; Calmar = annualized return ÷ max drawdown.',
    body: p(
      '**Sharpe** = (annualized return − risk-free rate) ÷ annualized volatility. **Sortino** replaces volatility with downside deviation (only losing days count), so upside swings aren’t penalised. **Calmar** = annualized return ÷ |max drawdown|. All use daily NAV/unit returns over the selected period; the risk-free rate is a fund setting. Short histories make all three noisy.',
    ),
    pages: ['/portfolio', '/investor'],
    related: ['twr', 'drawdown', 'var'],
  },
  {
    id: 'var',
    term: 'VaR and CVaR',
    aliases: ['var', 'value at risk', 'value-at-risk', 'cvar', 'expected shortfall', 'tail risk', 'parametric', 'historical var'],
    short: 'One-day loss not exceeded on 95% (99%) of days; CVaR is the average loss beyond VaR.',
    body: p(
      '**VaR** is a one-day loss not exceeded on 95% (or 99%) of days. *Historical* VaR is the empirical quantile of past daily returns; *parametric* assumes a Gaussian with the measured volatility (it understates fat tails). **CVaR** (expected shortfall) is the average loss on the days beyond VaR, a better read of how bad the bad days are. Shown in % of NAV and USD.',
    ),
    pages: ['/portfolio'],
    related: ['risk-ratios', 'drawdown'],
  },
  {
    id: 'drawdown',
    term: 'Drawdown',
    aliases: ['drawdown', 'max drawdown', 'maximum drawdown', 'peak', 'trough', 'recovery', 'underwater'],
    short: 'Decline of NAV/unit from its running peak; max drawdown is the worst such decline, with peak, trough and recovery dates.',
    body: p(
      'Drawdown = NAV/unit ÷ its running peak − 1. **Max drawdown** is the deepest one in the period, reported with its peak, trough and recovery dates and duration in calendar days; **current** drawdown is today’s distance from the peak.',
    ),
    pages: ['/portfolio', '/investor'],
    related: ['risk-ratios', 'var'],
  },
  {
    id: 'physical',
    term: 'Physical vault and haircut',
    aliases: ['physical', 'vault', 'bullion', 'bars', 'coins', 'allocated', 'haircut', 'fine oz', 'fine ounces', 'purity', 'custody', 'serial'],
    short: 'Allocated bars and coins valued at spot × fine ounces × (1 − haircut); bitcoin held as a custody balance.',
    body: p(
      'The vault records each bar or coin with its gross weight, purity, fine ounces and serial. Physical holdings are valued at spot × fine quantity × (1 − **haircut**): the haircut (a fund setting, 0 by default) conservatively marks metal below spot to reflect the dealer bid, assay and transport costs of actually selling it. Bitcoin is held as a custody balance in BTC.',
    ),
    pages: ['/portfolio'],
    related: ['nav-unit'],
  },
  {
    id: 'platform',
    term: 'How this platform is organised',
    aliases: ['platform', 'app', 'dashboard', 'where', 'page', 'navigation', 'how does this work', 'data center', 'recompute', 'settings'],
    short: 'Fund (Overview, Portfolio, Investor report), Research (Markets, Quant Lab, Macro & AI, Intelligence), System (Data Center, Settings).',
    body: p(
      '**Overview**: NAV, allocation, top quant opportunities, macro and ML at a glance. **Portfolio**: holdings, ledger, performance, vault and scenarios. **Investor report**: the printable factsheet. **Markets**: prices, futures curve, ETFs, technicals, liquidity and comparison. **Quant Lab**: scanner, spreads and flies, seasonality, relative value, term structure and backtest, each instrument with gates, out-of-sample validation and a verdict. **Macro & AI**: macro scorecard, COT positioning, correlations and the AI analyst reports. **Intelligence**: the ML signal, its validation and calibration. **Data Center**: data downloads, Databento history and scheduled jobs. **Settings**: API keys, AI models and budgets, admin PIN.',
      'The asset switch in the top bar sets the asset in focus everywhere. Data is local (SQLite); every panel shows its source and data date. Nothing is executed: the platform is advisory.',
    ),
    pages: ['/'],
    related: ['verdict', 'qt-rank'],
  },

  // ── Commodity Procurement: coverage, cost and risk ──────────────────────
  {
    id: 'coverage-ladder',
    term: 'Coverage ladder',
    title: 'How to read the coverage ladder',
    aliases: ['coverage ladder', 'ladder', 'coverage', 'cover', 'policy corridor', 'corridor', 'policy band', 'policy bands', 'volume secured', 'basis-fixed', 'basis fixed', 'coverage gap', 'gap to target', 'in band', 'below min', 'above max', 'no band', 'days of cover'],
    short: 'Month by month, the share of the P50 requirement already covered — volume secured, price-protected, basis-fixed — against the policy corridor.',
    body: p(
      'Each delivery month, from the as-of month to 24 months ahead, stacks what already covers its **P50 requirement** (the central demand case): stock, fixed-price contracts, contracts priced later and derivatives at delta. Three shares of P50:',
      list('**Volume secured**: stock and every counted contract.', '**Price-protected**: stock, fixed tonnes, bought derivatives at delta.', '**Basis-fixed**: fixed and basis contracts (premium over futures agreed).'),
      'The **policy corridor** is a min / target / max per horizon bucket, lowered by the P10 cap: effective max = min(band max, P10 ÷ P50), effective min = min(band min, effective max). Status, in this order: no requirement, no band, **Capped at P10**, **Below min**, **Above max**, **In band**.',
    ),
    more: `Counted: contracts approved, open or shipped (delivered only while the line has no stock count) and hedges approved or open. The default policy's futures bands, min/target/max per horizon bucket (a proposal to calibrate): ${FUTURES_BANDS}.`,
    pages: ['/procurement', '/procurement/strategy', '/procurement/book', '/procurement/report'],
    related: ['price-protected', 'p10-cap', 'hedge-ceiling', 'action-rule'],
  },
  {
    id: 'price-protected',
    term: 'Price-protected cover',
    aliases: ['price-protected', 'price protected', 'price protection', 'protected cover', 'priced cover', 'delta-adjusted', 'delta adjusted', 'options delta', 'derivative cover'],
    short: 'Tonnes whose cost no longer moves with the market — stock, fixed-price contracts, fixed futures of basis contracts, bought derivatives at delta — as a share of P50.',
    body: p(
      'A tonne is **price-protected** once its cost no longer moves with the market: grain in stock, a fixed-price contract, the fixed part of a basis or to-be-fixed contract, a bought future or option. A contract whose price is still open (a basis contract before its futures are fixed, an index contract) secures the volume, not the price.',
      "A derivative counts at **lots × tonnes per lot × delta** × the share linked to the month, so a call at delta 0.4 protects 40 % of its tonnes; sold legs never take the total below the physical layers. FX hedges add no tonnes. The Overview's 3 m · 12 m figures are the first 3 and 12 months' price-protected tonnes over their P50.",
    ),
    more: `Price-protected tonnes = stock + fixed tonnes + the derivative tonnes at delta, the derivative part never below zero. Tonnes per lot (each contract's size converted to tonnes): ${LOT_LINE}. A contract or hedge still awaiting approval is not counted by the ladder; the strategy engine nets it out of the gap so the same tonnes are never proposed twice.`,
    pages: ['/procurement', '/procurement/strategy', '/procurement/book'],
    related: ['coverage-ladder', 'p10-cap', 'basis-procurement'],
  },
  {
    id: 'p10-cap',
    term: 'P10 cap',
    title: 'The P10 cap (hard rule)',
    aliases: ['p10 cap', 'p10', 'p10 rule', 'cap at p10', 'capped at p10', 'capped', 'low case', 'cap binding', 'over-hedging', 'over hedging', 'p10 cap breach'],
    short: 'Hard rule: price-protected cover may never exceed the P10 (low-case) requirement, so a demand shortfall never leaves the group over-hedged.',
    body: p(
      'Demand is uncertain: **P10** is the low case, P50 the central and P90 the high. Cover above the low case is a position the business may not need — a speculative hedge if demand falls short. So the one hard rule the policy editor cannot change is: **price-protected tonnes ≤ P10 tonnes** (the three BSP rules on FX hedges are fixed too).',
      `The cap is P10 ÷ P50 of the month. For a modeled month the P10–P90 band is ±${pct(HBAND.h1Pct)} one month out, ±${pct(HBAND.h12Pct)} at 12 months and ±${pct(HBAND.h24Pct)} at 24, so the cap is ${pct(1 - HBAND.h1Pct)}, ${pct(1 - HBAND.h12Pct)} and ${pct(1 - HBAND.h24Pct)}. The corridor's maximum becomes min(band max, cap); when the cap sits below the band minimum the floor drops to it and the month reads **Capped at P10**.`,
      `A breach raises an alert, the strategy engine clips any proposal at the cap, and an approval that would create or worsen a breach goes to the ${BREACH_TIER} whatever its size.`,
    ),
    more: `The cap is one of the policy's hard rules: a new policy version is refused unless the cap is on. A month's status is judged Capped at P10 before Below min. A modeled month's P10–P90 band is the default horizon band above. The strategy engine's P10-cap clip judges a call on its delta-equivalent cover. A breach raises a P10-cap breach alert, and the approval check routes a request that creates or worsens one to the ${BREACH_TIER}.`,
    pages: ['/procurement', '/procurement/strategy', '/procurement/book'],
    related: ['coverage-ladder', 'price-protected', 'persona-doa'],
  },
  {
    id: 'landed-cost',
    term: 'Landed cost',
    title: 'How the landed cost is built',
    aliases: ['landed cost', 'landed', 'landed price', 'waterfall', 'cost build-up', 'build-up', 'ddp', 'ddp mill', 'delivered cost', 'cost of goods', 'cogs', 'cash view', 'freight', 'ocean freight', 'duty', 'import duty', 'vat', 'import vat', 'wharfage', 'handling', 'port dues', 'brokerage', 'shrink', 'demurrage', 'inland', 'fx vs budget', 'legs-only', 'fob', 'cfr', 'cif', 'modeled legs', 'refining premium', 'parcel premium', 'domestic discount', 'corn discount'],
    short: 'Pesos per tonne at the mill: the contract price plus freight, insurance, duty, port charges, VAT, shrink, demurrage, trucking and finance, one waterfall step each.',
    body: p(
      `The waterfall builds the cost of one tonne at the mill in pesos: the **contract price** (FOB, CFR or CIF; a futures line's FOB = the settle in USD/t + the FOB basis), **freight** (FOB only), insurance, conversion to pesos, **duty** (the line's tariff row for its quota bucket and date, at the cheapest regime the origin qualifies for), the SRA fee, wharfage, handling, port dues, brokerage, **import VAT** (${pct(VAT_RATE)} of the customs value + duty + the charges paid before release, unless exempt), shrink, demurrage, trucking and finance. The steps add up to the total exactly.`,
      'Two totals: the **cash view** (VAT included) and the **cost of goods** (VAT removed when the buying unit can credit it). **Modeled** legs — proxy freight, the FOB basis, most port and finance parameters — say so. A domestic purchase (origin PH) is the farmgate or SRA millsite price, a premium or discount, VAT unless exempt, and trucking. A chain missing its price or freight is a legs-only figure, never shown as a landed cost.',
      "On the Strategy page the steps are priced at the budget USD/PHP rate where one is stored, and the **FX vs budget** step adds the difference at the rate picked: spot, forward, budget or the contracts' locked rate.",
    ),
    more: "One shared formula builds the waterfall and checks that its steps add up to the total. When a quote's inputs are gathered, a quota line prices in-quota unless asked out-quota; freight = proxy × distance factor + parcel premium, never below the proxy; the domestic corn discount (−800 PHP/t) and the refining premium (10,000 PHP/t) are modeled. The Overview's figure: the line's budget origin for the month after the as-of, at spot, cost of goods.",
    pages: ['/procurement', '/procurement/outlook', '/procurement/strategy', '/procurement/book'],
    related: ['basis-procurement', 'mav-quota', 'sra-millsite', 'ppv', 'modeled-figure'],
  },
  {
    id: 'ppv',
    term: 'Purchase-price variance (PPV)',
    aliases: ['ppv', 'purchase price variance', 'purchase-price variance', 'ppv ytd', 'ppv bridge', 'price variance', 'variance vs budget', 'variance split'],
    short: 'What the delivered tonnes cost against what the budget assumed for them, year to date; positive is above budget (adverse).',
    body: p(
      'PPV compares the contracts delivered in the fiscal year (the calendar year of the as-of, up to the as-of month) with the budget: each contract at its own price, origin and cost legs, cost-of-goods view, against the budget row known at the as-of. **Positive = cost above budget (adverse)**; negative is favourable.',
      'The split runs in a fixed order — **price → basis → freight → FX → volume** — each factor moving from its budget value to the actual one with the earlier ones already moved, so the effects add up to the total exactly. Duty, VAT and port charges are not factors: what they explain lands in volume. A factor that cannot be observed (the freight inside a CFR price, the basis inside a fixed price) stays at budget, so its difference shows in price.',
      "The Book's variance split applies the same order to the open book (budget against the current landed cost). The group PPV is withheld when a line with deliveries cannot be priced.",
    ),
    more: "The split runs over (price + basis + freight) × FX × budget tonnes; volume = the tonnes difference × the actual per-tonne cost; the residual of landed legs beyond the four factors is booked to volume. A budget row without components is one all-in figure: the split compares the effective landed USD/t with the budget's USD/t in price and books the FX move on it to FX.",
    pages: ['/procurement', '/procurement/book', '/procurement/report'],
    related: ['landed-cost', 'modeled-figure'],
  },
  {
    id: 'cfar',
    term: 'Cost at risk (CFaR95)',
    aliases: ['cfar', 'cfar95', 'cfar 95', 'cost at risk', 'cost-at-risk', 'p95', 'budget at risk', 'probability over budget', 'monte carlo', 'earnings at risk'],
    short: 'How much more than expected the next 12 months could cost in a bad case: the 95th percentile of the simulated cost minus its mean, in pesos.',
    body: p(
      "CFaR95 = P95 − expected cost of the requirement over the horizon (12 months by default): what a 1-in-20 bad path adds to the average spend. It comes from a seeded **Monte Carlo** of correlated monthly moves in the five price factors, the FOB basis and the peso rates, centred on each month's reference cost (its budget, else the landed futures strip). Covered tonnes carry no price shock (their price is locked), but still move with the peso when the month's FX leg is open (derivative cover, or a foreign-currency contract without a locked rate); open tonnes move with the market and FX.",
      "**P(cost > budget)** is the share of paths above the budget, not computed when a month lacks a budget row. The same seed always gives the same figures. On the Strategy page it runs twice on the same paths — the book as it stands, then with the recommended tonnes covered — so the difference is the risk the proposals remove. The decision backtest's *CFaR95 ₱/t* is another statistic: P95 − mean of its rolling 12-month cost per tonne.",
      'Limits: lognormal moves without jumps or mean reversion, volatilities from short histories shrunk toward priors, a basis never estimated — a drought or a war shock lies outside it.',
    ),
    more: 'The simulated factors: the corn, wheat, soybean meal, sugar and barley prices, the FOB basis, USD/PHP and AUD/PHP; 10,000 paths, seed 20261108, a horizon of at most 24 months; volatility priors are replaced where at least 24 monthly observations exist, shrunk toward them (λ 0.5, 0.25 from 60). Per-line figures do not add up to the group (diversification). The daily mark job stores the result; the Overview reads it.',
    pages: ['/procurement', '/procurement/outlook', '/procurement/strategy', '/procurement/book'],
    related: ['coverage-ladder', 'action-rule', 'decision-backtest'],
  },
  {
    id: 'basis-procurement',
    term: 'Basis and basis contracts',
    aliases: ['basis', 'fob basis', 'basis contract', 'cfr basis', 'cfr basis contract', 'basis monitor', 'gulf basis', 'fix futures', 'futures not fixed', 'on basis', 'to be fixed', 'tbf', 'fixation', 'fixations', 'premium over futures', 'hrw srw spread'],
    short: 'The premium a physical cargo pays over the futures it is priced against; a basis contract agrees it now and fixes the futures leg later.',
    body: p(
      'For a buyer, **basis** is the price of a physical cargo minus the futures contract it is priced against: FOB US Gulf corn = the CBOT settle in USD/t + the FOB basis. The two move separately, so they can be fixed at different times.',
      'A **CFR basis contract** agrees the basis now and fixes its futures later, in one or more fixations. Until then its tonnes are volume-secured and basis-fixed but **not price-protected**: the strategy engine counts them as covered and asks to fix their futures, never to buy the volume again (*On basis, futures not fixed*).',
      "Until the client's CFR quotes arrive, the FOB basis per origin is a modeled policy default. The Book's **basis monitor** compares local prices with their exchange reference: IMF US Gulf maize against the CBOT corn front (a modeled monthly proxy), and KC HRW against CBOT SRW wheat.",
    ),
    more: `The default policy's FOB basis per line and origin, USD/t over the future (modeled research estimates): ${BASIS_LINE}. The ladder counts a basis or to-be-fixed contract as price-protected only through its fixations (capped at its quantity); the basis-fixed share counts the full quantity of fixed and basis contracts. The Gulf corn basis series = the IMF US Gulf maize price − the monthly CBOT front in USD/t. Not the fund's cash-and-carry basis.`,
    pages: ['/procurement', '/procurement/strategy', '/procurement/book'],
    related: ['landed-cost', 'price-protected', 'carry-procurement'],
  },

  // ── Commodity Procurement: the strategy engine ──────────────────────────
  {
    id: 'carry-procurement',
    term: 'Carry signal',
    title: 'Carry for a buyer: does the curve pay to store?',
    aliases: ['carry', 'carry signal', 'physical carry', 'cost of carry', 'storage cost', 'cost of storage', 'build stock', 'buy deferred paper', 'deferred paper', 'pays to store'],
    short: 'Whether the futures spread pays more than storing grain costs: if it does, buy physical and store; if not, fix deferred paper or basis.',
    body: p(
      'The signal compares the futures spread with the cost of storing. The spread is the next active contract minus the contract covering the as-of month, in USD/t, on their last common session. **Physical carry** per month = price × WACC ÷ 12 + storage + price × (shrink + insurance), over the months between the two contracts.',
      list('**Build stock** (+1): the spread pays more than storage — buy physical now and store.', '**Buy deferred paper** (−1): storing costs more than the curve pays — fix deferred futures or basis, do not build stock.', '**Neutral** (0): within 10 % of physical carry, or the curve is flat or its slope trending.'),
      `Weight ${W.carry} in the window score. Three months out or more it also picks the instrument: fixed-price physical when building stock pays, otherwise a CFR basis contract.`,
    ),
    more: `Neutral: |spread − physical carry| ≤ 0.1 × |physical carry|; flat = |c1 − c0| ≤ 0.001 × c0; trending = the quant engine's slope momentum |z| ≥ 2. The default policy's carry: WACC ${pct(CARRY.waccPct)}, storage ₱${CARRY.storagePhpPerTMonth}/t a month, shrink ${pct(CARRY.shrinkPctPerMonth)} and insurance ${pct(CARRY.insurancePctPerMonth)} a month; the storage leg is in pesos, so without a USD/PHP rate the signal is gated. Feed wheat reads ZW and sugar ICE No. 11 (proxies); SRA-regulated lines gate it. The fund's carry entry is the spread-trading sense.`,
    pages: ['/procurement/strategy'],
    related: ['action-rule', 'basis-procurement', 'carry'],
  },
  {
    id: 'value-percentile',
    term: 'Value percentile',
    aliases: ['value percentile', 'value signal', 'value trigger', 'percentile', 'real price percentile', 'inflation-adjusted', 'cpi-deflated', 'cheap', 'expensive', 'value buy', 'value restrict'],
    short: `Where today's price sits among four years of inflation-adjusted monthly prices: at or below the ${ordinal(HARD.valuePctBuy)} percentile it argues for buying, at or above the ${ordinal(HARD.valuePctRestrict)} for holding the minimum.`,
    body: p(
      `The value signal ranks the latest settle of the contract covering the as-of month among the average prices of the ${VALUE_TRIGGER.lookbackMonths} complete months before it, all deflated by US CPI as published (a CPI value only counts 50 days after its date). The percentile is the share of those real prices at or below today's.`,
      list(
        `At or below the **${ordinal(HARD.valuePctBuy)}** percentile: +1 (cheap) — cover may go to the band maximum, and a value-buy alert is raised.`,
        `At or above the **${ordinal(HARD.valuePctRestrict)}**: −1 (expensive) — hold the minimum once cover reaches target, never buy now beyond target, top up with a cap-at-budget call where allowed; a value-restrict alert is raised.`,
        'In between: 0.',
      ),
      `Weight ${W.value}. The thresholds are the versioned policy's defaults, editable and audited. The signal is gated — left out of the score, never counted as 0 — when the settle is more than 10 days old, fewer than ${VALUE_TRIGGER.lookbackMonths} months exist, a month in the window is missing, or the line is SRA-regulated; malt shows US feed barley as a proxy, never scored.`,
    ),
    more: `Both thresholds are inclusive and stored as percentiles in the policy's hard rules; the lookback is ${VALUE_TRIGGER.lookbackMonths} months; a settle older than 10 days gates the signal; the deflator is US CPI, usable 50 days after its date. The value-buy and value-restrict alerts keep at most one open alert per line.`,
    pages: ['/procurement', '/procurement/strategy'],
    related: ['action-rule', 'coverage-ladder'],
  },
  {
    id: 'action-rule',
    term: 'Action rule and window score',
    title: 'How a recommendation is decided',
    aliases: ['action rule', 'window score', 'attractiveness', 'buy now', 'layer in', 'layer', 'hold minimum', 'hold the minimum', 'restrict', 'wait', 'covered to target', 'top up', 'tranche', 'tranches', 'agreement score', 'counter-argument', 'confidence', 'next action', 'recommendation', 'signal calendar', 'seasonal window', 'buy-before window', 'defer-until window'],
    short: 'Each delivery month gets one action — buy now, layer in, wait or hold the minimum — from a weighted score of five signals and the gap to the policy ladder, sized inside the policy.',
    body: p(
      `Five signals score −1…+1 for buying now: **value** (weight ${W.value}), **seasonal** (${W.seasonal}: +1 when a buy-before window is open or opens within 30 days, −1 inside a defer-until window, only if its walk-forward test passed), **forecast** (${W.forecast}: only where a model passed the promotion gate), **carry** (${W.carry}) and **positioning** (${W.cot}). S = Σ weight × score over the signals not gated; a gated one is left out, never counted as 0.`,
      "With cover, target, min and max as shares of the month's P50, in this order:",
      list('**Hold minimum** when cover is at or above max, or value is expensive and cover is at or above target.', '**Buy now** when S ≥ 1: up to the reachable max.', '**Wait** when S ≤ −1: only a top-up to the minimum, if below it.', '**Layer in** when below target: the gap, in tranches.', 'Otherwise **wait**: covered to target.'),
      "Policy clips then apply. **Confidence**: high needs three supporting evidence chips (the coverage and substitution chips count), an allowed forecast tilt and a backtest saving whose interval is above zero; medium, two supporting chips and a live weighted signal on the action's side. **Agreement** is the share of live signal weight on that side; the **counter-argument**, the strongest signal against.",
    ),
    more: "The signals decide at a window score of ±1. Instrument: fixed-price physical up to two months ahead, further out the carry signal's hint, then a CFR basis contract. Tranches of about a parcel (corn 30,000 t, wheat 25,000 t, soybean meal 10,000 t, other lines 5,000 t), a week apart, at most 10; the coverage chip supports every layer by construction. Clips, in order: max → P10 cap → min → authority → liquidity → margin → value restrict → release blackout. A seasonal window counts from 30 days before it opens.",
    pages: ['/procurement', '/procurement/strategy'],
    related: ['value-percentile', 'carry-procurement', 'cot-crowding', 'promotion-gate', 'coverage-ladder', 'validation-chip'],
  },
  {
    id: 'ratable',
    term: 'Ratable buying',
    aliases: ['ratable', 'ratably', 'ratable buying', 'buy evenly', 'saving vs ratable', 'vs ratable', 'ratable benchmark', 'dollar-cost averaging', 'the benchmark'],
    short: 'The plain benchmark: buy the same share of each delivery month in each of the twelve months before it. Timing rules are judged by their saving against it.',
    body: p(
      "Buying **ratably** spreads purchases evenly, without timing: in the decision backtest, a twelfth of each delivery month's tonnes in each of the twelve months before it. It needs no forecast and no judgement, so it is the bar every strategy must clear: the **saving vs ratable** (PHP per tonne, with its 95 % interval) is the honest measure of what timing added.",
      'A recorded decision carries its own ratable benchmark, fixed when it is recorded: the mean landed cost of the months from the as-of to the target month, each priced off the curve at its forward FX.',
    ),
    more: `The decision backtest's table names it '${STRATEGY_LABEL.ratable}'. A recorded decision's ratable benchmark is set only when every month prices (cost-of-goods view). A card's expected saving is its line's decision backtest, ${STRATEGY_LABEL.ladder_model.toLowerCase()} against ratable.`,
    pages: ['/procurement/strategy'],
    related: ['decision-backtest', 'action-rule'],
  },
  {
    id: 'decision-backtest',
    term: 'Decision backtest',
    aliases: ['decision backtest', 'strategy backtest', 'backtest', 'five strategies', 'budget lock', 'time ladder', 'model ladder', 'perfect foresight', 'ladder options', 'ladder_options', 'permutation test', 'circular shift', 'circular shifts', 'block bootstrap', 'p(beat ratable)', 'worst 12 m', 'turnover', 'saving ex-regime'],
    short: 'Buying strategies replayed on the same history and demand, scored by their saving against ratable with an interval and a permutation test.',
    body: p(
      'The backtest replays history month by month on the prices and signals known at the time, with the same modeled demand for every strategy:',
      list(
        `**${STRATEGY_LABEL.ratable}**: a twelfth of each delivery month in each of the twelve months before it;`,
        `**${STRATEGY_LABEL.budget_lock}**: each December fixes the next calendar year;`,
        `**${STRATEGY_LABEL.ladder_time}**: top up to the band target;`,
        `**${STRATEGY_LABEL.ladder_model}**: the ladder plus the engine's own recommendation each month (no forecast tilt);`,
        `**${STRATEGY_LABEL.ladder_options}**: its tonnes, optioned when dear;`,
        `**${STRATEGY_LABEL.perfect_foresight}**: the cheapest point of the strip — a bound no rule can beat.`,
      ),
      "The saving against ratable gets a 95 % interval from a 12-month moving-block bootstrap (1,000 draws, a fixed seed). The signal tilt is tested against chance on every circular shift of its signals by at least 12 months: p = (1 + shifts at least as good) ÷ (1 + shifts), so p never falls below 1 ÷ (1 + shifts) and a shift that changes nothing counts against the signal. A line's backtest **passes** with an interval above zero and p < 0.10.",
      'Corn, milling wheat, feed wheat and soybean meal are backtested; sugar, molasses, ethanol and malt are not (regulated, cash-only or no futures-priced landed cost). Under 24 delivery months nothing is stored, and the reason is said.',
    ),
    more: `Seed 7; 1,000 bootstrap draws in 12-month blocks; circular shifts of at least 12 months (n − 23 shifts over n months); at least 24 delivery months; costs of $5 commission per lot plus one tick of bid/ask, and a physical premium of $3/t (modeled); the regime windows give the saving outside each window; its CFaR95 ₱/t = P95 − mean of the rolling 12-month cost. A label may name a strategy by its id: ladder_time is '${STRATEGY_LABEL.ladder_time}', ladder_model '${STRATEGY_LABEL.ladder_model}'. It runs as the Decision backtest variant of the forecast backtest job (Data Center › Jobs).`,
    pages: ['/procurement/strategy'],
    related: ['ratable', 'validation-chip', 'action-rule', 'backtest'],
  },
  {
    id: 'validation-chip',
    term: 'Validation chip',
    title: 'Validated, not validated, untested',
    aliases: ['validation chip', 'validation', 'not validated', 'validation passed', 'validation failed', 'untested recommendation'],
    short: "Whether the evidence behind a recommendation passed its test: the forecast gate where a model tilts it, else the line's own decision backtest.",
    body: p(
      'Every recommendation carries one validation chip, read from the evidence that drives it:',
      list(
        "Where a promoted forecast model tilts the month: that horizon's **promotion gate**.",
        `Otherwise the line's own **decision backtest**: *Validated* when its ${STRATEGY_LABEL.ladder_model.toLowerCase()} saves against ratable with a 95 % interval above zero and a permutation p below 0.10; *Not validated* when a backtest exists without that; *Untested* when the line has none.`,
      ),
      'A failed forecast gate never fails a recommendation: it reads *No forecast tilt* on its own line. *Not validated* is a finding — timing has not beaten ratable with significance — not an error.',
    ),
    more: `The chip reads the forecast gate's status where the tilt is allowed, else the decision backtest's: passed when the interval's lower end is above zero and p is below 0.1. On a card it is labelled 'Strategy backtest (ladder_model vs ratable)', ladder_model being '${STRATEGY_LABEL.ladder_model}'; the statuses passed, failed and untested show as Validated, Not validated and Untested.`,
    pages: ['/procurement/strategy'],
    related: ['decision-backtest', 'promotion-gate'],
  },
  {
    id: 'window-check',
    term: 'AI window check',
    title: 'Is this window aligned? (AI window check)',
    aliases: ['window check', 'ai window check', 'is this window aligned', 'window aligned', 'partly aligned', 'not aligned', 'dissent', 'strongest case against', 'ai check'],
    short: "An optional AI reading of one recommendation against the server's data: a verdict, the stance the AI would take and the strongest case against it. Advisory: it never changes the card.",
    body: p(
      "**Is this window aligned?** on a strategy card asks the AI analyst to judge that one proposed window against the server's data for its commodity — the recommendations, requirements and coverage, prices and curve, seasonality and windows, landed cost (of the line in focus only), cost at risk, WASDE and positioning — and the card's own figures. It answers with a verdict (*Aligned*, *Partly aligned*, *Not aligned*), the stance it would take (buy now, layer or wait) and whether that agrees with the card, a thesis, supporting points each marked *in the data* or *not found in the data* (every figure of a point must appear in the server's data or on the card), the risks, the **strongest case against** that stance, what would change the call, and its confidence (high, moderate or low).",
      "It is **advisory**: it never changes the card's action, tonnes, confidence, validation, clips, sizing or approval. It is offered for a buy-now, layer or wait card of the line's latest run, made on the book as it now stands (a demo book or a live one), whose delivery month has not passed — never for an SRA-regulated line; any other card says why it is not offered. A check runs only on a click, is billed to the shared monthly AI budget (failed attempts too) and is reused while the card and its data are unchanged; once the data move on — a new figure, even one entered under the same date — the last check shows as stale, dimmed, with Regenerate and its cost. Without an OpenRouter key it reads *AI not configured*, and once the month's AI budget is used up the card says so in place of its paid button.",
    ),
    more: "Eligible only on a card of the line's latest successful strategy run whose tag is the book's current one (DEMO or live; otherwise 'a newer strategy run replaced this card' or 'the book changed'); a hold-minimum card, sugar and molasses ('the SRA regime sets this line's cover, not the market') and a past delivery month are not offered. The prompt (version 1) holds the eight Strategy-page blocks of the card's asset and the card's own figures (the proposed window) and allows only figures written in them. Every attempt is stored with its cost (a demo clear keeps them, without their cards: the cap sums them); a check is cached per prompt version, line, window (delivery month and action), the judged text, the book's tag, the data date and the text of the eight blocks, never the model. Showing a stored check never bills; asking runs one check (about 7,000 prompt and 900 completion tokens) unless a fresh one exists. The monthly cap is shared with the assistant, the page readings and the reports: a used-up cap refuses a new check and the fallback model answers from 80 % of it. The decision backtest never contains an AI check, and the page's AI summary never includes one.",
    pages: ['/procurement/strategy'],
    related: ['action-rule', 'validation-chip'],
  },
  {
    id: 'me-switch',
    term: 'Feed-energy pool and ME switch',
    aliases: ['me switch', 'me ratio', 'metabolisable energy', 'metabolizable energy', 'feed-energy pool', 'feed energy pool', 'energy pool', 'corn-equivalent', 'corn equivalent', 'substitution', 'substitution monitor', 'switch threshold', 'hurdle', 'break-even', 'least-cost ration', 'feed lp'],
    short: `Feed wheat replaces corn when its landed price relative to corn's falls below its energy value less a ${pct(SUB.hurdlePct)} hurdle: ME ratio ${SUB.meRatio.poultry} for poultry, ${SUB.meRatio.swine} for swine.`,
    body: p(
      `Corn and feed wheat form one **feed-energy pool**: a tonne of feed wheat carries ${SUB.meRatio.poultry} of corn's metabolisable energy for poultry and ${SUB.meRatio.swine} for swine. The pool is counted in corn-equivalent tonnes (corn 1 : 1, feed wheat × the species-weighted ME ratio), and feed wheat's ladder bands are lower because it is the swing grain.`,
      `The switch: feed wheat is preferred for a species when landed wheat ÷ landed corn < its ME ratio − the ${pct(SUB.hurdlePct)} hurdle (${POULTRY_SWITCH} for poultry). The monitor reads *wheat* only when every species prefers it, *corn* when the ratio is at or above every species' ME ratio, else *indifferent*; the break-even wheat price = corn × (ME ratio − hurdle). The least-cost feed formulation (LP) is not run: it needs the client's formulation sheets.`,
    ),
    more: `The default policy's substitution: the ME ratios above, a hurdle of ${SUB.hurdlePct} and a steepness k of ${SUB.k}; feed wheat's share of the pool is logistic, 1 ÷ (1 + e^(k × (ratio − threshold))), and the pool's cover sums both lines in corn-equivalent tonnes. The species mix is poultry 0.6 / swine 0.4 (modeled until the client gives the split). The Strategy page's substitution check prices both lines at cost of goods: corn at US Gulf, feed wheat at Australia, spot FX.`,
    pages: ['/procurement/strategy', '/procurement/book'],
    related: ['coverage-ladder', 'landed-cost'],
  },

  // ── Commodity Procurement: forecasting ──────────────────────────────────
  {
    id: 'futures-benchmark',
    term: 'Futures benchmark',
    title: 'The futures-implied benchmark',
    aliases: ['futures benchmark', 'futures-implied', 'futures implied', 'futures strip', 'futures curve', 'strip', 'futures wins', 'no-change forecast', 'naive forecast', 'benchmark bands', 'the benchmark', 'vs benchmark', 'benchmark forecast'],
    short: "The forecast every model must beat: for each month, the latest futures price of the contract covering it, with bands from the curve's own past errors.",
    body: p(
      "The futures curve already holds what the market knows, so it is the benchmark: the forecast for delivery month M is the last close, on or before the forecast origin, of the contract that covers M. Its bands come from its own past errors at that horizon (with fewer than 24 of them, the no-change forecast's errors stand in).",
      "A model replaces it on the fan only at a horizon where the model passes the promotion gate; elsewhere the fan **is** the futures-implied path. The bands carry the curve's historical median error, so the fan's median need not equal the strip drawn beside it. **Futures wins** means no model has earned the right to move a decision at that horizon — a finding, not a fault.",
    ),
    more: "The method is labelled 'Futures-implied strip' (the benchmark family; 'futures' on the leaderboard); the covering contract is the first active month still trading in M (an ICE No. 11 contract stops trading before its own month, so that month moves to the next contract); quantiles = point × exp(the empirical quantile of past h-step log errors before the origin), from at least 24 past errors. rRMSE vs futures ranks every method. On the Strategy page a month without a promoted model reads 'No forecast tilt: futures wins at h<N>'.",
    pages: ['/procurement/outlook', '/procurement/strategy'],
    related: ['promotion-gate', 'hedgehog', 'track-record'],
  },
  {
    id: 'promotion-gate',
    term: 'Promotion gate',
    title: 'When a forecast model counts',
    aliases: ['promotion gate', 'promoted', 'promotion', 'forecast gate', 'gate', 'not validated', 'forecast tilt', 'no forecast tilt', 'model tilt', 'rrmse', 'rrmse vs futures', 'relative rmse', 'forecast model', 'which model'],
    short: `A forecast model may shape the fan and tilt a recommendation only where it beats the futures curve: rRMSE below 1, DM/HLN p below 0.10, at least ${MIN_SCORED_ORIGINS} scored origins.`,
    body: p(
      `Every method is backtested on rolling monthly origins at horizons 1–${HORIZONS}. At a horizon a method **passes** only when all three hold:`,
      list("its RMSE is below the futures benchmark's (rRMSE vs futures < 1);", 'the Diebold–Mariano test with the Harvey–Leybourne–Newbold correction finds the difference real (p < 0.10);', `at least ${MIN_SCORED_ORIGINS} origins were scored.`),
      `**Failed** = tested but short of the bar; **untested** = fewer than ${MIN_SCORED_ORIGINS} scored origins or no test. At each horizon the fan shows the lowest-rRMSE method that passed, else the futures-implied path. A bucket chip (h1–3, h4–6, h7–12) reads the gate of that bucket's lowest-rRMSE model on its pooled errors, so *Not validated* does not mean no model passed there.`,
      `Only a passed horizon can tilt a recommendation: (model P50 − futures point) ÷ σ, clamped to ±1, weight ${W.forecast}. A failed gate reads *No forecast tilt*, never a failed recommendation.`,
    ),
    more: `A horizon passes with rRMSE < 1 and DM p < 0.1 over at least ${MIN_SCORED_ORIGINS} scored origins; the Outlook's headline bucket is h1–3; the tilt's σ = the promoted method's 10–90 % width ÷ (2 × 1.2816); h counts from the live forecast's origin month (March 2027 from the October 2026 origin is h5). Labels: Validated, Not validated, Untested. The decision backtest never uses the forecast tilt.`,
    pages: ['/procurement/outlook', '/procurement/strategy'],
    related: ['futures-benchmark', 'diebold-mariano', 'track-record', 'validation-chip'],
  },
  {
    id: 'diebold-mariano',
    term: 'Diebold–Mariano test (HLN)',
    aliases: ['diebold-mariano', 'diebold mariano', 'dm test', 'dm p', 'dm p-value', 'dm p value', 'dm/hln', 'hln', 'harvey-leybourne-newbold', 'ns', 'nt', 'not significant', 'hatched cell', 'giacomini-white'],
    short: "Tests whether two forecasts' errors really differ, allowing for short samples and overlapping horizons; the gate needs p below 0.10 against the futures curve.",
    body: p(
      'A lower RMSE over one backtest can be luck. The Diebold–Mariano test asks whether the loss difference between a model and the benchmark is distinguishable from zero, on squared errors with a Newey–West variance at lag h − 1 (consecutive monthly origins share outcomes). The Harvey–Leybourne–Newbold correction adjusts it for short samples; p is two-sided, from a Student t with n − 1 degrees of freedom.',
      'On the Scorecard a hatched cell marked **ns** is one the test cannot tell from the benchmark (p > 0.10); **nt** is one it has not been run on. The promotion gate needs DM/HLN p < 0.10 against the futures curve.',
    ),
    more: 'd = L(e1) − L(e2), dm* = dm · √((n + 1 − 2h + h(h − 1)/n) / n); a negative dm favours the first forecast; no p-value when the losses are identical. On a bucket row: the per-origin mean loss differential over its horizons, lag = the largest horizon − 1. Giacomini–White on the fixed window is a second comparison. The app and the forecasting pipeline compute it identically (within 1e-9).',
    pages: ['/procurement/outlook', '/procurement/strategy'],
    related: ['promotion-gate', 'crps'],
  },
  {
    id: 'fva',
    term: 'Forecast value added (FVA)',
    aliases: ['fva', 'forecast value added', 'value added', 'stairstep', 'fva stairstep', 'value-added stairstep'],
    short: 'The error of each step of the forecasting chain against the step before it: a step that raises the error adds no value.',
    body: p(
      'FVA asks whether each layer of forecasting effort pays. For each horizon bucket (h1–3, h4–6, h7–12) the stairstep shows the MAE of each step — no change → futures → statistical (the best of ETS, Theta and SARIMAX by MAE in that bucket) → machine learning → ensemble — and its change against the previous step. A fall is value added; a rise is waste.',
      'The stairstep has no override or committee step yet: no analyst override of a price forecast exists. On the Requirements page each client override of a modeled volume carries its own FVA, in percentage points, once actuals score it (*pending actuals* until then).',
    ),
    more: "The chain's steps, in order: naive, futures, statistical, machine learning, ensemble, then override and committee (none stored yet). Each row holds a bucket, a step, its MAE in USD/t, the change against the step before it and the count, from the price backtest's expanding window.",
    pages: ['/procurement/requirements', '/procurement/outlook'],
    related: ['futures-benchmark', 'track-record'],
  },
  {
    id: 'mase',
    term: 'MASE',
    title: 'Mean absolute scaled error (MASE)',
    aliases: ['mase', 'mean absolute scaled error', 'scaled error', 'rmsse', 'seasonal naive', 'beats naive'],
    short: 'Forecast error divided by the in-sample error of a seasonal no-change forecast; below 1 beats that naive benchmark.',
    body: p(
      "MASE divides a forecast's mean absolute error by the mean absolute error of the seasonal no-change forecast over the training history (for monthly prices, the value 12 months earlier). It has no unit, so lines and horizons compare: **below 1** the forecast beats the seasonal naive.",
      "The Requirements page's demand scorecard shows it per quarter ahead (*Beats naive* below 1) once demand forecasts are scored against the offtake the business records — none is yet. The price backtest stores it for every method, but the Outlook ranks methods on rRMSE against the futures curve.",
    ),
    more: "MASE = MAE ÷ the mean absolute m-step difference of the in-sample series (none on a flat series or any non-finite value); price scores use m = 12 (the season length, in months) with the first backtest origin's training window. RMSSE is the squared analogue.",
    pages: ['/procurement/requirements'],
    related: ['track-record', 'crps'],
  },
  {
    id: 'crps',
    term: 'CRPS and band coverage',
    title: 'Scoring the whole fan (CRPS)',
    aliases: ['crps', 'crps skill', 'continuous ranked probability score', 'pinball', 'pinball loss', 'quantile loss', 'winkler', 'winkler score', 'band coverage', 'cover 80', 'cover 90', 'pit', 'fan calibrated', 'fan calibration'],
    short: 'Scores the whole forecast distribution, not just its median: a lower CRPS is better, and a CRPS skill above 0 beats the benchmark.',
    body: p(
      `A fan is a distribution, so it is scored as one. The **CRPS** is approximated from the seven quantiles (${QUANTILE_LINE}) as twice the mean pinball loss: a band narrow and in the right place scores best. **CRPS skill** = 1 − CRPS ÷ the benchmark's CRPS: above 0 beats it.`,
      'Beside it the Scorecard shows **coverage** — how often the outcome fell inside the 80 % (P10–P90) and 90 % (P5–P95) bands; calibrated means close to 80 % and 90 % — and the **Winkler** score: the band width plus 2 ÷ α times any miss, averaged.',
    ),
    more: `CRPS ≈ (2 ÷ K) Σ pinball(y, q_k, τ_k) over the K = ${QUANTILES.length} quantiles. The PIT check is the Kolmogorov distance of the outcomes' places in their fans from uniform: 0 when they fall evenly across the fan, towards 1 when they pile up in one tail. Live vintages are scored the same way once their month has ended.`,
    pages: ['/procurement/outlook'],
    related: ['promotion-gate', 'diebold-mariano', 'hedgehog'],
  },
  {
    id: 'hedgehog',
    term: 'Hedgehog chart',
    aliases: ['hedgehog', 'hedgehog chart', 'vintage', 'vintages', 'forecast vintages', 'past forecasts', 'realised path'],
    short: "Past forecasts drawn against what happened: each spine is one vintage's median path; spines leaning to one side reveal bias.",
    body: p(
      `The hedgehog draws the P50 path of up to the ${HEDGEHOG_BACKTEST_VINTAGES} latest backtest vintages and every live vintage (a live one replaces the backtest one of its origin) against the realised monthly price in USD/t, each path following the method the fan shows at each horizon.`,
      'Read the spines: pointing systematically above or below the realised line, the forecasts were biased; scattered around it, the errors were noise. Live vintages are stored once and never changed, so the chart is a record anyone can score.',
    ),
    more: 'The live forecasts are append-only in the database: an update or a delete aborts, and a second insert of a stored key is dropped.',
    pages: ['/procurement/outlook'],
    related: ['futures-benchmark', 'track-record'],
  },
  {
    id: 'track-record',
    term: 'Track record building',
    aliases: ['track record', 'track record building', 'track-record', 'scored origins', 'origins scored', 'quarters scored', 'withheld'],
    short: `Shown until enough forecasts are scored against outcomes to judge skill: ${MIN_SCORED_ORIGINS} origins for price forecasts, 8 quarters for demand.`,
    body: p(
      `A skill figure means little on a handful of outcomes, so the app withholds it. **Price forecasts**: below ${MIN_SCORED_ORIGINS} scored origins at a horizon a cell shows its count only and no model can be promoted there; the Outlook reads the count at h = ${RELIABILITY_HORIZON}. **Demand forecasts**: below 8 scored quarters — and a quarter is scored only against actual offtake the business records, from a forecast stored before it.`,
      'Nothing is backdated: a track record starts with the first stored forecast or decision.',
    ),
    more: `The floors: ${MIN_SCORED_ORIGINS} scored origins for a price horizon (the Outlook reads h = ${RELIABILITY_HORIZON}) and 8 scored quarters for demand. Recorded decisions read 'Track record building: n of 24 decisions scored' until 24 are scored, each at its target month's end against benchmarks registered when it was recorded.`,
    pages: ['/procurement/requirements', '/procurement/outlook'],
    related: ['promotion-gate', 'hedgehog', 'mase'],
  },
  {
    id: 'wasde-stocks-to-use',
    term: 'WASDE stocks-to-use',
    aliases: ['wasde', 'stocks-to-use', 'stocks to use', 'stocks-to-use tercile', 'tercile', 'ending stocks', 'world agricultural supply and demand estimates', 'wasde release', 'usda balance sheet'],
    short: "US ending stocks as a share of total use in USDA's monthly WASDE: a tight balance (low tercile) or a loose one (high), read from the latest public vintage.",
    body: p(
      "WASDE is USDA's monthly balance sheet for each crop. **Stocks-to-use** = ending stocks ÷ total use of the US balance: low means a tight market that reacts to shocks, high a comfortable one. Each monthly report is a vintage stored with its release instant (17:00 UTC on release day), and nothing reads a vintage before it was public.",
      'On the Outlook the regime panel places the latest visible US vintage in the **low**, **middle** or **high tercile** of every visible vintage (at least three are needed). It is context for the forecast, not a strategy signal: it enters no recommendation score. Release dates matter too: a verified WASDE due on the as-of day or within 24 hours after it holds a recommendation\'s tranches until the day after the release.',
    ),
    more: "Stocks-to-use = Ending Stocks ÷ Use, Total of the US balance, one value per report vintage, never read before its release; the tercile ranks tied vintages at their middle rank; the US stocks-to-use is also a covariate the price forecasts may use; the release blackout reads the release calendar.",
    pages: ['/procurement/outlook'],
    related: ['futures-benchmark', 'cot-crowding'],
  },
  {
    id: 'cot-crowding',
    term: 'COT crowding',
    title: 'Managed-money positioning (COT crowding)',
    aliases: ['cot', 'cot crowding', 'crowding', 'crowded', 'crowded long', 'crowded short', 'positioning', 'managed money', 'cot signal', 'positioning signal'],
    short: 'Where managed money\'s net position sits in its three-year range: crowded short supports buying, crowded long argues for waiting or options.',
    body: p(
      'The CFTC publishes futures positions every Friday for the prior Tuesday. The positioning signal takes the managed-money net position as a share of open interest and ranks it within the trailing three years of weekly reports (156, at least 26), using only reports published by the as-of.',
      list('**Crowded short** (3-year percentile ≤ 0.2): +1 — the funds\' selling is stretched, supportive for buying.', '**Crowded long** (≥ 0.8): −1 — washout risk; favour options or waiting.', `Otherwise 0. Weight ${W.cot} in the window score.`),
      'Feed wheat reads the CBOT wheat report (a proxy); SRA-regulated sugar and molasses never act on it; malt has no COT market, and ethanol, like molasses, has no free price series. The Price outlook shows only the COT release dates — the last report out and the next one due — among its regime flags; the signal itself is read on the Strategy page.',
    ),
    more: "The thresholds 0.2 (crowded short) and 0.8 (crowded long) are inclusive. The signal reads the latest report public by the end of the as-of day; a line without a free price series (molasses, ethanol) or without a COT market (barley, so malt) is gated, and a regulated line's chip also carries the SRA reason; the 3-year percentile runs over 156 reports, at least 26. The stored publication time is the scheduled release (report date + 3 days, 20:30 UTC). Listed on the Outlook for its COT release flag and because the Outlook's AI blocks carry the COT positioning. The fund's COT entry reads the same reports as macro context.",
    pages: ['/procurement/outlook', '/procurement/strategy'],
    related: ['action-rule', 'cot'],
  },

  // ── Commodity Procurement: the market and the rules of the Philippines ──
  {
    id: 'mav-quota',
    term: 'Corn and sugar quotas (MAV)',
    aliases: ['mav', 'minimum access volume', 'tariff-rate quota', 'tariff rate quota', 'trq', 'in-quota', 'out-quota', 'out-of-quota', 'quota', 'quota bucket', 'eo 62', 'eo 129', 'import tariff', 'corn tariff', 'sugar tariff', 'tariff rate', 'tariff rates', 'tariff applies'],
    short: 'Corn and sugar pay a lower duty inside the minimum access volume (MAV) than outside it; the landed cost prices in-quota unless asked otherwise.',
    body: p(
      'For corn and sugar the Philippine tariff depends on the quota bucket: imports inside the **minimum access volume** pay the in-quota rate, the rest the out-quota rate. Under the EO 62 schedule (to 31 December 2028) corn pays 5 % in-quota and 15 % out-quota, reverting to 35 % and 50 % from 1 January 2029; sugar pays 50 % and 65 %, or 5 % from an ASEAN origin under ATIGA.',
      "A corn or sugar import contract must state its bucket. A landed-cost quote is priced **in-quota** unless it asks for out-quota: the group's MAV allocation is not known to the app and no volume is tracked against it. The Overview's regime panel flags EO 129, which raised the corn MAV to 500,000 t for 2026 only.",
    ),
    more: 'The quota lines are corn and sugar: an imported corn or sugar contract is refused without its bucket, and the landed cost reads a missing bucket as in-quota. The tariff table holds the corn MFN rates in and out of quota under EO 62 and from 2029, the sugar MFN rates in and out of quota, and sugar under ATIGA; the EO 129 policy event raised the corn MAV for 2026 (baseline 216,940 t). The duty is the lowest rate of a regime the origin qualifies for, a tie going to MFN.',
    pages: ['/procurement', '/procurement/strategy'],
    related: ['landed-cost'],
  },
  {
    id: 'sra-millsite',
    term: 'SRA millsite price',
    aliases: ['sra', 'sra millsite', 'millsite', 'millsite price', 'millsite composite', 'sugar regulatory administration', 'lkg', 'regulated', 'sra-regulated', 'regulated line', 'domestic sugar', 'world reference'],
    short: 'Domestic sugar is regulated by the Sugar Regulatory Administration: its price reference is the SRA weekly millsite composite; ICE No. 11 is a world reference only.',
    body: p(
      'Sugar and molasses are bought on the domestic market the **Sugar Regulatory Administration** regulates. The price reference is the SRA weekly **millsite composite**, published per LKg (a 50-kg bag) and stored in PHP per tonne (× 20). ICE No. 11 is a world reference only, never the price paid.',
      `So the regulated lines never act on a world price: on the Strategy page all five signals are gated with that reason and no value alert is raised; their ladder is physical only, ${SRA_BAND.minPct}–${SRA_BAND.maxPct} % with a ${SRA_BAND.targetPct} % target. Refined sugar's landed cost is the composite + a modeled refining premium + ${pct(VAT_RATE)} VAT. When the bulletin cannot be read the series stays empty and the pages say so — never a substitute price.`,
    ),
    more: `The composite is read from the SRA's weekly bulletin and is usable ${SRA_LAG_DAYS} days after its date; the refining premium is 10,000 PHP/t (modeled); molasses has no domestic price series (its landed cost lacks the millsite price and is never priced off the sugar composite); sugar and molasses are priced as regulated lines; a regulated recommendation is never sent to the approval chain through a world-price contract.`,
    pages: ['/procurement', '/procurement/requirements', '/procurement/outlook', '/procurement/strategy'],
    related: ['landed-cost', 'action-rule'],
  },
  {
    id: 'national-share',
    term: 'National share check',
    title: 'National share sanity check',
    aliases: ['national share', 'national balance', 'share of national', 'national share sanity', 'check scale', 'scale check', 'smc central', 'psd balance'],
    short: "The modeled 12-month requirement as a share of the country's balance (USDA PSD; World Bank WITS for malt): a scale check, flagged outside 10–25 %.",
    body: p(
      "Because the volumes are modeled, the Requirements page checks their scale against the country: the line's 12-month central (the resolved P50 from the as-of month) ÷ the national balance — corn total domestic use, wheat imports, soybean meal imports, malt imports or centrifugal sugar production, from USDA PSD (the World Bank's WITS for malt).",
      "A share outside **10–25 %** — the range a buyer of this size plausibly holds — gets a *Check scale* chip. It is a sanity check, not a forecast: if the share looks wrong, enter the client's real tonnage over the modeled cells. A window the stored months cover only partly is annualised (× 12 ÷ the months covered) and says so.",
    ),
    more: 'The national totals are approximate (refreshed after each WASDE or PSD release; none for molasses or ethanol). The plausible band runs from 10 % to 25 % of the national balance; a share outside it shows the Check scale chip.',
    pages: ['/procurement/requirements'],
    related: ['modeled-figure'],
  },
  {
    id: 'hedge-ceiling',
    term: 'Hedge ceiling',
    aliases: ['hedge ceiling', 'hedge ceilings', 'ceiling', 'derivative share', 'hedge limit', 'hedged share', 'share hedged', 'how much is hedged'],
    short: `The most of a month's requirement the derivative book may cover: ${CEILING.milling_wheat?.pct} % for wheat and soybean meal (disclosed), ${CEILING.corn?.pct} % proposed for corn.`,
    body: p(
      `The ceiling caps derivative cover per line and month as a share of P50: **${CEILING.milling_wheat?.pct} %** for milling wheat, feed wheat and soybean meal — the SMC prospectus discloses that SMFB "generally hedges up to 20%" of its wheat and soybean meal requirements — and **${CEILING.corn?.pct} %** for corn, a proposal to calibrate with group treasury.`,
      `The ladder measures the **derivative** share only (lots × tonnes per lot × delta), though the disclosed figure also counts physical forward purchases. A month above it is a breach: an alert, and an approval that would create or worsen one goes to the ${BREACH_TIER}. A proposed call that would cross it keeps its size; its card names the ${BREACH_TIER} as approver.`,
    ),
    more: "Each line's ceiling in the default policy records whether it was disclosed or proposed and whether the figure counts physical forwards. The ladder flags a breach when the derivative % of P50 is above the ceiling; the strategy engine judges a proposed call on the month's delta-adjusted derivative tonnes + the call's whole lots × lot tonnes × delta, strictly above it; a breach raises a hedge-ceiling alert.",
    pages: ['/procurement', '/procurement/strategy', '/procurement/book'],
    related: ['coverage-ladder', 'persona-doa'],
  },

  // ── Commodity Procurement: governance and the figures' status ───────────
  {
    id: 'persona-doa',
    term: 'Personas and approval limits',
    title: 'Personas and the delegation of authority',
    aliases: ['persona', 'personas', 'demo persona', 'delegation of authority', 'doa', 'approve', 'approval', 'approval limit', 'approval limits', 'authority', 'approver', 'required tier', 'risk committee', 'head of procurement', 'treasury', 'cfo', 'desk', 'policy breach', 'escalate', 'escalation', 'who can execute', 'who executes', 'who can approve', 'who approves'],
    short: 'Five demo roles and two approval ladders: who may submit, approve and execute a purchase or a hedge, up to which peso limit.',
    body: p(
      `The **persona** in the top bar is a demo role sent with every request; nobody is authenticated. Five roles: ${PERSONAS.map((x) => PERSONA_LABEL[x]).join(', ')}. The desk drafts and submits every request and executes physical purchases. Derivative and FX legs are approved on the derivative ladder and executed by Treasury, the CFO or the Risk Committee, never by the persona that approved them (four-eyes); the Head of Procurement advises on them without authority.`,
      'Two **delegation-of-authority** ladders route each approval to the lowest tier whose limit covers its notional (illustrative defaults, to calibrate with the client):',
      list(`**Physical** (contracts, budgets, supplier awards, policy exceptions): ${doaChain('physical')}.`, `**Derivative and FX**: ${doaChain('derivative')}.`),
      `A **policy breach** — beyond the P10 cap, the band maximum or the hedge ceiling, an FX leg of US$${+(DEFAULT_POLICY.fx.docThresholdUsd / 1e6).toFixed(2)} M or more without its documents, a policy exception — goes to the ${BREACH_TIER} whatever its size. An approval is judged against the policy version it was submitted under.`,
    ),
    more: "A request is checked in this order: is the action allowed from the request's state, is the persona allowed to take it, maker-checker, then the limit. The server reads the persona each request carries (none = the desk; an unknown one is refused), prices the request's notional, checks it for a policy breach and escalates the required tier when one is found. Within limit = the limit covers the notional and the persona ranks at or above the required tier. Only the CFO or the Head of Procurement may enter a client figure.",
    pages: ['/procurement', '/procurement/requirements', '/procurement/outlook', '/procurement/strategy', '/procurement/book'],
    related: ['maker-checker', 'audit-chain', 'p10-cap'],
  },
  {
    id: 'maker-checker',
    term: 'Maker-checker',
    aliases: ['maker-checker', 'maker checker', 'four eyes', 'four-eyes', 'maker', 'checker', 'approver must differ', 'segregation of duties'],
    short: 'The persona that made a request can never approve or reject it: a second persona must decide.',
    body: p(
      '**Maker-checker** (four eyes): approving or rejecting needs a persona other than the maker — the persona stored when the request was submitted. The server refuses it with "Approver must differ from the maker".',
      'In the app only the desk submits, so the desk is the maker of every live request and is refused earlier (it holds no approval rights). The rule is enforced on the stored maker regardless, so an imported or seeded approval cannot be decided by its own maker. In the demo it compares persona labels, not people: a pilot binds it to user identities.',
    ),
    more: "Approving and rejecting both require a persona other than the maker; the check comes after the persona check and before the limit. Each approval stores its maker's persona, and the Book's Approvals table shows it in the Maker column.",
    pages: ['/procurement/book'],
    related: ['persona-doa', 'audit-chain'],
  },
  {
    id: 'audit-chain',
    term: 'Audit chain',
    title: 'The hash-chained audit trail',
    aliases: ['audit chain', 'audit trail', 'audit log', 'hash chain', 'hash-chained', 'chain verified', 'verify chain', 'append-only', 'tamper-evident', 'row hash'],
    short: 'Every governed write appends a row whose hash includes the previous row\'s, so any later edit breaks the chain; "Chain verified" means every hash recomputes.',
    body: p(
      'Every governed write — a submission, an approval, an override, a policy change — appends rows to the audit log: who acted (the persona), what changed (before and after), why and when. Each row\'s hash is SHA-256 of the previous row\'s hash and the row\'s own content, so editing any past row breaks every link after it.',
      '**Chain verified** on the Book means the server recomputed every hash from the first row and every link matched. The database refuses any update or delete of an audit row. Tampering is **detectable**, not impossible: whoever holds the file could rewrite the whole chain, so a pilot exports it to write-once storage.',
    ),
    more: "A row's hash = SHA-256 of the previous row's hash (empty for the first row), '|' and the canonical JSON of the row: entity, entity id, action, persona, note, reason, before, after, context and time (keys sorted, an absent value as null, no whitespace). The verification reports whether the chain holds, how many rows it checked, the first broken row and the head hash. The database aborts any update or delete of an audit row. Audit rows survive clearing the demo book.",
    pages: ['/procurement/requirements', '/procurement/strategy', '/procurement/book'],
    related: ['persona-doa', 'maker-checker'],
  },
  {
    id: 'modeled-figure',
    term: 'Modeled, Client figure, Actual',
    title: 'What the Modeled chip means',
    aliases: ['modeled', 'modelled', 'modeled figure', 'modeled chip', 'client figure', 'actual', 'actuals', 'derivation', 'derivation drawer', 'override', 'client override', 'confidence tier', 'tier a', 'tier b', 'tier c', 'ask smc', 'scale prior', 'estimated'],
    short: "Modeled = estimated from public sources, with a derivation you can open; Client figure = the client's own number entered over it; Actual = an observed figure.",
    body: p(
      "The group's own volumes are not public, so most requirement figures are estimates. Every figure says which kind it is:",
      list(
        `**${FIGURE_STATE_LABEL.modeled}**: built from public anchors; open it for the derivation — formula, inputs, dated sources and a confidence tier (A ${TIER_LABEL.A.toLowerCase()}, B ${TIER_LABEL.B.toLowerCase()}, C ${TIER_LABEL.C.toLowerCase()}; the weakest input sets it).`,
        `**${FIGURE_STATE_LABEL.client}**: the client's number — a plan volume, or an override by the CFO or the Head of Procurement (audited and reversible).`,
        `**${FIGURE_STATE_LABEL.actual}**: an observed figure that replaced both.`,
      ),
      'A month resolves actual over plan over modeled; a sum carries the **weakest** source in it. Freight, the FOB basis, port charges, the budget FX rate and cost at risk are Modeled too.',
    ),
    more: 'Only the CFO or the Head of Procurement may enter a client figure. An estimated figure is flagged as modeled in its provenance, which the pages show as the Modeled chip. The scale prior travels in the derivation and never widens a band.',
    pages: ['/procurement', '/procurement/requirements', '/procurement/outlook', '/procurement/strategy', '/procurement/book'],
    related: ['national-share', 'landed-cost', 'demo-book'],
  },
  {
    id: 'demo-book',
    term: 'Demo book',
    aliases: ['demo book', 'demo', 'demo data', 'fictional', 'demo seed', 'tag demo', 'clear demo'],
    short: "A fictional book seeded for the demonstration — contracts, hedges, stock and approvals tagged DEMO — never a statement about the client's positions.",
    body: p(
      'The **Demo book** chip marks a database seeded with a fictional book: requirements, contracts, hedges, stock counts, suppliers and approvals, every row tagged DEMO. Prices still come from stored history or dated snapshots, never invented.',
      'Marks, alerts and recommendations written about a book that holds only DEMO rows are tagged DEMO too, and clearing the demo removes them by tag while the audit trail keeps its rows. A live row is never overwritten by a demo one: the seed refuses and names the clash.',
    ),
    more: "The book's tag is DEMO when it holds DEMO rows and no live ones. An operator seeds the demo book only into a separate demonstration database, never the live one, and can clear it again. The Overview and the Book show the chip while the demo book is seeded.",
    pages: ['/procurement', '/procurement/book'],
    related: ['modeled-figure', 'audit-chain'],
  },
]

const BY_ID = new Map(GLOSSARY.map((e) => [e.id, e]))

export function glossaryEntry(id: string): GlossaryEntry {
  const e = BY_ID.get(id)
  if (!e) throw new Error(`Unknown glossary entry: ${id}`)
  return e
}

/** Replace {name} placeholders. Unknown placeholders stay as written. PURE. */
export function fillGlossary(text: string, vars: Record<string, string> = {}): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? vars[k] : m))
}

/** Generic wording for templated entries when no page-specific values exist. */
export const GENERIC_VARS: Record<string, string> = { n: 'numerator', d: 'denominator', numRoot: 'numerator', denRoot: 'denominator' }

/** The procurement base paths a procurement entry's `pages` may name (the in-layout pages and the committee report). */
export const PROCUREMENT_PAGES = ['/procurement', '/procurement/requirements', '/procurement/outlook', '/procurement/strategy', '/procurement/book', '/procurement/report'] as const
export type ProcurementPage = (typeof PROCUREMENT_PAGES)[number]

/** An entry of the Commodity Procurement module: one of its pages is under /procurement. PURE. */
export function isProcurementEntry(e: Pick<GlossaryEntry, 'pages'>): boolean {
  return e.pages.some((p) => p === '/procurement' || p.startsWith('/procurement/'))
}

/**
 * The procurement page a pathname shows, as its base path ('/procurement/strategy/landed-cost' →
 * '/procurement/strategy'); null outside the section or on a page PROCUREMENT_PAGES does not name.
 * A query, a hash and a trailing slash are ignored. PURE.
 */
export function procurementPageOf(pathname: string): ProcurementPage | null {
  const path = String(pathname ?? '').split(/[?#]/)[0].replace(/\/+$/, '')
  const m = /^\/procurement(\/[^/]+)?(?:\/|$)/.exec(path)
  if (!m) return null
  const base = `/procurement${m[1] ?? ''}`
  return (PROCUREMENT_PAGES as readonly string[]).includes(base) ? (base as ProcurementPage) : null
}

/** The entries whose `pages` name `page` exactly, in GLOSSARY order (the in-app "Terms on this page"). PURE. */
export function glossaryForPage(page: string): GlossaryEntry[] {
  return GLOSSARY.filter((e) => e.pages.includes(page))
}

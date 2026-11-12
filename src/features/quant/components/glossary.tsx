import { GlossaryExplainer } from '../../../ui/Glossary'

// "How to read this" blocks for the Quant Lab's jargon. The text lives in
// shared/glossary.ts (one source with the AI assistant): plain language first,
// then the exact rule the engine applies. renderGlossary and GlossaryExplainer
// live in src/ui/Glossary.tsx (the procurement pages render the same bodies) and
// are re-exported here so every Quant Lab import keeps its path.

// eslint-disable-next-line react-refresh/only-export-components
export { GlossaryExplainer, renderGlossary } from '../../../ui/Glossary'

export const ZScoreExplainer = () => <GlossaryExplainer id="zscore" />
export const OuExplainer = () => <GlossaryExplainer id="ou" />
export const ContangoExplainer = () => <GlossaryExplainer id="carry" />
export const ButterflyExplainer = () => <GlossaryExplainer id="butterfly" />
export const StructuralExplainer = () => <GlossaryExplainer id="structural" />
export const SeasonalExplainer = () => <GlossaryExplainer id="seasonality" />
export const BacktestExplainer = () => <GlossaryExplainer id="backtest" />
export const VerdictExplainer = () => <GlossaryExplainer id="verdict" />
export const KellyExplainer = () => <GlossaryExplainer id="kelly" />

/** Explains a relative-value ratio `num ÷ den` (labels and front roots from the universe). */
export function RatioExplainer({ num, den, numRoot, denRoot }: { num: string; den: string; numRoot: string; denRoot: string }) {
  return <GlossaryExplainer id="ratio" vars={{ n: num.toLowerCase(), d: den.toLowerCase(), numRoot, denRoot }} />
}

import { ANALYST_LIMITS, type AiAnalysis, type AnalystConfidence, type AnalystReading } from '../../../shared/analyst.js'
import { canonical, numberKeys } from './numbers.js'

// Coerce whatever JSON the model returned into the fixed reading shape (like
// sourcing.normalizeReport does for reports) and validate every figure against
// the corpus the model was given.

export type AnalysisBody = Pick<AiAnalysis, 'headline' | 'reading' | 'caveats' | 'watch' | 'confidence'>

export interface NormalizedAnalysis {
  body: AnalysisBody
  /** Readings resting on at least one figure that is not on the page. */
  unsupportedCount: number
}

const clipWords = (s: string, n: number): string => {
  const words = s.trim().split(/\s+/).filter(Boolean)
  return words.length <= n ? s.trim() : `${words.slice(0, n).join(' ')}…`
}
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '')
const strList = (v: unknown, max: number): string[] => (Array.isArray(v) ? v.map(str).filter(Boolean).slice(0, max) : [])

/** Null when the reply holds neither a headline nor a reading. PURE. */
export function normalizeAnalysis(raw: Record<string, unknown> | null | undefined, corpus: Set<string>): NormalizedAnalysis | null {
  if (!raw || typeof raw !== 'object') return null
  const headline = clipWords(str(raw.headline), ANALYST_LIMITS.headlineWords)
  const readingRaw = Array.isArray(raw.reading) ? raw.reading : Array.isArray(raw.readings) ? raw.readings : []
  const reading: AnalystReading[] = readingRaw
    .slice(0, ANALYST_LIMITS.maxReadings)
    .map((r): AnalystReading => {
      const o = (typeof r === 'object' && r !== null ? r : { text: r }) as Record<string, unknown>
      const text = clipWords(str(o.text ?? o.reading ?? o.sentence), ANALYST_LIMITS.readingWords)
      const listed = strList(o.numbers ?? o.figures, ANALYST_LIMITS.maxNumbersPerReading).map((n) => {
        const k = canonical(n)
        return { text: n, onPage: k != null && corpus.has(k) }
      })
      const inText = [...numberKeys(text)]
      const supported = listed.every((n) => n.onPage) && inText.every((k) => corpus.has(k))
      return { text, numbers: listed, supported }
    })
    .filter((r) => r.text.length > 0)
  if (!headline && !reading.length) return null
  const c = str(raw.confidence).toLowerCase()
  const confidence: AnalystConfidence = c === 'high' || c === 'medium' || c === 'low' ? c : 'low'
  return {
    body: {
      headline,
      reading,
      caveats: strList(raw.caveats, ANALYST_LIMITS.maxCaveats),
      watch: strList(raw.watch ?? raw.watch_list ?? raw.watchList, ANALYST_LIMITS.maxWatch),
      confidence,
    },
    unsupportedCount: reading.filter((r) => !r.supported).length,
  }
}

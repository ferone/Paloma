// Number/date formatting. Every formatter returns an em dash for missing or
// non-finite input so tables never show "NaN" or "undefined".
const DASH = '—'
const MINUS = '−' // typographic minus aligns with tabular figures

const ok = (n: number | null | undefined): n is number => n != null && Number.isFinite(n)

export function fmtNum(n: number | null | undefined, digits = 2): string {
  if (!ok(n)) return DASH
  const s = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  return n < 0 ? `${MINUS}${s}` : s
}

export function fmtSigned(n: number | null | undefined, digits = 2): string {
  if (!ok(n)) return DASH
  const s = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  return `${n > 0 ? '+' : n < 0 ? MINUS : ''}${s}`
}

export function fmtUsd(n: number | null | undefined, digits = 2): string {
  if (!ok(n)) return DASH
  const s = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  return `${n < 0 ? MINUS : ''}$${s}`
}

export function fmtUsdSigned(n: number | null | undefined, digits = 2): string {
  if (!ok(n)) return DASH
  return `${n > 0 ? '+' : n < 0 ? MINUS : ''}${fmtUsd(Math.abs(n), digits)}`
}

/**
 * A price in an asset's own quote unit: dollars for "$/oz"-style units, a cents
 * suffix for "¢/bu" / "¢/lb" (CBOT grains and ICE sugar are quoted in cents).
 * fmtQuote(455.75, '¢/bu') → "455.75¢"; fmtQuote(302.4, '$/st', 1) → "$302.4".
 */
export function fmtQuote(n: number | null | undefined, unitLabel: string, digits = 2): string {
  if (!ok(n)) return DASH
  return unitLabel.startsWith('¢') ? `${fmtNum(n, digits)}¢` : fmtUsd(n, digits)
}

export function fmtQuoteSigned(n: number | null | undefined, unitLabel: string, digits = 2): string {
  if (!ok(n)) return DASH
  return unitLabel.startsWith('¢') ? `${fmtSigned(n, digits)}¢` : fmtUsdSigned(n, digits)
}

/** Compact currency: $1.2K, $48.6M, $1.1B. */
export function fmtUsdCompact(n: number | null | undefined): string {
  if (!ok(n)) return DASH
  const s = Math.abs(n).toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 })
  return `${n < 0 ? MINUS : ''}$${s}`
}

export function fmtCompact(n: number | null | undefined): string {
  if (!ok(n)) return DASH
  return n.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 }).replace('-', MINUS)
}

/** Fraction → percent: 0.0123 → "1.23%". */
export function fmtPct(fraction: number | null | undefined, digits = 2): string {
  if (!ok(fraction)) return DASH
  return `${fmtNum(fraction * 100, digits)}%`
}

/** Fraction → signed percent: 0.0123 → "+1.23%". */
export function fmtPctSigned(fraction: number | null | undefined, digits = 2): string {
  if (!ok(fraction)) return DASH
  return `${fmtSigned(fraction * 100, digits)}%`
}

/**
 * Cross-asset price ratio. Ratios span orders of magnitude (gold/silver ≈ 69,
 * bitcoin/gold ≈ 20, copper/gold ≈ 0.0016), so precision follows magnitude:
 * `largeDecimals` decimals at ≥ 10, two between 1 and 10, three significant
 * digits below 1 — never a misleading "0.0".
 */
export function fmtRatio(n: number | null | undefined, largeDecimals = 1): string {
  if (!ok(n)) return DASH
  const a = Math.abs(n)
  if (a >= 10) return fmtNum(n, largeDecimals)
  if (a >= 1) return fmtNum(n, 2)
  if (a === 0) return '0'
  const decimals = Math.min(10, 2 - Math.floor(Math.log10(a)))
  return fmtNum(n, decimals)
}

export function fmtOz(n: number | null | undefined, digits = 3): string {
  if (!ok(n)) return DASH
  return `${fmtNum(n, digits)} oz`
}

// Procurement units: pesos, tonnes and percentage points. Same rules as the dollar
// formatters (em dash for missing, typographic minus, explicit plus on the signed ones).

/** Pesos: ₱21,944 (whole pesos by default). */
export function fmtPhp(n: number | null | undefined, digits = 0): string {
  if (!ok(n)) return DASH
  const s = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  return `${n < 0 ? MINUS : ''}₱${s}`
}

/** Signed pesos: +₱1,234 / −₱1,234. */
export function fmtPhpSigned(n: number | null | undefined, digits = 0): string {
  if (!ok(n)) return DASH
  return `${n > 0 ? '+' : n < 0 ? MINUS : ''}${fmtPhp(Math.abs(n), digits)}`
}

/** Compact pesos: ₱903.8M, ₱1.6B, −₱1.3K. */
export function fmtPhpCompact(n: number | null | undefined): string {
  if (!ok(n)) return DASH
  const s = Math.abs(n).toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 })
  return `${n < 0 ? MINUS : ''}₱${s}`
}

/** Signed compact pesos (a saving, a variance): +₱9.6M / −₱31.2M / ₱0. */
export function fmtPhpCompactSigned(n: number | null | undefined): string {
  if (!ok(n)) return DASH
  return `${n > 0 ? '+' : n < 0 ? MINUS : ''}${fmtPhpCompact(Math.abs(n))}`
}

/** Metric tonnes: 60,000 t. */
export function fmtTonnes(n: number | null | undefined, digits = 0): string {
  if (!ok(n)) return DASH
  return `${fmtNum(n, digits)} t`
}

/** Thousand tonnes: 60.0 kt (one decimal by default, so 950 t reads 1.0 kt rather than vanishing). */
export function fmtKt(n: number | null | undefined, digits = 1): string {
  if (!ok(n)) return DASH
  return `${fmtNum(n / 1000, digits)} kt`
}

/** A unit cost per tonne in the given currency: ₱21,944 /t (whole pesos) or $347.5 /t (one decimal). */
export function fmtPerTonne(n: number | null | undefined, currency: 'PHP' | 'USD', digits?: number): string {
  if (!ok(n)) return DASH
  return currency === 'PHP' ? `${fmtPhp(n, digits ?? 0)} /t` : `${fmtUsd(n, digits ?? 1)} /t`
}

/** Percentage points (coverage deltas, forecast value added): +2.3 pp. */
export function fmtPctPoints(n: number | null | undefined, digits = 1): string {
  if (!ok(n)) return DASH
  return `${fmtSigned(n, digits)} pp`
}

// Fixed month names: ICU locale data varies (e.g. 'Sept' vs 'Sep').
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dateTimeFmt = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

/** "2026-09-30" or ISO → "30 Sep 2026". */
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return DASH
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso)
  if (Number.isNaN(d.getTime())) return DASH
  return `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}

export function fmtDateTime(iso: string | number | null | undefined): string {
  if (iso == null) return DASH
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? DASH : dateTimeFmt.format(d)
}

/** "3 min ago", "2 d ago" — for freshness indicators. */
export function fmtAge(iso: string | number | null | undefined, now = Date.now()): string {
  if (iso == null) return DASH
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return DASH
  const s = Math.max(0, (now - t) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86400)} d ago`
}

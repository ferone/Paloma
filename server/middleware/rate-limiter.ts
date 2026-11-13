import rateLimit from 'express-rate-limit'

/** Requests per minute per client address on /api when API_RATE_LIMIT is unset or not a whole number. */
export const DEFAULT_RATE_LIMIT = 600

/**
 * The limit API_RATE_LIMIT asks for: a whole number of requests per minute per client address, 0 to switch the limiter
 * off; anything else (unset, blank, negative, a fraction, a word) keeps DEFAULT_RATE_LIMIT. PURE.
 */
export function rateLimitPerMinute(raw: string | undefined): number {
  const n = raw == null || raw.trim() === '' ? Number.NaN : Number(raw)
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_RATE_LIMIT
}

// Read once, at boot. Only the throwaway e2e and visual servers switch it off (e2e/start-api.mjs,
// e2e/start-visual-api.mjs): their one browser opens a page every second or two and each page asks
// for a few dozen things, so a full suite outran 600 a minute and read the 429s as failures.
const perMinute = rateLimitPerMinute(process.env.API_RATE_LIMIT)

export const rateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: perMinute || DEFAULT_RATE_LIMIT,
  // Off is a skip of every request, never a limit of 0 (which would refuse them all).
  skip: () => perMinute === 0,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
})

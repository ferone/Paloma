import { describe, expect, it } from 'vitest'
import { ASSISTANT_TIME_ZONE, buildAssistantMessages, buildSystemPrompt, manilaDate, todaySentence } from './prompt.js'
import { retrieve } from './retrieve.js'

// The chat's system prompt (Stage 12): the date line states the Manila date and says so when the
// caller passes the request's instant (A16); the glossary it carries is the chat's budget (A15).

const base = { glossary: 'G', blocks: [], page: 'P', today: '2026-11-13', web: false }
const dateLine = (sys: string) => sys.split('\n\n').find((p) => p.startsWith('Today is ')) ?? ''

describe('the Manila date (A16)', () => {
  it('reads the calendar date in Manila: UTC+8 all year, the next day from 16:00 UTC', () => {
    expect(ASSISTANT_TIME_ZONE).toBe('Asia/Manila')
    expect(manilaDate(new Date('2026-11-13T15:59:59Z'))).toBe('2026-11-13')
    expect(manilaDate(new Date('2026-11-13T16:00:00Z'))).toBe('2026-11-14')
    expect(manilaDate(new Date('2026-12-31T16:30:00Z'))).toBe('2027-01-01')
    expect(manilaDate(new Date('2026-03-01T00:00:00+08:00'))).toBe('2026-03-01')
    // no daylight saving: the same offset in July
    expect(manilaDate(new Date('2026-07-15T16:00:00Z'))).toBe('2026-07-16')
  })

  it('states the Manila date and says so, and that the pages’ "as of" dates are UTC dates, when the request’s instant is given; else the date as given', () => {
    // G4: before 08:00 in Manila the UTC date the pages' as-of uses is still the day before, and the prompt says both
    expect(todaySentence({ today: '2026-11-13', now: new Date('2026-11-13T17:05:00Z') })).toBe(
      'Today is 2026-11-14, the date in Manila (Asia/Manila). The pages\' "as of" dates are UTC dates; the UTC date now is 2026-11-13.',
    )
    expect(todaySentence({ today: '2026-11-14', now: new Date('2026-11-14T02:00:00Z') })).toBe(
      'Today is 2026-11-14, the date in Manila (Asia/Manila). The pages\' "as of" dates are UTC dates; the UTC date now is 2026-11-14.',
    )
    expect(todaySentence({ today: '2026-11-13' })).toBe('Today is 2026-11-13.')
    const withNow = buildSystemPrompt({ ...base, now: new Date('2026-11-13T17:05:00Z') })
    expect(dateLine(withNow)).toBe('Today is 2026-11-14, the date in Manila (Asia/Manila). The pages\' "as of" dates are UTC dates; the UTC date now is 2026-11-13. Web search is off: rely on the data below.')
    expect(dateLine(buildSystemPrompt(base))).toBe('Today is 2026-11-13. Web search is off: rely on the data below.')
    expect(dateLine(buildSystemPrompt({ ...base, web: true, now: new Date('2026-11-14T02:00:00Z') }))).toMatch(/^Today is 2026-11-14, the date in Manila \(Asia\/Manila\)\. The pages' "as of" dates are UTC dates; the UTC date now is 2026-11-14\. Web search is enabled/)
    // the date sits between the rules and the glossary, as before
    const parts = withNow.split('\n\n')
    expect(parts.findIndex((p) => p.startsWith('Today is '))).toBeLessThan(parts.findIndex((p) => p.startsWith('## PLATFORM GLOSSARY')))
  })

  it('passes the instant through the messages the router sends', () => {
    const msgs = buildAssistantMessages({ ...base, turns: [{ role: 'user', content: 'what is the fan?' }], now: new Date('2026-11-13T23:00:00Z') })
    expect(dateLine(msgs[0].content)).toContain('Today is 2026-11-14, the date in Manila')
    expect(msgs.at(-1)).toEqual({ role: 'user', content: 'what is the fan?' })
  })
})

describe('the chat prompt’s glossary (A15)', () => {
  it('carries the chat budget’s glossary, about 5 KB, with the page’s three full texts', () => {
    const glossary = retrieve('Where does the soybean meal price fan go over the next 3 to 6 months?', '/procurement/outlook')
    const sys = buildSystemPrompt({ ...base, glossary: glossary.text, now: new Date('2026-11-13T17:05:00Z') })
    const section = sys.slice(sys.indexOf('## PLATFORM GLOSSARY'), sys.indexOf('## SERVER DATA'))
    expect(Buffer.byteLength(section, 'utf8')).toBeLessThanOrEqual(5400)
    for (const term of ['### Promotion gate', '### Futures benchmark', '### Other terms']) expect(section).toContain(term)
  })
})

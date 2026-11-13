import { describe, expect, it } from 'vitest'
import { reachableCoverage } from './strategy.js'

describe('reachableCoverage', () => {
  it('leaves an uncapped month as stored', () => {
    const c = { current: 44.96, target: 70, min: 50, max: 90, p10Cap: 90 }
    expect(reachableCoverage(c)).toEqual(c)
  })

  it('caps the band target at the effective max when the P10 cap holds it (target 100 % over a 94 % cap reads 94 %)', () => {
    expect(reachableCoverage({ current: 0, target: 100, min: 90, max: 94, p10Cap: 94 })).toEqual({ current: 0, target: 94, min: 90, max: 94, p10Cap: 94 })
  })

  it('lowers the floor to the cap too when the cap sits below the band minimum', () => {
    expect(reachableCoverage({ current: 10, target: 45, min: 30, max: 25, p10Cap: 25 })).toEqual({ current: 10, target: 25, min: 25, max: 25, p10Cap: 25 })
  })
})

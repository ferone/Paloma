import { describe, expect, it } from 'vitest'
import { sectionLabel } from '../features/assistant/starters'
import { NAV, navFor } from './nav'

const labels = (enabled: Parameters<typeof navFor>[0]) => navFor(enabled).map((g) => [g.label, g.items.map((i) => i.label)] as const)

describe('Procurement nav group', () => {
  it('sits between Fund and Research with six module-owned entries in order', () => {
    const group = NAV.find((g) => g.label === 'Procurement')!
    expect(NAV.map((g) => g.label)).toEqual(['Fund', 'Procurement', 'Research', 'System'])
    expect(group.items.map((i) => [i.to, i.label])).toEqual([
      ['/procurement', 'Overview'],
      ['/procurement/requirements', 'Requirements'],
      ['/procurement/outlook', 'Price outlook'],
      ['/procurement/strategy', 'Strategy'],
      ['/procurement/book', 'Book'],
      ['/procurement/report', 'Committee report'],
    ])
    expect(group.items.every((i) => i.module === 'procurement')).toBe(true)
    expect(group.items[0].end).toBe(true)
  })

  it('drops the group when only the fund is on, and keeps it (with both Overview entries, the documented edge) when procurement is on', () => {
    expect(labels(['fund']).map(([g]) => g)).toEqual(['Fund', 'Research', 'System'])
    expect(labels(['fund']).flatMap(([, items]) => items).filter((l) => l === 'Overview')).toHaveLength(1)

    const procOnly = labels(['procurement'])
    expect(procOnly.map(([g]) => g)).toEqual(['Fund', 'Procurement', 'Research', 'System'])
    expect(procOnly.find(([g]) => g === 'Fund')![1]).toEqual(['Overview'])
    expect(procOnly.find(([g]) => g === 'Procurement')![1]).toEqual(['Overview', 'Requirements', 'Price outlook', 'Strategy', 'Book', 'Committee report'])
    expect(procOnly.flatMap(([, items]) => items).filter((l) => l === 'Overview')).toHaveLength(2)

    const both = labels(['fund', 'procurement'])
    expect(both.find(([g]) => g === 'Procurement')![1]).toHaveLength(6)
    expect(both.flatMap(([, items]) => items).filter((l) => l === 'Overview')).toHaveLength(2)
  })

  it('names the section of a procurement route by longest prefix', () => {
    expect(sectionLabel('/procurement')).toBe('Overview')
    expect(sectionLabel('/procurement/outlook/scorecard')).toBe('Price outlook')
    expect(sectionLabel('/procurement/book/approvals')).toBe('Book')
    expect(sectionLabel('/procurement/report')).toBe('Committee report')
  })
})

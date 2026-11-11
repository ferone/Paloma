import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { csvRecords } from './csv.js'
import { csvEntry, unzipEntries, zipEntryNames } from './zip.js'

const MINI = readFileSync(fileURLToPath(new URL('./__fixtures__/psd/mini.zip', import.meta.url)))

const PSD_HEADER = 'Commodity_Code,Commodity_Description,Country_Code,Country_Name,Market_Year,Calendar_Year,Month,Attribute_ID,Attribute_Description,Unit_ID,Unit_Description,Value'

describe('psd/mini.zip (shared with the PSD adapter)', () => {
  it('lists its entries without inflating them', () => {
    expect(zipEntryNames(MINI)).toEqual(['psd_mini.csv', 'README.txt'])
  })

  it('unzipEntries inflates every entry', () => {
    const entries = unzipEntries(MINI)
    expect(Object.keys(entries).sort()).toEqual(['README.txt', 'psd_mini.csv'])
    expect(Buffer.from(entries['README.txt']).toString('utf8')).toContain('TEST FIXTURE')
  })

  it('csvEntry returns the PSD CSV with the 12-column header and 11 rows: 9 RP + 1 US + 1 VM', () => {
    const text = csvEntry(MINI, /\.csv$/i)
    expect(text.split('\r\n')[0]).toBe(PSD_HEADER)
    const rows = csvRecords(text)
    expect(rows).toHaveLength(11)
    const by = (c: string) => rows.filter((r) => r.Country_Code === c)
    expect(by('RP')).toHaveLength(9)
    expect(by('US')).toHaveLength(1)
    expect(by('VM')).toHaveLength(1)
    const rp = by('RP')
    const cell = (my: string, month: string, attr: string) => rp.find((r) => r.Market_Year === my && r.Month === month && r.Attribute_Description === attr)?.Value
    expect(cell('2025', '10', 'Imports')).toBe('2765')
    expect(cell('2026', '10', 'Imports')).toBe('3000')
    expect(cell('2026', '9', 'Imports')).toBe('2900')
    expect(cell('2025', '10', 'Production')).toBe('8198')
    expect(cell('2026', '10', 'Feed Dom. Consumption')).toBe('6600')
    expect(new Set(rp.map((r) => `${r.Calendar_Year}-${r.Month}`))).toEqual(new Set(['2026-10', '2026-9']))
    expect(rows.every((r) => r.Commodity_Code === '0440000' && r.Unit_Description === '(1000 MT)')).toBe(true)
  })
})

describe('csvEntry edge cases', () => {
  it('strips a BOM from the entry text and picks the first matching entry only', () => {
    const zip = zipSync({ 'notes.txt': strToU8('ignore'), 'data/psd_x.csv': strToU8('﻿a,b\r\n1,2\r\n'), 'other.csv': strToU8('c\n') })
    expect(csvEntry(zip, /\.csv$/i)).toBe('a,b\r\n1,2\r\n')
    expect(csvEntry(zip, /other/)).toBe('c\n')
  })

  it('never picks a directory entry: a regex that matches the folder still returns the file behind it', () => {
    const zip = zipSync({ 'psd/': new Uint8Array(0), 'psd/data.csv': strToU8('a\n1\n') })
    expect(zipEntryNames(zip)).toEqual(['psd/', 'psd/data.csv'])
    expect(csvEntry(zip, /psd/)).toBe('a\n1\n')
    expect(() => csvEntry(zipSync({ 'psd/': new Uint8Array(0) }), /psd/)).toThrow(/no entry matches \/psd\/ \(entries: psd\/\)/)
  })

  it('throws, naming the entries, when nothing matches', () => {
    expect(() => csvEntry(MINI, /\.xml$/)).toThrow(/no entry matches \/\\\.xml\$\/ \(entries: psd_mini\.csv, README\.txt\)/)
  })

  it('refuses a non-archive loudly', () => {
    expect(() => csvEntry(Buffer.from('<html>not a zip</html>'), /\.csv$/)).toThrow(/not a zip archive/)
    expect(() => unzipEntries(Buffer.alloc(0))).toThrow(/not a zip archive/)
    expect(() => zipEntryNames(Buffer.from('PK\x03\x04garbage-that-is-long-enough-to-pass-the-size-check'))).toThrow(/zip:/)
  })
})

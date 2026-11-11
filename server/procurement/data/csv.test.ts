import { describe, expect, it } from 'vitest'
import { csvRecords, field, iterCsvRecords, iterCsvRows, parseCsv, parseNumber, toIsoDate } from './csv.js'

describe('parseCsv', () => {
  it('handles quoted commas, escaped quotes, embedded newlines, CRLF, a BOM and drops empty rows', () => {
    const text = '﻿WasdeNumber,ReportTitle,Value\r\n676,"Corn, grain",1849\r\n676,"He said ""hi""",2\r\n,,\r\n677,"multi\nline",3\n'
    expect(parseCsv(text)).toEqual([
      ['WasdeNumber', 'ReportTitle', 'Value'],
      ['676', 'Corn, grain', '1849'],
      ['676', 'He said "hi"', '2'],
      ['677', 'multi\nline', '3'],
    ])
  })

  it('keeps a last row without a trailing newline and returns [] for empty input', () => {
    expect(parseCsv('a,b\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
    expect(parseCsv('')).toEqual([])
    expect(parseCsv('\n\n')).toEqual([])
  })

  it('iterCsvRows is lazy', () => {
    const it_ = iterCsvRows('h\n1\n2\n3\n')
    expect(it_.next().value).toEqual(['h'])
    expect(it_.next().value).toEqual(['1'])
  })
})

describe('csvRecords / field', () => {
  const text = ' Commodity_Code , Country_Code,Value\n0440000, RP ,2765\n0440000,US, 635 \n'

  it('keys records by the trimmed header and trims values', () => {
    expect(csvRecords(text)).toEqual([
      { Commodity_Code: '0440000', Country_Code: 'RP', Value: '2765' },
      { Commodity_Code: '0440000', Country_Code: 'US', Value: '635' },
    ])
    const first = iterCsvRecords(text).next().value
    expect(first).toEqual({ Commodity_Code: '0440000', Country_Code: 'RP', Value: '2765' })
  })

  it('a short row leaves the missing columns empty', () => {
    expect(csvRecords('a,b,c\n1\n')).toEqual([{ a: '1', b: '', c: '' }])
  })

  it('field() ignores case, spaces and punctuation and tries the names in order', () => {
    const row = { 'Market Year': '2026/27', ReleaseDate: '2026-10-09', Value: '1849' }
    expect(field(row, ['MarketYear'])).toBe('2026/27')
    expect(field(row, ['market_year'])).toBe('2026/27')
    expect(field(row, ['Release Date', 'ReportDate'])).toBe('2026-10-09')
    expect(field(row, ['Nope', 'VALUE'])).toBe('1849')
    expect(field(row, ['Nope'])).toBeUndefined()
  })
})

describe('toIsoDate / parseNumber', () => {
  it('reads M/D/YYYY and ISO shapes, rejects the rest', () => {
    expect(toIsoDate('10/9/2026')).toBe('2026-10-09')
    expect(toIsoDate('1/10/2026 12:00:00 PM')).toBe('2026-01-10')
    expect(toIsoDate('2026-10-09')).toBe('2026-10-09')
    expect(toIsoDate('2026-10-09T17:00:00Z')).toBe('2026-10-09')
    expect(toIsoDate(' 2026-10-09 ')).toBe('2026-10-09')
    expect(toIsoDate('October 2026')).toBeNull()
    expect(toIsoDate('2026-10')).toBeNull()
    expect(toIsoDate('')).toBeNull()
    expect(toIsoDate(undefined)).toBeNull()
    expect(toIsoDate(null)).toBeNull()
  })

  it('never fabricates an impossible date from a day-first or malformed cell (the month-first trap)', () => {
    expect(toIsoDate('13/01/2026')).toBeNull()
    expect(toIsoDate('00/00/2026')).toBeNull()
    expect(toIsoDate('1/32/2026')).toBeNull()
    expect(toIsoDate('2026-13-40')).toBeNull()
    expect(toIsoDate('2026-00-10')).toBeNull()
    expect(toIsoDate('12/31/2026')).toBe('2026-12-31')
  })

  it('parses thousands separators and currency, maps blanks and withheld markers to null', () => {
    expect(parseNumber('1,849')).toBe(1849)
    expect(parseNumber('$4.70')).toBe(4.7)
    expect(parseNumber(' 2765 ')).toBe(2765)
    expect(parseNumber('-0.5')).toBe(-0.5)
    expect(parseNumber('')).toBeNull()
    expect(parseNumber('.')).toBeNull()
    expect(parseNumber('(D)')).toBeNull()
    expect(parseNumber('NA')).toBeNull()
    expect(parseNumber(undefined)).toBeNull()
  })

  it('accepts only decimal literals: no hex, no Infinity, no accounting negatives; an exponent is fine', () => {
    expect(parseNumber('0x10')).toBeNull()
    expect(parseNumber('Infinity')).toBeNull()
    expect(parseNumber('(1,234)')).toBeNull()
    expect(parseNumber('0b11')).toBeNull()
    expect(parseNumber('1e3')).toBe(1000)
    expect(parseNumber('+12.5')).toBe(12.5)
    expect(parseNumber('5.')).toBe(5)
    expect(parseNumber('.25')).toBe(0.25)
  })
})

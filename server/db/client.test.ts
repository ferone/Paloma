import { afterEach, describe, expect, it, vi } from 'vitest'
import { join } from 'node:path'
import { MEMORY_DB, dbPath, getDb } from './client.js'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('the database the test suite runs on', () => {
  it('is in memory: the suite sets DB_PATH=:memory:, so no test can open, migrate or write a database file', () => {
    // Pins vite.config.ts test.env: modules that touch the database at import time (the routers)
    // used to open data/gold.db during a test run and apply the migration files of the tree to it.
    expect(process.env.DB_PATH).toBe(MEMORY_DB)
    expect(dbPath()).toBe(':memory:')
    const db = getDb()
    expect(db.memory).toBe(true)
    // Every migration is applied to it, like any other connection.
    expect((db.prepare('SELECT COUNT(*) AS n FROM _migrations').get() as { n: number }).n).toBeGreaterThan(20)
    expect(getDb()).toBe(db) // one connection per process
  })

  it('dbPath resolves a file path otherwise and falls back to the real database only when DB_PATH is unset or empty', () => {
    vi.stubEnv('DB_PATH', 'data/demo.db')
    expect(dbPath().endsWith(join('data', 'demo.db'))).toBe(true)
    expect(dbPath()).not.toBe('data/demo.db') // absolute
    vi.stubEnv('DB_PATH', '')
    expect(dbPath().endsWith(join('data', 'gold.db'))).toBe(true)
  })
})

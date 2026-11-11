import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { runMigrations } from './migrate.js'

// One process-wide SQLite connection (better-sqlite3 is synchronous and fast;
// WAL lets the dev server and CLI scripts read while a job writes).
let db: Database.Database | null = null

/**
 * DB_PATH value that means "no file: an in-memory database". The test suite runs with it
 * (vite.config.ts test.env), so a module that touches the database at import time — or a test
 * that forgets useTestDb() — can never open, migrate or write the real database file.
 */
export const MEMORY_DB = ':memory:'

export function dbPath(): string {
  const raw = process.env.DB_PATH
  if (raw === MEMORY_DB) return MEMORY_DB
  return resolve(raw || 'data/gold.db')
}

export function getDb(): Database.Database {
  if (db) return db
  const file = dbPath()
  if (file === MEMORY_DB) {
    db = new Database(MEMORY_DB)
  } else {
    mkdirSync(dirname(file), { recursive: true })
    db = new Database(file)
    db.pragma('journal_mode = WAL')
  }
  db.pragma('foreign_keys = ON')
  runMigrations(db)
  return db
}

export function isDbReady(): boolean {
  try {
    getDb().prepare('SELECT 1').get()
    return true
  } catch {
    return false
  }
}

/**
 * Test helper: swap the process-wide connection for a fresh in-memory DB with
 * all migrations applied. Repositories that call getDb() then hit this DB.
 */
export function useTestDb(): Database.Database {
  db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  runMigrations(db)
  return db
}

// ZIP reading for the bulk files (FAS PSD csv zips, OCE WASDE archives) on fflate.
// Anything that is not a readable archive throws — never partial data. PURE: bytes in, bytes out.
import { strFromU8, unzipSync } from 'fflate'

function assertZip(buf: Uint8Array): void {
  // Every ZIP starts with a local file header 'PK\x03\x04' (or 'PK\x05\x06' when empty).
  if (buf.length < 22 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
    const head = Buffer.from(buf.subarray(0, 16)).toString('latin1').replace(/[^\x20-\x7e]/g, '.')
    throw new Error(`not a zip archive (${buf.length} bytes, starts with "${head}")`)
  }
}

/** The entry names in archive order (nothing is inflated). Throws on a non-archive. */
export function zipEntryNames(buf: Uint8Array): string[] {
  assertZip(buf)
  const names: string[] = []
  try {
    unzipSync(buf, {
      filter: (file) => {
        names.push(file.name)
        return false
      },
    })
  } catch (e) {
    throw new Error(`zip: ${e instanceof Error ? e.message : String(e)}`)
  }
  return names
}

/** Every entry inflated, keyed by name. Throws on a non-archive or a corrupt entry. */
export function unzipEntries(buf: Uint8Array): Record<string, Uint8Array> {
  assertZip(buf)
  try {
    return unzipSync(buf)
  } catch (e) {
    throw new Error(`zip: ${e instanceof Error ? e.message : String(e)}`)
  }
}

/**
 * UTF-8 text (BOM stripped) of the first FILE entry whose name matches; only that entry is
 * inflated. Directory entries (names ending in '/', no bytes) are never picked, so a loose
 * regex such as /psd/ cannot answer '' for the folder that holds the CSV. Throws, naming the
 * entries, when nothing matches.
 */
export function csvEntry(buf: Uint8Array, nameRe: RegExp): string {
  assertZip(buf)
  let picked: string | null = null
  let entries: Record<string, Uint8Array>
  try {
    entries = unzipSync(buf, {
      filter: (file) => {
        if (picked !== null || file.name.endsWith('/') || !nameRe.test(file.name)) return false
        picked = file.name
        return true
      },
    })
  } catch (e) {
    throw new Error(`zip: ${e instanceof Error ? e.message : String(e)}`)
  }
  if (picked === null) throw new Error(`zip: no entry matches ${String(nameRe)} (entries: ${zipEntryNames(buf).join(', ') || 'none'})`)
  const text = strFromU8(entries[picked])
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

import type { AxiosInstance } from 'axios'
import { DEFAULT_PERSONA, isPersona, type Persona } from '@shared/procurement'

// The demo persona the procurement API answers for: a client-asserted X-Persona header, never
// an authenticated identity. One tiny external store (sessionStorage, so a tab keeps its persona
// across reloads and two tabs can play two roles; an in-memory copy when storage is blocked),
// subscribable so React reads it through useSyncExternalStore. The interceptor stamps EVERY
// request of the shared axios instance: other routers ignore the header, and the alternative —
// plumbing the persona through each procurement call — is where a forgotten header would hide.

const STORAGE_KEY = 'gid.persona'

let memory: Persona = DEFAULT_PERSONA
const listeners = new Set<() => void>()

export function getPersona(): Persona {
  try {
    const stored = sessionStorage.getItem(STORAGE_KEY)
    if (isPersona(stored)) return stored
  } catch {
    // storage blocked: the in-memory copy stands for this page load
  }
  return memory
}

export function setPersona(p: Persona): void {
  if (!isPersona(p) || p === getPersona()) return
  memory = p
  try {
    sessionStorage.setItem(STORAGE_KEY, p)
  } catch {
    // non-persistent is fine
  }
  listeners.forEach((fn) => fn())
}

export function subscribePersona(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** Adds the X-Persona header to every request of the instance (installed once in src/api/client.ts). */
export function installPersonaInterceptor(api: AxiosInstance): void {
  api.interceptors.request.use((config) => {
    config.headers.set('X-Persona', getPersona())
    return config
  })
}

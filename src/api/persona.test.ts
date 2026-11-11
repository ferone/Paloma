// @vitest-environment jsdom
import axios from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getPersona, installPersonaInterceptor, setPersona, subscribePersona } from './persona'

/** An axios instance whose adapter echoes the final request config instead of hitting the network. */
function echoInstance() {
  const api = axios.create({ adapter: async (config) => ({ data: {}, status: 200, statusText: 'OK', headers: {}, config }) })
  installPersonaInterceptor(api)
  return api
}

describe('persona store', () => {
  beforeEach(() => {
    sessionStorage.clear()
    setPersona('desk')
  })

  it('defaults to the desk and falls back to it on an invalid stored value', () => {
    expect(getPersona()).toBe('desk')
    sessionStorage.setItem('gid.persona', 'ceo')
    expect(getPersona()).toBe('desk')
  })

  it('persists a set persona to sessionStorage and notifies subscribers once per change', () => {
    const fn = vi.fn()
    const off = subscribePersona(fn)
    setPersona('cfo')
    expect(getPersona()).toBe('cfo')
    expect(sessionStorage.getItem('gid.persona')).toBe('cfo')
    expect(fn).toHaveBeenCalledTimes(1)
    setPersona('cfo')
    expect(fn).toHaveBeenCalledTimes(1)
    off()
    setPersona('treasury')
    expect(fn).toHaveBeenCalledTimes(1)
    expect(getPersona()).toBe('treasury')
  })

  it('adds the X-Persona header to every request of the instance, read at request time', async () => {
    const api = echoInstance()
    const first = await api.get('/procurement/views/book')
    expect(first.config.headers['X-Persona']).toBe('desk')
    setPersona('risk_committee')
    const second = await api.post('/overview', {})
    expect(second.config.headers['X-Persona']).toBe('risk_committee')
  })
})

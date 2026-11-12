import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'

export type Theme = 'dark' | 'light'

interface ThemeContextValue {
  /** The theme on screen: a page override while one is mounted, else the user's persisted choice. */
  theme: Theme
  /**
   * True while a page override is mounted (the committee report shows light): the screen keeps the
   * page's theme until the page unmounts, so a theme switch has nothing to show meanwhile (a choice
   * made now is persisted and shows only once the page is left).
   */
  overridden: boolean
  /** The user's choice: persisted (it outlives a page override and shows once the override ends). */
  setTheme: (t: Theme) => void
  /** Persists the opposite of the theme on screen. */
  toggleTheme: () => void
}

// The user's theme is persisted in localStorage (index.html reads it before first paint). A page
// may also request a theme for as long as it is mounted (useThemeOverride: the committee report
// asks for light): that override is never persisted, holds for the whole mount (a toggle meanwhile
// records the user's choice, which shows when the override ends) and its release shows the
// persisted theme again. Four decisions: (1) storage is written only on a user action, never in an
// effect, so neither the provider's mount nor an override writes it; (2) the document class is set
// in the same call that changes the theme, before React re-renders, so a component that reads a CSS
// variable during the render where `theme` changes (cssVar keyed on useTheme().theme) reads the new
// value; (3) overrides stack by id, and each mount releases only its own (StrictMode re-runs effects);
// (4) `overridden` tells a theme switch that a page holds the screen, so it can stand down instead of
// recording a choice the user cannot see.

const ThemeContext = createContext<ThemeContextValue | null>(null)
const OverrideContext = createContext<ThemeStore | null>(null)
const STORAGE_KEY = 'gid.theme'

function readInitialTheme(): Theme {
  // index.html sets the class before paint; mirror it so state and DOM agree.
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light'
}

const applyClass = (t: Theme) => document.documentElement.classList.toggle('dark', t === 'dark')

interface ThemeStore {
  /** The theme on screen (a stable primitive, as useSyncExternalStore needs). */
  getTheme(): Theme
  /** Whether a page override is mounted (a stable primitive too). */
  isOverridden(): boolean
  subscribe(fn: () => void): () => void
  /** A user choice: persisted, shown unless an override is mounted. */
  choose(t: Theme): void
  /** A page override; returns its id for `release`. Never persisted. */
  request(t: Theme): number
  release(id: number): void
}

function createThemeStore(initial: Theme): ThemeStore {
  let persisted = initial
  let overrides: readonly { id: number; theme: Theme }[] = []
  let seq = 0
  const subs = new Set<() => void>()
  const onScreen = (): Theme => (overrides.length ? overrides[overrides.length - 1].theme : persisted)
  const changed = () => {
    applyClass(onScreen())
    subs.forEach((fn) => fn())
  }
  return {
    getTheme: onScreen,
    isOverridden: () => overrides.length > 0,
    subscribe(fn) {
      subs.add(fn)
      return () => {
        subs.delete(fn)
      }
    },
    choose(t) {
      persisted = t
      try {
        localStorage.setItem(STORAGE_KEY, t)
      } catch {
        // storage unavailable (private mode): the theme still applies for the session
      }
      changed()
    },
    request(t) {
      const id = ++seq
      overrides = [...overrides, { id, theme: t }]
      changed()
      return id
    },
    release(id) {
      const rest = overrides.filter((o) => o.id !== id)
      if (rest.length === overrides.length) return
      overrides = rest
      changed()
    },
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [store] = useState(() => createThemeStore(readInitialTheme()))
  const theme = useSyncExternalStore(store.subscribe, store.getTheme, store.getTheme)
  const overridden = useSyncExternalStore(store.subscribe, store.isOverridden, store.isOverridden)
  const setTheme = useCallback((t: Theme) => store.choose(t), [store])
  const toggleTheme = useCallback(() => store.choose(store.getTheme() === 'dark' ? 'light' : 'dark'), [store])
  const value = useMemo(() => ({ theme, overridden, setTheme, toggleTheme }), [theme, overridden, setTheme, toggleTheme])
  return (
    <OverrideContext.Provider value={store}>
      <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
    </OverrideContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider')
  return ctx
}

/**
 * Show `theme` while the calling component is mounted, without persisting it: unmounting shows the
 * persisted theme again, and storage is never written. Requested before paint (a layout effect), so
 * the page never flashes the other theme. A no-op outside ThemeProvider (tests, isolated renders).
 */
// eslint-disable-next-line react-refresh/only-export-components
export function useThemeOverride(theme: Theme): void {
  const store = useContext(OverrideContext)
  useLayoutEffect(() => {
    if (!store) return
    const id = store.request(theme)
    return () => store.release(id)
  }, [store, theme])
}

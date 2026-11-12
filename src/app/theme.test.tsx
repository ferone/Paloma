// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { StrictMode, type ReactNode } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ThemeProvider, useTheme, useThemeOverride, type Theme } from './theme'

// The theme provider and the page override the committee report requests: the document shows the
// override while the page is mounted, storage is never written by it (nor by the provider's mount),
// unmounting shows the persisted theme exactly, a toggle meanwhile records the user's choice without
// lifting the override, `overridden` is true exactly while one is mounted (a theme switch can stand
// down), and every render that sees a new `theme` already sees its class (a component that resolves
// CSS variables during render, keyed on the theme, reads the right ones).

const html = () => document.documentElement
const classTheme = (): Theme => (html().classList.contains('dark') ? 'dark' : 'light')

/** Every render's [context theme, document class] pair. */
let seen: [Theme, Theme][] = []

function Probe() {
  const { theme, overridden, toggleTheme } = useTheme()
  seen.push([theme, classTheme()])
  return (
    <button type="button" data-theme={theme} data-overridden={String(overridden)} onClick={toggleTheme}>
      toggle
    </button>
  )
}

function Override({ theme }: { theme: Theme }) {
  useThemeOverride(theme)
  return <p>report</p>
}

function tree(page: Theme | null, wrap: (n: ReactNode) => ReactNode = (n) => n) {
  return wrap(
    <ThemeProvider>
      <Probe />
      {page && <Override theme={page} />}
    </ThemeProvider>,
  )
}

const shown = () => screen.getByRole('button', { name: 'toggle' }).getAttribute('data-theme')
const held = () => screen.getByRole('button', { name: 'toggle' }).getAttribute('data-overridden')

/** Start as index.html leaves the document: the persisted theme in storage and on the class. */
function start(persisted: Theme) {
  localStorage.setItem('gid.theme', persisted)
  html().classList.toggle('dark', persisted === 'dark')
}

describe('theme override', () => {
  beforeEach(() => {
    seen = []
    localStorage.clear()
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('flips the document to light while the page is mounted and restores the persisted dark theme on unmount, never writing storage', () => {
    start('dark')
    const write = vi.spyOn(Storage.prototype, 'setItem')
    const { rerender } = render(tree(null))
    expect(classTheme()).toBe('dark')
    expect(shown()).toBe('dark')
    rerender(tree('light'))
    expect(classTheme()).toBe('light')
    expect(shown()).toBe('light')
    rerender(tree(null))
    expect(classTheme()).toBe('dark')
    expect(shown()).toBe('dark')
    expect(write).not.toHaveBeenCalled()
    expect(localStorage.getItem('gid.theme')).toBe('dark')
    // every render saw the class of the theme it was handed
    for (const [theme, cls] of seen) expect(cls).toBe(theme)
  })

  it('a report that is the landing route is light from its first commit and leaves storage untouched', () => {
    start('dark')
    const write = vi.spyOn(Storage.prototype, 'setItem')
    render(tree('light'))
    expect(classTheme()).toBe('light')
    expect(shown()).toBe('light')
    cleanup()
    expect(classTheme()).toBe('dark')
    expect(write).not.toHaveBeenCalled()
  })

  it('restores a persisted light theme exactly, and an override to the other theme flips and restores it', () => {
    start('light')
    const write = vi.spyOn(Storage.prototype, 'setItem')
    const { rerender } = render(tree('light'))
    expect(classTheme()).toBe('light')
    rerender(tree(null))
    expect(classTheme()).toBe('light')
    rerender(tree('dark'))
    expect(classTheme()).toBe('dark')
    expect(shown()).toBe('dark')
    rerender(tree(null))
    expect(classTheme()).toBe('light')
    expect(shown()).toBe('light')
    expect(write).not.toHaveBeenCalled()
    expect(localStorage.getItem('gid.theme')).toBe('light')
  })

  it('a toggle during the override records the choice (the opposite of the theme on screen) without lifting the override; unmount shows it', () => {
    start('light')
    const { rerender } = render(tree('light'))
    fireEvent.click(screen.getByRole('button', { name: 'toggle' }))
    expect(localStorage.getItem('gid.theme')).toBe('dark')
    // the page still shows light while it is mounted
    expect(classTheme()).toBe('light')
    expect(shown()).toBe('light')
    rerender(tree(null))
    expect(classTheme()).toBe('dark')
    expect(shown()).toBe('dark')
    for (const [theme, cls] of seen) expect(cls).toBe(theme)
  })

  it('a toggle without an override persists and shows the choice at once', () => {
    start('dark')
    render(tree(null))
    fireEvent.click(screen.getByRole('button', { name: 'toggle' }))
    expect(localStorage.getItem('gid.theme')).toBe('light')
    expect(classTheme()).toBe('light')
    expect(shown()).toBe('light')
    for (const [theme, cls] of seen) expect(cls).toBe(theme)
  })

  it('survives StrictMode re-running the effects: light while mounted, the persisted theme after, no write', () => {
    start('dark')
    const write = vi.spyOn(Storage.prototype, 'setItem')
    const strict = (n: ReactNode) => <StrictMode>{n}</StrictMode>
    const { rerender } = render(tree('light', strict))
    expect(classTheme()).toBe('light')
    expect(shown()).toBe('light')
    rerender(tree(null, strict))
    expect(classTheme()).toBe('dark')
    expect(shown()).toBe('dark')
    expect(write).not.toHaveBeenCalled()
  })

  it('two overrides stack: releasing the first keeps the second, releasing both shows the persisted theme', () => {
    start('dark')
    function Two({ a, b }: { a: boolean; b: boolean }) {
      return (
        <ThemeProvider>
          <Probe />
          {a && <Override theme="light" />}
          {b && <Override theme="light" />}
        </ThemeProvider>
      )
    }
    const { rerender } = render(<Two a b />)
    expect(classTheme()).toBe('light')
    rerender(<Two a={false} b />)
    expect(classTheme()).toBe('light')
    rerender(<Two a={false} b={false} />)
    expect(classTheme()).toBe('dark')
  })

  it('says when a page holds the screen (overridden): only while an override is mounted, stacked ones included, and saying so writes nothing', () => {
    start('dark')
    const write = vi.spyOn(Storage.prototype, 'setItem')
    function Two({ a, b }: { a: boolean; b: boolean }) {
      return (
        <ThemeProvider>
          <Probe />
          {a && <Override theme="light" />}
          {b && <Override theme="light" />}
        </ThemeProvider>
      )
    }
    const { rerender } = render(<Two a={false} b={false} />)
    expect(held()).toBe('false')
    rerender(<Two a b={false} />)
    expect(held()).toBe('true')
    rerender(<Two a b />)
    expect(held()).toBe('true')
    rerender(<Two a={false} b />)
    expect(held()).toBe('true')
    rerender(<Two a={false} b={false} />)
    expect(held()).toBe('false')
    expect(classTheme()).toBe('dark')
    expect(write).not.toHaveBeenCalled()
    cleanup()
    // StrictMode's double effects never leave it set
    const strict = (n: ReactNode) => <StrictMode>{n}</StrictMode>
    const again = render(tree('light', strict))
    expect(held()).toBe('true')
    again.rerender(tree(null, strict))
    expect(held()).toBe('false')
  })

  it('outside a provider the override is a no-op', () => {
    start('dark')
    render(<Override theme="light" />)
    expect(screen.getByText('report')).toBeInTheDocument()
    expect(classTheme()).toBe('dark')
    cleanup()
    expect(classTheme()).toBe('dark')
  })
})

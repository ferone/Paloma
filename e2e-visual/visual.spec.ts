import { expect, test, type Locator, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// The visual run on a copy of the demo database (playwright.visual.config.ts, e2e/start-visual-api.mjs): the 13 procurement
// routes (every tab of src/features/procurement/tabs.ts and the committee report) on each project in the dark theme, the
// overview and the report again in the light theme, the report as an A4 print, and the forecast value added stair on its own
// (on each project, then on a 360 and a 320 px phone, where only the stair is held to the layout rules: see those tests).
// Each capture is written to data/visual/<project>-<theme>-<route>.png BEFORE its checks, which are soft: a failing page still
// leaves its PNG and the run lists every failure. Three decisions: (1) the commodity in focus is corn, the line with a
// forecast run on the demo database (the stair needs one), and the persona is the desk (the default); (2) the full-page
// captures are taken at CSS scale (1 px per CSS px): the report is about 14,000 CSS px tall on the Pixel 7, which at its
// device scale (2.625) would be a 1,082 × 36,700 px image, so only the stair is captured alone at the device's own scale;
// (3) the committee report shows the light theme whatever the saved one (a page override, never persisted), so its "dark"
// capture is light by design, and the theme check expects it light under both names.

const OUT = fileURLToPath(new URL('../data/visual/', import.meta.url))
mkdirSync(OUT, { recursive: true })

const ROUTES = [
  '/procurement',
  '/procurement/requirements',
  '/procurement/requirements/drivers',
  '/procurement/outlook',
  '/procurement/outlook/scorecard',
  '/procurement/strategy',
  '/procurement/strategy/landed-cost',
  '/procurement/strategy/evidence',
  '/procurement/book',
  '/procurement/book/coverage',
  '/procurement/book/approvals',
  '/procurement/book/governance',
  '/procurement/report',
]
/** The routes captured in the light theme too. */
const LIGHT = new Set(['/procurement', '/procurement/report'])
/** The route that holds the light theme whatever the saved one. */
const ALWAYS_LIGHT = '/procurement/report'
type Theme = 'dark' | 'light'

// The API runs OFFLINE, so the live quotes answer 500 on purpose and the browser logs them as failed resources.
const IGNORED = [/Failed to load resource/i, /Download the React DevTools/i]

const slug = (route: string): string => route.replace(/^\//, '').replace(/[^a-z0-9]+/gi, '_')

function watchConsole(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error' && !IGNORED.some((re) => re.test(m.text()))) errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  return errors
}

/**
 * Every /api response that failed (4xx or 5xx), the live quotes aside, from the moment it is called (before the page
 * opens). A view that fails leaves the page's h1 standing and logs only a "Failed to load resource" line, which the console
 * check ignores, and its error note shows only after the query's two retries.
 */
function watchApi(page: Page): string[] {
  const failed: string[] = []
  page.on('response', (r) => {
    const { pathname, search } = new URL(r.url())
    if (pathname.startsWith('/api/') && !pathname.startsWith('/api/quotes/') && r.status() >= 400) failed.push(`${r.status()} ${r.request().method()} ${pathname}${search}`)
  })
  return failed
}

/** Pin the commodity in focus and the saved theme before the first paint (index.html reads gid.theme). */
async function prepare(page: Page, theme: Theme) {
  await page.addInitScript((t) => {
    try {
      localStorage.setItem('gid.asset', 'corn')
      localStorage.setItem('gid.theme', t)
    } catch {
      // storage unavailable: the defaults apply (corn is the first procurement asset, dark the default theme)
    }
  }, theme)
}

/** The page is drawn: its heading, no request in flight, the web fonts loaded and the charts redrawn at their measured width. */
async function settle(page: Page) {
  await expect(page.locator('main h1').first()).toBeVisible({ timeout: 60_000 })
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.evaluate(async () => {
    await document.fonts.ready
  })
  await page.waitForTimeout(400)
}

/**
 * The document shows the theme the capture's name says (the dark class on html, which the theme provider and index.html
 * set). Retried, so a theme applied after mount (the report's override) is waited for before the capture.
 */
async function checkTheme(page: Page, shown: Theme, what: string) {
  const html = page.locator('html')
  if (shown === 'dark') await expect.soft(html, `${what}: the dark theme`).toHaveClass(/(^|\s)dark(\s|$)/)
  else await expect.soft(html, `${what}: the light theme`).not.toHaveClass(/(^|\s)dark(\s|$)/)
}

/**
 * The document never scrolls sideways (unless `sideways` is false: the measure is still returned); every element with
 * role="img" and every svg with any other role (presentation and none aside), outside an aria-hidden subtree, names what
 * it draws with an aria-label or an aria-labelledby that points at text; no /api response failed and no error note
 * (role="alert") is on the page; and no console error was logged. Returns the document's sideways overflow, px.
 */
async function checkLayout(page: Page, errors: string[], failed: string[], what: string, { sideways = true } = {}): Promise<number> {
  const facts = await page.evaluate(() => {
    const named = (e: Element): boolean => {
      if ((e.getAttribute('aria-label') ?? '').trim()) return true
      const ids = (e.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)
      return ids.some((id) => (document.getElementById(id)?.textContent ?? '').trim() !== '')
    }
    const drawn = [...document.querySelectorAll('[role="img"], svg[role]:not([role="presentation"]):not([role="none"])')]
    return {
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      unlabelled: drawn.filter((e) => !e.closest('[aria-hidden="true"]') && !named(e)).map((e) => e.outerHTML.slice(0, 160)),
      alerts: [...document.querySelectorAll('main [role="alert"]')].map((e) => (e.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 160)),
    }
  })
  if (sideways) expect.soft(facts.overflow, `${what}: document horizontal overflow (px)`).toBe(0)
  expect.soft(facts.unlabelled, `${what}: role="img" or a chart svg with a role but no accessible name`).toEqual([])
  expect.soft(failed, `${what}: failed /api responses (the live quotes aside)`).toEqual([])
  expect.soft(facts.alerts, `${what}: error notes on the page`).toEqual([])
  expect.soft(errors, `${what}: console errors`).toEqual([])
  return facts.overflow
}

/** The Forecast value added panel of Outlook › Scorecard. */
const fvaPanel = (page: Page): Locator => page.locator('section', { has: page.getByRole('heading', { name: 'Forecast value added' }) }).last()

/** The stair's text as drawn: every pair of boxes that overlap, and every box that runs past the drawing. */
async function stairLabels(stair: Locator): Promise<{ overlaps: string[]; outside: string[] }> {
  return stair.evaluate((svg) => {
    const frame = svg.getBoundingClientRect()
    const boxes = [...svg.querySelectorAll('text')].map((t) => ({ text: t.textContent ?? '', r: t.getBoundingClientRect() })).filter((b) => b.r.width > 0)
    const overlaps: string[] = []
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i].r
        const b = boxes[j].r
        if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) overlaps.push(`"${boxes[i].text}" × "${boxes[j].text}"`)
      }
    }
    const outside = boxes.filter((b) => b.r.left < frame.left - 0.5 || b.r.right > frame.right + 0.5).map((b) => b.text)
    return { overlaps, outside }
  })
}

test.beforeEach(async ({ page }) => {
  // Answered in the browser with the API's own offline response, so the polling never reaches the API's rate limiter.
  await page.route('**/api/quotes/**', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Failed to fetch quote' }) }))
})

for (const route of ROUTES) {
  const themes: Theme[] = LIGHT.has(route) ? ['dark', 'light'] : ['dark']
  for (const theme of themes) {
    test(`${theme} ${route}`, async ({ page }, testInfo) => {
      const what = `${testInfo.project.name} ${theme} ${route}`
      const errors = watchConsole(page)
      const failed = watchApi(page)
      await prepare(page, theme)
      await page.goto(route)
      await settle(page)
      await checkTheme(page, route === ALWAYS_LIGHT ? 'light' : theme, what)
      await page.screenshot({ path: `${OUT}${testInfo.project.name}-${theme}-${slug(route)}.png`, fullPage: true, scale: 'css', animations: 'disabled' })
      await checkLayout(page, errors, failed, what)
    })
  }
}

// The committee report on paper: the print stylesheet at the width of an A4 page's content box (210 mm less the two 14 mm
// margins of @page in src/styles/index.css = 182 mm, about 688 CSS px at 96 dpi), captured as one tall PNG, and the PDF
// Chromium prints with those margins (its page breaks). No control may be left on the printed page.
test('print A4 /procurement/report', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the A4 print is captured once, on the desktop project')
  const what = 'print A4 /procurement/report'
  const errors = watchConsole(page)
  const failed = watchApi(page)
  await prepare(page, 'dark')
  await page.setViewportSize({ width: 688, height: 1040 })
  await page.goto('/procurement/report')
  await settle(page)
  await page.emulateMedia({ media: 'print' })
  await page.waitForTimeout(400)
  await checkTheme(page, 'light', what)
  await page.screenshot({ path: `${OUT}print-a4-procurement_report.png`, fullPage: true, scale: 'css', animations: 'disabled' })
  await page.pdf({ path: `${OUT}print-a4-procurement_report.pdf`, format: 'A4', printBackground: true, margin: { top: '14mm', right: '14mm', bottom: '14mm', left: '14mm' } })
  await checkLayout(page, errors, failed, what)
  expect.soft(await page.getByRole('button').count(), `${what}: buttons on paper`).toBe(0)
})

// The forecast value added stair (Outlook › Scorecard, corn) alone, at the device's own scale, with its labels checked: the
// step names share the axis row and the values, deltas and "not scored" marks share the plot, so no two may overlap and none
// may run past the drawing — on a 412 px phone as on the desktop.
test('the forecast value added stair', async ({ page }, testInfo) => {
  const what = `${testInfo.project.name} stair /procurement/outlook/scorecard`
  const errors = watchConsole(page)
  const failed = watchApi(page)
  await prepare(page, 'dark')
  await page.goto('/procurement/outlook/scorecard')
  await settle(page)
  await checkTheme(page, 'dark', what)
  const panel = fvaPanel(page)
  await expect(panel).toBeVisible()
  await panel.scrollIntoViewIfNeeded()
  await panel.screenshot({ path: `${OUT}${testInfo.project.name}-dark-fva_stairstep.png`, animations: 'disabled' })
  const stair = panel.getByRole('img', { name: /^Forecast value added/ })
  expect(await stair.count(), 'the demo database serves a scored stair for corn').toBe(1)
  const labels = await stairLabels(stair)
  expect.soft(labels.overlaps, `${what}: overlapping labels in the stair`).toEqual([])
  expect.soft(labels.outside, `${what}: labels past the drawing`).toEqual([])
  await checkLayout(page, errors, failed, what)
})

// The same stair on the narrowest phones in use, a 360 and a 320 px screen, measured with the real fonts (the component only
// estimates them), once, on the phone project, and saved as data/visual/phone<width>-dark-fva_stairstep.png. The viewport is
// set before the page opens and the stair must be drawn at its container's measured width, so its labels are never read off
// a layout left over from a wider screen. These two check the stair, the theme, the chart names, the API answers, the error
// notes and the console, but not the document's sideways scroll: the pages' reflow below the Pixel 7 lies outside this run's
// devices (desktop and Pixel 7) and outside the stair, so it is measured and printed with the stair's width, not checked.
for (const width of [360, 320]) {
  test(`the forecast value added stair on a ${width} px phone`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'pixel7', 'measured once, on the phone project')
    const what = `${width} px stair /procurement/outlook/scorecard`
    const errors = watchConsole(page)
    const failed = watchApi(page)
    await prepare(page, 'dark')
    await page.setViewportSize({ width, height: 860 })
    await page.goto('/procurement/outlook/scorecard')
    await settle(page)
    await checkTheme(page, 'dark', what)
    const panel = fvaPanel(page)
    await expect(panel).toBeVisible()
    await panel.scrollIntoViewIfNeeded()
    const stair = panel.getByRole('img', { name: /^Forecast value added/ })
    expect(await stair.count(), 'the demo database serves a scored stair for corn').toBe(1)
    const drawn = await stair.evaluate((svg) => ({ width: Number(svg.getAttribute('width')), container: Math.round(svg.parentElement?.getBoundingClientRect().width ?? 0) }))
    expect(drawn.width, `${what}: the stair is drawn at its container's measured width`).toBe(drawn.container)
    expect(drawn.width, `${what}: the stair is narrower than the screen`).toBeLessThan(width)
    await panel.screenshot({ path: `${OUT}phone${width}-dark-fva_stairstep.png`, animations: 'disabled' })
    const labels = await stairLabels(stair)
    expect.soft(labels.overlaps, `${what}: overlapping labels in the stair`).toEqual([])
    expect.soft(labels.outside, `${what}: labels past the drawing`).toEqual([])
    const overflow = await checkLayout(page, errors, failed, what, { sideways: false })
    testInfo.annotations.push({ type: 'stair width', description: `${drawn.width} px on a ${width} px screen; the document scrolls sideways by ${overflow} px` })
    console.log(`[visual] ${what}: the stair is drawn ${drawn.width} px wide; the document scrolls sideways by ${overflow} px (measured, not checked below the Pixel 7)`)
  })
}

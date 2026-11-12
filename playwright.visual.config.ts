import { defineConfig, devices } from '@playwright/test'

// The visual run (npm run e2e:visual): every Commodity Procurement page on a COPY of the demo database
// (e2e/start-visual-api.mjs), captured to data/visual/ on desktop and on a Pixel 7 in the dark theme, then in the light
// theme for the overview and the committee report, plus the report as an A4 print and the forecast value added stair alone
// (on each project, and on a 360 and a 320 px phone); each capture checks the theme its name says, the document's
// horizontal overflow (on desktop and the Pixel 7 only: below it the overflow is printed, not checked), that every
// role="img" element and every svg with a role carries an accessible name, that no /api response failed and no error note
// shows (e2e-visual/visual.spec.ts). Its own testDir (e2e-visual/), ports (3902/5902) and output folder, so npm run e2e
// never runs it. The PNGs are written by explicit path under data/visual/, outside every folder Playwright empties at the
// start of a run (test-results/), so a later e2e run never deletes them.
const API_PORT = process.env.VISUAL_API_PORT || '3902'
const WEB_PORT = process.env.VISUAL_WEB_PORT || '5902'

export default defineConfig({
  testDir: 'e2e-visual',
  outputDir: 'test-results/visual',
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 860 } } },
    { name: 'pixel7', use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    {
      command: 'node e2e/start-visual-api.mjs',
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      env: { VISUAL_API_PORT: API_PORT },
      timeout: 180_000,
      reuseExistingServer: false,
    },
    {
      command: `npx vite --port ${WEB_PORT} --strictPort`,
      url: `http://127.0.0.1:${WEB_PORT}`,
      env: { API_PORT },
      timeout: 120_000,
      reuseExistingServer: false,
    },
  ],
})

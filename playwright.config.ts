import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright configuration for the Product Hunt E2E suite.
 *
 * Product Hunt is a live, third-party production site. Two consequences
 * shape this config:
 *   1. Timeouts are generous. A slow third-party response is not a product
 *      bug, and failing on it would make the suite noisy rather than
 *      informative.
 *   2. Everything needed to diagnose a failure (trace, screenshot, video) is
 *      captured on failure only, because we cannot re-run against a fixed
 *      environment to reproduce it later.
 */

const isCI = Boolean(process.env.CI);

/** Overridable so the suite can be pointed at a staging host or a proxy. */
const baseURL = process.env.PRODUCT_HUNT_WEB_URL ?? 'https://www.producthunt.com';

export default defineConfig({
  testDir: './tests/e2e',

  /** Per-test budget: navigation to a live site, plus assertions. */
  timeout: 60_000,

  expect: {
    /** Web-first assertions retry until this elapses before failing. */
    timeout: 15_000,
  },

  /**
   * Fail the CI build if a test was committed with `.only`, which would
   * silently skip the rest of the suite.
   */
  forbidOnly: isCI,

  /**
   * One retry in CI absorbs genuine network flake against a third-party host.
   * No retries locally, so a flaky test stays visible while developing.
   */
  retries: isCI ? 1 : 0,

  /**
   * Tests are independent, so they run in parallel. Capped in CI to stay
   * well inside polite request rates against someone else's production site.
   */
  fullyParallel: true,
  workers: isCI ? 2 : '50%',

  reporter: isCI
    ? [['list'], ['html', { open: 'never' }], ['github']]
    : [['list'], ['html', { open: 'never' }]],

  use: {
    baseURL,

    /** `--headed` overrides this when you want to watch a run. */
    headless: true,

    /** Diagnostics on failure only — cheap runs, full evidence when it matters. */
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',

    /** A single slow action should fail fast rather than eat the test budget. */
    actionTimeout: 15_000,
    navigationTimeout: 45_000,

    /**
     * Ask the page for its reduced-motion presentation. This is an
     * accessibility preference the site is expected to honour, and it also
     * removes a class of flake: Playwright will not click an element whose
     * bounding box is still changing between animation frames.
     */
    reducedMotion: 'reduce',

    viewport: { width: 1440, height: 900 },
    locale: 'en-US',
    timezoneId: 'UTC',
    ignoreHTTPSErrors: false,
  },

  projects: [
    {
      /**
       * Real Google Chrome, not Playwright's bundled Chromium.
       *
       * Chosen as the single default because it is the browser the site's
       * actual users run: it ships the proprietary codecs and components the
       * open-source build omits, so what the suite sees is what a visitor
       * sees. CI installs it with `playwright install --with-deps chrome`.
       *
       * Deliberately the ONLY project. A second Chromium project doubled
       * every run's wall-clock for no extra signal — both are Blink, and the
       * one divergence that mattered (which build Cloudflare challenges) is
       * not a property of Product Hunt worth regression-testing.
       */
      name: 'chrome',
      use: { ...devices['Desktop Chrome'], channel: 'chrome' },
    },
  ],
});

/**
 * Shared E2E helpers.
 *
 * Three jobs that every spec needs and none should duplicate:
 *   1. Surviving Product Hunt's bot challenge honestly.
 *   2. Dismissing a consent overlay only when one is actually present.
 *   3. Opening a product page without depending on a click landing on a
 *      card that is still moving.
 */

import { expect, test, type Page, type Response } from '@playwright/test';

/**
 * Product Hunt is fronted by Cloudflare. An automated browser is served an
 * interstitial challenge instead of the page (HTTP 403, document title
 * "Just a moment...").
 *
 * This is the site owner's deliberate control. The correct engineering
 * response is to report it, not to defeat it, so the suite detects the
 * challenge and SKIPS with an explicit reason.
 *
 * Why skip rather than fail: a failure asserts "Product Hunt is broken",
 * which is untrue and would train the team to ignore a red suite. A skip
 * with a reason asserts "this check could not be performed" — which is
 * exactly what happened. CI then shows honestly how much coverage was lost.
 */
const CHALLENGE_TITLE = /just a moment|attention required|checking your browser/i;

function looksChallenged(title: string, url: string): boolean {
  return CHALLENGE_TITLE.test(title) || url.includes('__cf_chl');
}

/**
 * How long to let Cloudflare's own verification finish before giving up.
 *
 * This window exists because of a real bug found in an earlier version of
 * this helper. The challenge page renders in stages:
 *
 *     "Performing security verification"
 *     "Verification successful. Waiting for www.producthunt.com to respond"
 *
 * The old code read the title immediately at `domcontentloaded`, saw
 * "Just a moment...", and skipped before the verification had a chance to
 * complete — so a run that would have succeeded was reported as blocked.
 * That produced a confusing mix of passes and skips across runs.
 *
 * This is NOT a bypass. Nothing here spoofs a fingerprint, patches the
 * browser, or answers a challenge. It waits for a navigation the browser is
 * already performing, which is what any client does.
 */
const CHALLENGE_SETTLE_MS = 20_000;

async function waitOutChallenge(page: Page): Promise<void> {
  await page
    .waitForFunction(
      (pattern: string) => !new RegExp(pattern, 'i').test(document.title),
      CHALLENGE_TITLE.source,
      { timeout: CHALLENGE_SETTLE_MS, polling: 250 },
    )
    // Timing out here is an expected outcome, not an error: it means the
    // challenge held. The caller decides what to do, via looksChallenged().
    .catch(() => undefined);
}

/**
 * RECORDED MODE — `bun run test:e2e:recorded`
 *
 * Replays a HAR captured by a human in their ordinary browser
 * (DevTools -> Network -> "Save all as HAR with content"). Playwright serves
 * every request from that file, so Cloudflare is never contacted at all.
 *
 * This is not a bypass either: no request reaches Product Hunt. It is the
 * same principle as a cassette in API testing, and it is how this suite's
 * locators can be verified deterministically against real markup.
 *
 * `notFound: 'abort'` keeps the replay strictly offline. Anything missing
 * from the recording fails loudly rather than silently falling through to
 * the network, which would reintroduce both the challenge and the flakiness.
 */
const HAR_PATH = process.env['PH_HAR'];

/** Each test gets a fresh page; this stops double-registration within one. */
const harEnabledPages = new WeakSet<Page>();

async function enableHarReplay(page: Page): Promise<void> {
  if (HAR_PATH === undefined || harEnabledPages.has(page)) return;
  await page.routeFromHAR(HAR_PATH, { update: false, notFound: 'abort' });
  harEnabledPages.add(page);
}

/**
 * Navigate to `path`, give any challenge a bounded chance to clear, and skip
 * the current test if it did not. Returns the navigation response for callers
 * that want to assert on it.
 */
export async function gotoOrSkip(page: Page, path: string): Promise<Response | null> {
  // Must be registered before navigation, or the first request escapes.
  await enableHarReplay(page);

  const response = await page.goto(path, { waitUntil: 'domcontentloaded' });
  const status = response?.status() ?? 0;

  if (looksChallenged(await page.title(), page.url())) {
    await waitOutChallenge(page);
  }

  const title = await page.title();
  const challenged = looksChallenged(title, page.url());

  test.skip(
    challenged,
    `Cloudflare bot challenge held for "${path}" (HTTP ${status}, title "${title}") ` +
      `after ${CHALLENGE_SETTLE_MS / 1000}s. Not a product defect — ` +
      'see docs/exploratory-testing.md. Run `bun run test:e2e:recorded` with a ' +
      'human-captured HAR to verify these locators offline.',
  );

  return response;
}

/**
 * Dismiss a cookie/consent overlay **only when one is present**.
 *
 * Note the deliberate `count()` before `isVisible()`: this must not spend the
 * test's time budget waiting for a banner that may never appear. No arbitrary
 * timeout is involved either way.
 */
export async function dismissConsentIfPresent(page: Page): Promise<void> {
  const consentButton = page
    .getByRole('button', { name: /accept|agree|got it|allow all/i })
    .first();

  if ((await consentButton.count()) > 0 && (await consentButton.isVisible())) {
    await consentButton.click();
    await expect(consentButton).toBeHidden();
  }
}

/**
 * The site's primary navigation.
 *
 * Addressed by its accessible name rather than by position. The page exposes
 * more than one navigation landmark, so `.first()` was an assumption about
 * document order; "Main Navigation" is a contract the site publishes to
 * screen readers, and it is the same thing an assistive-tech user relies on.
 */
export function primaryNav(page: Page) {
  return page.getByRole('navigation', { name: /main navigation/i });
}

/**
 * The page's main content region.
 *
 * Everything that asserts on page *content* goes through this, and that is
 * not stylistic. The site's header contains a mega-menu holding dozens of
 * links that match the same href patterns as the real content — for example
 * `/categories/ai-workflow-automation` appears both in the collapsed menu
 * and in the page body. An unscoped `a[href^="/categories/"]`.first() picks
 * the menu copy, because it comes first in document order, and then fails
 * `toBeVisible()` because the menu is closed:
 *
 *     28 x locator resolved to <a href="/categories/ai-workflow-automation">
 *          - unexpected value "hidden"
 *
 * That produced an intermittent failure that looked like site flakiness and
 * was really an unscoped selector. Scoping to the `main` landmark is both
 * the fix and the more semantic locator.
 */
export function mainContent(page: Page) {
  return page.getByRole('main');
}

/** Every product card in the page's main content. */
export function productLinks(page: Page) {
  return mainContent(page).locator('a[href^="/products/"]');
}

/**
 * Open the first product on the board and return its slug path.
 *
 * Reads the href and navigates, rather than clicking the card. That is a
 * deliberate response to observed behaviour, not a shortcut:
 *
 *     locator resolved to <a href="/products/revolte">...</a>
 *     attempting click action
 *       - waiting for element to be visible, enabled and stable
 *     TimeoutError: locator.click: Timeout 15000ms exceeded
 *
 * Playwright requires an element to report the same bounding box across two
 * consecutive animation frames before it will click. The homepage feed does
 * not reach that rest state within 15s. The link itself is perfectly valid —
 * it resolved — so the click was never the thing under test here. These
 * tests assert that a product page opens and renders, and navigating by the
 * link's own href tests exactly that, deterministically.
 *
 * `navigation.spec.ts` still exercises a real click, so click-through
 * coverage is not lost.
 */
export async function openFirstProduct(page: Page): Promise<string> {
  const first = productLinks(page).first();
  await expect(first).toBeVisible();

  const href = await first.getAttribute('href');
  expect(href, 'homepage product card should carry an href').toBeTruthy();

  await page.goto(href as string, { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(/\/products\/[^/]+/);

  return href as string;
}

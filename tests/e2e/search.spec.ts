import { expect, test } from '@playwright/test';

import { dismissConsentIfPresent, gotoOrSkip } from './helpers.ts';

/**
 * Search: P1. Reachable without authentication, via /search?q=<term>.
 *
 * The search term is deliberately a long-established product ("notion") rather
 * than a trending one, so the test does not depend on what launched today.
 */
test.describe('Search', () => {
  const term = 'notion';

  test('returns results for a well-known product query', async ({ page }) => {
    await gotoOrSkip(page, `/search?q=${term}`);
    await dismissConsentIfPresent(page);

    await expect(page).toHaveURL(new RegExp(`/search\\?q=${term}`));

    // Relevance check that cannot pass on an empty page: at least one result
    // must mention the term. Case-insensitive, because the rendered casing is
    // a presentation choice, not a contract.
    const match = page.getByText(new RegExp(term, 'i')).first();
    await expect(match).toBeVisible();
  });

  test('handles a query that matches nothing without erroring', async ({ page }) => {
    // Reliability check: a zero-result search is a normal state, not a 500.
    const response = await gotoOrSkip(page, '/search?q=zzzqqxnonexistentproduct123');
    await dismissConsentIfPresent(page);

    if (response !== null) {
      expect(response.status()).toBeLessThan(500);
    }
    // The page must still render its own chrome rather than an error page.
    await expect(page.getByRole('navigation').first()).toBeVisible();
  });
});

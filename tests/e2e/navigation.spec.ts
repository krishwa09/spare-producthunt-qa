import { expect, test } from '@playwright/test';

import { dismissConsentIfPresent, gotoOrSkip, mainContent, primaryNav } from './helpers.ts';

/**
 * Navigation: P1. Discovery failures cost makers traffic silently — nothing
 * errors, visitors simply never arrive.
 */
test.describe('Primary navigation', () => {
  test('exposes the main public sections in the header', async ({ page }) => {
    await gotoOrSkip(page, '/');
    await dismissConsentIfPresent(page);

    const nav = primaryNav(page);
    await expect(nav).toBeVisible();

    // Matched by ACCESSIBLE NAME and exactly, verified against the live
    // accessibility tree:
    //     link "Best Products" -> /categories
    //     link "Launches"      -> /leaderboard/daily/...
    //     link "Community"     -> /forums
    //
    // An earlier version used a loose substring match on text, and
    // 'Community' silently resolved to "Social & Community" inside a
    // collapsed dropdown — an element that is present but hidden. Exact
    // role+name matching is what a user (and a screen reader) actually
    // perceives, and it cannot drift onto a menu item.
    for (const label of ['Best Products', 'Launches', 'Community']) {
      await expect(nav.getByRole('link', { name: label, exact: true })).toBeVisible();
    }
  });

  test('navigates from the header to the categories page', async ({ page }) => {
    await gotoOrSkip(page, '/');
    await dismissConsentIfPresent(page);

    await primaryNav(page).getByRole('link', { name: /best products/i }).first().click();

    // Assert the destination by URL and by content, so a redirect to a generic
    // page or an empty render would both be caught.
    await expect(page).toHaveURL(/\/categories/);
    await expect(
      page.getByRole('heading', { name: /categor/i }).first(),
    ).toBeVisible();

    // The destination must actually be populated, not an empty shell.
    // Scoped to `main`: the header mega-menu carries the same hrefs while
    // collapsed, and an unscoped match resolves to a hidden menu item.
    await expect(
      mainContent(page).locator('a[href^="/categories/"]').first(),
    ).toBeVisible();
  });
});

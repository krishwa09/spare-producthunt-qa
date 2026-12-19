import { expect, test } from '@playwright/test';

import { dismissConsentIfPresent, gotoOrSkip, productLinks } from './helpers.ts';

/**
 * Homepage: the P0 surface. If the daily leaderboard does not render, the
 * product's core promise is broken for every maker launching that day.
 */
test.describe('Homepage', () => {
  test('renders the daily launch leaderboard', async ({ page }) => {
    await gotoOrSkip(page, '/');
    await dismissConsentIfPresent(page);

    // Identity of the page, not a cosmetic string match.
    await expect(page).toHaveTitle(/Product Hunt/i);

    // The leaderboard section must exist. Asserting on the heading rather
    // than a CSS class keeps the test tied to what a user actually perceives.
    //
    // The section heading is a level-2 "Today" — confirmed from the live
    // accessibility tree. The level is pinned deliberately: product cards
    // below it are level-3 headings bearing product names, and an unpinned
    // match would be satisfied by whichever product happened to rank first.
    await expect(
      page.getByRole('heading', { name: /^today$/i, level: 2 }),
    ).toBeVisible();

    // At least one launch must be listed. We assert the invariant ("the board
    // is not empty") and never which product is on it — rankings change daily.
    await expect(productLinks(page).first()).toBeVisible();
    expect(await productLinks(page).count()).toBeGreaterThan(0);

    // An anonymous visitor must always have a route to authenticate. Matching
    // link OR button avoids over-specifying how the control is implemented.
    const signInLink = page.getByRole('link', { name: /^sign in$/i });
    const signInButton = page.getByRole('button', { name: /^sign in$/i });
    expect((await signInLink.count()) + (await signInButton.count())).toBeGreaterThan(0);
  });
});

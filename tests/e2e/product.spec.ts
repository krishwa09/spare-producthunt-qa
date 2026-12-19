import { expect, test } from '@playwright/test';

import { dismissConsentIfPresent, gotoOrSkip, openFirstProduct } from './helpers.ts';

/**
 * Product detail: P0. This is the page a maker sends their audience to.
 *
 * Every test here discovers its product at runtime from the homepage.
 * Hardcoding a slug would couple the suite to one product that can be
 * renamed, unlisted, or simply drop off the board.
 */
test.describe('Product detail page', () => {
  test('opens a product detail page from a homepage card', async ({ page }) => {
    await gotoOrSkip(page, '/');
    await dismissConsentIfPresent(page);

    // Asserts the URL contract internally; returns the slug path it followed.
    const href = await openFirstProduct(page);
    expect(href).toMatch(/^\/products\/[^/]+/);

    // A detail page must have a primary heading; an empty shell would not.
    await expect(page.getByRole('heading').first()).toBeVisible();
  });

  test('displays core product information on the detail page', async ({ page }) => {
    await gotoOrSkip(page, '/');
    await dismissConsentIfPresent(page);
    await openFirstProduct(page);

    // Name: the heading must be non-empty. Asserting on content length rather
    // than a specific name keeps this valid for whatever is ranked today.
    const heading = page.getByRole('heading').first();
    await expect(heading).toBeVisible();
    expect((await heading.innerText()).trim().length).toBeGreaterThan(0);

    // An outbound route to the product itself is the page's core purpose.
    const visitLink = page.getByRole('link', { name: /visit( website)?/i });
    expect(await visitLink.count()).toBeGreaterThan(0);
  });

  test('requires authentication before an anonymous visitor can comment', async ({
    page,
  }) => {
    await gotoOrSkip(page, '/');
    await dismissConsentIfPresent(page);
    await openFirstProduct(page);

    // The authorisation boundary observed from the outside: an unauthenticated
    // visitor is told to log in rather than handed a working comment box.
    // Asserting the prompt exists is the safe form of this check — it needs no
    // account and performs no write.
    const loginPrompt = page.getByText(/log ?in to comment|sign ?in to comment/i).first();
    await expect(loginPrompt).toBeVisible();
  });
});

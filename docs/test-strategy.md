# Test Strategy — Product Hunt

**Scope:** public web surface (`www.producthunt.com`) and public GraphQL API (`api.producthunt.com/v2/api/graphql`).
**Out of scope:** authenticated user flows beyond my own account, mutations, payments, admin tooling, mobile apps.

## 1. Product understanding

Product Hunt is a daily launch leaderboard. Makers post products; the community upvotes, comments and
follows topics. Revenue depends on launch-day attention being credible, so the ranking and the launch
page are the product. The API is a read-only GraphQL surface over the same data, gated by OAuth with
`public` / `private` / `write` scopes, rate-limited by query *complexity* (6250 points / 15 min) rather
than request count.

## 2. Critical user journeys

1. Visitor lands on the homepage and sees today's ranked launches. **Revenue-critical.**
2. Visitor opens a product detail page and reads its description, maker and votes.
3. Visitor searches or browses categories to find a product.
4. Visitor is correctly prompted to sign in when they try to upvote or comment.
5. Integrator authenticates to the API and queries posts.

## 3. Risk-based prioritisation

| Priority | Area | Why |
|---|---|---|
| **P0 — blocks release** | Homepage renders a ranked launch list; product detail page loads; API rejects absent/invalid tokens | If the leaderboard is empty or a launch page 404s, the core promise is broken on the one day a maker gets. An auth bypass is a breach. |
| **P1 — blocks release** | Navigation between public sections; search returns results; GraphQL returns correct shape for valid queries | Discovery failures silently cost makers traffic and are hard to spot in monitoring. |
| **P2 — fix fast, don't block** | Error-message quality, rate-limit headers, cross-browser rendering | Degrades trust and integrator experience but has a workaround. |
| **P3 — later** | Cosmetic layout, non-critical copy, secondary pages (Changelog, Stories) | Low blast radius. |

**Test first:** the unauthenticated API contract and the homepage render. Both are cheap, deterministic
and catch the highest-severity failures.
**Test later:** visual regression, deep category taxonomy, personalisation.

## 4. Functional testing

Playwright E2E against Google Chrome, using semantic locators (`getByRole`, `getByText`) so tests assert what
a user perceives rather than how the DOM is built. Every test is independent and makes **no assumption
about which products rank where** — rankings change daily, so assertions target structure and
invariants ("a ranked list exists, its items link to detail pages"), never specific product names.

## 5. API testing

Bun's test runner with native `fetch` through one small typed client. The suite distinguishes three
failure classes that are routinely conflated: **HTTP errors** (401, 429), **GraphQL errors** (HTTP 200
with a populated `errors` array), and **successful responses carrying application-level errors**.
Coverage: valid query, invalid field, malformed JSON, missing token, invalid token, variable validation.

## 6. Authentication and authorisation

Verify that no token and a malformed token are both refused, that the refusal reveals nothing about
internals, and that a `public`-scope token cannot reach `private` data. Mutations are **not** exercised:
this is production and write scope is not granted. Only my own account is used.

## 7. Security and data privacy

Checked, not assumed: introspection exposure, error verbosity, security headers, CORS, and whether
public queries leak personal data such as user emails. A missing header is reported as a hardening
observation, not a vulnerability. Anything unreproducible is recorded as unverified.

## 8. Performance and reliability

Out of scope for load testing — this is someone else's production. Instead the suite observes the
rate-limit headers (`X-Rate-Limit-Remaining`, `-Reset`) that the API returns anyway, and keeps its own
request volume minimal and parallelism capped.

## 9. Cross-browser testing

Google Chrome as the single per-PR target: it is what the site's users run, and the bundled-Chromium
project was removed after measurement showed it doubled wall-clock for no additional signal. WebKit
and Firefox would be added as a nightly matrix, not per-PR: Product Hunt is a content site where
engine-specific breakage is rare and slow-moving.

## 10. CI/CD integration

GitHub Actions on push and PR. Type-check gates the run, then API tests (fast, deterministic), then E2E.
Tests needing a token **skip rather than fail** when the secret is absent, so forks and Dependabot PRs
stay green. Reports and failure traces upload as artifacts; secrets are never echoed.

## 11. Production monitoring

The same API smoke query and homepage check should run as scheduled synthetics every 5–15 minutes from
multiple regions, alerting on the P0 invariants only. Launch-day traffic peaks are the window where
regressions do the most damage, so synthetic frequency should rise around the daily 00:01 PT reset.

## 12. Known environmental constraint

Product Hunt sits behind Cloudflare bot protection. Automated browsers are served an interstitial
challenge (HTTP 403, "Just a moment…"). This is working as intended by the site owner and is documented
in `exploratory-testing.md`. The challenge is staged and self-resolving: the suite waits, bounded, for
Cloudflare's own verification to finish, and all 8 E2E tests pass from a developer machine. It is not
evaded. Because the decision depends on client fingerprint and IP reputation, a CI runner may still be
challenged — those tests then skip with a reason rather than fail, and the skip count is the signal to
alert on.

# Product Hunt QA Automation

A compact, CI-ready QA framework for [Product Hunt](https://www.producthunt.com/): Playwright E2E
tests for the public website and Bun-based contract tests for the public GraphQL API, plus a written
test strategy, exploratory findings and a security assessment.

Built as an SDET take-home for **Spare**.

> **Read this first.** Product Hunt sits behind Cloudflare bot protection. The suite does **not**
> evade it: it waits, bounded, for Cloudflare's own verification to finish, and if the challenge
> holds it **skips with a stated reason** rather than failing. From this machine the challenge
> clears and all 8 E2E tests pass; from a CI runner's datacenter IP it may not, and the suite will
> say so plainly instead of going red. See [Known limitations](#known-limitations).

---

## 1. Tech stack

| Concern | Choice | Why |
|---|---|---|
| Runtime & package manager | **Bun 1.4** | One tool for install, run and test. Executes TypeScript directly — no build step, no `ts-node`. Loads `.env` natively, so no `dotenv` dependency. |
| Language | **TypeScript 5.9**, strict | Catches contract drift at author time. No `any` anywhere in the suite. |
| E2E | **Playwright 1.66** | Auto-waiting removes the main cause of flaky UI tests; traces make CI failures diagnosable. |
| API | **Native `fetch`** + a hand-written client | The whole client is ~160 lines. Apollo or `graphql-request` would add weight and hide the HTTP-vs-GraphQL error distinction this suite is built to expose. |
| API test runner | **`bun:test`** | Built in, Jest-compatible API, fast. |
| CI | **GitHub Actions** | |

## 2. Architecture

Three ideas carry the design.

**One client, two failure dimensions.** `GraphQLClient.execute()` never throws on a protocol failure.
It returns a `GraphQLResult<T>` that keeps HTTP status and GraphQL errors separate, so a test can
assert *which* layer rejected a request:

```ts
result.httpOk === false                      // transport/auth failure: 401, 429, 5xx
result.httpOk === true  && result.hasErrors  // GraphQL error inside an HTTP 200
result.httpOk === true  && !result.hasErrors // success; result.data is populated
```

Conflating these is the single most common defect in API test suites. A test that only asserts "it
failed" passes equally when the server returns 500 and when it returns a correct validation error.

**Tests skip rather than fail when a precondition is absent.** No API token, or a bot challenge on the
web surface, produces a *skip with a stated reason* — not a red build. A suite that is red for
environmental reasons trains the team to ignore it.

**No abstraction without a second caller.** There is no page-object layer, no fixture factory, no DI
container. Two helpers exist (`gotoOrSkip`, `dismissConsentIfPresent`) because every spec needs them.
Everything else is written inline where it is read.

### Folder structure

```
spare-producthunt-qa/
├── docs/
│   ├── test-strategy.md          Risk-based strategy, one page
│   ├── exploratory-testing.md    Findings with evidence and status
│   └── security-assessment.md    Security observations, risk-rated
├── tests/
│   ├── e2e/
│   │   ├── helpers.ts            Challenge guard + consent handling
│   │   ├── home.spec.ts          Leaderboard renders, sign-in entry point
│   │   ├── navigation.spec.ts    Header nav, categories, deep links
│   │   ├── search.spec.ts        Results, tabs, empty-result handling
│   │   └── product.spec.ts       Card → detail, core info, auth boundary
│   └── api/
│       ├── types.ts              Transport + domain types
│       ├── graphql-client.ts     Reusable typed client
│       └── graphql.spec.ts       8 API tests
├── .github/workflows/tests.yml
├── playwright.config.ts
├── bunfig.toml · tsconfig.json · package.json
└── .env.example
```

---

## 3. Setup

### Prerequisites

- macOS, Linux or WSL2
- Bun 1.4+ (installed below)
- Git

### Install Bun

```bash
# macOS (Homebrew)
brew install oven-sh/bun/bun

# Any platform
curl -fsSL https://bun.sh/install | bash

bun --version   # expect 1.4.x or newer
```

### Install dependencies and browsers

```bash
cd spare-producthunt-qa
bun install
bunx playwright install --with-deps chrome
```

### Environment

```bash
cp .env.example .env
```

Then edit `.env`. To run the authenticated API tests you need a developer token:

1. Sign in at [producthunt.com](https://www.producthunt.com/).
2. Go to **<https://www.producthunt.com/v2/oauth/applications>**.
3. Create an application, then copy its **Developer Token**.
4. Put it in `.env` as `PRODUCT_HUNT_API_TOKEN=...`.

`.env` is git-ignored. **No token is required** to run the suite — the four authentication-boundary
tests run without one, and the rest skip. The E2E suite needs no token at all.

---

## 4. Running the tests

```bash
bun run typecheck        # TypeScript strict checks (tsc --noEmit)

bun run test:api         # GraphQL API tests (Bun test runner)
bun run test:e2e         # Playwright E2E, headless
bun run test:e2e:headed  # ...with a visible browser

bun run test             # typecheck → API → E2E
bun run report           # open the Playwright HTML report
```

Useful variations:

```bash
bunx playwright test tests/e2e/home.spec.ts        # one file
bunx playwright test -g "leaderboard"              # one test by name
bunx playwright test --debug                       # step through in Inspector
bun test tests/api --watch                         # re-run API tests on save
```

Reports land in `playwright-report/`; failure traces, screenshots and video in `test-results/`.
Open a trace with `bunx playwright show-trace test-results/<path>/trace.zip`.

---

## 5. Current results

Verified by running the commands above on 2026-12-18:

```
$ bun run typecheck
(clean, exit 0)

$ bun test tests/api          # with a developer token in .env
 8 pass
 0 fail
 68 expect() calls
 Ran 8 tests across 1 file. [4.48s]

$ bunx playwright test
 8 passed (22.7s)
```

All 8 API tests run against the **live** Product Hunt endpoint and pass. Without a token in `.env`,
3 still pass (the authentication boundary, malformed input, transport headers) and 5 skip.

All 8 E2E tests run against the **live** site and pass. Stability was measured, not assumed: after
the final locator fix the suite ran green **six consecutive times** (21.9s / 25.5s / 23.5s / 23.8s /
24.0s / 22.7s). An earlier four-run green streak is *not* claimed as evidence, because a seventh run
then failed and exposed a genuinely unscoped selector — the fix for which is described in
`docs/exploratory-testing.md` (EX-01). Every locator is confirmed against the real accessibility
tree. See [Known limitations](#known-limitations) for what this does *not* cover.

---

## 6. Summary of findings

Full detail in [`docs/exploratory-testing.md`](docs/exploratory-testing.md) and
[`docs/security-assessment.md`](docs/security-assessment.md). **No vulnerabilities were found.**

| ID | Finding | Status | Risk |
|---|---|---|---|
| EX-06 / SEC-02 | GraphQL auth errors omit the spec-required `message` field, so standard clients render `undefined` | Confirmed | Low |
| SEC-06 | Wildcard CORS allows the `authorization` header from any origin — not a CSRF vector, but invites tokens in browser code | Confirmed | Low |
| EX-04 | Product-card vote/comment counts render as unlabelled bare integers | Observed, not confirmed in DOM | Low |
| EX-08 | `GET` on the GraphQL endpoint returns 404 rather than 405 | Confirmed | Informational |
| SEC-04 | `x-runtime` exposes server processing time | Confirmed | Informational |
| SEC-05 | HSTS `max-age` is 30 days, below preload-list expectations | Confirmed | Informational |
| EX-01 / SEC-08 | Cloudflare bot protection blocks automated browsers | Confirmed | Control working as intended |
| EX-02 | The block is client-dependent — some automated clients get HTTP 200 | Inconsistency, cause not investigated | Informational |
| EX-09 | API has no `search` query despite search being a headline site feature | Confirmed | Informational |
| SEC-03 | Introspection is enabled for any authenticated client (49 types) — but the schema is already published, so this discloses nothing new | Confirmed | Low |
| SEC-01, 05, 07, 09 | Auth enforcement, security headers, no email in schema, rate-limit accounting | Verified working | None |

Rate-limit accounting is confirmed working: the full suite plus an introspection query consumed
**1300 of 6250** complexity points in one window, proving the counter tracks complexity rather than
request count.

Explicitly **unverified by choice**: rate-limit *enforcement* at the 429 boundary, and the runtime
redaction boundary on other users' profile fields. Closing either gap would mean exhausting a
production quota or probing another user's data.

---

## 7. Architecture decisions and trade-offs

**Hand-written GraphQL client over a library.** Costs me caching and request batching, which this
suite does not need. Buys full visibility into status codes, headers and error envelopes — the exact
things under test. A library would also have normalised away Product Hunt's non-standard auth error
shape, hiding finding EX-06.

**Hand-written types over codegen.** Codegen needs introspection, which needs a token, which would
make the type layer un-buildable without a secret. For ~10 fields, hand-written types are clearer and
have no toolchain cost. At 50+ fields I would switch.

**Skip-on-missing-precondition over fail.** Keeps forks and Dependabot PRs green and makes lost
coverage visible in the run summary instead of buried in a stack trace. Risk: a skip can hide
permanent breakage, so the CI step prints *why* authentication was skipped, and a real pipeline should
alert if the skip count rises.

**Google Chrome, single project.** Chrome rather than bundled Chromium, because it is what the
site's users actually run. A second Chromium project was removed after measurement: it doubled
wall-clock for no additional signal — both are Blink, and the one divergence observed (which build
Cloudflare challenges) is a property of the bot-protection vendor, not of Product Hunt, so it is not
worth regression-testing. Firefox and WebKit belong in a nightly matrix, not on every PR.

**Runtime discovery over hardcoded fixtures.** The product-detail tests follow whatever product is
ranked first today, and the single-post API test derives its slug from a list query. Nothing in the
suite hardcodes a product name, slug or vote count, because all of them change daily.

**Not evading bot protection.** The decision with the biggest cost to this deliverable. Techniques to
defeat the challenge exist and are widely published. Using them would mean circumventing a security
control a site owner deliberately deployed, on a production system I do not own — and would be a poor
signal to a security-first company. I documented the constraint instead.

---

## 8. Known limitations

1. **E2E reliability depends on where it runs.** All 8 tests pass from a developer machine, repeatedly. Cloudflare's decision is driven by client fingerprint and IP reputation, so a CI runner may still be challenged — in which case the affected tests skip with a reason and the build stays green-but-honest. The skip count is the number to watch; a real pipeline should alert when it rises. I did not attempt to make CI look like a developer machine, because that is the evasion I declined to do.
2. **API coverage is 8 tests against a read-only `public` scope.** No mutation, pagination-walk or multi-user authorisation testing. Contributors without a token see 5 of 8 skip.
3. **One browser engine, one viewport.** No mobile, no cross-browser, no visual regression, no accessibility audit.
4. **No rate-limit or load testing**, by design — it would mean abusing production.
5. **Mutations entirely untested.** Production system, write scope not granted.
6. **Product Hunt's terms state the API must not be used for commercial purposes.** This project is an interview exercise; a commercial deployment would need their permission.
7. **No test-data management or seeding** — unavoidable when testing someone else's production system, and the reason every assertion targets invariants rather than values.

## 9. What I would improve with more time

- **Resolve the E2E execution gap properly** — by requesting an allow-listed test identity or staging host from Product Hunt, which is how this is solved in a real engagement, rather than by fighting the control.
- **Record-and-replay fixtures** (Playwright's `page.route` with saved HAR) so locator logic is verifiable deterministically in CI, with a scheduled job against production to catch real drift.
- **Schema-drift detection**: a scheduled introspection diff that fails when a queried field changes type or disappears, which is the failure mode hand-written types cannot catch.
- **Contract tests for pagination**: walk two pages with `endCursor` and assert no overlap and no gaps — the classic Relay cursor bug.
- **Accessibility checks** with `@axe-core/playwright`, starting with the unlabelled counters in EX-04.
- **Flakiness tracking**: store results over time and quarantine tests whose pass rate drops, instead of blanket retries.
- **Nightly cross-browser matrix** (WebKit, Firefox, mobile viewports) separate from the per-PR run.

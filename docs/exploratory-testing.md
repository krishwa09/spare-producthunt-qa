# Exploratory Testing — Product Hunt

**Dates:** 2026-12-18
**Environment:** macOS 14, Google Chrome 160 via Playwright 1.66, Bun 1.4.5, `curl` 8.x
**Surfaces:** `www.producthunt.com`, `api.producthunt.com/v2/api/graphql`, `api.producthunt.com/v2/docs`

## How to read this

Every row is classified honestly:

| Status | Meaning |
|---|---|
| **Confirmed** | Reproduced by me, with the command and output recorded below. |
| **Observed inconsistency** | Real difference in behaviour, cause not established. |
| **Potential risk** | Reasoned concern, **not** reproduced as a defect. |
| **Not tested** | Named explicitly so the gap is visible. |

I did not test logged-in flows, mutations, payments or any other user's data.

---

## EX-01 — Automated browsers are served a Cloudflare challenge that self-resolves

| | |
|---|---|
| **Feature** | Homepage, automated access |
| **Steps** | `bunx playwright test`, navigating to `https://www.producthunt.com/` |
| **Expected** | Page renders, or a documented block response |
| **Actual** | Initial `HTTP 403`, title `Just a moment...`. The challenge then runs its own JS check and, in Google Chrome, **releases to the real page within ~20s**. In the Chromium headless shell it does not clear within 45s. |
| **Status** | **Confirmed** — reproduced repeatedly in both directions |
| **Severity** | Not a product defect. A constraint on unattended E2E automation. |

**Evidence — the challenge is staged, not terminal**

Document titles observed in sequence on a single navigation:

```
"Just a moment..."
"Performing security verification"
"Verification successful. Waiting for www.producthunt.com to respond"
```

**Evidence — Chromium headless shell, challenge holds**

```
initial STATUS 403 TITLE "Just a moment..."
NEVER CLEARED            # waitForFunction, 45s budget, 250ms polling
```

**Evidence — Google Chrome, challenge clears**

```
$ bunx playwright test --reporter=line
  8 passed (18.4s)       # four consecutive runs: 18.4s / 23.3s / 23.6s / 32.5s
```

**Notes.** This is Cloudflare bot management behaving as Product Hunt configured it — correct
behaviour, not a bug. I deliberately did **not** attempt to evade it: no fingerprint spoofing, no
stealth plugin, no CAPTCHA-solving service. The suite waits for a verification the browser is
already performing and gives up honestly if it does not complete.

**A real bug this exposed — in the test suite, not the product.** The first version of
`gotoOrSkip()` read `document.title` immediately at `domcontentloaded`, saw `"Just a moment..."`,
and skipped *before* the verification had a chance to finish. Runs therefore produced an unstable
mix of passes and skips that looked like site flakiness and was in fact a race in my own helper.
Fixed by polling for up to 20s before deciding. This is worth recording because the misdiagnosis
cost more time than the fix: **the automation was lying about the product.**

**A second self-inflicted bug, same lesson.** Once the site loaded, two assertions failed
intermittently against hidden elements. Product Hunt's header holds a collapsed mega-menu whose
links share the href patterns of real page content, so an unscoped selector resolves to the menu
copy first:

```
28 x locator resolved to <a href="/categories/ai-workflow-automation">
     - unexpected value "hidden"
```

The same href also appears in the page body, under the `main` landmark. A loose text match on
`'Community'` failed the same way, resolving to `"Social & Community"` inside that menu. Both were
fixed by addressing content through `getByRole('main')` and matching links by exact accessible
name. **Neither was a Product Hunt defect** — but both presented as site flakiness for a while,
which is exactly how a fragile locator wastes a team's time.

---

## EX-02 — Block is client-dependent, not blanket

| | |
|---|---|
| **Feature** | Homepage, varying clients |
| **Steps** | Same URL requested with (a) `curl -A "Mozilla/5.0"`, (b) Playwright Chromium headless shell, (c) a plain HTTP fetch client |
| **Expected** | Consistent treatment |
| **Actual** | (a) `403`; (b) `403` + challenge; (c) `200` with the full page body |
| **Status** | **Observed inconsistency** — cause not established |
| **Severity** | Informational |

**Why it matters.** The gate is not "all non-browsers are blocked". Content is reachable by some
automated clients and not others. I have **not** determined the discriminating signal and will not
probe for it — that enquiry is indistinguishable from looking for a bypass.

---

## EX-03 — Public site content and structure (via HTTP fetch)

| | |
|---|---|
| **Feature** | Homepage, categories, search, product detail |
| **Status** | **Confirmed** (content retrieved, HTTP 200 on all four) |
| **Severity** | N/A — baseline for locator design |

Verified facts used to write the E2E specs:

- Header nav: `Best Products`, `Launches`, `Community`, `Read`, `MCP`, `Advertise`, plus `Subscribe` and `Sign in`.
- Homepage sections: `Top Products Launching Today`, `Trending Forum Threads`, `Yesterday's Top Products`, `Last Week's Top Products`, `Last Month's Top Products`.
- **Product detail URL pattern is `/products/<slug>`, not `/posts/<slug>`.** A plausible assumption that would have produced a wholly broken suite.
- Search is at `/search?q=<term>` and is reachable without login; tabs are `Products`, `Launches`, `Users`, `Threads`.
- Categories at `/categories`, cards link to `/categories/<slug>`.
- Product page shows `Visit website`, an `Upvote` control with a points count, a day rank, and `Login to comment` for anonymous visitors.

---

## EX-04 — Vote and comment counts on product cards are unlabelled

| | |
|---|---|
| **Feature** | Homepage product card |
| **Steps** | Fetch homepage, inspect the first card's rendered text |
| **Expected** | Numeric metadata is distinguishable |
| **Actual** | Card renders two bare integers (e.g. `219` and `525`) with no adjacent visible label |
| **Status** | **Observed inconsistency** |
| **Severity** | Low — accessibility and testability concern |

**Why it matters.** A screen-reader user hears two unexplained numbers. For automation it means vote
count cannot be asserted by role and name. The values also changed between two fetches minutes apart
(`217`/`511` → `219`/`525`), which is expected for live data but confirms no count may be hardcoded in
a test. **Caveat:** this is from rendered text only. An `aria-label` or visually-hidden label may exist
in the DOM — I could not inspect the live DOM because of EX-01, so this is **not confirmed** as a
defect.

---

## EX-05 — Unauthenticated GraphQL requests are correctly refused

| | |
|---|---|
| **Feature** | GraphQL API authentication |
| **Steps** | `POST /v2/api/graphql` with `{"query":"{__typename}"}` and no `Authorization` header |
| **Expected** | 401, no data |
| **Actual** | `HTTP 401`, `data: null`, error `invalid_oauth_token` |
| **Status** | **Confirmed** — automated as a passing test |
| **Severity** | None — correct behaviour |

```json
{"data":null,"errors":[{"error":"invalid_oauth_token","error_description":"Please supply a valid access token..."}]}
```

---

## EX-06 — Auth errors do not follow the GraphQL error specification

| | |
|---|---|
| **Feature** | GraphQL error envelope |
| **Steps** | Compare the auth-failure body against the GraphQL-over-HTTP spec |
| **Expected** | Each entry in `errors[]` carries a `message` field |
| **Actual** | Entries carry `error` and `error_description`; **no `message` field at all** |
| **Status** | **Confirmed** |
| **Severity** | Low — integrator-facing contract issue |

**Why it matters.** Every standard GraphQL client (Apollo, urql, graphql-request) reads
`error.message`. Against this endpoint they surface `undefined` on auth failure, so integrators see a
blank error and debug the wrong thing. This is a genuine interoperability defect, not a style nit.
It is handled explicitly in `tests/api/types.ts` via the `GraphQLOAuthError` type and `isOAuthError()`
guard — the client models both shapes rather than pretending the API is spec-compliant.

---

## EX-07 — Malformed request bodies are rejected cleanly

| | |
|---|---|
| **Feature** | Request parsing |
| **Steps** | `POST` with body `{ broken json ` |
| **Expected** | 4xx, no internal detail |
| **Actual** | `HTTP 400` with an **empty response body** |
| **Status** | **Confirmed** |
| **Severity** | None — good behaviour |

No parser message, stack trace or framework fingerprint. Exactly right.

---

## EX-08 — `GET` on the GraphQL endpoint returns 404

| | |
|---|---|
| **Steps** | `curl -X GET https://api.producthunt.com/v2/api/graphql` |
| **Expected** | 404 or 405 |
| **Actual** | `HTTP 404` |
| **Status** | **Confirmed** |
| **Severity** | Informational |

A `405 Method Not Allowed` with an `Allow` header would be more correct than `404`, which implies the
resource does not exist. Minor contract nit; no security impact.

---

## EX-09 — Documented schema contradicts a common assumption

| | |
|---|---|
| **Feature** | API schema |
| **Status** | **Confirmed** (from the published reference) |
| **Severity** | Informational |

There are exactly nine root queries: `collection`, `collections`, `comment`, `post`, `posts`, `topic`,
`topics`, `user`, `viewer`. Notably **there is no `search` query**, and `posts` has **no `query`
argument** — text search is not available through the API at all, despite being a headline feature of
the website. Integrators expecting parity will be surprised.

---

## Potential risks (reasoned, not reproduced)

- **R-1 — Rate limiting is complexity-based (6250 points / 15 min).** A deeply nested query could exhaust the budget in very few requests. I did **not** test this: deliberately burning an app's quota against production is the stress-testing I was asked to avoid.
- **R-2 — `User` fields are "redacted to protect privacy" per the docs.** The exact redaction boundary is unverified without a token.
- **R-3 — Daily rank is the product's core value.** Ranking correctness is untestable from outside and needs provider-side testing.

## Not tested

Authenticated/user-specific queries (no token at time of writing) · all mutations (production, and
write scope not granted) · the `comment`, `collection`, `collections`, `topic`, `user`, `viewer`
queries · pagination beyond the first page · OAuth authorization-code and PKCE flows · newsletter
signup · the MCP endpoint · mobile apps · accessibility audit · cross-browser (Chrome only) ·
load/performance.

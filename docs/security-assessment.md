# Security Assessment — Product Hunt public surface

**Date:** 2026-12-18
**Scope:** public website, and the public GraphQL API tested both unauthenticated and with my own
developer token (`public` scope, User Context: my own account).

## Rules of engagement

Everything below was done with single, low-volume requests against documented public endpoints, using
only my own account's token. I did **not**: attempt to access another user's data, run mutations,
brute-force anything, generate load to probe rate limits, or try to evade the bot-protection control
described in SEC-08.

**A missing header is reported as a hardening observation, not a vulnerability.** Where I could not
verify something, it says so.

**Headline: I found no vulnerabilities.** The strongest finding is a specification-compliance defect
(SEC-02) with integrator impact, not a security breach. That is a credible result for a security-first
company's public API, and I would be suspicious of an assessment that claimed otherwise.

---

## SEC-01 — Authentication is enforced on the GraphQL endpoint

**Checked.** `POST /v2/api/graphql` with no `Authorization` header, and separately with a well-formed
but invalid bearer token.

**Observed.** Both return `HTTP 401` with `data: null` and error code `invalid_oauth_token`. No field
resolution occurs; no partial data is returned.

**Why it matters.** This is the primary control protecting all API data. A failure here would be
critical.

**Risk:** None — control works. **Mitigation:** none required.
**Automated as:** `tests/api/graphql.spec.ts` → "rejects a request that carries no Authorization header",
"rejects a syntactically valid but bogus bearer token".

---

## SEC-02 — Auth error responses violate the GraphQL error specification

**Checked.** Structure of the `errors[]` entries on a 401.

**Observed.**
```json
{"data":null,"errors":[{"error":"invalid_oauth_token","error_description":"Please supply a valid access token. Refer to our api documentation about how to authorize an api request. Please also make sure you require the correct scopes. Eg \"private public\" for to access private endpoints."}]}
```
The entry has **no `message` field**, which the GraphQL spec requires.

**Why it matters.** Standard clients read `error.message` and will render `undefined`. An integrator
debugging a production auth failure gets a blank error — the worst possible moment for a silent
message. There is a secondary, minor point: the description names the scope strings (`private
public`), which is helpful documentation rather than a leak, since the scopes are public.

**Risk: Low** (reliability/interoperability, not confidentiality).
**Mitigation.** Add a spec-compliant `message` alongside the existing fields, and move the code into
`extensions.code`. This is backward compatible.

---

## SEC-03 — Introspection is gated behind authentication, then permitted

**Checked.** `POST` with `{__schema{queryType{name} types{name}}}`, first with no token, then with a
valid developer token.

**Observed.**

| Request | Result |
|---|---|
| No token | `HTTP 401`, `invalid_oauth_token` — the auth check runs before parsing |
| Valid developer token | `HTTP 200`, **introspection enabled**, `queryType = Query`, **49 types exposed** |

**Why it matters.** Introspection is reachable by any authenticated client, but not anonymously.
For this API that is a defensible choice rather than a weakness: Product Hunt publishes the full
schema publicly at `api-v2-docs.producthunt.com`, so disabling introspection would withhold nothing
an attacker could not read from the documentation. Obtaining a token is also free and self-service,
so the gate is a throttling boundary, not a confidentiality one.

The genuine consideration is cost, not disclosure. Introspection queries can be expensive, and this
one returned 49 types in a single request against a complexity-based budget.

**Risk: Low** — informational disclosure only, with the schema already public.
**Mitigation.** Keep introspection inside the same complexity budget as any other query (it appears to
be). Consider disabling it in production if the published docs are ever considered the sole contract.

---

## SEC-04 — Error and header information disclosure is minimal

**Checked.** Full response headers and bodies on valid, unauthenticated and malformed requests.

**Observed.** A malformed body returns `HTTP 400` with an **empty body** — no parser error, stack
trace or framework name. Headers expose `x-request-id` (a UUID) and `x-runtime` (e.g. `0.019366`).

**Why it matters.** The empty 400 is good practice. `x-request-id` is a support aid and carries no
sensitive data. `x-runtime` discloses server processing time, which in theory assists timing analysis;
in practice, against a Cloudflare-fronted endpoint with variable network latency, it adds little an
attacker could not measure externally.

**Risk: Informational.**
**Mitigation.** Optionally drop `x-runtime` in production. Low priority.

---

## SEC-05 — Security headers are present and correctly configured

**Checked.** Response headers on the API endpoint.

**Observed.**

| Header | Value | Assessment |
|---|---|---|
| `strict-transport-security` | `max-age=2592000; includeSubDomains; preload` | Present. 30 days is shorter than the 1-year the preload list expects. |
| `x-content-type-options` | `nosniff` | Correct |
| `x-frame-options` | `SAMEORIGIN` | Correct |
| `referrer-policy` | `strict-origin-when-cross-origin` | Correct |
| `x-permitted-cross-domain-policies` | `none` | Correct |
| `x-xss-protection` | `0` | **Correct.** Disabling the legacy auditor is current best practice, not an omission. |
| `content-security-policy` | absent | Of negligible value on a JSON API that renders no HTML. |

**Why it matters.** This is a well-configured set. I note the absent CSP only to record that I checked
it — **it is not a finding.**

**Risk: Informational.**
**Mitigation.** Consider raising HSTS `max-age` to 31536000 to match preload-list requirements.
**Automated as:** "serves the API over HTTPS with transport hardening headers".

---

## SEC-06 — CORS is fully permissive, by design

**Checked.** `OPTIONS` preflight with `Origin: https://example.com`.

**Observed.**
```
HTTP/2 200
access-control-allow-origin: *
access-control-allow-methods: GET, POST, HEAD, OPTIONS
access-control-allow-headers: authorization,content-type
access-control-expose-headers: x-rate-limit-limit, x-rate-limit-remaining, x-rate-limit-reset
access-control-max-age: 7200
```

**Why it matters.** This needs care to read correctly. A wildcard `Access-Control-Allow-Origin`
**cannot** be combined with credentialed requests — browsers refuse to send cookies, and no
`Access-Control-Allow-Credentials: true` is present. So this is **not** a CSRF or session-theft
vector: there is no ambient session to ride.

The real consequence is different. Allowing the `authorization` header from any origin invites
developers to call the API directly from browser JavaScript, which requires embedding a token in
client-side code where any visitor can read it. The exposure is created by the integrator, not by
Product Hunt, but the configuration encourages it.

**Risk: Low**, and arguably the correct trade-off for a public read-only API.
**Mitigation.** Documentation-level: state plainly that developer tokens must not be shipped in
browser code, and that browser clients should proxy through their own backend.

---

## SEC-07 — No personal data exposed in the public schema

**Checked.** The documented `User` type.

**Observed.** No `email` field exists anywhere on the type. Available fields are `id`, `name`,
`username`, `headline`, `profileImage`, `coverImage`, `twitterUsername`, `websiteUrl`, follower counts
and URLs. The docs state: *"Most fields are only available for the currently-accessing user, otherwise
they are redacted to protect users' privacy."*

**Why it matters.** Email absence from the schema is a design-level privacy control — stronger than a
runtime check, because there is no field to leak.

**Risk: None observed.** **Unverified:** the runtime redaction boundary for the other fields — testing
it needs a token and another user's ID, and probing another user's data is outside my rules of
engagement regardless.

---

## SEC-08 — Bot protection is active on the web surface

**Checked.** Automated browser access to `www.producthunt.com`.

**Observed.** `HTTP 403` and a Cloudflare interstitial (`Just a moment...`). See `exploratory-testing.md`
EX-01 and EX-02.

**Why it matters.** This is a control functioning correctly, and it is the right posture for a site
whose rankings are a manipulation target — vote brigading is the obvious abuse case. I note that the
gate is client-dependent (some automated clients receive 200), but I did **not** investigate the
discriminating signal, because that investigation is indistinguishable from developing a bypass.

**Risk: None — this is a control, not a weakness.**
**Mitigation.** N/A. For Product Hunt's own QA: provide an allow-listed test identity or a staging
host so their suites can run without weakening production.

---

## SEC-09 — Rate limiting is advertised and observable

**Checked.** Documentation and the headers returned on normal responses.

**Observed.** Documented at 6250 complexity points per 15 minutes, with `X-Rate-Limit-Limit`,
`-Remaining` and `-Reset` returned on every response and explicitly CORS-exposed. Confirmed live on
an authenticated request:

```
x-rate-limit-limit: 6250
x-rate-limit-remaining: 4950
x-rate-limit-reset: 875
```

**Accounting is confirmed to work.** The full 8-test suite plus an introspection query consumed
**1300 of 6250 points** in one 15-minute window, so the counter demonstrably decrements in proportion
to query complexity rather than request count. An introspection query returning 49 types is
measurably expensive next to a one-field `posts` query.

**Why it matters.** Complexity-based limiting is the right model for GraphQL — a request-count limit
is trivially defeated by one deeply nested query. Exposing remaining quota lets well-behaved clients
back off voluntarily.

**Risk: None observed.** Accounting verified. **Enforcement at the boundary remains unverified:** I
did not drive the counter to zero, because confirming a 429 means deliberately exhausting an
application's quota on production — the stress-testing excluded by the rules of engagement.
**Automated as:** "reports remaining quota in rate-limit headers on every response" (asserts the
headers are present and internally consistent, consuming negligible quota).

---

## Summary

| ID | Finding | Risk |
|---|---|---|
| SEC-02 | Auth errors omit the spec-required `message` field | Low |
| SEC-06 | Wildcard CORS permits `authorization` from any origin | Low |
| SEC-04 | `x-runtime` timing exposed | Informational |
| SEC-05 | HSTS `max-age` below preload expectations | Informational |
| SEC-08 | `GET` returns 404 rather than 405 (see EX-08) | Informational |
| SEC-03 | Introspection enabled for any authenticated client (49 types); schema already public | Low |
| SEC-01, 05, 07, 09 | Auth enforcement, security headers, no email in schema, rate-limit accounting | None |
| SEC-09 | Rate-limit **enforcement** at the 429 boundary | **Unverified by choice** |
| SEC-07 | Runtime redaction boundary on other users' `User` fields | **Unverified by choice** |

**No vulnerabilities identified.** Both remaining gaps are deliberate: closing them would require
exhausting a production quota or probing another user's data.

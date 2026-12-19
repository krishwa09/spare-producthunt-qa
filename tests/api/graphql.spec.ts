/**
 * Product Hunt GraphQL API tests (Bun test runner + native fetch).
 *
 * The suite is split in two:
 *   - Contract tests that need NO credentials. These always run, including on
 *     forked pull requests, and cover the authentication boundary.
 *   - Data tests that need a developer token. These SKIP (not fail) when
 *     PRODUCT_HUNT_API_TOKEN is absent, so a missing secret never produces a
 *     red build that hides a real regression.
 *
 * No mutations are executed: this is production and only `public` scope is
 * assumed.
 */

import { describe, expect, test } from 'bun:test';

import {
  createAnonymousClient,
  createClient,
  hasToken,
  readEndpointFromEnv,
} from './graphql-client.ts';
import {
  errorText,
  isOAuthError,
  type PostsQueryData,
  type SinglePostQueryData,
  type TopicsQueryData,
} from './types.ts';

const AUTHENTICATED = hasToken();

/* ================================================================== *
 * Group 1 — authentication boundary (no credentials required)
 * ================================================================== */

describe('authentication boundary', () => {
  test('rejects a request that carries no Authorization header', async () => {
    const client = createAnonymousClient();

    const result = await client.execute<unknown>('query { __typename }');

    // Transport-level rejection, not a GraphQL-level one.
    expect(result.status).toBe(401);
    expect(result.httpOk).toBe(false);
    expect(result.data).toBeNull();

    // Product Hunt answers with an OAuth-shaped error, not a spec `message`.
    expect(result.hasErrors).toBe(true);
    const first = result.errors[0];
    expect(first).toBeDefined();
    if (first === undefined) return;
    expect(isOAuthError(first)).toBe(true);
    if (isOAuthError(first)) {
      expect(first.error).toBe('invalid_oauth_token');
    }

    // Transport hardening, asserted on this same response rather than in a
    // separate test, so the check costs no extra request against production.
    expect(readEndpointFromEnv().startsWith('https://')).toBe(true);
    expect(result.headers.get('x-content-type-options')).toBe('nosniff');
    expect(result.headers.get('strict-transport-security')).toBeTruthy();
  });

  test('rejects a syntactically valid but bogus bearer token', async () => {
    // A well-formed string that is not a real token: tests the auth check,
    // not a guess at anyone's credentials.
    const client = createClient({ token: 'not-a-real-token-0000000000000000' });

    const result = await client.execute<unknown>('query { __typename }');

    expect(result.status).toBe(401);
    expect(result.data).toBeNull();
    expect(result.hasErrors).toBe(true);
  });

  test('refuses an unparseable request body without leaking internals', async () => {
    const client = createAnonymousClient();

    const result = await client.sendRaw<unknown>('{ this is not valid json ');

    // Whatever the status, the response must not be a 2xx success...
    expect(result.httpOk).toBe(false);

    // ...and must not expose a stack trace or framework internals.
    const bodyLower = result.rawBody.toLowerCase();
    expect(bodyLower).not.toContain('stacktrace');
    expect(bodyLower).not.toContain('activerecord');
    expect(bodyLower).not.toContain('/app/');
  });
});

/* ================================================================== *
 * Group 2 — data contract (developer token required)
 * ================================================================== */

describe.skipIf(!AUTHENTICATED)('public data queries', () => {
  test('returns a well-formed connection for a valid posts query', async () => {
    const client = createClient();

    const result = await client.execute<PostsQueryData>(
      `query RecentPosts($first: Int!) {
         posts(first: $first, order: NEWEST) {
           totalCount
           pageInfo { hasNextPage endCursor }
           edges { cursor node { id name tagline slug url votesCount } }
         }
       }`,
      { first: 5 },
    );

    expect(result.status).toBe(200);
    expect(result.hasErrors).toBe(false);

    const posts = result.data?.posts;
    expect(posts).toBeDefined();
    if (posts === undefined) return;

    // Structural invariants only. Which products rank where changes daily,
    // so asserting on names or counts would make this test self-destruct.
    expect(posts.edges.length).toBeGreaterThan(0);
    expect(posts.edges.length).toBeLessThanOrEqual(5);
    expect(typeof posts.pageInfo.hasNextPage).toBe('boolean');

    for (const edge of posts.edges) {
      expect(edge.cursor.length).toBeGreaterThan(0);
      expect(edge.node.id).toBeTruthy();
      expect(edge.node.name.length).toBeGreaterThan(0);
      expect(edge.node.slug.length).toBeGreaterThan(0);
      expect(edge.node.url).toStartWith('https://');
      expect(edge.node.votesCount).toBeGreaterThanOrEqual(0);
    }
  });

  test('resolves a single post by the slug returned from a list query', async () => {
    const client = createClient();

    // Derive the slug at runtime rather than hardcoding one: a hardcoded
    // product could be deleted or renamed and would rot the test.
    const list = await client.execute<PostsQueryData>(
      `query { posts(first: 1, order: NEWEST) { nodes { id slug } } }`,
    );
    const seed = list.data?.posts.nodes[0];
    expect(seed).toBeDefined();
    if (seed === undefined) return;

    const detail = await client.execute<SinglePostQueryData>(
      `query PostBySlug($slug: String!) {
         post(slug: $slug) { id name tagline slug url votesCount commentsCount }
       }`,
      { slug: seed.slug },
    );

    expect(detail.status).toBe(200);
    expect(detail.hasErrors).toBe(false);
    expect(detail.data?.post?.id).toBe(seed.id);
    expect(detail.data?.post?.slug).toBe(seed.slug);
  });

  test('reports remaining quota in rate-limit headers on every response', async () => {
    const client = createClient();

    const result = await client.execute<TopicsQueryData>(
      `query { topics(first: 3, order: FOLLOWERS_COUNT) { totalCount nodes { id name slug postsCount } } }`,
    );

    // The query itself may be rejected if the enum value differs; the headers
    // are the subject of this test and are returned either way.
    expect(result.rateLimit.limit).not.toBeNull();
    expect(result.rateLimit.remaining).not.toBeNull();
    expect(result.rateLimit.resetSeconds).not.toBeNull();

    const { limit, remaining } = result.rateLimit;
    if (limit !== null && remaining !== null) {
      expect(remaining).toBeGreaterThanOrEqual(0);
      expect(remaining).toBeLessThanOrEqual(limit);
    }
  });
});

/* ================================================================== *
 * Group 3 — GraphQL-level error handling (token required)
 * ================================================================== */

describe.skipIf(!AUTHENTICATED)('GraphQL-level error handling', () => {
  test('reports an unknown field as a GraphQL error inside an HTTP success', async () => {
    const client = createClient();

    const result = await client.execute<unknown>(
      `query { posts(first: 1) { nodes { thisFieldDoesNotExist } } }`,
    );

    // The distinction this whole suite is built around: the transport
    // succeeded, so the failure must surface in the body, not in the status.
    expect(result.hasErrors).toBe(true);
    expect(result.data).toBeNull();

    const messages = result.errors.map(errorText).join(' | ');
    expect(messages).toContain('thisFieldDoesNotExist');
  });

  test('rejects a variable of the wrong type instead of coercing it', async () => {
    const client = createClient();

    const result = await client.execute<PostsQueryData>(
      `query Page($first: Int!) { posts(first: $first) { nodes { id } } }`,
      { first: 'five' },
    );

    expect(result.hasErrors).toBe(true);
    expect(result.data).toBeNull();
  });
});

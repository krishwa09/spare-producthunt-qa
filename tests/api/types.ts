/**
 * Type definitions for the Product Hunt GraphQL API.
 *
 * Two layers live here:
 *   1. Transport types — the GraphQL envelope, independent of any schema.
 *   2. Domain types — the subset of Product Hunt's schema these tests query.
 *
 * Domain types are written by hand from the published reference
 * (https://api-v2-docs.producthunt.com) rather than generated, because the
 * suite touches a handful of fields and a codegen step would be more machinery
 * than this project earns.
 */

/* ------------------------------------------------------------------ *
 * 1. Transport layer
 * ------------------------------------------------------------------ */

/** The request body shape defined by the GraphQL-over-HTTP spec. */
export interface GraphQLRequest {
  query: string;
  variables?: Record<string, unknown>;
  operationName?: string;
}

/** A spec-compliant GraphQL error: always carries `message`. */
export interface GraphQLSpecError {
  message: string;
  locations?: ReadonlyArray<{ line: number; column: number }>;
  path?: ReadonlyArray<string | number>;
  extensions?: Record<string, unknown>;
}

/**
 * Product Hunt's auth failures do NOT use the spec shape. An unauthenticated
 * request returns entries like:
 *   { "error": "invalid_oauth_token", "error_description": "..." }
 * which have no `message` field at all. Modelling this honestly — rather than
 * forcing it into GraphQLSpecError — is what lets the tests assert on it
 * without `any` and without lying about the contract.
 */
export interface GraphQLOAuthError {
  error: string;
  error_description?: string;
}

export type GraphQLErrorEntry = GraphQLSpecError | GraphQLOAuthError;

/** Narrows an error entry to the spec shape. */
export function isSpecError(e: GraphQLErrorEntry): e is GraphQLSpecError {
  return typeof (e as GraphQLSpecError).message === 'string';
}

/** Narrows an error entry to Product Hunt's OAuth shape. */
export function isOAuthError(e: GraphQLErrorEntry): e is GraphQLOAuthError {
  return typeof (e as GraphQLOAuthError).error === 'string';
}

/** Human-readable text for either error shape, for assertion messages. */
export function errorText(e: GraphQLErrorEntry): string {
  if (isSpecError(e)) return e.message;
  if (isOAuthError(e)) return `${e.error}: ${e.error_description ?? ''}`.trim();
  return JSON.stringify(e);
}

/** The response envelope. `data` is null when execution failed outright. */
export interface GraphQLResponseBody<TData> {
  data?: TData | null;
  errors?: GraphQLErrorEntry[];
  extensions?: Record<string, unknown>;
}

/**
 * Rate-limit state, parsed from the headers Product Hunt returns on every
 * response. `null` means the header was absent or unparseable — distinct from
 * zero, which would mean the quota is exhausted.
 */
export interface RateLimit {
  limit: number | null;
  remaining: number | null;
  resetSeconds: number | null;
}

/**
 * The full result of one call. Deliberately does NOT throw on GraphQL errors:
 * a test asserting that an invalid query is rejected needs to inspect the
 * rejection, not catch an exception. Distinguishing these three states is the
 * whole point of the type:
 *
 *   httpOk === false                    -> transport/auth failure (401, 429, 5xx)
 *   httpOk === true  && hasErrors       -> GraphQL-level failure inside a 200
 *   httpOk === true  && !hasErrors      -> success; `data` is populated
 */
export interface GraphQLResult<TData> {
  /** HTTP status code. */
  status: number;
  /** True for 2xx. */
  httpOk: boolean;
  /** Response headers, for header and rate-limit assertions. */
  headers: Headers;
  /** Parsed `data`, or null if absent/unparseable. */
  data: TData | null;
  /** Always an array — empty when there were no errors. */
  errors: GraphQLErrorEntry[];
  /** True when `errors` is non-empty. */
  hasErrors: boolean;
  /** Parsed rate-limit headers. */
  rateLimit: RateLimit;
  /** Raw response text, kept for evidence when the body is not JSON. */
  rawBody: string;
  /** Parsed envelope, or null when the body was not valid JSON. */
  body: GraphQLResponseBody<TData> | null;
}

/* ------------------------------------------------------------------ *
 * 2. Domain layer — only fields this suite actually queries
 * ------------------------------------------------------------------ */

/** Ordering for the `posts` query. Values verified against the public docs. */
export const POSTS_ORDER = ['FEATURED_AT', 'NEWEST', 'RANKING', 'VOTES'] as const;
export type PostsOrder = (typeof POSTS_ORDER)[number];

/** Relay-style pagination metadata. */
export interface PageInfo {
  hasNextPage: boolean;
  hasPreviousPage: boolean;
  startCursor: string | null;
  endCursor: string | null;
}

/** A Product Hunt launch. Non-null fields per the published schema. */
export interface Post {
  id: string;
  name: string;
  tagline: string;
  slug: string;
  url: string;
  votesCount: number;
  commentsCount: number;
  createdAt: string;
  /** Nullable: a Post that was never featured has no featuredAt. */
  featuredAt?: string | null;
  /** Nullable per schema. */
  description?: string | null;
}

export interface PostEdge {
  cursor: string;
  node: Post;
}

export interface PostConnection {
  totalCount: number;
  edges: PostEdge[];
  nodes: Post[];
  pageInfo: PageInfo;
}

/* --- Shapes of the specific queries in graphql.spec.ts --- */

export interface PostsQueryData {
  posts: PostConnection;
}

export interface SinglePostQueryData {
  post: Post | null;
}

export interface Topic {
  id: string;
  name: string;
  slug: string;
  postsCount: number;
}

export interface TopicsQueryData {
  topics: {
    totalCount: number;
    nodes: Topic[];
  };
}

/** Minimal probe used to confirm the endpoint answers at all. */
export interface TypenameQueryData {
  __typename: string;
}

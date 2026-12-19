/**
 * A small, reusable GraphQL client built on native `fetch`.
 *
 * Design rules, in order of importance:
 *
 *  1. **Never throw on a protocol-level failure.** A 401, a 429 or a GraphQL
 *     `errors` array are all *results* that a negative test needs to inspect.
 *     Throwing would force every such test into try/catch and would make it
 *     easy to assert "it threw" without checking *why*. The client throws only
 *     for things that are genuinely not responses: network failure and timeout.
 *
 *  2. **Keep the three failure classes distinguishable.** See `GraphQLResult`.
 *
 *  3. **No secrets in output.** The token is read from the environment, is
 *     never logged, and `describeConfig()` reports only whether one is present.
 */

import type {
  GraphQLErrorEntry,
  GraphQLRequest,
  GraphQLResponseBody,
  GraphQLResult,
  RateLimit,
} from './types.ts';

/* ------------------------------------------------------------------ *
 * Configuration — kept out of the test files
 * ------------------------------------------------------------------ */

export const DEFAULT_ENDPOINT = 'https://api.producthunt.com/v2/api/graphql';

/**
 * Bun loads `.env` automatically, so no dotenv dependency is needed.
 * Returns undefined (not '') when unset, so `hasToken` is unambiguous.
 */
export function readTokenFromEnv(): string | undefined {
  const raw = process.env['PRODUCT_HUNT_API_TOKEN'];
  const trimmed = raw?.trim();
  return trimmed ? trimmed : undefined;
}

export function readEndpointFromEnv(): string {
  const raw = process.env['PRODUCT_HUNT_API_URL']?.trim();
  return raw ? raw : DEFAULT_ENDPOINT;
}

/** True when an authenticated test can run. Used to skip, not to fail. */
export function hasToken(): boolean {
  return readTokenFromEnv() !== undefined;
}

export interface GraphQLClientOptions {
  endpoint?: string;
  /** Omit for an unauthenticated client; pass a string to send Bearer auth. */
  token?: string | undefined;
  /** Abort budget for a single request. */
  timeoutMs?: number;
  /** Injection point for tests; defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

function parseIntHeader(headers: Headers, name: string): number | null {
  const raw = headers.get(name);
  if (raw === null) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : null;
}

function parseRateLimit(headers: Headers): RateLimit {
  return {
    limit: parseIntHeader(headers, 'x-rate-limit-limit'),
    remaining: parseIntHeader(headers, 'x-rate-limit-remaining'),
    resetSeconds: parseIntHeader(headers, 'x-rate-limit-reset'),
  };
}

/**
 * Parse a body that may not be JSON at all. Product Hunt sits behind
 * Cloudflare, which can return an HTML error page; a client that assumed JSON
 * would throw a confusing SyntaxError instead of reporting the real status.
 */
function safeParse<TData>(text: string): GraphQLResponseBody<TData> | null {
  if (text.trim() === '') return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null) return null;
    return parsed as GraphQLResponseBody<TData>;
  } catch {
    return null;
  }
}

function extractErrors(body: GraphQLResponseBody<unknown> | null): GraphQLErrorEntry[] {
  if (body === null || !Array.isArray(body.errors)) return [];
  return body.errors;
}

/* ------------------------------------------------------------------ *
 * Client
 * ------------------------------------------------------------------ */

export class GraphQLClient {
  private readonly endpoint: string;
  private readonly token: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: GraphQLClientOptions = {}) {
    this.endpoint = options.endpoint ?? readEndpointFromEnv();
    this.token = options.token;
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  /** Safe to log: reports presence of a token, never its value. */
  describeConfig(): { endpoint: string; authenticated: boolean } {
    return { endpoint: this.endpoint, authenticated: this.token !== undefined };
  }

  private buildHeaders(contentType = 'application/json'): Headers {
    const headers = new Headers({
      'Content-Type': contentType,
      Accept: 'application/json',
    });
    if (this.token !== undefined) {
      headers.set('Authorization', `Bearer ${this.token}`);
    }
    return headers;
  }

  /**
   * Execute a GraphQL operation.
   *
   * `TData` is supplied by the caller and describes the expected `data` shape.
   * TypeScript cannot verify it against the server's real schema, so it is a
   * documented assumption — the tests still assert the shape at runtime.
   */
  async execute<TData>(
    query: string,
    variables?: Record<string, unknown>,
  ): Promise<GraphQLResult<TData>> {
    const request: GraphQLRequest =
      variables === undefined ? { query } : { query, variables };
    return this.send<TData>(JSON.stringify(request));
  }

  /**
   * Send an arbitrary raw body. Exists so malformed-payload tests can send
   * invalid JSON — something `execute()` can never produce.
   */
  async sendRaw<TData>(
    rawBody: string,
    contentType = 'application/json',
  ): Promise<GraphQLResult<TData>> {
    return this.send<TData>(rawBody, contentType);
  }

  private async send<TData>(
    body: string,
    contentType = 'application/json',
  ): Promise<GraphQLResult<TData>> {
    const response = await this.fetchImpl(this.endpoint, {
      method: 'POST',
      headers: this.buildHeaders(contentType),
      body,
      // Native timeout: aborts the request rather than hanging the suite.
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    const rawBody = await response.text();
    const parsed = safeParse<TData>(rawBody);
    const errors = extractErrors(parsed);

    return {
      status: response.status,
      httpOk: response.ok,
      headers: response.headers,
      data: parsed?.data ?? null,
      errors,
      hasErrors: errors.length > 0,
      rateLimit: parseRateLimit(response.headers),
      rawBody,
      body: parsed,
    };
  }
}

/* ------------------------------------------------------------------ *
 * Convenience constructors used by the specs
 * ------------------------------------------------------------------ */

/** Client carrying the developer token from the environment, if present. */
export function createClient(overrides: GraphQLClientOptions = {}): GraphQLClient {
  return new GraphQLClient({ token: readTokenFromEnv(), ...overrides });
}

/** Client that deliberately sends no Authorization header. */
export function createAnonymousClient(
  overrides: GraphQLClientOptions = {},
): GraphQLClient {
  return new GraphQLClient({ ...overrides, token: undefined });
}

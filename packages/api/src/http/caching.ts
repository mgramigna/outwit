import { Context, Effect, Layer } from "effect";
import { Digest } from "effect/crypto";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { OutwitApi } from "../api.ts";
import { DOCS_GET_PATHS } from "./docs.ts";
import { routeMethodsLookup } from "./routes.ts";

export const CACHE_CONTROL_OK = "public, max-age=300";

export const CACHE_CONTROL_ERROR = "no-store";

// Overrides Cache-Control for Workers Cache only; Cloudflare strips it from the response. A long TTL can't
// serve stale data because each deployed Worker version starts with an empty cache.
export const EDGE_CACHE_CONTROL_HEADER = "cloudflare-cdn-cache-control";

export const EDGE_CACHE_CONTROL_OK = "public, max-age=86400";

// Cloudflare doesn't document whether it stores a Worker's 304, which would break clients with no cached copy.
export const EDGE_CACHE_CONTROL_NOT_MODIFIED = "no-store";

export interface ResponseVersionInput {
  readonly seedSql: string;
  readonly buildId: string;
}

// One API-wide version token derived from the committed seed SQL and build id (computed at deploy time).
export const responseVersion = (
  input: ResponseVersionInput,
): Effect.Effect<string, never, Digest.Digest> =>
  Effect.gen(function* () {
    const digest = yield* Digest.Digest;
    const data = new TextEncoder().encode(JSON.stringify([input.buildId, input.seedSql]));
    const hex = yield* digest.digestHex(Digest.sha256, data);

    return hex.slice(0, 32);
  });

export function weakEtag(version: string): string {
  return `W/"${version}"`;
}

// RFC 9110 §13.1.2 weak comparison of an If-None-Match entity-tag list against the version.
// `*` is handled by the middleware (it needs the resource to exist). Our versions are hex, so a
// tag never contains a comma and the list splits on commas.
export function matchesIfNoneMatch(header: string | undefined, version: string): boolean {
  return (header ?? "")
    .split(",")
    .map((tag) => tag.trim())
    .some((tag) => (tag.startsWith("W/") ? tag.slice(2) : tag) === `"${version}"`);
}

const isWildcard = (header: string | undefined): boolean => header?.trim() === "*";

export class ResponseVersion extends Context.Service<ResponseVersion, string>()(
  "@outwit/api/ResponseVersion",
) {}

export const ResponseVersionLive = (version: string): Layer.Layer<ResponseVersion> =>
  Layer.succeed(ResponseVersion, version);

// API-wide HTTP caching (#13, #24): tags every 200 with the build's weak ETag and public
// Cache-Control, and every 4xx/5xx with no-store. A GET/HEAD to a known route whose If-None-Match
// lists the current ETag gets a 304 before any handler or D1 query runs; every response under one
// build shares that ETag. `If-None-Match: *` only matches a resource that exists, so it gets its 304
// after the handler returns a 200. Unknown paths fall through to the problem boundary's 404.
export const CachingMiddleware = HttpRouter.middleware(
  Effect.gen(function* () {
    const version = yield* ResponseVersion;
    const config = yield* HttpRouter.RouterConfig;
    const methodsFor = routeMethodsLookup(OutwitApi, DOCS_GET_PATHS, config);
    const etag = weakEtag(version);

    const cacheHeaders = {
      etag,
      "cache-control": CACHE_CONTROL_OK,
    };

    const notModified = () =>
      HttpServerResponse.setHeaders(HttpServerResponse.empty({ status: 304 }), {
        ...cacheHeaders,
        [EDGE_CACHE_CONTROL_HEADER]: EDGE_CACHE_CONTROL_NOT_MODIFIED,
      });

    return (effect) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const conditional = request.method === "GET" || request.method === "HEAD";
        const ifNoneMatch = conditional ? request.headers["if-none-match"] : undefined;

        // This also skips query validation and ID lookup, but only a hand-made request can tell: caches
        // send a tag only for URLs that returned 200, and a URL's status can't change without a deploy
        // changing the tag.
        if (matchesIfNoneMatch(ifNoneMatch, version) && methodsFor(request.url).includes("GET")) {
          return notModified();
        }

        const response = yield* effect;

        // MCP calls are POSTs: their answers depend on a body no cache keys on.
        if (!conditional) {
          return HttpServerResponse.setHeader(response, "cache-control", CACHE_CONTROL_ERROR);
        }

        if (response.status === 200) {
          return isWildcard(ifNoneMatch)
            ? notModified()
            : HttpServerResponse.setHeaders(response, {
                ...cacheHeaders,
                [EDGE_CACHE_CONTROL_HEADER]: EDGE_CACHE_CONTROL_OK,
              });
        }

        if (response.status >= 400) {
          return HttpServerResponse.setHeader(response, "cache-control", CACHE_CONTROL_ERROR);
        }

        return response;
      });
  }),
  { global: true },
);

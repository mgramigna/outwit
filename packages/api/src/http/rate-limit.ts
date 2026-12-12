import { Duration, Effect, Layer, Result } from "effect";
import { HttpEffect, HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiMiddleware } from "effect/http-api";
import { IpNetwork, NetAddress } from "effect/net";
import { RateLimiter } from "effect/persistence";
import { TooManyRequestsProblem, TooManyRequestsProblemSchema } from "./problems.ts";

export const RATE_LIMIT = 60;

export const RATE_LIMIT_WINDOW = Duration.minutes(1);

export const RATE_LIMIT_DETAIL = `Rate limit of ${RATE_LIMIT} requests per minute exceeded.`;

// Cloudflare sets this on every request it forwards and overwrites any value the client sent.
export const CLIENT_IP_HEADER = "cf-connecting-ip";

// One IPv6 subscriber usually controls a whole /64, so limiting single addresses would let them
// rotate past the limit.
export const rateLimitKey = (ip: string): string =>
  Result.match(NetAddress.ipFromString(ip), {
    onFailure: () => ip,
    onSuccess: (address) =>
      NetAddress.isIpv6Address(address)
        ? IpNetwork.format(IpNetwork.fromAddressUnsafe(address, 64))
        : NetAddress.formatIp(address),
  });

// Covers the API endpoints, which read D1. The docs, unknown routes and ETag 304s don't, and are never limited.
export class RateLimit extends HttpApiMiddleware.Service<RateLimit>()("@outwit/api/RateLimit", {
  error: TooManyRequestsProblemSchema,
}) {}

// Not `HttpMiddleware.rateLimit`: it adds the caller's remaining quota to every response, and our 200s
// are publicly cached, so one client's quota would be served to others. Only the no-store 429 says when to retry.
export const RateLimitLayer = Layer.effect(
  RateLimit,
  Effect.gen(function* () {
    const limiter = yield* RateLimiter.RateLimiter;

    const consume = (ip: string) =>
      limiter.consume({ key: rateLimitKey(ip), limit: RATE_LIMIT, window: RATE_LIMIT_WINDOW }).pipe(
        Effect.catchReasons("RateLimiterError", {
          RateLimitExceeded: ({ retryAfter }) =>
            HttpEffect.appendPreResponseHandler((_request, response) =>
              Effect.succeed(
                HttpServerResponse.setHeader(
                  response,
                  "retry-after",
                  Math.ceil(Duration.toSeconds(retryAfter)).toString(),
                ),
              ),
            ).pipe(
              Effect.andThen(
                Effect.fail(new TooManyRequestsProblem({ detail: RATE_LIMIT_DETAIL })),
              ),
            ),
          // A broken limiter must not take the API down with it.
          RateLimitStoreError: (error) => Effect.logError("Rate limiter failed", error),
        }),
      );

    return RateLimit.of((httpEffect) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const ip = request.headers[CLIENT_IP_HEADER];

        // Absent only when the request didn't come through Cloudflare (tests, some local dev).
        if (ip !== undefined) {
          yield* consume(ip);
        }

        return yield* httpEffect;
      }),
    );
  }),
);

// Counts live in this isolate's memory: Cloudflare may run several isolates, each with its own count, so
// this is a safeguard against runaway clients rather than an exact quota.
//
// The store's background sweep of expired clients never runs on Workers, which cancel timers when the request
// that started them ends. A client's entry is reset when they return, and otherwise lives until the isolate
// is recycled. Entries are tiny, so that is fine at this scale.
export const RateLimitLive = RateLimitLayer.pipe(
  Layer.provide(RateLimiter.layer),
  Layer.provide(RateLimiter.layerStoreMemory),
);

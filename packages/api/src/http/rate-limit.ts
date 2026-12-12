import { Duration, Effect, Layer, Result } from "effect";
import { HttpEffect, HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiMiddleware } from "effect/http-api";
import { IpNetwork, NetAddress } from "effect/net";
import { RateLimiter } from "effect/persistence";
import { TooManyRequestsProblem, TooManyRequestsProblemSchema } from "./problems.ts";

export const RATE_LIMIT = 120;

export const RATE_LIMIT_WINDOW = Duration.minutes(1);

export const RATE_LIMIT_DETAIL = `Rate limit of ${RATE_LIMIT} requests per minute exceeded.`;

// Cloudflare overwrites any client-sent value, so it is safe to trust and only absent off Cloudflare.
export const CLIENT_IP_HEADER = "cf-connecting-ip";

// One IPv6 subscriber usually controls a whole /64 and could rotate through its addresses.
export const rateLimitKey = (ip: string): string =>
  Result.match(NetAddress.ipFromString(ip), {
    onFailure: () => ip,
    onSuccess: (address) =>
      NetAddress.isIpv6Address(address)
        ? IpNetwork.format(IpNetwork.fromAddressUnsafe(address, 64))
        : NetAddress.formatIp(address),
  });

export class RateLimit extends HttpApiMiddleware.Service<RateLimit>()("@outwit/api/RateLimit", {
  error: TooManyRequestsProblemSchema,
}) {}

// Not `HttpMiddleware.rateLimit`, which would put one client's remaining quota on our publicly cached 200s.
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
          RateLimitStoreError: (error) => Effect.logError("Rate limiter failed", error),
        }),
      );

    return RateLimit.of((httpEffect) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const ip = request.headers[CLIENT_IP_HEADER];

        if (ip !== undefined) {
          yield* consume(ip);
        }

        return yield* httpEffect;
      }),
    );
  }),
);

// Each Worker isolate keeps its own counts, so the limit is approximate. The store's timer that drops expired
// entries never fires on Workers, so they stay until the isolate is recycled.
export const RateLimitLive = RateLimitLayer.pipe(
  Layer.provide(RateLimiter.layer),
  Layer.provide(RateLimiter.layerStoreMemory),
);

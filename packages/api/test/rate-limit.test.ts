import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServer, ProblemDetails } from "effect/http";
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { RateLimiter } from "effect/persistence";
import {
  CLIENT_IP_HEADER,
  RATE_LIMIT,
  RateLimit,
  rateLimitKey,
  RateLimitLayer,
} from "../src/http/rate-limit.ts";
import { DOCS_PATH, OPENAPI_PATH, weakEtag } from "../src/index.ts";
import { SeasonRepository } from "../src/seasons/repository.ts";
import {
  captureLogs,
  get,
  json,
  serveRepositories,
  TEST_RESPONSE_VERSION,
  type WebHandler,
} from "./support/app.ts";

const seasons = Layer.mock(SeasonRepository, { list: () => Effect.succeed([]) });

const PATH = "/api/v1/seasons?limit=1";

const from = (ip: string) => ({ [CLIENT_IP_HEADER]: ip });

const withApp = <A, E>(use: (web: WebHandler) => Effect.Effect<A, E>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => serveRepositories(seasons)),
    use,
    (web) => Effect.promise(() => web.dispose()),
  );

const exhaust = (web: WebHandler, ip: string) =>
  Effect.gen(function* () {
    for (let count = 0; count < RATE_LIMIT; count++) {
      const response = yield* get(web, PATH, from(ip));

      expect(response.status).toBe(200);
    }
  });

describe("rate limiting", () => {
  it.effect("returns a 429 problem with Retry-After once a client passes the limit", () =>
    withApp((web) =>
      Effect.gen(function* () {
        yield* exhaust(web, "203.0.113.7");

        const response = yield* get(web, PATH, from("203.0.113.7"));
        const retryAfter = Number(response.headers.get("retry-after"));

        expect(response.status).toBe(429);
        expect(response.headers.get("content-type")).toBe(ProblemDetails.contentType);
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(response.headers.get("etag")).toBeNull();
        expect(retryAfter).toBeGreaterThan(0);
        expect(retryAfter).toBeLessThanOrEqual(60);
        expect(yield* json(response)).toEqual({
          type: "https://outwit.dev/api/docs#problem-too-many-requests",
          title: "Too Many Requests",
          status: 429,
          detail: "Rate limit of 120 requests per minute exceeded.",
        });
      }),
    ),
  );

  it.effect("counts each client separately", () =>
    withApp((web) =>
      Effect.gen(function* () {
        yield* exhaust(web, "203.0.113.7");

        expect((yield* get(web, PATH, from("203.0.113.8"))).status).toBe(200);
      }),
    ),
  );

  it.effect("keeps serving a limited client the docs and current-ETag 304s, which skip D1", () =>
    withApp((web) =>
      Effect.gen(function* () {
        const headers = from("203.0.113.7");

        yield* exhaust(web, "203.0.113.7");

        expect((yield* get(web, OPENAPI_PATH, headers)).status).toBe(200);
        expect((yield* get(web, DOCS_PATH, headers)).status).toBe(200);

        const revalidated = yield* get(web, PATH, {
          ...headers,
          "if-none-match": weakEtag(TEST_RESPONSE_VERSION),
        });

        expect(revalidated.status).toBe(304);
      }),
    ),
  );

  it.effect("never puts one client's quota on a publicly cacheable 200", () =>
    withApp((web) =>
      Effect.gen(function* () {
        const response = yield* get(web, PATH, from("203.0.113.7"));

        expect(response.headers.get("cache-control")).toContain("public");
        expect([...response.headers.keys()].filter((name) => name.startsWith("ratelimit"))).toEqual(
          [],
        );
      }),
    ),
  );

  it.effect("serves the request and logs when the limiter itself fails", () =>
    Effect.gen(function* () {
      const api = HttpApi.make("test")
        .add(
          HttpApiGroup.make("test").add(
            HttpApiEndpoint.get("ping", "/ping", { success: Schema.String }),
          ),
        )
        .middleware(RateLimit);

      const brokenLimiter = Layer.mock(RateLimiter.RateLimiter, {
        [RateLimiter.TypeId]: RateLimiter.TypeId,
        consume: () =>
          Effect.fail(
            new RateLimiter.RateLimiterError({
              reason: new RateLimiter.RateLimitStoreError({ message: "store down" }),
            }),
          ),
      });

      const logs = captureLogs();

      const web = HttpRouter.toWebHandler(
        HttpApiBuilder.layer(api).pipe(
          Layer.provide(
            HttpApiBuilder.group(api, "test", (handlers) =>
              handlers.handle("ping", () => Effect.succeed("pong")),
            ),
          ),
          Layer.provide(RateLimitLayer),
          Layer.provide(brokenLimiter),
          Layer.provide(HttpServer.layerServices),
          Layer.provideMerge(logs.layer),
        ),
        { disableLogger: true },
      );

      const response = yield* get(web, "/ping", from("203.0.113.7")).pipe(
        Effect.ensuring(Effect.promise(() => web.dispose())),
      );

      expect(response.status).toBe(200);
      expect(logs.lines.some((line) => line.startsWith("Error:Rate limiter failed"))).toBe(true);
    }),
  );
});

describe("rateLimitKey", () => {
  it("keys IPv4 by address and IPv6 by /64", () => {
    expect(rateLimitKey("203.0.113.7")).toBe("203.0.113.7");
    expect(rateLimitKey("2001:db8:1:2:aaaa::1")).toBe(rateLimitKey("2001:db8:1:2:bbbb::2"));
    expect(rateLimitKey("2001:db8:1:2::1")).not.toBe(rateLimitKey("2001:db8:1:3::1"));
    expect(rateLimitKey("not-an-ip")).toBe("not-an-ip");
  });
});

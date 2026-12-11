import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Duration, Effect, Exit, Fiber, FileSystem, Path, Schema } from "effect";
import { TestClock } from "effect/testing";
import {
  CASTAWAY_INFOBOX_TEMPLATE,
  runScraperCli,
  SeasonManifest,
  sha1Hex,
  WIKI_POLICY,
  WikiChallengeError,
  WikiClient,
  WikiTransientError,
} from "../src/index.ts";
import {
  FAKE_SURVIVOR_SHA,
  handleMediaWikiApi,
  jsonWebResponse,
  makeCastawayPage,
  makeCliTestEnv,
  makeFakeWikiState,
  makeSeasonPages,
  makeSeasonWithSharedPages,
  runWithTestClock,
  textWebResponse,
  transportError,
  truncatedWebResponse,
} from "./support/fake-wiki.ts";

const SeasonManifestFromJson = Schema.fromJsonString(SeasonManifest);

describe("WikiClient politeness, pacing, retries, and challenge abort", () => {
  it.effect("sends requests serially at most once per second under TestClock", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const pages = makeSeasonPages(1, { title: "Survivor: Borneo" });
        const state = makeFakeWikiState({ pages });

        const env = yield* makeCliTestEnv({
          responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
        });

        // Fire three concurrent resolvePages calls; WikiClient must serialize and space them by >= 1s.
        const fiber = yield* Effect.forkChild(
          Effect.gen(function* () {
            const client = yield* WikiClient;

            return yield* Effect.all(
              [
                client.resolvePages([pages[0]!.title]),
                client.resolvePages([pages[1]!.title]),
                client.resolvePages([pages[2]!.title]),
              ],
              { concurrency: "unbounded" },
            );
          }).pipe(Effect.provide(env.layer)),
        );

        // Request 1 fires immediately at t = 0; request 2 must not fire before t = 1000ms.
        yield* TestClock.adjust("999 millis");
        expect(yield* env.http.requests).toHaveLength(1);

        yield* TestClock.adjust("1 millis");
        expect(yield* env.http.requests).toHaveLength(2);

        yield* TestClock.adjust("999 millis");
        expect(yield* env.http.requests).toHaveLength(2);

        yield* TestClock.adjust("1 millis");

        const result = yield* Fiber.join(fiber);

        expect(result).toHaveLength(3);
        expect(yield* env.http.maxConcurrent).toBe(1);

        const requests = yield* env.http.requests;

        expect(requests.map((req) => req.timestampMs)).toEqual([0, 1000, 2000]);

        for (const req of requests) {
          expect(req.url.pathname).toBe("/api.php");
          expect(req.url.searchParams.get("maxlag")).toBe("5");
          expect(req.userAgent).toMatch(
            /^outwit-scraper\/\S+ \(\+https:\/\/github\.com\/mgramigna\/outwit\)$/,
          );
        }
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );

  it.effect("batches revision metadata queries up to 50 titles per request", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const pages = Array.from({ length: 105 }, (_, i) => ({
          title: `Page ${i + 1}`,
          pageId: i + 1,
          revId: 1000 + i + 1,
          revTimestamp: "2026-11-15T12:00:00Z",
          wikitext: `Content ${i + 1}`,
          parsoidHtml: `<p>${i + 1}</p>`,
        }));

        const state = makeFakeWikiState({ pages });

        const env = yield* makeCliTestEnv({
          responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
        });

        const exit = yield* runWithTestClock(
          Effect.gen(function* () {
            const client = yield* WikiClient;

            return yield* client.resolvePages(pages.map((page) => page.title));
          }).pipe(Effect.provide(env.layer)),
        );

        expect(Exit.isSuccess(exit)).toBe(true);

        if (Exit.isSuccess(exit)) {
          expect(exit.value).toHaveLength(105);
        }

        const requests = yield* env.http.requests;

        const batchSizes = requests.map(
          (req) => (req.url.searchParams.get("titles") ?? "").split("|").length,
        );

        expect(batchSizes).toEqual([50, 50, 5]);
        expect(requests.map((req) => req.timestampMs)).toEqual([0, 1000, 2000]);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );

  for (const scenario of [
    {
      name: "HTTP 403",
      kind: "status_403",
      respond: (req: Parameters<typeof textWebResponse>[0]) =>
        textWebResponse(req, "Forbidden", { status: 403 }),
    },
    {
      name: "HTTP 429",
      kind: "status_429",
      respond: (req: Parameters<typeof textWebResponse>[0]) =>
        textWebResponse(req, "Too Many Requests", {
          status: 429,
          headers: { "retry-after": "5" },
        }),
    },
    {
      name: "cf-mitigated header on 200",
      kind: "cf_mitigated",
      respond: (req: Parameters<typeof textWebResponse>[0]) =>
        textWebResponse(req, "<html>Challenge</html>", {
          status: 200,
          headers: { "cf-mitigated": "challenge" },
        }),
    },
    {
      name: "cf-mitigated header on 503",
      kind: "cf_mitigated",
      respond: (req: Parameters<typeof textWebResponse>[0]) =>
        textWebResponse(req, "<html>Challenge</html>", {
          status: 503,
          headers: { "cf-mitigated": "challenge" },
        }),
    },
    {
      name: "HTML 503 without cf-mitigated",
      kind: "non_json",
      respond: (req: Parameters<typeof textWebResponse>[0]) =>
        textWebResponse(req, "<html>Service Unavailable</html>", {
          status: 503,
          headers: { "content-type": "text/html" },
        }),
    },
    {
      name: "non-JSON body where JSON was expected",
      kind: "non_json",
      respond: (req: Parameters<typeof textWebResponse>[0]) =>
        textWebResponse(req, "<!DOCTYPE html><html><body>Just a moment...</body></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        }),
    },
  ] as const) {
    it.effect(`aborts with zero retries and caches nothing on ${scenario.name}`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const pages = makeSeasonPages(1, { title: "Survivor: Borneo" });
          const state = makeFakeWikiState({ pages });

          const env = yield* makeCliTestEnv({
            responder: (req) => Effect.succeed(scenario.respond(req)),
          });

          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const seasonsDir = path.join(env.sourcesDir, "seasons");

          yield* fs.makeDirectory(seasonsDir, { recursive: true });

          const manifest = SeasonManifest.make({
            season: 1,
            survivor: { sha: FAKE_SURVIVOR_SHA, checkedThroughEpisode: 0 },
            pages: [
              {
                role: "season",
                title: pages[0]!.title,
                pageId: pages[0]!.pageId,
                revId: pages[0]!.revId,
                sha1: sha1Hex(pages[0]!.wikitext),
                revTimestamp: pages[0]!.revTimestamp,
              },
              {
                role: "epguide",
                title: pages[1]!.title,
                pageId: pages[1]!.pageId,
                revId: pages[1]!.revId,
                sha1: sha1Hex(pages[1]!.wikitext),
                revTimestamp: pages[1]!.revTimestamp,
              },
              {
                role: "votetable",
                title: pages[2]!.title,
                pageId: pages[2]!.pageId,
                revId: pages[2]!.revId,
                sha1: sha1Hex(pages[2]!.wikitext),
                revTimestamp: pages[2]!.revTimestamp,
              },
            ],
          });

          const encoded = yield* Schema.encodeEffect(SeasonManifestFromJson)(manifest);

          yield* fs.writeFileString(path.join(seasonsDir, "1.json"), `${encoded}\n`);

          const fetchExit = yield* runWithTestClock(
            runScraperCli(["fetch"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isFailure(fetchExit)).toBe(true);

          if (Exit.isFailure(fetchExit)) {
            const error = fetchExit.cause.reasons[0];

            expect(error?._tag).toBe("Fail");

            if (error?._tag === "Fail") {
              expect(error.error).toBeInstanceOf(WikiChallengeError);

              if (error.error instanceof WikiChallengeError) {
                expect(error.error.kind).toBe(scenario.kind);
              }
            }
          }

          // Exactly one attempt was made during fetch — zero retries.
          expect(yield* env.http.requests).toHaveLength(1);
          expect(state.pagesByTitle.size).toBe(3);

          expect(yield* fs.exists(env.cacheDir)).toBe(false);
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
    );
  }

  it.effect("retries 5xx up to 3 attempts with exponential backoff and succeeds on the 3rd", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = makeSeasonWithSharedPages(1, { title: "Survivor: Borneo" });
        const state = makeFakeWikiState({ pages: fixture.allPages });
        let attempts = 0;

        const env = yield* makeCliTestEnv({
          responder: (req, url) => {
            attempts += 1;

            if (attempts <= 2) {
              return Effect.succeed(
                jsonWebResponse(req, { error: "Service Unavailable" }, { status: 503 }),
              );
            }

            return Effect.succeed(handleMediaWikiApi(state, req, url));
          },
        });

        const exit = yield* runWithTestClock(
          runScraperCli(["add-season", "1", "Survivor: Borneo"]).pipe(Effect.provide(env.layer)),
        );

        expect(Exit.isSuccess(exit)).toBe(true);

        const requests = yield* env.http.requests;

        // First query: attempt 1 at t=0, backoff 1s -> attempt 2 at t=1000, backoff 2s -> attempt 3 at t=3000;
        // then season parse at t=4000 and castaway resolve at t=5000.
        expect(requests.map((req) => req.timestampMs)).toEqual([0, 1000, 3000, 4000, 5000]);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );

  it.effect("aborts after 3 failed 5xx attempts without writing anything", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const env = yield* makeCliTestEnv({
          responder: (req) =>
            Effect.succeed(
              jsonWebResponse(req, { error: "Internal Server Error" }, { status: 500 }),
            ),
        });

        const exit = yield* runWithTestClock(
          runScraperCli(["add-season", "1", "Survivor: Borneo"]).pipe(Effect.provide(env.layer)),
        );

        expect(Exit.isFailure(exit)).toBe(true);

        if (Exit.isFailure(exit)) {
          const reason = exit.cause.reasons[0];

          if (reason?._tag === "Fail") {
            expect(reason.error).toBeInstanceOf(WikiTransientError);

            if (reason.error instanceof WikiTransientError) {
              expect(reason.error.kind).toBe("http_5xx");
              expect(reason.error.status).toBe(500);
            }
          }
        }

        const requests = yield* env.http.requests;

        expect(requests).toHaveLength(3);
        expect(requests.map((req) => req.timestampMs)).toEqual([0, 1000, 3000]);

        const fs = yield* FileSystem.FileSystem;

        expect(yield* fs.exists(env.sourcesDir)).toBe(false);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );

  it.effect("retries network transport errors up to 3 attempts then aborts", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const env = yield* makeCliTestEnv({
          responder: (req) => Effect.fail(transportError(req, "ECONNRESET")),
        });

        const exit = yield* runWithTestClock(
          runScraperCli(["add-season", "1", "Survivor: Borneo"]).pipe(Effect.provide(env.layer)),
        );

        expect(Exit.isFailure(exit)).toBe(true);

        if (Exit.isFailure(exit)) {
          const reason = exit.cause.reasons[0];

          if (reason?._tag === "Fail") {
            expect(reason.error).toBeInstanceOf(WikiTransientError);

            if (reason.error instanceof WikiTransientError) {
              expect(reason.error.kind).toBe("network");
            }
          }
        }

        const requests = yield* env.http.requests;

        expect(requests).toHaveLength(3);
        expect(requests.map((req) => req.timestampMs)).toEqual([0, 1000, 3000]);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );

  it.effect("retries MediaWiki maxlag errors and honours Retry-After header", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = makeSeasonWithSharedPages(1, { title: "Survivor: Borneo" });
        const state = makeFakeWikiState({ pages: fixture.allPages });
        let attempts = 0;

        const env = yield* makeCliTestEnv({
          responder: (req, url) => {
            attempts += 1;

            if (attempts === 1) {
              return Effect.succeed(
                jsonWebResponse(
                  req,
                  {
                    error: {
                      code: "maxlag",
                      info: "Waiting for db: 7 seconds lagged.",
                    },
                  },
                  { status: 200, headers: { "retry-after": "5" } },
                ),
              );
            }

            return Effect.succeed(handleMediaWikiApi(state, req, url));
          },
        });

        const exit = yield* runWithTestClock(
          runScraperCli(["add-season", "1", "Survivor: Borneo"]).pipe(Effect.provide(env.layer)),
        );

        expect(Exit.isSuccess(exit)).toBe(true);

        const requests = yield* env.http.requests;

        // Backoff would be 1s, but Retry-After: 5 takes precedence -> 2nd attempt at t = 5000ms,
        // followed by season parse (6000ms) and castaway resolve (7000ms).
        expect(requests.map((req) => req.timestampMs)).toEqual([0, 5000, 6000, 7000]);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );

  it.effect("caps exponential backoff at 30 seconds", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const env = yield* makeCliTestEnv({
          responder: (req) =>
            Effect.succeed(jsonWebResponse(req, { error: "Bad Gateway" }, { status: 502 })),
          policy: { ...WIKI_POLICY, retryBaseDelay: Duration.seconds(20) },
        });

        const exit = yield* runWithTestClock(
          runScraperCli(["add-season", "1", "Survivor: Borneo"]).pipe(Effect.provide(env.layer)),
        );

        expect(Exit.isFailure(exit)).toBe(true);

        const requests = yield* env.http.requests;

        // Attempt 1 at t=0, delay 20s -> attempt 2 at t=20000, raw 40s capped at 30s -> attempt 3 at t=50000.
        expect(requests.map((req) => req.timestampMs)).toEqual([0, 20000, 50000]);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );

  it.effect("honours Retry-After HTTP-date header on 503 responses", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = makeSeasonWithSharedPages(1, { title: "Survivor: Borneo" });
        const state = makeFakeWikiState({ pages: fixture.allPages });
        let attempts = 0;

        // Start TestClock at 2026-12-10T00:00:00Z and send Retry-After 12 seconds later.
        const startMs = Date.UTC(2026, 11, 10, 0, 0, 0);

        yield* TestClock.setTime(startMs);

        const retryAtHeader = new Date(startMs + 12_000).toUTCString();

        const env = yield* makeCliTestEnv({
          responder: (req, url) => {
            attempts += 1;

            if (attempts === 1) {
              return Effect.succeed(
                jsonWebResponse(
                  req,
                  { error: "Service Unavailable" },
                  { status: 503, headers: { "retry-after": retryAtHeader } },
                ),
              );
            }

            return Effect.succeed(handleMediaWikiApi(state, req, url));
          },
        });

        const exit = yield* runWithTestClock(
          runScraperCli(["add-season", "1", "Survivor: Borneo"]).pipe(Effect.provide(env.layer)),
        );

        expect(Exit.isSuccess(exit)).toBe(true);

        const requests = yield* env.http.requests;

        expect(requests.map((req) => req.timestampMs - startMs)).toEqual([
          0, 12_000, 13_000, 14_000,
        ]);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );

  it.effect("retries a body lost mid-transfer as a network error", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = makeSeasonWithSharedPages(1, { title: "Survivor: Borneo" });
        const state = makeFakeWikiState({ pages: fixture.allPages });
        let attempts = 0;

        const env = yield* makeCliTestEnv({
          responder: (req, url) => {
            attempts += 1;

            return Effect.succeed(
              attempts === 1 ? truncatedWebResponse(req) : handleMediaWikiApi(state, req, url),
            );
          },
        });

        const exit = yield* runWithTestClock(
          runScraperCli(["add-season", "1", "Survivor: Borneo"]).pipe(Effect.provide(env.layer)),
        );

        expect(Exit.isSuccess(exit)).toBe(true);
        expect((yield* env.http.requests).map((req) => req.timestampMs)).toEqual([
          0, 1000, 2000, 3000,
        ]);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );

  it.effect(
    "resolvePages supports checkTemplates and reports namespace and matching templates",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const castaway = makeCastawayPage({
            title: "Caleb Stone",
            pageId: 3001,
            revId: 40001,
          });

          const nonCastaway = {
            title: "Kestrel",
            pageId: 3002,
            ns: 0,
            revId: 40002,
            revTimestamp: "2026-11-15T12:00:00Z",
            wikitext: "{{Tribe|name=Kestrel}}",
            parsoidHtml: "<p>Kestrel</p>",
            templates: ["Template:Tribe"],
          };

          const state = makeFakeWikiState({ pages: [castaway, nonCastaway] });

          const env = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
          });

          const exit = yield* runWithTestClock(
            Effect.gen(function* () {
              const client = yield* WikiClient;

              return yield* client.resolvePages(["Caleb Stone", "Kestrel"], {
                checkTemplates: [CASTAWAY_INFOBOX_TEMPLATE],
              });
            }).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(exit)).toBe(true);

          if (Exit.isSuccess(exit)) {
            expect(exit.value[0]?.ns).toBe(0);
            expect(exit.value[0]?.templates).toEqual([CASTAWAY_INFOBOX_TEMPLATE]);
            expect(exit.value[1]?.ns).toBe(0);
            expect(exit.value[1]?.templates).toEqual([]);
          }

          const requests = yield* env.http.requests;

          expect(requests).toHaveLength(1);
          expect(requests[0]?.url.searchParams.get("prop")).toBe("info|revisions|templates");
          expect(requests[0]?.url.searchParams.get("tltitles")).toBe(CASTAWAY_INFOBOX_TEMPLATE);
          expect(requests[0]?.url.searchParams.get("tllimit")).toBe("max");
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect(
    "resolvePages follows tlcontinue pagination for checkTemplates and ignores non-template continue keys",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          let calls = 0;

          const env = yield* makeCliTestEnv({
            responder: (req, url) => {
              calls += 1;

              if (calls === 1) {
                return Effect.succeed(
                  jsonWebResponse(req, {
                    continue: {
                      tlcontinue: "3002|10|Contestant",
                      rvcontinue: "20261114000000|40000",
                      continue: "||",
                    },
                    query: {
                      pages: [
                        {
                          pageid: 3001,
                          ns: 0,
                          title: "Caleb Stone",
                          revisions: [
                            {
                              revid: 40001,
                              timestamp: "2026-11-15T12:00:00Z",
                              sha1: "a".repeat(40),
                            },
                          ],
                          templates: [{ ns: 10, title: CASTAWAY_INFOBOX_TEMPLATE }],
                        },
                        {
                          pageid: 3002,
                          ns: 0,
                          title: "Nadia Reid",
                          revisions: [
                            {
                              revid: 40002,
                              timestamp: "2026-11-15T12:00:00Z",
                              sha1: "b".repeat(40),
                            },
                          ],
                        },
                      ],
                    },
                  }),
                );
              }

              expect(url.searchParams.get("tlcontinue")).toBe("3002|10|Contestant");

              return Effect.succeed(
                jsonWebResponse(req, {
                  continue: {
                    rvcontinue: "20261114000000|40000",
                    continue: "||",
                  },
                  query: {
                    pages: [
                      {
                        pageid: 3002,
                        ns: 0,
                        title: "Nadia Reid",
                        templates: [{ ns: 10, title: CASTAWAY_INFOBOX_TEMPLATE }],
                      },
                    ],
                  },
                }),
              );
            },
          });

          const exit = yield* runWithTestClock(
            Effect.gen(function* () {
              const client = yield* WikiClient;

              return yield* client.resolvePages(["Caleb Stone", "Nadia Reid"], {
                checkTemplates: [CASTAWAY_INFOBOX_TEMPLATE],
              });
            }).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(exit)).toBe(true);

          if (Exit.isSuccess(exit)) {
            expect(exit.value[0]?.templates).toEqual([CASTAWAY_INFOBOX_TEMPLATE]);
            expect(exit.value[1]?.templates).toEqual([CASTAWAY_INFOBOX_TEMPLATE]);
          }

          expect(calls).toBe(2);
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect("does not retry non-5xx 4xx errors or non-maxlag MediaWiki API errors", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const env404 = yield* makeCliTestEnv({
          responder: (req) => Effect.succeed(textWebResponse(req, "Not Found", { status: 404 })),
        });

        const exit404 = yield* runWithTestClock(
          runScraperCli(["add-season", "1", "Survivor: Borneo"]).pipe(Effect.provide(env404.layer)),
        );

        expect(Exit.isFailure(exit404)).toBe(true);
        expect(yield* env404.http.requests).toHaveLength(1);

        const envApiError = yield* makeCliTestEnv({
          responder: (req) =>
            Effect.succeed(
              jsonWebResponse(req, {
                error: { code: "badtitle", info: "Bad title" },
              }),
            ),
        });

        const exitApiError = yield* runWithTestClock(
          runScraperCli(["add-season", "1", "Survivor: Borneo"]).pipe(
            Effect.provide(envApiError.layer),
          ),
        );

        expect(Exit.isFailure(exitApiError)).toBe(true);
        expect(yield* envApiError.http.requests).toHaveLength(1);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );
});

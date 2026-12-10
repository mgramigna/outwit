import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, FileSystem, Path, Schema } from "effect";
import { TestConsole } from "effect/testing";
import {
  PageProperties,
  runScraperCli,
  SeasonExtractedTables,
  SeasonManifest,
  sha1Hex,
} from "../src/index.ts";
import {
  handleMediaWikiApi,
  makeCliTestEnv,
  makeFakeWikiState,
  makeSeasonPages,
  runWithTestClock,
  textWebResponse,
} from "./support/fake-wiki.ts";

const SeasonManifestFromJson = Schema.fromJsonString(SeasonManifest);
const PagePropertiesFromJson = Schema.fromJsonString(PageProperties);
const SeasonExtractedTablesFromJson = Schema.fromJsonString(SeasonExtractedTables);
const FIXTURES_DIR = new URL("./fixtures", import.meta.url).pathname;

describe("scraper CLI", () => {
  it.effect("prints --help listing add-season, fetch, and inspect without touching the wiki", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const state = makeFakeWikiState({ pages: [] });

        const env = yield* makeCliTestEnv({
          responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
        });

        const output = yield* Effect.gen(function* () {
          yield* runScraperCli(["--help"]);

          return yield* TestConsole.logLines;
        }).pipe(Effect.provide(env.layer));

        const rendered = output.map(String).join("\n");

        expect(rendered).toContain("add-season");
        expect(rendered).toContain("fetch");
        expect(rendered).toContain("inspect");
        expect(yield* env.http.requests).toHaveLength(0);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );

  it.effect("add-season resolves redirects and writes the Season manifest", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const pages = makeSeasonPages(50, {
          title: "Survivor 50: In the Hands of the Fans",
          pageIdBase: 250000,
          revIdBase: 900000,
        });

        const state = makeFakeWikiState({
          pages,
          normalized: { Survivor_50: "Survivor 50" },
          redirects: { "Survivor 50": "Survivor 50: In the Hands of the Fans" },
        });

        const env = yield* makeCliTestEnv({
          responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
        });

        const exit = yield* runWithTestClock(
          runScraperCli(["add-season", "50", "Survivor_50"]).pipe(Effect.provide(env.layer)),
        );

        expect(Exit.isSuccess(exit)).toBe(true);

        const requests = yield* env.http.requests;

        expect(requests).toHaveLength(1);
        expect(requests[0]?.url.pathname).toBe("/api.php");
        expect(requests[0]?.url.searchParams.get("maxlag")).toBe("5");
        expect(requests[0]?.url.searchParams.get("redirects")).toBe("1");
        expect(requests[0]?.userAgent).toMatch(
          /^outwit-scraper\/\S+ \(\+https:\/\/github\.com\/mgramigna\/outwit\)$/,
        );

        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const manifestPath = path.join(env.sourcesDir, "seasons", "50.json");
        const rawManifest = yield* fs.readFileString(manifestPath);
        const manifest = yield* Schema.decodeEffect(SeasonManifestFromJson)(rawManifest);

        expect(manifest).toEqual({
          season: 50,
          pages: [
            {
              role: "season",
              title: "Survivor 50: In the Hands of the Fans",
              pageId: 250001,
              revId: 900001,
              sha1: sha1Hex(pages[0]!.wikitext),
              revTimestamp: "2026-11-15T12:00:00Z",
            },
            {
              role: "epguide",
              title: "Template:S50epguide",
              pageId: 250002,
              revId: 900002,
              sha1: sha1Hex(pages[1]!.wikitext),
              revTimestamp: "2026-11-15T12:05:00Z",
            },
            {
              role: "votetable",
              title: "Template:S50votetable",
              pageId: 250003,
              revId: 900003,
              sha1: sha1Hex(pages[2]!.wikitext),
              revTimestamp: "2026-11-15T12:10:00Z",
            },
          ],
        });
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );

  it.effect("add-season fails without writing anything when the title is missing", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const [, epguide, votetable] = makeSeasonPages(1, { title: "Survivor: Borneo" });
        const state = makeFakeWikiState({ pages: [epguide!, votetable!] });

        const env = yield* makeCliTestEnv({
          responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
        });

        const exit = yield* runWithTestClock(
          runScraperCli(["add-season", "1", "Survivor: Nonexistent"]).pipe(
            Effect.provide(env.layer),
          ),
        );

        expect(Exit.isFailure(exit)).toBe(true);

        const fs = yield* FileSystem.FileSystem;

        expect(yield* fs.exists(env.sourcesDir)).toBe(false);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );

  it.effect("add-season fails without writing anything when either template is missing", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const [seasonPage, epguide] = makeSeasonPages(1, { title: "Survivor: Borneo" });
        const state = makeFakeWikiState({ pages: [seasonPage!, epguide!] });

        const env = yield* makeCliTestEnv({
          responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
        });

        const exit = yield* runWithTestClock(
          runScraperCli(["add-season", "1", "Survivor: Borneo"]).pipe(Effect.provide(env.layer)),
        );

        expect(Exit.isFailure(exit)).toBe(true);

        const fs = yield* FileSystem.FileSystem;

        expect(yield* fs.exists(env.sourcesDir)).toBe(false);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );

  it.effect("add-season refuses to overwrite an existing Season manifest", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const pages = makeSeasonPages(1, { title: "Survivor: Borneo" });
        const state = makeFakeWikiState({ pages });

        const env = yield* makeCliTestEnv({
          responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
        });

        const first = yield* runWithTestClock(
          runScraperCli(["add-season", "1", "Survivor: Borneo"]).pipe(Effect.provide(env.layer)),
        );

        expect(Exit.isSuccess(first)).toBe(true);
        expect(yield* env.http.requests).toHaveLength(1);

        const second = yield* runWithTestClock(
          runScraperCli(["add-season", "1", "Survivor: Borneo"]).pipe(Effect.provide(env.layer)),
        );

        expect(Exit.isFailure(second)).toBe(true);
        expect(yield* env.http.requests).toHaveLength(1);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );

  it.effect(
    "fetch caches wikitext, Parsoid HTML, and season properties atomically, skips cached revisions, and never changes manifests",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const pages = makeSeasonPages(1, { title: "Survivor: Borneo" });
          const state = makeFakeWikiState({ pages });

          const env = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
          });

          const addExit = yield* runWithTestClock(
            runScraperCli(["add-season", "1", "Survivor: Borneo"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(addExit)).toBe(true);

          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const manifestPath = path.join(env.sourcesDir, "seasons", "1.json");
          const manifestBefore = yield* fs.readFileString(manifestPath);

          const fetchExit = yield* runWithTestClock(
            runScraperCli(["fetch"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(fetchExit)).toBe(true);

          // 1 add-season query + 1 batched wikitext query + 3 parse requests = 5 total requests.
          // The 4 requests within the `fetch` invocation are paced at 1 req/s under TestClock.
          const afterFirstFetch = yield* env.http.requests;

          expect(afterFirstFetch).toHaveLength(5);
          expect(afterFirstFetch.slice(1).map((req) => req.timestampMs)).toEqual([
            0, 1000, 2000, 3000,
          ]);

          for (const req of afterFirstFetch) {
            expect(req.url.pathname).toBe("/api.php");
            expect(req.url.searchParams.get("maxlag")).toBe("5");
            expect(req.userAgent).toMatch(
              /^outwit-scraper\/\S+ \(\+https:\/\/github\.com\/mgramigna\/outwit\)$/,
            );
          }

          // Verify cached artifacts per revision ID.
          const seasonRev = pages[0]!;
          const epguideRev = pages[1]!;
          const votetableRev = pages[2]!;

          expect(
            yield* fs.readFileString(path.join(env.cacheDir, String(seasonRev.revId), "wikitext")),
          ).toBe(seasonRev.wikitext);

          expect(
            yield* fs.readFileString(
              path.join(env.cacheDir, String(seasonRev.revId), "parsoid.html"),
            ),
          ).toBe(seasonRev.parsoidHtml);

          const rawProps = yield* fs.readFileString(
            path.join(env.cacheDir, String(seasonRev.revId), "properties.json"),
          );

          const props = yield* Schema.decodeEffect(PagePropertiesFromJson)(rawProps);

          expect(props).toEqual(seasonRev.properties);

          // Templates store wikitext and parsoid.html, but no properties.json.
          for (const templateRev of [epguideRev, votetableRev]) {
            expect(
              yield* fs.readFileString(
                path.join(env.cacheDir, String(templateRev.revId), "wikitext"),
              ),
            ).toBe(templateRev.wikitext);

            expect(
              yield* fs.readFileString(
                path.join(env.cacheDir, String(templateRev.revId), "parsoid.html"),
              ),
            ).toBe(templateRev.parsoidHtml);

            expect(
              yield* fs.exists(
                path.join(env.cacheDir, String(templateRev.revId), "properties.json"),
              ),
            ).toBe(false);
          }

          // No stray atomic temp files remain in any revision directory.
          for (const page of pages) {
            const entries = yield* fs.readDirectory(path.join(env.cacheDir, String(page.revId)));

            expect(entries.some((entry) => entry.endsWith(".tmp"))).toBe(false);
          }

          // Manifest was never touched by fetch.
          expect(yield* fs.readFileString(manifestPath)).toBe(manifestBefore);

          // A second fetch makes zero HTTP requests because every revision is already cached.
          const secondFetchExit = yield* runWithTestClock(
            runScraperCli(["fetch"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(secondFetchExit)).toBe(true);
          expect(yield* env.http.requests).toHaveLength(5);
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect(
    "fetch rejects wikitext whose SHA-1 does not match the manifest and caches nothing",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const pages = makeSeasonPages(1, { title: "Survivor: Borneo" });
          const goodState = makeFakeWikiState({ pages });

          const tamperedPages = [
            {
              ...pages[0]!,
              wikitext: "TAMPERED WIKITEXT",
              sha1Override: sha1Hex(pages[0]!.wikitext),
            },
            pages[1]!,
            pages[2]!,
          ];

          const tamperedState = makeFakeWikiState({ pages: tamperedPages });
          let phase: "add" | "fetch" = "add";

          const env = yield* makeCliTestEnv({
            responder: (req, url) =>
              Effect.succeed(
                handleMediaWikiApi(phase === "add" ? goodState : tamperedState, req, url),
              ),
          });

          const addExit = yield* runWithTestClock(
            runScraperCli(["add-season", "1", "Survivor: Borneo"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(addExit)).toBe(true);

          phase = "fetch";

          const fetchExit = yield* runWithTestClock(
            runScraperCli(["fetch"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isFailure(fetchExit)).toBe(true);

          const fs = yield* FileSystem.FileSystem;

          expect(yield* fs.exists(env.cacheDir)).toBe(false);
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect("fetch detects corrupted cached wikitext against the manifest SHA-1", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const pages = makeSeasonPages(1, { title: "Survivor: Borneo" });
        const state = makeFakeWikiState({ pages });

        const env = yield* makeCliTestEnv({
          responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
        });

        yield* runWithTestClock(
          runScraperCli(["add-season", "1", "Survivor: Borneo"]).pipe(Effect.provide(env.layer)),
        );

        yield* runWithTestClock(runScraperCli(["fetch"]).pipe(Effect.provide(env.layer)));

        const requestsAfterFirstFetch = (yield* env.http.requests).length;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const wikitextFile = path.join(env.cacheDir, String(pages[0]!.revId), "wikitext");

        yield* fs.writeFileString(wikitextFile, "corrupted on disk");

        const secondFetch = yield* runWithTestClock(
          runScraperCli(["fetch"]).pipe(Effect.provide(env.layer)),
        );

        expect(Exit.isFailure(secondFetch)).toBe(true);
        expect(yield* env.http.requests).toHaveLength(requestsAfterFirstFetch);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );

  it.effect("fetch batches wikitext queries up to 50 revisions per request", () =>
    Effect.scoped(
      Effect.gen(function* () {
        // 18 seasons * 3 pages = 54 pinned revisions -> must batch as 50 + 4.
        const allPages = Array.from({ length: 18 }, (_, index) =>
          makeSeasonPages(index + 1),
        ).flat();

        const state = makeFakeWikiState({ pages: allPages });

        const env = yield* makeCliTestEnv({
          responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
        });

        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const seasonsDir = path.join(env.sourcesDir, "seasons");

        yield* fs.makeDirectory(seasonsDir, { recursive: true });

        for (let season = 1; season <= 18; season++) {
          const slice = allPages.slice((season - 1) * 3, season * 3);

          const manifest = SeasonManifest.make({
            season,
            pages: [
              {
                role: "season",
                title: slice[0]!.title,
                pageId: slice[0]!.pageId,
                revId: slice[0]!.revId,
                sha1: sha1Hex(slice[0]!.wikitext),
                revTimestamp: slice[0]!.revTimestamp,
              },
              {
                role: "epguide",
                title: slice[1]!.title,
                pageId: slice[1]!.pageId,
                revId: slice[1]!.revId,
                sha1: sha1Hex(slice[1]!.wikitext),
                revTimestamp: slice[1]!.revTimestamp,
              },
              {
                role: "votetable",
                title: slice[2]!.title,
                pageId: slice[2]!.pageId,
                revId: slice[2]!.revId,
                sha1: sha1Hex(slice[2]!.wikitext),
                revTimestamp: slice[2]!.revTimestamp,
              },
            ],
          });

          const encoded = yield* Schema.encodeEffect(SeasonManifestFromJson)(manifest);

          yield* fs.writeFileString(path.join(seasonsDir, `${season}.json`), `${encoded}\n`);
        }

        const exit = yield* runWithTestClock(
          runScraperCli(["fetch"]).pipe(Effect.provide(env.layer)),
        );

        expect(Exit.isSuccess(exit)).toBe(true);

        const requests = yield* env.http.requests;

        const wikitextBatchSizes: Array<number> = [];

        for (const req of requests) {
          if (req.url.searchParams.get("action") === "query") {
            wikitextBatchSizes.push((req.url.searchParams.get("revids") ?? "").split("|").length);
          }
        }

        expect(wikitextBatchSizes).toEqual([50, 4]);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );

  it.effect("fetch succeeds with zero requests when no Season manifests exist yet", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const state = makeFakeWikiState({ pages: [] });

        const env = yield* makeCliTestEnv({
          responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
        });

        const exit = yield* runWithTestClock(
          runScraperCli(["fetch"]).pipe(Effect.provide(env.layer)),
        );

        expect(Exit.isSuccess(exit)).toBe(true);
        expect(yield* env.http.requests).toHaveLength(0);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );

  it.effect(
    "fetch aborts cleanly on a mid-run challenge and resumes without re-fetching cached revisions",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const pages = makeSeasonPages(1, { title: "Survivor: Borneo" });
          const state = makeFakeWikiState({ pages });
          let blockSecondParse = true;

          const env = yield* makeCliTestEnv({
            responder: (req, url) => {
              if (
                blockSecondParse &&
                url.searchParams.get("action") === "parse" &&
                url.searchParams.get("oldid") === String(pages[1]!.revId)
              ) {
                return Effect.succeed(
                  textWebResponse(req, "<html>Just a moment...</html>", {
                    status: 403,
                    headers: { "cf-mitigated": "challenge" },
                  }),
                );
              }

              return Effect.succeed(handleMediaWikiApi(state, req, url));
            },
          });

          yield* runWithTestClock(
            runScraperCli(["add-season", "1", "Survivor: Borneo"]).pipe(Effect.provide(env.layer)),
          );

          const abortedExit = yield* runWithTestClock(
            runScraperCli(["fetch"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isFailure(abortedExit)).toBe(true);

          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;

          // First revision's parse was cached; the challenged second revision's HTML was NOT cached.
          expect(
            yield* fs.exists(path.join(env.cacheDir, String(pages[0]!.revId), "parsoid.html")),
          ).toBe(true);

          expect(
            yield* fs.exists(path.join(env.cacheDir, String(pages[1]!.revId), "parsoid.html")),
          ).toBe(false);

          expect(
            yield* fs.exists(path.join(env.cacheDir, String(pages[2]!.revId), "parsoid.html")),
          ).toBe(false);

          const requestsBeforeResume = (yield* env.http.requests).length;

          blockSecondParse = false;

          const resumedExit = yield* runWithTestClock(
            runScraperCli(["fetch"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(resumedExit)).toBe(true);

          // Only the two remaining uncached parses should be requested on resume.
          const resumedRequests = (yield* env.http.requests).slice(requestsBeforeResume);

          expect(resumedRequests).toHaveLength(2);
          expect(resumedRequests.map((req) => req.url.searchParams.get("oldid"))).toEqual([
            String(pages[1]!.revId),
            String(pages[2]!.revId),
          ]);
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect(
    "inspect prints a cached Season's extracted rows as JSON without making any HTTP requests",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;

          const castHtml = yield* fs.readFileString(
            path.join(FIXTURES_DIR, "cast", "plain-season.html"),
          );

          const epguideHtml = yield* fs.readFileString(
            path.join(FIXTURES_DIR, "epguide", "plain-season.html"),
          );

          const votetableHtml = yield* fs.readFileString(
            path.join(FIXTURES_DIR, "votetable", "plain-season.html"),
          );

          const env = yield* makeCliTestEnv({
            responder: (req, url) =>
              Effect.succeed(handleMediaWikiApi(makeFakeWikiState({ pages: [] }), req, url)),
          });

          const seasonWikitext = "== Castaways ==\nInvented season 99";
          const epguideWikitext = '{| class="wikitable"\n|-\n! Episode\n|}';
          const votetableWikitext = '{| class="wikitable vote-hover"\n|-\n! Vote\n|}';

          const manifest = SeasonManifest.make({
            season: 99,
            pages: [
              {
                role: "season",
                title: "Survivor: Crestfall",
                pageId: 99001,
                revId: 990001,
                sha1: sha1Hex(seasonWikitext),
                revTimestamp: "2026-11-15T12:00:00Z",
              },
              {
                role: "epguide",
                title: "Template:S99epguide",
                pageId: 99002,
                revId: 990002,
                sha1: sha1Hex(epguideWikitext),
                revTimestamp: "2026-11-15T12:05:00Z",
              },
              {
                role: "votetable",
                title: "Template:S99votetable",
                pageId: 99003,
                revId: 990003,
                sha1: sha1Hex(votetableWikitext),
                revTimestamp: "2026-11-15T12:10:00Z",
              },
            ],
          });

          const seasonsDir = path.join(env.sourcesDir, "seasons");

          yield* fs.makeDirectory(seasonsDir, { recursive: true });

          const encodedManifest = yield* Schema.encodeEffect(SeasonManifestFromJson)(manifest);

          yield* fs.writeFileString(path.join(seasonsDir, "99.json"), `${encodedManifest}\n`);

          const cacheEntries = [
            { revId: 990001, wikitext: seasonWikitext, html: castHtml },
            { revId: 990002, wikitext: epguideWikitext, html: epguideHtml },
            { revId: 990003, wikitext: votetableWikitext, html: votetableHtml },
          ] as const;

          for (const entry of cacheEntries) {
            const dir = path.join(env.cacheDir, String(entry.revId));

            yield* fs.makeDirectory(dir, { recursive: true });
            yield* fs.writeFileString(path.join(dir, "wikitext"), entry.wikitext);
            yield* fs.writeFileString(path.join(dir, "parsoid.html"), entry.html);
          }

          const output = yield* Effect.gen(function* () {
            yield* runScraperCli(["inspect", "99"]);

            return yield* TestConsole.logLines;
          }).pipe(Effect.provide(env.layer));

          expect(yield* env.http.requests).toHaveLength(0);

          const jsonText = output.map(String).join("\n");
          const decoded = yield* Schema.decodeEffect(SeasonExtractedTablesFromJson)(jsonText);

          expect(decoded.season).toBe(99);
          expect(decoded.pages).toEqual({
            season: { page: "Survivor: Crestfall", revId: 990001 },
            epguide: { page: "Template:S99epguide", revId: 990002 },
            votetable: { page: "Template:S99votetable", revId: 990003 },
          });
          expect(decoded.cast).toHaveLength(6);
          expect(decoded.episodes).toHaveLength(4);
          expect(decoded.voteTable.columns).toHaveLength(6);
          expect(decoded.voteTable.voters).toHaveLength(6);
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect(
    "inspect fails cleanly without HTTP requests when a pinned revision is not cached",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;

          const env = yield* makeCliTestEnv({
            responder: (req, url) =>
              Effect.succeed(handleMediaWikiApi(makeFakeWikiState({ pages: [] }), req, url)),
          });

          const pages = makeSeasonPages(99, { title: "Survivor: Crestfall" });

          const manifest = SeasonManifest.make({
            season: 99,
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

          const seasonsDir = path.join(env.sourcesDir, "seasons");

          yield* fs.makeDirectory(seasonsDir, { recursive: true });

          const encodedManifest = yield* Schema.encodeEffect(SeasonManifestFromJson)(manifest);

          yield* fs.writeFileString(path.join(seasonsDir, "99.json"), `${encodedManifest}\n`);

          const exit = yield* Effect.exit(
            runScraperCli(["inspect", "99"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isFailure(exit)).toBe(true);
          expect(yield* env.http.requests).toHaveLength(0);
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect("inspect fails cleanly when cached wikitext fails SHA-1 verification", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        const castHtml = yield* fs.readFileString(
          path.join(FIXTURES_DIR, "cast", "plain-season.html"),
        );

        const epguideHtml = yield* fs.readFileString(
          path.join(FIXTURES_DIR, "epguide", "plain-season.html"),
        );

        const votetableHtml = yield* fs.readFileString(
          path.join(FIXTURES_DIR, "votetable", "plain-season.html"),
        );

        const env = yield* makeCliTestEnv({
          responder: (req, url) =>
            Effect.succeed(handleMediaWikiApi(makeFakeWikiState({ pages: [] }), req, url)),
        });

        const manifest = SeasonManifest.make({
          season: 99,
          pages: [
            {
              role: "season",
              title: "Survivor: Crestfall",
              pageId: 99001,
              revId: 990001,
              sha1: sha1Hex("expected season wikitext"),
              revTimestamp: "2026-11-15T12:00:00Z",
            },
            {
              role: "epguide",
              title: "Template:S99epguide",
              pageId: 99002,
              revId: 990002,
              sha1: sha1Hex("expected epguide wikitext"),
              revTimestamp: "2026-11-15T12:05:00Z",
            },
            {
              role: "votetable",
              title: "Template:S99votetable",
              pageId: 99003,
              revId: 990003,
              sha1: sha1Hex("expected votetable wikitext"),
              revTimestamp: "2026-11-15T12:10:00Z",
            },
          ],
        });

        const seasonsDir = path.join(env.sourcesDir, "seasons");

        yield* fs.makeDirectory(seasonsDir, { recursive: true });

        const encodedManifest = yield* Schema.encodeEffect(SeasonManifestFromJson)(manifest);

        yield* fs.writeFileString(path.join(seasonsDir, "99.json"), `${encodedManifest}\n`);

        const entries = [
          { revId: 990001, wikitext: "CORRUPTED WIKITEXT", html: castHtml },
          { revId: 990002, wikitext: "expected epguide wikitext", html: epguideHtml },
          { revId: 990003, wikitext: "expected votetable wikitext", html: votetableHtml },
        ] as const;

        for (const entry of entries) {
          const dir = path.join(env.cacheDir, String(entry.revId));

          yield* fs.makeDirectory(dir, { recursive: true });
          yield* fs.writeFileString(path.join(dir, "wikitext"), entry.wikitext);
          yield* fs.writeFileString(path.join(dir, "parsoid.html"), entry.html);
        }

        const exit = yield* Effect.exit(
          runScraperCli(["inspect", "99"]).pipe(Effect.provide(env.layer)),
        );

        expect(Exit.isFailure(exit)).toBe(true);
        expect(yield* env.http.requests).toHaveLength(0);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );
});

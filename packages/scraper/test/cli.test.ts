import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, FileSystem, Path, Schema } from "effect";
import { TestConsole } from "effect/testing";
import {
  CastawayLinkError,
  ExtractError,
  extractCastawayInfobox,
  PageProperties,
  PageSource,
  runScraperCli,
  SeasonExtractedTables,
  SeasonManifest,
  sha1Hex,
  SharedManifest,
} from "../src/index.ts";
import {
  handleMediaWikiApi,
  makeCastawayPage,
  makeCliTestEnv,
  makeFakeWikiState,
  makeSeasonPages,
  makeSeasonWithSharedPages,
  makeTribecolorPage,
  runWithTestClock,
  textWebResponse,
} from "./support/fake-wiki.ts";

const SeasonManifestFromJson = Schema.fromJsonString(SeasonManifest);
const SharedManifestFromJson = Schema.fromJsonString(SharedManifest);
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

  it.effect(
    "add-season resolves redirects and writes the Season manifest and shared manifest",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const castawayA = makeCastawayPage({
            title: "Caleb Stone-Wright",
            pageId: 250202,
            revId: 900202,
            birthDateHtml:
              'June 14, 1984 <span style="display:none"> (<span class="bday">1984-06-14</span>) </span>',
          });

          const castawayB = makeCastawayPage({
            title: "Nadia Reid",
            pageId: 250101,
            revId: 900101,
          });

          const fixture = makeSeasonWithSharedPages(50, {
            title: "Survivor 50: In the Hands of the Fans",
            pageIdBase: 250000,
            revIdBase: 900000,
            castaways: [castawayA, castawayB],
            castLinks: ["Caleb_Stone", "Nadia Reid"],
          });

          const state = makeFakeWikiState({
            pages: fixture.allPages,
            normalized: {
              Survivor_50: "Survivor 50",
              Caleb_Stone: "Caleb Stone",
            },
            redirects: {
              "Survivor 50": "Survivor 50: In the Hands of the Fans",
              "Caleb Stone": "Caleb Stone-Wright",
            },
          });

          const env = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
          });

          const exit = yield* runWithTestClock(
            runScraperCli(["add-season", "50", "Survivor_50"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(exit)).toBe(true);

          // 1 resolve (season + templates + Tribecolor) + 1 season parse + 1 resolve (castaways).
          const requests = yield* env.http.requests;

          expect(requests).toHaveLength(3);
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
          const pages = fixture.seasonPages;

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

          const sharedPath = path.join(env.sourcesDir, "shared.json");
          const rawShared = yield* fs.readFileString(sharedPath);
          const shared = yield* Schema.decodeEffect(SharedManifestFromJson)(rawShared);

          // Sorted deterministically by pageId (250101 before 250202) with resolved canonical titles.
          expect(shared).toEqual({
            castaways: [
              {
                pageId: 250101,
                title: "Nadia Reid",
                revId: 900101,
                sha1: sha1Hex(castawayB.wikitext),
                revTimestamp: castawayB.revTimestamp,
              },
              {
                pageId: 250202,
                title: "Caleb Stone-Wright",
                revId: 900202,
                sha1: sha1Hex(castawayA.wikitext),
                revTimestamp: castawayA.revTimestamp,
              },
            ],
            templates: [
              {
                pageId: fixture.tribecolorPage.pageId,
                title: "Template:Tribecolor",
                revId: fixture.tribecolorPage.revId,
                sha1: sha1Hex(fixture.tribecolorPage.wikitext),
                revTimestamp: fixture.tribecolorPage.revTimestamp,
              },
            ],
          });

          const sourceEntries = yield* fs.readDirectory(env.sourcesDir);

          expect(sourceEntries.some((entry) => entry.endsWith(".tmp"))).toBe(false);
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
        const fixture = makeSeasonWithSharedPages(1, { title: "Survivor: Borneo" });
        const state = makeFakeWikiState({ pages: fixture.allPages });

        const env = yield* makeCliTestEnv({
          responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
        });

        const first = yield* runWithTestClock(
          runScraperCli(["add-season", "1", "Survivor: Borneo"]).pipe(Effect.provide(env.layer)),
        );

        expect(Exit.isSuccess(first)).toBe(true);
        expect(yield* env.http.requests).toHaveLength(3);

        const second = yield* runWithTestClock(
          runScraperCli(["add-season", "1", "Survivor: Borneo"]).pipe(Effect.provide(env.layer)),
        );

        expect(Exit.isFailure(second)).toBe(true);
        expect(yield* env.http.requests).toHaveLength(3);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );

  it.effect(
    "fetch caches wikitext, Parsoid HTML, season and castaway properties, and Tribecolor content atomically, skips cached revisions, and never changes manifests",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fixture = makeSeasonWithSharedPages(1, { title: "Survivor: Borneo" });
          const state = makeFakeWikiState({ pages: fixture.allPages });

          const env = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
          });

          const addExit = yield* runWithTestClock(
            runScraperCli(["add-season", "1", "Survivor: Borneo"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(addExit)).toBe(true);

          const requestsAfterAdd = (yield* env.http.requests).length;
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const manifestPath = path.join(env.sourcesDir, "seasons", "1.json");
          const sharedPath = path.join(env.sourcesDir, "shared.json");
          const manifestBefore = yield* fs.readFileString(manifestPath);
          const sharedBefore = yield* fs.readFileString(sharedPath);

          const fetchExit = yield* runWithTestClock(
            runScraperCli(["fetch"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(fetchExit)).toBe(true);

          // `fetch` makes: 1 batched wikitext query (6 revisions) + 5 parse requests
          // (epguide, votetable, 2 castaways, Tribecolor — season parse was already cached by add-season).
          const allRequests = yield* env.http.requests;
          const fetchRequests = allRequests.slice(requestsAfterAdd);

          expect(fetchRequests).toHaveLength(6);
          expect(fetchRequests.map((req) => req.timestampMs)).toEqual([
            2000, 3000, 4000, 5000, 6000, 7000,
          ]);

          for (const req of allRequests) {
            expect(req.url.pathname).toBe("/api.php");
            expect(req.url.searchParams.get("maxlag")).toBe("5");
            expect(req.userAgent).toMatch(
              /^outwit-scraper\/\S+ \(\+https:\/\/github\.com\/mgramigna\/outwit\)$/,
            );
          }

          // Verify cached artifacts per revision ID.
          const [seasonRev, epguideRev, votetableRev] = fixture.seasonPages;
          const [castawayA, castawayB] = fixture.castawayPages;
          const tribecolorRev = fixture.tribecolorPage;

          for (const pageWithProps of [seasonRev!, castawayA!, castawayB!]) {
            expect(
              yield* fs.readFileString(
                path.join(env.cacheDir, String(pageWithProps.revId), "wikitext"),
              ),
            ).toBe(pageWithProps.wikitext);

            expect(
              yield* fs.readFileString(
                path.join(env.cacheDir, String(pageWithProps.revId), "parsoid.html"),
              ),
            ).toBe(pageWithProps.parsoidHtml);

            const rawProps = yield* fs.readFileString(
              path.join(env.cacheDir, String(pageWithProps.revId), "properties.json"),
            );

            const props = yield* Schema.decodeEffect(PagePropertiesFromJson)(rawProps);

            expect(props).toEqual(pageWithProps.properties);
          }

          // Decode cached castaway properties into birthDate (CalendarDate or null).
          const rawPropsA = yield* fs.readFileString(
            path.join(env.cacheDir, String(castawayA!.revId), "properties.json"),
          );

          const propsA = yield* Schema.decodeEffect(PagePropertiesFromJson)(rawPropsA);

          const infoboxA = yield* extractCastawayInfobox(
            propsA,
            PageSource.make({ page: castawayA!.title, revId: castawayA!.revId }),
          ).pipe(Effect.provide(env.layer));

          expect(infoboxA.birthDate).toBe("1984-06-14");

          const rawPropsB = yield* fs.readFileString(
            path.join(env.cacheDir, String(castawayB!.revId), "properties.json"),
          );

          const propsB = yield* Schema.decodeEffect(PagePropertiesFromJson)(rawPropsB);

          const infoboxB = yield* extractCastawayInfobox(
            propsB,
            PageSource.make({ page: castawayB!.title, revId: castawayB!.revId }),
          ).pipe(Effect.provide(env.layer));

          expect(infoboxB.birthDate).toBeNull();

          // Templates (epguide, votetable, Tribecolor) store wikitext and parsoid.html, no properties.json.
          for (const templateRev of [epguideRev!, votetableRev!, tribecolorRev]) {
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
          for (const page of fixture.allPages) {
            const entries = yield* fs.readDirectory(path.join(env.cacheDir, String(page.revId)));

            expect(entries.some((entry) => entry.endsWith(".tmp"))).toBe(false);
          }

          // Neither manifest was touched by fetch.
          expect(yield* fs.readFileString(manifestPath)).toBe(manifestBefore);
          expect(yield* fs.readFileString(sharedPath)).toBe(sharedBefore);

          // A second fetch makes zero HTTP requests because every revision is already cached.
          const totalBeforeSecondFetch = (yield* env.http.requests).length;

          const secondFetchExit = yield* runWithTestClock(
            runScraperCli(["fetch"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(secondFetchExit)).toBe(true);
          expect(yield* env.http.requests).toHaveLength(totalBeforeSecondFetch);
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect(
    "fetch rejects wikitext whose SHA-1 does not match the manifest and caches nothing",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const pages = makeSeasonPages(1, { title: "Survivor: Borneo" });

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

          const env = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(tamperedState, req, url)),
          });

          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const seasonsDir = path.join(env.sourcesDir, "seasons");

          yield* fs.makeDirectory(seasonsDir, { recursive: true });

          const manifest = SeasonManifest.make({
            season: 1,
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
          expect(yield* fs.exists(env.cacheDir)).toBe(false);
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect("fetch detects corrupted cached wikitext against the manifest SHA-1", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = makeSeasonWithSharedPages(1, { title: "Survivor: Borneo" });
        const state = makeFakeWikiState({ pages: fixture.allPages });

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

        const wikitextFile = path.join(
          env.cacheDir,
          String(fixture.seasonPages[0]!.revId),
          "wikitext",
        );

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
          const fixture = makeSeasonWithSharedPages(1, { title: "Survivor: Borneo" });
          const pages = fixture.seasonPages;
          const state = makeFakeWikiState({ pages: fixture.allPages });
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

          // Season page parse was already cached; the challenged epguide revision's HTML was NOT cached.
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

          // Only the remaining uncached parses (epguide, votetable, castaways, Tribecolor) are requested on resume.
          const resumedRequests = (yield* env.http.requests).slice(requestsBeforeResume);

          expect(resumedRequests.map((req) => req.url.searchParams.get("oldid"))).toEqual([
            String(pages[1]!.revId),
            String(pages[2]!.revId),
            String(fixture.castawayPages[0]!.revId),
            String(fixture.castawayPages[1]!.revId),
            String(fixture.tribecolorPage.revId),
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

  it.effect(
    "Returnee linked through different redirects in two Seasons gets one pin in shared.json without moving existing pins",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const returneeV1 = makeCastawayPage({
            title: "Devon Park",
            pageId: 5002,
            revId: 80002,
            birthDateHtml: "March 10, 1988 (1988-03-10)",
          });

          const returneeV2 = makeCastawayPage({
            title: "Devon Park",
            pageId: 5002,
            revId: 89999,
            birthDateHtml: "March 10, 1988 (1988-03-10)",
          });

          const s1Newbie = makeCastawayPage({
            title: "Caleb Stone",
            pageId: 5003,
            revId: 80003,
          });

          const s2Newbie = makeCastawayPage({
            title: "Aria Vance",
            pageId: 5001,
            revId: 80001,
            birthDateHtml: "1991-08-22",
          });

          const tribecolorV1 = makeTribecolorPage({ pageId: 900, revId: 9000 });
          const tribecolorV2 = makeTribecolorPage({ pageId: 900, revId: 9999 });

          const s1Pages = makeSeasonPages(1, {
            title: "Survivor: First",
            castLinks: ["Dev Park", "Caleb Stone"],
          });

          const s2Pages = makeSeasonPages(2, {
            title: "Survivor: Second",
            castLinks: ["D. Park", "Aria Vance"],
          });

          const state1 = makeFakeWikiState({
            pages: [...s1Pages, returneeV1, s1Newbie, tribecolorV1],
            redirects: { "Dev Park": "Devon Park" },
          });

          const state2 = makeFakeWikiState({
            pages: [...s1Pages, ...s2Pages, returneeV2, s1Newbie, s2Newbie, tribecolorV2],
            redirects: { "Dev Park": "Devon Park", "D. Park": "Devon Park" },
          });

          let activeState = state1;

          const env = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(activeState, req, url)),
          });

          const addS1 = yield* runWithTestClock(
            runScraperCli(["add-season", "1", "Survivor: First"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(addS1)).toBe(true);

          // Advance the wiki revisions for the Returnee and Template:Tribecolor before adding Season 2.
          activeState = state2;

          const addS2 = yield* runWithTestClock(
            runScraperCli(["add-season", "2", "Survivor: Second"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(addS2)).toBe(true);

          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const rawShared = yield* fs.readFileString(path.join(env.sourcesDir, "shared.json"));
          const shared = yield* Schema.decodeEffect(SharedManifestFromJson)(rawShared);

          // One pin per pageId, sorted ascending by pageId (5001, 5002, 5003).
          // Devon Park stays pinned at rev 80002 (not bumped to 89999), and Tribecolor stays at rev 9000.
          expect(shared).toEqual({
            castaways: [
              {
                pageId: 5001,
                title: "Aria Vance",
                revId: 80001,
                sha1: sha1Hex(s2Newbie.wikitext),
                revTimestamp: s2Newbie.revTimestamp,
              },
              {
                pageId: 5002,
                title: "Devon Park",
                revId: 80002,
                sha1: sha1Hex(returneeV1.wikitext),
                revTimestamp: returneeV1.revTimestamp,
              },
              {
                pageId: 5003,
                title: "Caleb Stone",
                revId: 80003,
                sha1: sha1Hex(s1Newbie.wikitext),
                revTimestamp: s1Newbie.revTimestamp,
              },
            ],
            templates: [
              {
                pageId: 900,
                title: "Template:Tribecolor",
                revId: 9000,
                sha1: sha1Hex(tribecolorV1.wikitext),
                revTimestamp: tribecolorV1.revTimestamp,
              },
            ],
          });
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect(
    "add-season fails with page, revision, and cell without writing anything when a cast-table link resolves to no page",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const validCastaway = makeCastawayPage({
            title: "Caleb Stone",
            pageId: 6001,
            revId: 60001,
          });

          const tribecolor = makeTribecolorPage();

          const seasonPages = makeSeasonPages(3, {
            title: "Survivor: Broken Link",
            castLinks: ["Caleb Stone", "Ghost Redirect"],
          });

          const state = makeFakeWikiState({
            pages: [...seasonPages, validCastaway, tribecolor],
            redirects: { "Ghost Redirect": "Nonexistent Castaway" },
          });

          const env = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
          });

          const exit = yield* runWithTestClock(
            runScraperCli(["add-season", "3", "Survivor: Broken Link"]).pipe(
              Effect.provide(env.layer),
            ),
          );

          expect(Exit.isFailure(exit)).toBe(true);

          if (Exit.isFailure(exit)) {
            const reason = exit.cause.reasons[0];

            expect(reason?._tag).toBe("Fail");

            if (reason?._tag === "Fail") {
              expect(reason.error).toBeInstanceOf(CastawayLinkError);

              if (reason.error instanceof CastawayLinkError) {
                expect(reason.error.kind).toBe("missing_page");
                expect(reason.error.page).toBe("Survivor: Broken Link");
                expect(reason.error.revId).toBe(seasonPages[0]!.revId);
                expect(reason.error.cell).toContain("row 3");
                expect(reason.error.cell).toContain("Ghost Redirect");
                expect(reason.error.link).toBe("Ghost Redirect");
                expect(reason.error.resolvedTitle).toBe("Nonexistent Castaway");
              }
            }
          }

          const fs = yield* FileSystem.FileSystem;

          expect(yield* fs.exists(env.sourcesDir)).toBe(false);
          expect(yield* fs.exists(env.cacheDir)).toBe(false);
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect(
    "add-season fails with page, revision, and cell and preserves existing shared.json when a cast-table link resolves to a non-castaway page",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const s1Fixture = makeSeasonWithSharedPages(1, { title: "Survivor: Borneo" });

          const tribePage = {
            title: "Kestrel",
            pageId: 7001,
            ns: 0,
            revId: 70001,
            revTimestamp: "2026-11-15T12:00:00Z",
            wikitext: "{{Tribe|name=Kestrel}}",
            parsoidHtml: "<p>Kestrel tribe</p>",
            templates: ["Template:Tribe"],
          };

          const categoryPage = {
            title: "Category:Contestants",
            pageId: 7002,
            ns: 14,
            revId: 70002,
            revTimestamp: "2026-11-15T12:00:00Z",
            wikitext: "Category page",
            parsoidHtml: "<p>Category</p>",
            templates: ["Template:Contestant"],
          };

          const s2WithTribeLink = makeSeasonPages(2, {
            title: "Survivor: Bad Tribe Link",
            castLinks: [s1Fixture.castawayPages[0]!.title, "Kestrel Tribe"],
          });

          const s3WithCategoryLink = makeSeasonPages(3, {
            title: "Survivor: Bad Namespace Link",
            castLinks: [s1Fixture.castawayPages[0]!.title, "Category:Contestants"],
          });

          const state = makeFakeWikiState({
            pages: [
              ...s1Fixture.allPages,
              ...s2WithTribeLink,
              ...s3WithCategoryLink,
              tribePage,
              categoryPage,
            ],
            redirects: { "Kestrel Tribe": "Kestrel" },
          });

          const env = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
          });

          const addS1 = yield* runWithTestClock(
            runScraperCli(["add-season", "1", "Survivor: Borneo"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(addS1)).toBe(true);

          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const sharedPath = path.join(env.sourcesDir, "shared.json");
          const sharedBefore = yield* fs.readFileString(sharedPath);

          // Failure 1: main-namespace page without Template:Contestant (reached via redirect).
          const s2Exit = yield* runWithTestClock(
            runScraperCli(["add-season", "2", "Survivor: Bad Tribe Link"]).pipe(
              Effect.provide(env.layer),
            ),
          );

          expect(Exit.isFailure(s2Exit)).toBe(true);

          if (Exit.isFailure(s2Exit)) {
            const reason = s2Exit.cause.reasons[0];

            expect(reason?._tag).toBe("Fail");

            if (reason?._tag === "Fail") {
              expect(reason.error).toBeInstanceOf(CastawayLinkError);

              if (reason.error instanceof CastawayLinkError) {
                expect(reason.error.kind).toBe("non_castaway_page");
                expect(reason.error.page).toBe("Survivor: Bad Tribe Link");
                expect(reason.error.revId).toBe(s2WithTribeLink[0]!.revId);
                expect(reason.error.cell).toContain("row 3");
                expect(reason.error.cell).toContain("Kestrel Tribe");
                expect(reason.error.resolvedTitle).toBe("Kestrel");
              }
            }
          }

          // Failure 2: non-main-namespace page (ns = 14) even if it transcludes Template:Contestant.
          const s3Exit = yield* runWithTestClock(
            runScraperCli(["add-season", "3", "Survivor: Bad Namespace Link"]).pipe(
              Effect.provide(env.layer),
            ),
          );

          expect(Exit.isFailure(s3Exit)).toBe(true);

          if (Exit.isFailure(s3Exit)) {
            const reason = s3Exit.cause.reasons[0];

            expect(reason?._tag).toBe("Fail");

            if (reason?._tag === "Fail") {
              expect(reason.error).toBeInstanceOf(CastawayLinkError);

              if (reason.error instanceof CastawayLinkError) {
                expect(reason.error.kind).toBe("non_castaway_page");
                expect(reason.error.page).toBe("Survivor: Bad Namespace Link");
                expect(reason.error.revId).toBe(s3WithCategoryLink[0]!.revId);
                expect(reason.error.cell).toContain("Category:Contestants");
              }
            }
          }

          // Neither failed Season wrote a manifest, and Season 1's shared.json is completely unchanged.
          expect(yield* fs.exists(path.join(env.sourcesDir, "seasons", "2.json"))).toBe(false);
          expect(yield* fs.exists(path.join(env.sourcesDir, "seasons", "3.json"))).toBe(false);
          expect(yield* fs.readFileString(sharedPath)).toBe(sharedBefore);
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect("add-season fails without writing anything when Template:Tribecolor is missing", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = makeSeasonWithSharedPages(1, { title: "Survivor: Borneo" });
        const pagesWithoutTribecolor = [...fixture.seasonPages, ...fixture.castawayPages];
        const state = makeFakeWikiState({ pages: pagesWithoutTribecolor });

        const env = yield* makeCliTestEnv({
          responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
        });

        const exit = yield* runWithTestClock(
          runScraperCli(["add-season", "1", "Survivor: Borneo"]).pipe(Effect.provide(env.layer)),
        );

        expect(Exit.isFailure(exit)).toBe(true);

        const fs = yield* FileSystem.FileSystem;

        expect(yield* fs.exists(env.sourcesDir)).toBe(false);
        expect(yield* fs.exists(env.cacheDir)).toBe(false);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );

  it.effect("add-season reuses cached season Parsoid HTML without re-requesting action=parse", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = makeSeasonWithSharedPages(1, { title: "Survivor: Borneo" });
        const state = makeFakeWikiState({ pages: fixture.allPages });

        const env = yield* makeCliTestEnv({
          responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
        });

        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const seasonRev = fixture.seasonPages[0]!;
        const revDir = path.join(env.cacheDir, String(seasonRev.revId));

        yield* fs.makeDirectory(revDir, { recursive: true });
        yield* fs.writeFileString(path.join(revDir, "wikitext"), seasonRev.wikitext);
        yield* fs.writeFileString(path.join(revDir, "parsoid.html"), seasonRev.parsoidHtml);

        const exit = yield* runWithTestClock(
          runScraperCli(["add-season", "1", "Survivor: Borneo"]).pipe(Effect.provide(env.layer)),
        );

        expect(Exit.isSuccess(exit)).toBe(true);

        // Only 2 requests: resolve season+templates+Tribecolor, then resolve castaways (zero parse requests).
        const requests = yield* env.http.requests;

        expect(requests).toHaveLength(2);
        expect(requests.every((req) => req.url.searchParams.get("action") === "query")).toBe(true);
      }).pipe(Effect.provide(NodeServices.layer)),
    ),
  );

  it.effect(
    "decoding cached castaway properties fails loudly on a malformed birthdate after fetch",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const badBirthdateCastaway = makeCastawayPage({
            title: "Samira Vance",
            pageId: 8001,
            revId: 80001,
            birthDateHtml: "February 29, 1985 (1985-02-29)",
          });

          const fixture = makeSeasonWithSharedPages(1, {
            title: "Survivor: Borneo",
            castaways: [badBirthdateCastaway],
          });

          const state = makeFakeWikiState({ pages: fixture.allPages });

          const env = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
          });

          const addExit = yield* runWithTestClock(
            runScraperCli(["add-season", "1", "Survivor: Borneo"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(addExit)).toBe(true);

          const fetchExit = yield* runWithTestClock(
            runScraperCli(["fetch"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(fetchExit)).toBe(true);

          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;

          const rawProps = yield* fs.readFileString(
            path.join(env.cacheDir, String(badBirthdateCastaway.revId), "properties.json"),
          );

          const props = yield* Schema.decodeEffect(PagePropertiesFromJson)(rawProps);

          const decodeExit = yield* Effect.exit(
            extractCastawayInfobox(
              props,
              PageSource.make({
                page: badBirthdateCastaway.title,
                revId: badBirthdateCastaway.revId,
              }),
            ).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isFailure(decodeExit)).toBe(true);

          if (Exit.isFailure(decodeExit)) {
            const reason = decodeExit.cause.reasons[0];

            expect(reason?._tag).toBe("Fail");

            if (reason?._tag === "Fail") {
              expect(reason.error).toBeInstanceOf(ExtractError);

              if (reason.error instanceof ExtractError) {
                expect(reason.error.table).toBe("infobox");
                expect(reason.error.page).toBe("Samira Vance");
                expect(reason.error.revId).toBe(80001);
                expect(reason.error.cell).toBe("infobox birthdate");
              }
            }
          }
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );
});

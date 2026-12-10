import { generateSeedSqlFromDir } from "@outwit/api/generator";
import { AuthoredCastawaysFile, AuthoredSeasonFile } from "@outwit/domain";
import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, FileSystem, Path, Result, Schema } from "effect";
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
const AuthoredCastawaysFromJson = Schema.fromJsonString(AuthoredCastawaysFile);
const AuthoredSeasonFromJson = Schema.fromJsonString(AuthoredSeasonFile);
const FIXTURES_DIR = new URL("./fixtures", import.meta.url).pathname;

describe("scraper CLI", () => {
  it.effect(
    "prints --help listing add-season, fetch, build, and inspect without touching the wiki",
    () =>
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
          expect(rendered).toContain("build");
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
          expect(decoded.cast[0]?.name).toBe("Caleb Stone");
          expect(decoded.episodes).toHaveLength(4);
          expect(decoded.voteTable.columns).toHaveLength(6);
          expect(decoded.voteTable.voters).toHaveLength(6);
          expect(decoded.voteTable.voters[0]?.page).toBeNull();
          expect(decoded.voteTable.voters[0]?.cells[0]?.[0]).toEqual({
            kind: "vote",
            target: "Caleb",
            page: null,
            nullified: false,
            groupKey: "kestrel",
          });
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

  it.effect(
    "build fetches missing pinned revisions without moving pins, publishes a plain Season, regenerates seed SQL, and writes the Markdown report",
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

          const castaways = [
            makeCastawayPage({
              title: "Caleb Stone",
              pageId: 10101,
              revId: 101001,
              birthDateHtml:
                'April 12, 1983 <span style="display:none"> (<span class="bday">1983-04-12</span>) </span>',
            }),
            makeCastawayPage({
              title: "Nadia Reid",
              pageId: 10102,
              revId: 101002,
            }),
            makeCastawayPage({
              title: "Owen Brooks",
              pageId: 10103,
              revId: 101003,
              birthDateHtml: "July 19, 1990 (1990-07-19)",
            }),
            makeCastawayPage({
              title: "Tessa Cole",
              pageId: 10104,
              revId: 101004,
              birthDateHtml: "January 25, 1998 (1998-01-25)",
            }),
            makeCastawayPage({
              title: "Devon Park",
              pageId: 10105,
              revId: 101005,
              birthDateHtml: "November 3, 1994 (1994-11-03)",
            }),
            makeCastawayPage({
              title: "Maya Lin",
              pageId: 10106,
              revId: 101006,
              birthDateHtml: "August 30, 1992 (1992-08-30)",
            }),
          ];

          const tribecolor = makeTribecolorPage();

          const seasonPages = [
            {
              title: "Survivor: Crestfall",
              pageId: 10001,
              ns: 0,
              revId: 100001,
              revTimestamp: "2026-11-15T12:00:00Z",
              wikitext: "== Castaways ==\nCrestfall cast",
              parsoidHtml: castHtml,
              properties: {
                infoboxes: JSON.stringify([
                  {
                    type: "infobox",
                    data: [
                      {
                        type: "data",
                        data: { source: "location", value: "Coral Atoll, Veridia" },
                      },
                      {
                        type: "data",
                        data: { source: "filmingdates", value: "March 1 – March 16, 2025" },
                      },
                      {
                        type: "data",
                        data: { source: "seasonrun", value: "May 1 – May 22, 2025" },
                      },
                      {
                        type: "data",
                        data: { source: "days", value: "16" },
                      },
                    ],
                  },
                ]),
              },
            },
            {
              title: "Template:S1epguide",
              pageId: 10002,
              ns: 10,
              revId: 100002,
              revTimestamp: "2026-11-15T12:05:00Z",
              wikitext: '{| class="wikitable"\n|-\n! Episode 1\n|}',
              parsoidHtml: epguideHtml,
            },
            {
              title: "Template:S1votetable",
              pageId: 10003,
              ns: 10,
              revId: 100003,
              revTimestamp: "2026-11-15T12:10:00Z",
              wikitext: '{| class="wikitable vote-hover"\n|-\n! Vote 1\n|}',
              parsoidHtml: votetableHtml,
            },
          ];

          const state = makeFakeWikiState({
            pages: [...seasonPages, ...castaways, tribecolor],
          });

          const env = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
          });

          const addExit = yield* runWithTestClock(
            runScraperCli(["add-season", "1", "Survivor: Crestfall"]).pipe(
              Effect.provide(env.layer),
            ),
          );

          expect(Exit.isSuccess(addExit)).toBe(true);

          const manifestPath = path.join(env.sourcesDir, "seasons", "1.json");
          const sharedPath = path.join(env.sourcesDir, "shared.json");
          const manifestBefore = yield* fs.readFileString(manifestPath);
          const sharedBefore = yield* fs.readFileString(sharedPath);
          const requestsBeforeBuild = (yield* env.http.requests).length;

          // Run `build` directly without calling `fetch` first: it must fetch missing pinned revisions.
          const buildOutput = yield* runWithTestClock(
            Effect.gen(function* () {
              yield* runScraperCli(["build"]);

              return yield* TestConsole.logLines;
            }).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(buildOutput)).toBe(true);

          const requestsAfterBuild = (yield* env.http.requests).length;

          expect(requestsAfterBuild).toBeGreaterThan(requestsBeforeBuild);

          // Manifests were never touched by build.
          expect(yield* fs.readFileString(manifestPath)).toBe(manifestBefore);
          expect(yield* fs.readFileString(sharedPath)).toBe(sharedBefore);

          // Castaways and Season JSON files exist and decode cleanly.
          const castawaysRaw = yield* fs.readFileString(path.join(env.dataDir, "castaways.json"));
          const seasonRaw = yield* fs.readFileString(path.join(env.dataDir, "seasons", "1.json"));

          const writtenCastaways =
            yield* Schema.decodeEffect(AuthoredCastawaysFromJson)(castawaysRaw);

          const writtenSeason = yield* Schema.decodeEffect(AuthoredSeasonFromJson)(seasonRaw);

          expect(writtenCastaways.castaways).toHaveLength(6);
          expect(writtenSeason.number).toBe(1);
          expect(writtenSeason.title).toBe("Crestfall");
          expect(writtenSeason.location).toBe("Coral Atoll, Veridia");
          expect(writtenSeason.dayCount).toBe(16);
          expect(writtenSeason.episodes).toHaveLength(4);
          expect(writtenSeason.tribes).toHaveLength(3);
          expect(writtenSeason.tribes.map((tribe) => [tribe.name, tribe.color])).toEqual([
            ["Kestrel", "#C04020"],
            ["Osprey", "#2060A0"],
            ["Vespera", "#503080"],
          ]);
          expect(writtenSeason.phases).toHaveLength(2);
          expect(writtenSeason.tribeMemberships).toHaveLength(10);
          expect(writtenSeason.tribalCouncils).toHaveLength(3);
          expect(writtenSeason.exits).toHaveLength(4);
          expect(writtenSeason.returns).toEqual([]);
          expect(writtenSeason.finalTribalCouncil?.juryVotes).toHaveLength(2);

          // Regenerated seed SQL matches @outwit/api's generator byte-for-byte.
          const writtenSeedSql = yield* fs.readFileString(env.seedSqlPath);
          const recomputedSeedSql = generateSeedSqlFromDir(env.dataDir);

          expect(Result.isSuccess(recomputedSeedSql)).toBe(true);

          if (Result.isSuccess(recomputedSeedSql)) {
            expect(writtenSeedSql).toBe(recomputedSeedSql.success);
          }

          // Summary table printed to stdout and full Markdown report written to gitignored path.
          if (Exit.isSuccess(buildOutput)) {
            const stdout = buildOutput.value.map(String).join("\n");

            expect(stdout).toContain("published");
            expect(stdout).toContain("Crestfall");
            expect(stdout).toContain(env.reportPath);
          }

          const reportMd = yield* fs.readFileString(env.reportPath);

          expect(reportMd).toContain("# Scraper Build Report");
          expect(reportMd).toContain("Season 1: Crestfall");
          expect(reportMd).toContain("**Published:** 1");

          // A second build makes zero HTTP requests and produces zero data diff (ADR 0007).
          const secondBuild = yield* runWithTestClock(
            runScraperCli(["build"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(secondBuild)).toBe(true);
          expect(yield* env.http.requests).toHaveLength(requestsAfterBuild);
          expect(yield* fs.readFileString(path.join(env.dataDir, "castaways.json"))).toBe(
            castawaysRaw,
          );
          expect(yield* fs.readFileString(path.join(env.dataDir, "seasons", "1.json"))).toBe(
            seasonRaw,
          );
          expect(yield* fs.readFileString(env.seedSqlPath)).toBe(writtenSeedSql);
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect(
    "build handles redirects, shares Returnee IDs across published Seasons, excludes blocked-only Castaways, reports blocked & left-out Seasons, and exits 0",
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

          const swapCastHtml = yield* fs.readFileString(
            path.join(FIXTURES_DIR, "cast", "swap-phase-unsupported.html"),
          );

          // Season 1 links "Caleb Stone" (a redirect to "Caleb Stone-Wright") while Voted Out links
          // "Caleb Stone-Wright" directly.
          const votetableHtmlS1 = votetableHtml.replaceAll(
            'title="Caleb Stone"',
            'title="Caleb Stone-Wright"',
          );

          const sharedCastaways = [
            makeCastawayPage({
              title: "Caleb Stone-Wright",
              pageId: 20101,
              revId: 201001,
              birthDateHtml: "1983-04-12",
            }),
            makeCastawayPage({ title: "Nadia Reid", pageId: 20102, revId: 201002 }),
            makeCastawayPage({ title: "Owen Brooks", pageId: 20103, revId: 201003 }),
            makeCastawayPage({ title: "Tessa Cole", pageId: 20104, revId: 201004 }),
            makeCastawayPage({ title: "Devon Park", pageId: 20105, revId: 201005 }),
            makeCastawayPage({ title: "Maya Lin", pageId: 20106, revId: 201006 }),
          ];

          // Season 3 has a blocked-only castaway with a malformed birthdate plus a swap cast table.
          const blockedOnlyCastaway = makeCastawayPage({
            title: "Zane Mercer",
            pageId: 20301,
            revId: 203001,
            birthDateHtml: "February 29, 1985",
          });

          const seasonInfoboxProps = {
            infoboxes: JSON.stringify([
              {
                type: "infobox",
                data: [
                  { type: "data", data: { source: "location", value: "Coral Atoll" } },
                  { type: "data", data: { source: "days", value: "16" } },
                ],
              },
            ]),
          };

          const tribecolor = makeTribecolorPage();

          const allPages = [
            // Season 1 (valid, with redirect)
            {
              title: "Survivor: Crestfall",
              pageId: 21001,
              ns: 0,
              revId: 210001,
              revTimestamp: "2026-11-15T12:00:00Z",
              wikitext: "== Castaways ==\nS1",
              parsoidHtml: castHtml,
              properties: seasonInfoboxProps,
            },
            {
              title: "Template:S1epguide",
              pageId: 21002,
              ns: 10,
              revId: 210002,
              revTimestamp: "2026-11-15T12:05:00Z",
              wikitext: "S1ep",
              parsoidHtml: epguideHtml,
            },
            {
              title: "Template:S1votetable",
              pageId: 21003,
              ns: 10,
              revId: 210003,
              revTimestamp: "2026-11-15T12:10:00Z",
              wikitext: "S1vt",
              parsoidHtml: votetableHtmlS1,
            },
            // Season 2 (valid, all Returnees from Season 1 -> shares Castaway IDs)
            {
              title: "Survivor: Tidebreak",
              pageId: 22001,
              ns: 0,
              revId: 220001,
              revTimestamp: "2026-11-15T12:00:00Z",
              wikitext: "== Castaways ==\nS2",
              parsoidHtml: castHtml.replaceAll("Caleb Stone", "Caleb Stone-Wright"),
              properties: seasonInfoboxProps,
            },
            {
              title: "Template:S2epguide",
              pageId: 22002,
              ns: 10,
              revId: 220002,
              revTimestamp: "2026-11-15T12:05:00Z",
              wikitext: "S2ep",
              parsoidHtml: epguideHtml,
            },
            {
              title: "Template:S2votetable",
              pageId: 22003,
              ns: 10,
              revId: 220003,
              revTimestamp: "2026-11-15T12:10:00Z",
              wikitext: "S2vt",
              parsoidHtml: votetableHtmlS1,
            },
            // Season 3 (blocked: unsupported Outcasts cast table + blocked-only castaway)
            {
              title: "Survivor: Stormfront",
              pageId: 23001,
              ns: 0,
              revId: 230001,
              revTimestamp: "2026-11-15T12:00:00Z",
              wikitext: "== Castaways ==\nS3",
              parsoidHtml: swapCastHtml
                .replace("<th>Swapped</th>", "<th>Outcasts Twist</th>")
                .replaceAll("Maya Lin", "Zane Mercer"),
              properties: seasonInfoboxProps,
            },
            {
              title: "Template:S3epguide",
              pageId: 23002,
              ns: 10,
              revId: 230002,
              revTimestamp: "2026-11-15T12:05:00Z",
              wikitext: "S3ep",
              parsoidHtml: epguideHtml,
            },
            {
              title: "Template:S3votetable",
              pageId: 23003,
              ns: 10,
              revId: 230003,
              revTimestamp: "2026-11-15T12:10:00Z",
              wikitext: "S3vt",
              parsoidHtml: votetableHtmlS1,
            },
            ...sharedCastaways,
            blockedOnlyCastaway,
            tribecolor,
          ];

          const state = makeFakeWikiState({
            pages: allPages,
            redirects: {
              "Caleb Stone": "Caleb Stone-Wright",
            },
          });

          const env = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
          });

          for (const [num, title] of [
            ["1", "Survivor: Crestfall"],
            ["2", "Survivor: Tidebreak"],
            ["3", "Survivor: Stormfront"],
          ] as const) {
            const addExit = yield* runWithTestClock(
              runScraperCli(["add-season", num, title]).pipe(Effect.provide(env.layer)),
            );

            expect(Exit.isSuccess(addExit)).toBe(true);
          }

          // Build seasons 1, 2, 3, and 4 (4 has no manifest -> left out).
          const buildExit = yield* runWithTestClock(
            runScraperCli(["build", "1", "2", "3", "4"]).pipe(Effect.provide(env.layer)),
          );

          // CLI exits 0 whenever the run completed, even with blocked / left-out Seasons.
          expect(Exit.isSuccess(buildExit)).toBe(true);

          // Season 1 & 2 written; Season 3 (blocked) and 4 (left out) NOT written.
          expect(yield* fs.exists(path.join(env.dataDir, "seasons", "1.json"))).toBe(true);
          expect(yield* fs.exists(path.join(env.dataDir, "seasons", "2.json"))).toBe(true);
          expect(yield* fs.exists(path.join(env.dataDir, "seasons", "3.json"))).toBe(false);
          expect(yield* fs.exists(path.join(env.dataDir, "seasons", "4.json"))).toBe(false);

          const castawaysFile = yield* Schema.decodeEffect(AuthoredCastawaysFromJson)(
            yield* fs.readFileString(path.join(env.dataDir, "castaways.json")),
          );

          const season1 = yield* Schema.decodeEffect(AuthoredSeasonFromJson)(
            yield* fs.readFileString(path.join(env.dataDir, "seasons", "1.json")),
          );

          const season2 = yield* Schema.decodeEffect(AuthoredSeasonFromJson)(
            yield* fs.readFileString(path.join(env.dataDir, "seasons", "2.json")),
          );

          // Blocked-only castaway "Zane Mercer" is left out of castaways.json.
          expect(castawaysFile.castaways).toHaveLength(6);
          expect(castawaysFile.castaways.some((c) => c.name === "Zane Mercer")).toBe(false);

          // Redirected castaway resolved to canonical title and shares ONE CastawayId across Seasons 1 and 2.
          const caleb = castawaysFile.castaways.find((c) => c.wikiPageId === 20101);

          expect(caleb?.name).toBe("Caleb Stone-Wright");

          const s1Caleb = season1.appearances.find((a) => a.castawayId === caleb?.id);
          const s2Caleb = season2.appearances.find((a) => a.castawayId === caleb?.id);

          expect(s1Caleb?.billedName).toBe("Caleb");
          expect(s2Caleb?.billedName).toBe("Caleb");

          // Markdown report documents published, blocked (with page/revId/cell), and left-out Seasons.
          const reportMd = yield* fs.readFileString(env.reportPath);

          expect(reportMd).toContain("**Published:** 2");
          expect(reportMd).toContain("**Blocked:** 1");
          expect(reportMd).toContain("**Left out:** 1");
          expect(reportMd).toContain("Survivor: Stormfront @ rev 230001");
          expect(reportMd).toContain("unsupported_shape");
          expect(reportMd).toContain("Season 4: No revision manifest");

          // Seed SQL validates cleanly against the written data/.
          const recomputed = generateSeedSqlFromDir(env.dataDir);

          expect(Result.isSuccess(recomputed)).toBe(true);

          if (Result.isSuccess(recomputed)) {
            expect(yield* fs.readFileString(env.seedSqlPath)).toBe(recomputed.success);
          }

          // Building with a narrower filter excludes Season 2 (left out) and cleans up stale seasons/2.json.
          const filteredExit = yield* runWithTestClock(
            runScraperCli(["build", "1"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(filteredExit)).toBe(true);
          expect(yield* fs.exists(path.join(env.dataDir, "seasons", "1.json"))).toBe(true);
          expect(yield* fs.exists(path.join(env.dataDir, "seasons", "2.json"))).toBe(false);

          const filteredReport = yield* fs.readFileString(env.reportPath);

          expect(filteredReport).toContain("Season 2: Excluded by Season filter");
          expect(filteredReport).toContain("Season 3: Excluded by Season filter");
          expect(Result.isSuccess(generateSeedSqlFromDir(env.dataDir))).toBe(true);
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect(
    "build blocks a Season with a malformed castaway birthdate, records castaway page/revId/cell, leaves out its castaways, and exits 0",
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

          const castaways = [
            makeCastawayPage({
              title: "Caleb Stone",
              pageId: 30101,
              revId: 301001,
              birthDateHtml: "February 29, 1985 (1985-02-29)",
            }),
            makeCastawayPage({ title: "Nadia Reid", pageId: 30102, revId: 301002 }),
            makeCastawayPage({ title: "Owen Brooks", pageId: 30103, revId: 301003 }),
            makeCastawayPage({ title: "Tessa Cole", pageId: 30104, revId: 301004 }),
            makeCastawayPage({ title: "Devon Park", pageId: 30105, revId: 301005 }),
            makeCastawayPage({ title: "Maya Lin", pageId: 30106, revId: 301006 }),
          ];

          const allPages = [
            {
              title: "Survivor: Crestfall",
              pageId: 30001,
              ns: 0,
              revId: 300001,
              revTimestamp: "2026-11-15T12:00:00Z",
              wikitext: "== Castaways ==\nS1",
              parsoidHtml: castHtml,
              properties: {
                infoboxes: JSON.stringify([
                  {
                    type: "infobox",
                    data: [{ type: "data", data: { source: "days", value: "16" } }],
                  },
                ]),
              },
            },
            {
              title: "Template:S1epguide",
              pageId: 30002,
              ns: 10,
              revId: 300002,
              revTimestamp: "2026-11-15T12:05:00Z",
              wikitext: "S1ep",
              parsoidHtml: epguideHtml,
            },
            {
              title: "Template:S1votetable",
              pageId: 30003,
              ns: 10,
              revId: 300003,
              revTimestamp: "2026-11-15T12:10:00Z",
              wikitext: "S1vt",
              parsoidHtml: votetableHtml,
            },
            ...castaways,
            makeTribecolorPage(),
          ];

          const state = makeFakeWikiState({ pages: allPages });

          const env = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
          });

          const addExit = yield* runWithTestClock(
            runScraperCli(["add-season", "1", "Survivor: Crestfall"]).pipe(
              Effect.provide(env.layer),
            ),
          );

          expect(Exit.isSuccess(addExit)).toBe(true);

          const buildExit = yield* runWithTestClock(
            runScraperCli(["build"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(buildExit)).toBe(true);
          expect(yield* fs.exists(path.join(env.dataDir, "seasons", "1.json"))).toBe(false);

          const castawaysFile = yield* Schema.decodeEffect(AuthoredCastawaysFromJson)(
            yield* fs.readFileString(path.join(env.dataDir, "castaways.json")),
          );

          expect(castawaysFile.castaways).toEqual([]);

          const reportMd = yield* fs.readFileString(env.reportPath);

          expect(reportMd).toContain("**Blocked:** 1");
          expect(reportMd).toContain("Caleb Stone @ rev 301001");
          expect(reportMd).toContain("infobox birthdate");
          expect(Result.isSuccess(generateSeedSqlFromDir(env.dataDir))).toBe(true);
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect(
    "build keeps Castaway IDs across a rename (same wikiPageId) and across Returnee Seasons when rebuilding against committed data/",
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

          const seasonInfoboxProps = {
            infoboxes: JSON.stringify([
              {
                type: "infobox",
                data: [
                  { type: "data", data: { source: "location", value: "Coral Atoll" } },
                  { type: "data", data: { source: "days", value: "16" } },
                ],
              },
            ]),
          };

          const castawaysV1 = [
            makeCastawayPage({ title: "Caleb Stone", pageId: 40101, revId: 401001 }),
            makeCastawayPage({ title: "Nadia Reid", pageId: 40102, revId: 401002 }),
            makeCastawayPage({ title: "Owen Brooks", pageId: 40103, revId: 401003 }),
            makeCastawayPage({ title: "Tessa Cole", pageId: 40104, revId: 401004 }),
            makeCastawayPage({ title: "Devon Park", pageId: 40105, revId: 401005 }),
            makeCastawayPage({ title: "Maya Lin", pageId: 40106, revId: 401006 }),
          ];

          const s1Pages = [
            {
              title: "Survivor: Crestfall",
              pageId: 41001,
              ns: 0,
              revId: 410001,
              revTimestamp: "2026-11-15T12:00:00Z",
              wikitext: "== Castaways ==\nS1",
              parsoidHtml: castHtml,
              properties: seasonInfoboxProps,
            },
            {
              title: "Template:S1epguide",
              pageId: 41002,
              ns: 10,
              revId: 410002,
              revTimestamp: "2026-11-15T12:05:00Z",
              wikitext: "S1ep",
              parsoidHtml: epguideHtml,
            },
            {
              title: "Template:S1votetable",
              pageId: 41003,
              ns: 10,
              revId: 410003,
              revTimestamp: "2026-11-15T12:10:00Z",
              wikitext: "S1vt",
              parsoidHtml: votetableHtml,
            },
          ];

          const state = makeFakeWikiState({
            pages: [...s1Pages, ...castawaysV1, makeTribecolorPage()],
          });

          const env = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(state, req, url)),
          });

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(
                runScraperCli(["add-season", "1", "Survivor: Crestfall"]).pipe(
                  Effect.provide(env.layer),
                ),
              ),
            ),
          ).toBe(true);

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["build"]).pipe(Effect.provide(env.layer))),
            ),
          ).toBe(true);

          const castawaysBefore = yield* Schema.decodeEffect(AuthoredCastawaysFromJson)(
            yield* fs.readFileString(path.join(env.dataDir, "castaways.json")),
          );

          const season1Before = yield* Schema.decodeEffect(AuthoredSeasonFromJson)(
            yield* fs.readFileString(path.join(env.dataDir, "seasons", "1.json")),
          );

          const devonBefore = castawaysBefore.castaways.find((c) => c.wikiPageId === 40105)!;

          // Now rename Devon Park -> Devon Park-Chen (same wikiPageId 40105, new revision)
          // and add Season 2 with the same Returnee cast.
          const renamedDevon = makeCastawayPage({
            title: "Devon Park-Chen",
            pageId: 40105,
            revId: 401505,
            birthDateHtml: "1994-11-03",
          });

          const s2Pages = [
            {
              title: "Survivor: Tidebreak",
              pageId: 42001,
              ns: 0,
              revId: 420001,
              revTimestamp: "2026-11-16T12:00:00Z",
              wikitext: "== Castaways ==\nS2",
              parsoidHtml: castHtml.replaceAll("Devon Park", "Devon Park-Chen"),
              properties: seasonInfoboxProps,
            },
            {
              title: "Template:S2epguide",
              pageId: 42002,
              ns: 10,
              revId: 420002,
              revTimestamp: "2026-11-16T12:05:00Z",
              wikitext: "S2ep",
              parsoidHtml: epguideHtml,
            },
            {
              title: "Template:S2votetable",
              pageId: 42003,
              ns: 10,
              revId: 420003,
              revTimestamp: "2026-11-16T12:10:00Z",
              wikitext: "S2vt",
              parsoidHtml: votetableHtml.replaceAll("Devon Park", "Devon Park-Chen"),
            },
          ];

          const stateAfterRename = makeFakeWikiState({
            pages: [
              ...s1Pages,
              ...s2Pages,
              ...castawaysV1.filter((p) => p.pageId !== 40105),
              renamedDevon,
              makeTribecolorPage(),
            ],
            redirects: {
              "Devon Park": "Devon Park-Chen",
            },
          });

          // Point the shared responder at the updated wiki state by updating shared.json + adding S2.
          const env2 = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(stateAfterRename, req, url)),
          });

          // Copy committed data/ and manifests from env -> env2 so env2 rebuilds against env's ledger.
          yield* fs.makeDirectory(path.join(env2.dataDir, "seasons"), { recursive: true });
          yield* fs.makeDirectory(path.join(env2.sourcesDir, "seasons"), { recursive: true });
          yield* fs.writeFileString(
            path.join(env2.dataDir, "castaways.json"),
            yield* fs.readFileString(path.join(env.dataDir, "castaways.json")),
          );
          yield* fs.writeFileString(
            path.join(env2.dataDir, "seasons", "1.json"),
            yield* fs.readFileString(path.join(env.dataDir, "seasons", "1.json")),
          );
          yield* fs.writeFileString(
            path.join(env2.sourcesDir, "seasons", "1.json"),
            yield* fs.readFileString(path.join(env.sourcesDir, "seasons", "1.json")),
          );

          const oldShared = yield* Schema.decodeEffect(SharedManifestFromJson)(
            yield* fs.readFileString(path.join(env.sourcesDir, "shared.json")),
          );

          const updatedShared = SharedManifest.make({
            castaways: oldShared.castaways.map((entry) =>
              entry.pageId === 40105
                ? {
                    ...entry,
                    title: "Devon Park-Chen",
                    revId: 401505,
                    sha1: sha1Hex(renamedDevon.wikitext),
                  }
                : entry,
            ),
            templates: oldShared.templates,
          });

          yield* fs.writeFileString(
            path.join(env2.sourcesDir, "shared.json"),
            `${JSON.stringify(updatedShared, null, 2)}\n`,
          );

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(
                runScraperCli(["add-season", "2", "Survivor: Tidebreak"]).pipe(
                  Effect.provide(env2.layer),
                ),
              ),
            ),
          ).toBe(true);

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["build"]).pipe(Effect.provide(env2.layer))),
            ),
          ).toBe(true);

          const castawaysAfter = yield* Schema.decodeEffect(AuthoredCastawaysFromJson)(
            yield* fs.readFileString(path.join(env2.dataDir, "castaways.json")),
          );

          const season1After = yield* Schema.decodeEffect(AuthoredSeasonFromJson)(
            yield* fs.readFileString(path.join(env2.dataDir, "seasons", "1.json")),
          );

          const season2After = yield* Schema.decodeEffect(AuthoredSeasonFromJson)(
            yield* fs.readFileString(path.join(env2.dataDir, "seasons", "2.json")),
          );

          // Renamed Castaway kept the exact same CastawayId and updated its name.
          const devonAfter = castawaysAfter.castaways.find((c) => c.wikiPageId === 40105)!;

          expect(devonAfter.id).toBe(devonBefore.id);
          expect(devonAfter.name).toBe("Devon Park-Chen");

          // Season 1 kept every single entity ID byte-for-byte.
          expect(season1After).toEqual(season1Before);

          // Season 2 shares the exact same CastawayId for Devon and mints a fresh AppearanceId.
          const s1DevonApr = season1After.appearances.find((a) => a.castawayId === devonAfter.id)!;
          const s2DevonApr = season2After.appearances.find((a) => a.castawayId === devonAfter.id)!;

          expect(s2DevonApr.id).not.toBe(s1DevonApr.id);
          expect(Result.isSuccess(generateSeedSqlFromDir(env2.dataDir))).toBe(true);
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect(
    "build blocks a published Season whose cast loses a known wikiPageId and gains an unknown one, and recovers after a reviewed wikiPageId edit",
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

          const seasonInfoboxProps = {
            infoboxes: JSON.stringify([
              {
                type: "infobox",
                data: [
                  { type: "data", data: { source: "location", value: "Coral Atoll" } },
                  { type: "data", data: { source: "days", value: "16" } },
                ],
              },
            ]),
          };

          const castawaysV1 = [
            makeCastawayPage({ title: "Caleb Stone", pageId: 50101, revId: 501001 }),
            makeCastawayPage({ title: "Nadia Reid", pageId: 50102, revId: 501002 }),
            makeCastawayPage({ title: "Owen Brooks", pageId: 50103, revId: 501003 }),
            makeCastawayPage({ title: "Tessa Cole", pageId: 50104, revId: 501004 }),
            makeCastawayPage({ title: "Devon Park", pageId: 50105, revId: 501005 }),
            makeCastawayPage({ title: "Maya Lin", pageId: 50106, revId: 501006 }),
          ];

          const s1Pages = [
            {
              title: "Survivor: Crestfall",
              pageId: 51001,
              ns: 0,
              revId: 510001,
              revTimestamp: "2026-11-15T12:00:00Z",
              wikitext: "== Castaways ==\nS1",
              parsoidHtml: castHtml,
              properties: seasonInfoboxProps,
            },
            {
              title: "Template:S1epguide",
              pageId: 51002,
              ns: 10,
              revId: 510002,
              revTimestamp: "2026-11-15T12:05:00Z",
              wikitext: "S1ep",
              parsoidHtml: epguideHtml,
            },
            {
              title: "Template:S1votetable",
              pageId: 51003,
              ns: 10,
              revId: 510003,
              revTimestamp: "2026-11-15T12:10:00Z",
              wikitext: "S1vt",
              parsoidHtml: votetableHtml,
            },
          ];

          const stateV1 = makeFakeWikiState({
            pages: [...s1Pages, ...castawaysV1, makeTribecolorPage()],
          });

          const env = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(stateV1, req, url)),
          });

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(
                runScraperCli(["add-season", "1", "Survivor: Crestfall"]).pipe(
                  Effect.provide(env.layer),
                ),
              ),
            ),
          ).toBe(true);

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["build"]).pipe(Effect.provide(env.layer))),
            ),
          ).toBe(true);

          const castawaysBeforeRaw = yield* fs.readFileString(
            path.join(env.dataDir, "castaways.json"),
          );

          const season1BeforeRaw = yield* fs.readFileString(
            path.join(env.dataDir, "seasons", "1.json"),
          );

          const castawaysBefore =
            yield* Schema.decodeEffect(AuthoredCastawaysFromJson)(castawaysBeforeRaw);

          const season1Before =
            yield* Schema.decodeEffect(AuthoredSeasonFromJson)(season1BeforeRaw);

          const calebBefore = castawaysBefore.castaways.find((c) => c.wikiPageId === 50101)!;

          // Simulate Caleb Stone's wiki page being deleted and recreated as pageId 59999.
          const recreatedCaleb = makeCastawayPage({
            title: "Caleb Stone",
            pageId: 59999,
            revId: 599991,
          });

          const stateV2 = makeFakeWikiState({
            pages: [
              ...s1Pages,
              ...castawaysV1.filter((p) => p.pageId !== 50101),
              recreatedCaleb,
              makeTribecolorPage(),
            ],
          });

          const env2 = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(stateV2, req, url)),
          });

          yield* fs.makeDirectory(path.join(env2.dataDir, "seasons"), { recursive: true });
          yield* fs.makeDirectory(path.join(env2.sourcesDir, "seasons"), { recursive: true });
          yield* fs.writeFileString(path.join(env2.dataDir, "castaways.json"), castawaysBeforeRaw);
          yield* fs.writeFileString(path.join(env2.dataDir, "seasons", "1.json"), season1BeforeRaw);
          yield* fs.writeFileString(
            path.join(env2.sourcesDir, "seasons", "1.json"),
            yield* fs.readFileString(path.join(env.sourcesDir, "seasons", "1.json")),
          );

          const oldShared = yield* Schema.decodeEffect(SharedManifestFromJson)(
            yield* fs.readFileString(path.join(env.sourcesDir, "shared.json")),
          );

          const sharedWithRecreated = SharedManifest.make({
            castaways: oldShared.castaways.map((entry) =>
              entry.pageId === 50101
                ? {
                    ...entry,
                    pageId: 59999,
                    revId: 599991,
                    sha1: sha1Hex(recreatedCaleb.wikitext),
                  }
                : entry,
            ),
            templates: oldShared.templates,
          });

          yield* fs.writeFileString(
            path.join(env2.sourcesDir, "shared.json"),
            `${JSON.stringify(sharedWithRecreated, null, 2)}\n`,
          );

          // First rebuild without editing data/castaways.json: Season 1 MUST be blocked with fix guidance.
          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["build"]).pipe(Effect.provide(env2.layer))),
            ),
          ).toBe(true);

          const blockedReport = yield* fs.readFileString(env2.reportPath);

          expect(blockedReport).toContain("**Blocked:** 1");
          expect(blockedReport).toContain("castaway_page_id_changed");
          expect(blockedReport).toContain("50101");
          expect(blockedReport).toContain("59999");
          expect(blockedReport).toContain(calebBefore.id);
          expect(blockedReport).toMatch(/reviewed edit.*wikiPageId/i);

          // The blocked build leaves the committed ledger untouched, so an unedited retry is blocked
          // again instead of publishing fresh IDs.
          for (let retry = 0; retry < 2; retry++) {
            expect(yield* fs.readFileString(path.join(env2.dataDir, "castaways.json"))).toBe(
              castawaysBeforeRaw,
            );
            expect(yield* fs.readFileString(path.join(env2.dataDir, "seasons", "1.json"))).toBe(
              season1BeforeRaw,
            );

            if (retry === 0) {
              expect(
                Exit.isSuccess(
                  yield* runWithTestClock(
                    runScraperCli(["build"]).pipe(Effect.provide(env2.layer)),
                  ),
                ),
              ).toBe(true);
              expect(yield* fs.readFileString(env2.reportPath)).toContain(
                "castaway_page_id_changed",
              );
            }
          }

          // Recovery: the reviewed edit of Caleb's committed wikiPageId, and nothing else.
          const editedCastawaysRaw = castawaysBeforeRaw.replace("50101", "59999");

          yield* fs.writeFileString(path.join(env2.dataDir, "castaways.json"), editedCastawaysRaw);

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["build"]).pipe(Effect.provide(env2.layer))),
            ),
          ).toBe(true);

          const recoveredCastaways = yield* Schema.decodeEffect(AuthoredCastawaysFromJson)(
            yield* fs.readFileString(path.join(env2.dataDir, "castaways.json")),
          );

          const recoveredSeason1 = yield* Schema.decodeEffect(AuthoredSeasonFromJson)(
            yield* fs.readFileString(path.join(env2.dataDir, "seasons", "1.json")),
          );

          expect(recoveredCastaways.castaways.find((c) => c.wikiPageId === 59999)?.id).toBe(
            calebBefore.id,
          );
          expect(recoveredSeason1).toEqual(season1Before);
          expect(Result.isSuccess(generateSeedSqlFromDir(env2.dataDir))).toBe(true);
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );
});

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
  FAKE_SURVIVOR_SHA,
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
    "prints --help listing add-season, fetch, update, build, and inspect without touching the wiki",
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
          expect(rendered).toContain("update");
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
            survivor: { sha: FAKE_SURVIVOR_SHA, checkedThroughEpisode: 0 },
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
            survivor: { sha: FAKE_SURVIVOR_SHA, checkedThroughEpisode: 0 },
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
            survivor: { sha: FAKE_SURVIVOR_SHA, checkedThroughEpisode: 0 },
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
            targets: [{ name: "Caleb", page: null }],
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
          survivor: { sha: FAKE_SURVIVOR_SHA, checkedThroughEpisode: 0 },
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
            // Season 3 (blocked: unsupported "Withdrew from Jury" Finish line + blocked-only castaway)
            {
              title: "Survivor: Stormfront",
              pageId: 23001,
              ns: 0,
              revId: 230001,
              revTimestamp: "2026-11-15T12:00:00Z",
              wikitext: "== Castaways ==\nS3",
              parsoidHtml: swapCastHtml
                .replace("Sole Survivor", "Withdrew from Jury")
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

          const season2BeforeFilter = yield* fs.readFileString(
            path.join(env.dataDir, "seasons", "2.json"),
          );

          // Building with a narrower filter excludes Season 2 (left out) while preserving its
          // previously committed data byte for byte.
          const filteredExit = yield* runWithTestClock(
            runScraperCli(["build", "1"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(filteredExit)).toBe(true);
          expect(yield* fs.exists(path.join(env.dataDir, "seasons", "1.json"))).toBe(true);
          expect(yield* fs.readFileString(path.join(env.dataDir, "seasons", "2.json"))).toBe(
            season2BeforeFilter,
          );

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

          const keptReport = yield* fs.readFileString(env2.reportPath);

          expect(keptReport).toContain("**Kept:** 1");
          expect(keptReport).toContain("**Blocked:** 0");
          expect(keptReport).toContain("## Kept Seasons");
          expect(keptReport).toContain("castaway_page_id_changed");
          expect(keptReport).toContain("50101");
          expect(keptReport).toContain("59999");
          expect(keptReport).toContain(calebBefore.id);
          expect(keptReport).toMatch(/reviewed edit.*wikiPageId/i);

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

  it.effect(
    "update is the only command that moves pins, advances passing Season & shared pins, updates data/ keeping IDs, and lets build reproduce byte for byte",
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

          const makeSeasonProps = (location: string) => ({
            infoboxes: JSON.stringify([
              {
                type: "infobox",
                data: [
                  { type: "data", data: { source: "location", value: location } },
                  { type: "data", data: { source: "days", value: "16" } },
                ],
              },
            ]),
          });

          const castawaysV1 = [
            makeCastawayPage({
              title: "Caleb Stone",
              pageId: 60101,
              revId: 601001,
              birthDateHtml: "1983-04-12",
            }),
            makeCastawayPage({ title: "Nadia Reid", pageId: 60102, revId: 601002 }),
            makeCastawayPage({ title: "Owen Brooks", pageId: 60103, revId: 601003 }),
            makeCastawayPage({ title: "Tessa Cole", pageId: 60104, revId: 601004 }),
            makeCastawayPage({ title: "Devon Park", pageId: 60105, revId: 601005 }),
            makeCastawayPage({ title: "Maya Lin", pageId: 60106, revId: 601006 }),
          ];

          const s1SeasonV1 = {
            title: "Survivor: Crestfall",
            pageId: 61001,
            ns: 0,
            revId: 610001,
            revTimestamp: "2026-11-15T12:00:00Z",
            wikitext: "== Castaways ==\nS1 v1",
            parsoidHtml: castHtml,
            properties: makeSeasonProps("Coral Atoll"),
          };

          const s1EpguideV1 = {
            title: "Template:S1epguide",
            pageId: 61002,
            ns: 10,
            revId: 610002,
            revTimestamp: "2026-11-15T12:05:00Z",
            wikitext: "S1ep v1",
            parsoidHtml: epguideHtml,
          };

          const s1VotetableV1 = {
            title: "Template:S1votetable",
            pageId: 61003,
            ns: 10,
            revId: 610003,
            revTimestamp: "2026-11-15T12:10:00Z",
            wikitext: "S1vt v1",
            parsoidHtml: votetableHtml,
          };

          const tribecolorV1 = makeTribecolorPage({ pageId: 900, revId: 9000 });

          let currentWiki = makeFakeWikiState({
            pages: [s1SeasonV1, s1EpguideV1, s1VotetableV1, ...castawaysV1, tribecolorV1],
          });

          const env = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(currentWiki, req, url)),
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

          const seasonManifestBefore = yield* fs.readFileString(
            path.join(env.sourcesDir, "seasons", "1.json"),
          );

          const sharedManifestBefore = yield* fs.readFileString(
            path.join(env.sourcesDir, "shared.json"),
          );

          const seasonDataBeforeRaw = yield* fs.readFileString(
            path.join(env.dataDir, "seasons", "1.json"),
          );

          const castawaysBeforeRaw = yield* fs.readFileString(
            path.join(env.dataDir, "castaways.json"),
          );

          const seasonDataBefore =
            yield* Schema.decodeEffect(AuthoredSeasonFromJson)(seasonDataBeforeRaw);

          const castawaysBefore =
            yield* Schema.decodeEffect(AuthoredCastawaysFromJson)(castawaysBeforeRaw);

          const calebBefore = castawaysBefore.castaways.find((c) => c.wikiPageId === 60101)!;

          // Wiki moves Season 1's season page, Caleb's castaway page, and Template:Tribecolor.
          const s1SeasonV2 = {
            ...s1SeasonV1,
            revId: 610011,
            revTimestamp: "2026-11-20T12:00:00Z",
            wikitext: "== Castaways ==\nS1 v2",
            properties: makeSeasonProps("Emerald Atoll"),
          };

          const calebV2 = makeCastawayPage({
            title: "Caleb Stone",
            pageId: 60101,
            revId: 601101,
            revTimestamp: "2026-11-20T11:30:00Z",
            birthDateHtml: "1983-04-14",
          });

          const tribecolorV2 = makeTribecolorPage({
            pageId: 900,
            revId: 9010,
            revTimestamp: "2026-11-20T11:00:00Z",
            wikitext:
              "{{#switch:{{{1|}}}|kestrel=background:#d05030|osprey=background:#2060a0|vespera=background:#503080}}",
          });

          currentWiki = makeFakeWikiState({
            pages: [
              s1SeasonV2,
              s1EpguideV1,
              s1VotetableV1,
              calebV2,
              ...castawaysV1.filter((c) => c.pageId !== 60101),
              tribecolorV2,
            ],
            historicalRevisions: [s1SeasonV1, castawaysV1[0]!, tribecolorV1],
          });

          // Neither `fetch` nor `build` moves any pin or changes data/.
          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["fetch"]).pipe(Effect.provide(env.layer))),
            ),
          ).toBe(true);
          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["build"]).pipe(Effect.provide(env.layer))),
            ),
          ).toBe(true);

          expect(yield* fs.readFileString(path.join(env.sourcesDir, "seasons", "1.json"))).toBe(
            seasonManifestBefore,
          );
          expect(yield* fs.readFileString(path.join(env.sourcesDir, "shared.json"))).toBe(
            sharedManifestBefore,
          );
          expect(yield* fs.readFileString(path.join(env.dataDir, "seasons", "1.json"))).toBe(
            seasonDataBeforeRaw,
          );
          expect(yield* fs.readFileString(path.join(env.dataDir, "castaways.json"))).toBe(
            castawaysBeforeRaw,
          );

          // Now `scraper update` advances pins, fetches new revisions, and rebuilds data/.
          const updateExit = yield* runWithTestClock(
            runScraperCli(["update"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isSuccess(updateExit)).toBe(true);

          const seasonManifestAfter = yield* Schema.decodeEffect(SeasonManifestFromJson)(
            yield* fs.readFileString(path.join(env.sourcesDir, "seasons", "1.json")),
          );

          expect(seasonManifestAfter.pages.find((p) => p.role === "season")?.revId).toBe(610011);
          expect(seasonManifestAfter.pages.find((p) => p.role === "season")?.sha1).toBe(
            sha1Hex(s1SeasonV2.wikitext),
          );
          expect(seasonManifestAfter.pages.find((p) => p.role === "epguide")?.revId).toBe(610002);
          expect(seasonManifestAfter.pages.find((p) => p.role === "votetable")?.revId).toBe(610003);

          const sharedManifestAfter = yield* Schema.decodeEffect(SharedManifestFromJson)(
            yield* fs.readFileString(path.join(env.sourcesDir, "shared.json")),
          );

          expect(sharedManifestAfter.castaways.find((c) => c.pageId === 60101)?.revId).toBe(601101);
          expect(sharedManifestAfter.templates.find((t) => t.pageId === 900)?.revId).toBe(9010);

          const seasonDataAfterRaw = yield* fs.readFileString(
            path.join(env.dataDir, "seasons", "1.json"),
          );

          const castawaysAfterRaw = yield* fs.readFileString(
            path.join(env.dataDir, "castaways.json"),
          );

          const seasonDataAfter =
            yield* Schema.decodeEffect(AuthoredSeasonFromJson)(seasonDataAfterRaw);

          const castawaysAfter =
            yield* Schema.decodeEffect(AuthoredCastawaysFromJson)(castawaysAfterRaw);

          expect(seasonDataAfter.id).toBe(seasonDataBefore.id);
          expect(seasonDataAfter.location).toBe("Emerald Atoll");
          expect(seasonDataAfter.tribes.find((t) => t.name === "Kestrel")?.color).toBe("#D05030");

          const calebAfter = castawaysAfter.castaways.find((c) => c.wikiPageId === 60101)!;

          expect(calebAfter.id).toBe(calebBefore.id);
          expect(calebAfter.birthDate).toBe("1983-04-14");

          const updateReport = yield* fs.readFileString(env.reportPath);

          expect(updateReport).toContain("**Published:** 1");
          expect(updateReport).toContain("**Kept:** 0");
          expect(updateReport).toContain("**Blocked:** 0");
          expect(Result.isSuccess(generateSeedSqlFromDir(env.dataDir))).toBe(true);

          // A subsequent `build` makes 0 HTTP requests and reproduces data/ byte for byte.
          const requestsBeforeBuild = (yield* env.http.requests).length;

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["build"]).pipe(Effect.provide(env.layer))),
            ),
          ).toBe(true);

          expect((yield* env.http.requests).length).toBe(requestsBeforeBuild);
          expect(yield* fs.readFileString(path.join(env.dataDir, "seasons", "1.json"))).toBe(
            seasonDataAfterRaw,
          );
          expect(yield* fs.readFileString(path.join(env.dataDir, "castaways.json"))).toBe(
            castawaysAfterRaw,
          );
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect(
    "update keeps a previously published Season byte for byte at old pins when new revisions fail, advances passing Seasons, keeps never-published failures blocked, and handles broken links or missing pages without crashing",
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

          const makeSeasonProps = (location: string) => ({
            infoboxes: JSON.stringify([
              {
                type: "infobox",
                data: [
                  { type: "data", data: { source: "location", value: location } },
                  { type: "data", data: { source: "days", value: "16" } },
                ],
              },
            ]),
          });

          // Distinct cast for Season 1 (70101..70106) and Season 2/3 (70201..70206) so we can verify
          // Season 1's exclusive castaway pin & data stay untouched when Season 1 is kept.
          const s1CastawaysV1 = [
            makeCastawayPage({
              title: "Caleb Stone",
              pageId: 70101,
              revId: 701001,
              birthDateHtml: "1983-04-12",
            }),
            makeCastawayPage({ title: "Nadia Reid", pageId: 70102, revId: 701002 }),
            makeCastawayPage({ title: "Owen Brooks", pageId: 70103, revId: 701003 }),
            makeCastawayPage({ title: "Tessa Cole", pageId: 70104, revId: 701004 }),
            makeCastawayPage({ title: "Devon Park", pageId: 70105, revId: 701005 }),
            makeCastawayPage({ title: "Maya Lin", pageId: 70106, revId: 701006 }),
          ];

          const renameCast = (html: string, suffix: string): string =>
            html
              .replaceAll("Caleb Stone", `Caleb ${suffix}`)
              .replaceAll("Caleb_Stone", `Caleb_${suffix}`)
              .replaceAll("Nadia Reid", `Nadia ${suffix}`)
              .replaceAll("Nadia_Reid", `Nadia_${suffix}`)
              .replaceAll("Owen Brooks", `Owen ${suffix}`)
              .replaceAll("Owen_Brooks", `Owen_${suffix}`)
              .replaceAll("Tessa Cole", `Tessa ${suffix}`)
              .replaceAll("Tessa_Cole", `Tessa_${suffix}`)
              .replaceAll("Devon Park", `Devon ${suffix}`)
              .replaceAll("Devon_Park", `Devon_${suffix}`)
              .replaceAll("Maya Lin", `Maya ${suffix}`)
              .replaceAll("Maya_Lin", `Maya_${suffix}`);

          const s2CastHtml = renameCast(castHtml, "Vance");
          const s2VotetableHtml = renameCast(votetableHtml, "Vance");

          const s2Castaways = [
            makeCastawayPage({ title: "Caleb Vance", pageId: 70201, revId: 702001 }),
            makeCastawayPage({ title: "Nadia Vance", pageId: 70202, revId: 702002 }),
            makeCastawayPage({ title: "Owen Vance", pageId: 70203, revId: 702003 }),
            makeCastawayPage({ title: "Tessa Vance", pageId: 70204, revId: 702004 }),
            makeCastawayPage({ title: "Devon Vance", pageId: 70205, revId: 702005 }),
            makeCastawayPage({ title: "Maya Vance", pageId: 70206, revId: 702006 }),
          ];

          // Season 1 & 2 start valid; Season 3 starts broken (wrong Votes Against -> check finding).
          const brokenCastHtml = castHtml.replace("<td>4</td>", "<td>99</td>");
          const s3BrokenCastHtml = renameCast(brokenCastHtml, "Vance");

          const s1PagesV1 = [
            {
              title: "Survivor: Crestfall",
              pageId: 71001,
              ns: 0,
              revId: 710001,
              revTimestamp: "2026-11-15T12:00:00Z",
              wikitext: "S1 v1",
              parsoidHtml: castHtml,
              properties: makeSeasonProps("Coral Atoll"),
            },
            {
              title: "Template:S1epguide",
              pageId: 71002,
              ns: 10,
              revId: 710002,
              revTimestamp: "2026-11-15T12:05:00Z",
              wikitext: "S1ep v1",
              parsoidHtml: epguideHtml,
            },
            {
              title: "Template:S1votetable",
              pageId: 71003,
              ns: 10,
              revId: 710003,
              revTimestamp: "2026-11-15T12:10:00Z",
              wikitext: "S1vt v1",
              parsoidHtml: votetableHtml,
            },
          ];

          const s2PagesV1 = [
            {
              title: "Survivor: Tidebreak",
              pageId: 72001,
              ns: 0,
              revId: 720001,
              revTimestamp: "2026-11-15T12:00:00Z",
              wikitext: "S2 v1",
              parsoidHtml: s2CastHtml,
              properties: makeSeasonProps("Sunlit Cove"),
            },
            {
              title: "Template:S2epguide",
              pageId: 72002,
              ns: 10,
              revId: 720002,
              revTimestamp: "2026-11-15T12:05:00Z",
              wikitext: "S2ep v1",
              parsoidHtml: epguideHtml,
            },
            {
              title: "Template:S2votetable",
              pageId: 72003,
              ns: 10,
              revId: 720003,
              revTimestamp: "2026-11-15T12:10:00Z",
              wikitext: "S2vt v1",
              parsoidHtml: s2VotetableHtml,
            },
          ];

          const s3PagesV1 = [
            {
              title: "Survivor: Stormfront",
              pageId: 73001,
              ns: 0,
              revId: 730001,
              revTimestamp: "2026-11-15T12:00:00Z",
              wikitext: "S3 v1",
              parsoidHtml: s3BrokenCastHtml,
              properties: makeSeasonProps("Gale Ridge"),
            },
            {
              title: "Template:S3epguide",
              pageId: 73002,
              ns: 10,
              revId: 730002,
              revTimestamp: "2026-11-15T12:05:00Z",
              wikitext: "S3ep v1",
              parsoidHtml: epguideHtml,
            },
            {
              title: "Template:S3votetable",
              pageId: 73003,
              ns: 10,
              revId: 730003,
              revTimestamp: "2026-11-15T12:10:00Z",
              wikitext: "S3vt v1",
              parsoidHtml: s2VotetableHtml,
            },
          ];

          const tribecolor = makeTribecolorPage({ pageId: 900, revId: 9000 });

          let currentWiki = makeFakeWikiState({
            pages: [
              ...s1PagesV1,
              ...s2PagesV1,
              ...s3PagesV1,
              ...s1CastawaysV1,
              ...s2Castaways,
              tribecolor,
            ],
          });

          const env = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(currentWiki, req, url)),
          });

          for (const args of [
            ["add-season", "1", "Survivor: Crestfall"],
            ["add-season", "2", "Survivor: Tidebreak"],
            ["add-season", "3", "Survivor: Stormfront"],
          ]) {
            expect(
              Exit.isSuccess(
                yield* runWithTestClock(runScraperCli(args).pipe(Effect.provide(env.layer))),
              ),
            ).toBe(true);
          }

          // Initial build: Seasons 1 & 2 published; Season 3 blocked.
          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["build"]).pipe(Effect.provide(env.layer))),
            ),
          ).toBe(true);

          const s1ManifestBefore = yield* fs.readFileString(
            path.join(env.sourcesDir, "seasons", "1.json"),
          );

          const s3ManifestBefore = yield* fs.readFileString(
            path.join(env.sourcesDir, "seasons", "3.json"),
          );

          const s1DataBefore = yield* fs.readFileString(
            path.join(env.dataDir, "seasons", "1.json"),
          );

          const castawaysBefore = yield* Schema.decodeEffect(AuthoredCastawaysFromJson)(
            yield* fs.readFileString(path.join(env.dataDir, "castaways.json")),
          );

          const calebBefore = castawaysBefore.castaways.find((c) => c.wikiPageId === 70101)!;

          // Round 1 of wiki edits:
          // - Season 1 is vandalized (Votes Against mismatch) & Caleb's exclusive page moves.
          // - Season 2 gets a valid location edit.
          // - Season 3 gets a new revision that is STILL broken.
          const s1BrokenV2 = {
            ...s1PagesV1[0]!,
            revId: 710011,
            revTimestamp: "2026-11-20T12:00:00Z",
            wikitext: "S1 v2 broken",
            parsoidHtml: brokenCastHtml,
          };

          const calebV2 = makeCastawayPage({
            title: "Caleb Stone",
            pageId: 70101,
            revId: 701101,
            revTimestamp: "2026-11-20T11:30:00Z",
            birthDateHtml: "1983-04-20",
          });

          const s2ValidV2 = {
            ...s2PagesV1[0]!,
            revId: 720011,
            revTimestamp: "2026-11-20T12:00:00Z",
            wikitext: "S2 v2 valid",
            properties: makeSeasonProps("Sapphire Bay"),
          };

          const s3StillBrokenV2 = {
            ...s3PagesV1[0]!,
            revId: 730011,
            revTimestamp: "2026-11-20T12:00:00Z",
            wikitext: "S3 v2 still broken",
            parsoidHtml: s3BrokenCastHtml,
          };

          currentWiki = makeFakeWikiState({
            pages: [
              s1BrokenV2,
              s1PagesV1[1]!,
              s1PagesV1[2]!,
              s2ValidV2,
              s2PagesV1[1]!,
              s2PagesV1[2]!,
              s3StillBrokenV2,
              s3PagesV1[1]!,
              s3PagesV1[2]!,
              calebV2,
              ...s1CastawaysV1.filter((c) => c.pageId !== 70101),
              ...s2Castaways,
              tribecolor,
            ],
            historicalRevisions: [s1PagesV1[0]!, s2PagesV1[0]!, s3PagesV1[0]!, s1CastawaysV1[0]!],
          });

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["update"]).pipe(Effect.provide(env.layer))),
            ),
          ).toBe(true);

          // Season 1 is KEPT: old manifest, old data, and exclusive Castaway survive byte for byte.
          expect(yield* fs.readFileString(path.join(env.sourcesDir, "seasons", "1.json"))).toBe(
            s1ManifestBefore,
          );
          expect(yield* fs.readFileString(path.join(env.dataDir, "seasons", "1.json"))).toBe(
            s1DataBefore,
          );

          const sharedAfterRound1 = yield* Schema.decodeEffect(SharedManifestFromJson)(
            yield* fs.readFileString(path.join(env.sourcesDir, "shared.json")),
          );

          expect(sharedAfterRound1.castaways.find((c) => c.pageId === 70101)?.revId).toBe(701001);

          const castawaysAfterRound1 = yield* Schema.decodeEffect(AuthoredCastawaysFromJson)(
            yield* fs.readFileString(path.join(env.dataDir, "castaways.json")),
          );

          expect(castawaysAfterRound1.castaways.find((c) => c.wikiPageId === 70101)).toEqual(
            calebBefore,
          );

          // Season 2 is PUBLISHED at its new revision.
          const s2ManifestAfterRound1 = yield* Schema.decodeEffect(SeasonManifestFromJson)(
            yield* fs.readFileString(path.join(env.sourcesDir, "seasons", "2.json")),
          );

          expect(s2ManifestAfterRound1.pages.find((p) => p.role === "season")?.revId).toBe(720011);

          const s2DataAfterRound1 = yield* Schema.decodeEffect(AuthoredSeasonFromJson)(
            yield* fs.readFileString(path.join(env.dataDir, "seasons", "2.json")),
          );

          expect(s2DataAfterRound1.location).toBe("Sapphire Bay");

          // Season 3 is BLOCKED at its old pins and still absent from data/seasons/.
          expect(yield* fs.readFileString(path.join(env.sourcesDir, "seasons", "3.json"))).toBe(
            s3ManifestBefore,
          );
          expect(yield* fs.exists(path.join(env.dataDir, "seasons", "3.json"))).toBe(false);

          const round1Report = yield* fs.readFileString(env.reportPath);

          expect(round1Report).toContain("**Published:** 1");
          expect(round1Report).toContain("**Kept:** 1");
          expect(round1Report).toContain("**Blocked:** 1");
          expect(round1Report).toContain("## Kept Seasons");
          expect(round1Report).toContain("### Season 1: Crestfall");
          expect(round1Report).toContain("votes_against_vs_votes");
          expect(round1Report).toContain("rev 710011");
          expect(round1Report).toContain("## Blocked Seasons");
          expect(round1Report).toContain("### Season 3: Stormfront");
          expect(Result.isSuccess(generateSeedSqlFromDir(env.dataDir))).toBe(true);

          // Round 2: wiki fixes Season 3 (valid!) and breaks Season 2 with a missing castaway link.
          const s2BrokenLinkV3 = {
            ...s2ValidV2,
            revId: 720021,
            revTimestamp: "2026-11-22T12:00:00Z",
            wikitext: "S2 v3 broken link",
            parsoidHtml: s2CastHtml
              .replaceAll('title="Caleb Vance"', 'title="Missing Castaway Link"')
              .replaceAll("./Caleb_Vance", "./Missing_Castaway_Link"),
          };

          const s3FixedV3 = {
            ...s3PagesV1[0]!,
            revId: 730021,
            revTimestamp: "2026-11-22T12:00:00Z",
            wikitext: "S3 v3 fixed",
            parsoidHtml: s2CastHtml,
          };

          const s2ManifestBeforeRound2 = yield* fs.readFileString(
            path.join(env.sourcesDir, "seasons", "2.json"),
          );

          const s2DataBeforeRound2 = yield* fs.readFileString(
            path.join(env.dataDir, "seasons", "2.json"),
          );

          currentWiki = makeFakeWikiState({
            pages: [
              s1BrokenV2,
              s1PagesV1[1]!,
              s1PagesV1[2]!,
              s2BrokenLinkV3,
              s2PagesV1[1]!,
              s2PagesV1[2]!,
              s3FixedV3,
              s3PagesV1[1]!,
              s3PagesV1[2]!,
              calebV2,
              ...s1CastawaysV1.filter((c) => c.pageId !== 70101),
              ...s2Castaways,
              tribecolor,
            ],
            historicalRevisions: [
              s1PagesV1[0]!,
              s2PagesV1[0]!,
              s2ValidV2,
              s3PagesV1[0]!,
              s3StillBrokenV2,
              s1CastawaysV1[0]!,
            ],
          });

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["update"]).pipe(Effect.provide(env.layer))),
            ),
          ).toBe(true);

          // Season 3 publishes with advanced pins; Seasons 1 & 2 are both kept byte for byte!
          const s3ManifestAfterRound2 = yield* Schema.decodeEffect(SeasonManifestFromJson)(
            yield* fs.readFileString(path.join(env.sourcesDir, "seasons", "3.json")),
          );

          expect(s3ManifestAfterRound2.pages.find((p) => p.role === "season")?.revId).toBe(730021);
          expect(yield* fs.exists(path.join(env.dataDir, "seasons", "3.json"))).toBe(true);
          expect(yield* fs.readFileString(path.join(env.sourcesDir, "seasons", "2.json"))).toBe(
            s2ManifestBeforeRound2,
          );
          expect(yield* fs.readFileString(path.join(env.dataDir, "seasons", "2.json"))).toBe(
            s2DataBeforeRound2,
          );
          expect(yield* fs.readFileString(path.join(env.sourcesDir, "seasons", "1.json"))).toBe(
            s1ManifestBefore,
          );
          expect(yield* fs.readFileString(path.join(env.dataDir, "seasons", "1.json"))).toBe(
            s1DataBefore,
          );

          const round2Report = yield* fs.readFileString(env.reportPath);

          expect(round2Report).toContain("**Published:** 1");
          expect(round2Report).toContain("**Kept:** 2");
          expect(round2Report).toContain("**Blocked:** 0");
          expect(round2Report).toContain("link:missing_page");
          expect(round2Report).toContain("Missing Castaway Link");
          expect(Result.isSuccess(generateSeedSqlFromDir(env.dataDir))).toBe(true);
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect(
    "update discovers new castaway pins, drops castaway pins no Season references any more, preserves excluded Seasons' pins, and leaves shared.json untouched when a discovery revision fails",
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

          const s2Castaways = [
            makeCastawayPage({ title: "Caleb Stone", pageId: 80101, revId: 801001 }),
            makeCastawayPage({ title: "Nadia Reid", pageId: 80102, revId: 801002 }),
            makeCastawayPage({ title: "Owen Brooks", pageId: 80103, revId: 801003 }),
            makeCastawayPage({ title: "Tessa Cole", pageId: 80104, revId: 801004 }),
            makeCastawayPage({ title: "Devon Park", pageId: 80105, revId: 801005 }),
            makeCastawayPage({ title: "Maya Lin", pageId: 80106, revId: 801006 }),
          ];

          // Season 1 initially links to Zane Mercer (80199) in a broken cast table (blocked).
          const zaneMercer = makeCastawayPage({
            title: "Zane Mercer",
            pageId: 80199,
            revId: 801991,
          });

          const irisVance = makeCastawayPage({
            title: "Iris Vance",
            pageId: 80107,
            revId: 801071,
            birthDateHtml: "1991-09-22",
          });

          const ghostPlayer = makeCastawayPage({
            title: "Ghost Player",
            pageId: 80198,
            revId: 801981,
          });

          const nonCastawayPage = makeCastawayPage({
            title: "Kestrel Tribe",
            pageId: 80197,
            revId: 801971,
            templates: [],
          });

          const s1BlockedCastHtml = castHtml
            .replaceAll("Caleb Stone", "Zane Mercer")
            .replaceAll("Caleb_Stone", "Zane_Mercer")
            .replace("<td>4</td>", "<td>99</td>");

          const s1FixedCastHtml = castHtml
            .replaceAll("Caleb Stone", "Iris Vance")
            .replaceAll("Caleb_Stone", "Iris_Vance")
            .replaceAll(">Caleb<", ">Iris<");

          const s1FixedEpguideHtml = epguideHtml.replaceAll("Caleb", "Iris");

          const s1FixedVotetableHtml = votetableHtml
            .replaceAll("Caleb Stone", "Iris Vance")
            .replaceAll("Caleb_Stone", "Iris_Vance")
            .replaceAll("Caleb", "Iris");

          const s1PagesV1 = [
            {
              title: "Survivor: Crestfall",
              pageId: 81001,
              ns: 0,
              revId: 810001,
              revTimestamp: "2026-11-15T12:00:00Z",
              wikitext: "S1 v1",
              parsoidHtml: s1BlockedCastHtml,
              properties: seasonInfoboxProps,
            },
            {
              title: "Template:S1epguide",
              pageId: 81002,
              ns: 10,
              revId: 810002,
              revTimestamp: "2026-11-15T12:05:00Z",
              wikitext: "S1ep v1",
              parsoidHtml: epguideHtml,
            },
            {
              title: "Template:S1votetable",
              pageId: 81003,
              ns: 10,
              revId: 810003,
              revTimestamp: "2026-11-15T12:10:00Z",
              wikitext: "S1vt v1",
              parsoidHtml: votetableHtml,
            },
          ];

          const s2Pages = [
            {
              title: "Survivor: Tidebreak",
              pageId: 82001,
              ns: 0,
              revId: 820001,
              revTimestamp: "2026-11-15T12:00:00Z",
              wikitext: "S2 v1",
              parsoidHtml: castHtml,
              properties: seasonInfoboxProps,
            },
            {
              title: "Template:S2epguide",
              pageId: 82002,
              ns: 10,
              revId: 820002,
              revTimestamp: "2026-11-15T12:05:00Z",
              wikitext: "S2ep v1",
              parsoidHtml: epguideHtml,
            },
            {
              title: "Template:S2votetable",
              pageId: 82003,
              ns: 10,
              revId: 820003,
              revTimestamp: "2026-11-15T12:10:00Z",
              wikitext: "S2vt v1",
              parsoidHtml: votetableHtml,
            },
          ];

          const tribecolor = makeTribecolorPage({ pageId: 900, revId: 9000 });

          let currentWiki = makeFakeWikiState({
            pages: [...s1PagesV1, ...s2Pages, ...s2Castaways, zaneMercer, tribecolor],
          });

          const env = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(currentWiki, req, url)),
          });

          for (const args of [
            ["add-season", "1", "Survivor: Crestfall"],
            ["add-season", "2", "Survivor: Tidebreak"],
          ]) {
            expect(
              Exit.isSuccess(
                yield* runWithTestClock(runScraperCli(args).pipe(Effect.provide(env.layer))),
              ),
            ).toBe(true);
          }

          // Initial build: Season 2 publishes; Season 1 blocks (Zane Mercer is pinned in shared.json).
          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["build"]).pipe(Effect.provide(env.layer))),
            ),
          ).toBe(true);

          const sharedInitial = yield* Schema.decodeEffect(SharedManifestFromJson)(
            yield* fs.readFileString(path.join(env.sourcesDir, "shared.json")),
          );

          expect(sharedInitial.castaways.some((c) => c.pageId === 80199)).toBe(true);
          expect(sharedInitial.castaways.some((c) => c.pageId === 80107)).toBe(false);

          // Wiki fixes Season 1: drops Zane Mercer (80199), introduces Iris Vance (80107).
          const s1PagesV2 = [
            {
              ...s1PagesV1[0]!,
              revId: 810011,
              revTimestamp: "2026-11-20T12:00:00Z",
              wikitext: "S1 v2 fixed",
              parsoidHtml: s1FixedCastHtml,
            },
            {
              ...s1PagesV1[1]!,
              revId: 810012,
              revTimestamp: "2026-11-20T12:05:00Z",
              wikitext: "S1ep v2 fixed",
              parsoidHtml: s1FixedEpguideHtml,
            },
            {
              ...s1PagesV1[2]!,
              revId: 810013,
              revTimestamp: "2026-11-20T12:10:00Z",
              wikitext: "S1vt v2 fixed",
              parsoidHtml: s1FixedVotetableHtml,
            },
          ];

          currentWiki = makeFakeWikiState({
            pages: [
              ...s1PagesV2,
              ...s2Pages,
              ...s2Castaways,
              zaneMercer,
              irisVance,
              ghostPlayer,
              nonCastawayPage,
              tribecolor,
            ],
            historicalRevisions: [...s1PagesV1],
          });

          // Run filtered `update 1`: Season 1 publishes, discovers Iris Vance, drops Zane Mercer,
          // and keeps Season 2's exclusive castaway Caleb Stone (80101) pinned!
          expect(
            Exit.isSuccess(
              yield* runWithTestClock(
                runScraperCli(["update", "1"]).pipe(Effect.provide(env.layer)),
              ),
            ),
          ).toBe(true);

          const sharedAfterPublish = yield* Schema.decodeEffect(SharedManifestFromJson)(
            yield* fs.readFileString(path.join(env.sourcesDir, "shared.json")),
          );

          expect(sharedAfterPublish.castaways.some((c) => c.pageId === 80107)).toBe(true);
          expect(sharedAfterPublish.castaways.some((c) => c.pageId === 80199)).toBe(false);
          expect(sharedAfterPublish.castaways.some((c) => c.pageId === 80101)).toBe(true);

          const castawaysAfterPublish = yield* Schema.decodeEffect(AuthoredCastawaysFromJson)(
            yield* fs.readFileString(path.join(env.dataDir, "castaways.json")),
          );

          expect(castawaysAfterPublish.castaways.some((c) => c.wikiPageId === 80107)).toBe(true);
          expect(castawaysAfterPublish.castaways.some((c) => c.wikiPageId === 80199)).toBe(false);
          expect(castawaysAfterPublish.castaways.some((c) => c.wikiPageId === 80101)).toBe(true);

          // Now Season 1 gets a broken revision linking Ghost Player (80198) instead of Iris Vance:
          // Season 1 is kept -> Ghost Player MUST NOT be added and Iris Vance MUST NOT be dropped!
          const sharedBeforeFail = yield* fs.readFileString(
            path.join(env.sourcesDir, "shared.json"),
          );

          const s1ManifestBeforeFail = yield* fs.readFileString(
            path.join(env.sourcesDir, "seasons", "1.json"),
          );

          const s1DataBeforeFail = yield* fs.readFileString(
            path.join(env.dataDir, "seasons", "1.json"),
          );

          const castawaysBeforeFail = yield* fs.readFileString(
            path.join(env.dataDir, "castaways.json"),
          );

          const s1BrokenDiscoveryV3 = {
            ...s1PagesV2[0]!,
            revId: 810021,
            revTimestamp: "2026-11-22T12:00:00Z",
            wikitext: "S1 v3 broken discovery",
            parsoidHtml: s1FixedCastHtml
              .replaceAll("Iris Vance", "Ghost Player")
              .replaceAll("Iris_Vance", "Ghost_Player")
              .replace("<td>4</td>", "<td>99</td>"),
          };

          currentWiki = makeFakeWikiState({
            pages: [
              s1BrokenDiscoveryV3,
              s1PagesV2[1]!,
              s1PagesV2[2]!,
              ...s2Pages,
              ...s2Castaways,
              irisVance,
              ghostPlayer,
              nonCastawayPage,
              tribecolor,
            ],
            historicalRevisions: [...s1PagesV1, s1PagesV2[0]!],
          });

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(
                runScraperCli(["update", "1"]).pipe(Effect.provide(env.layer)),
              ),
            ),
          ).toBe(true);

          expect(yield* fs.readFileString(path.join(env.sourcesDir, "shared.json"))).toBe(
            sharedBeforeFail,
          );
          expect(yield* fs.readFileString(path.join(env.sourcesDir, "seasons", "1.json"))).toBe(
            s1ManifestBeforeFail,
          );
          expect(yield* fs.readFileString(path.join(env.dataDir, "seasons", "1.json"))).toBe(
            s1DataBeforeFail,
          );
          expect(yield* fs.readFileString(path.join(env.dataDir, "castaways.json"))).toBe(
            castawaysBeforeFail,
          );

          // Non-castaway link in new revision also keeps Season 1 cleanly with link:non_castaway_page.
          const s1NonCastawayV4 = {
            ...s1PagesV2[0]!,
            revId: 810031,
            revTimestamp: "2026-11-23T12:00:00Z",
            wikitext: "S1 v4 non-castaway",
            parsoidHtml: s1FixedCastHtml
              .replaceAll("Iris Vance", "Kestrel Tribe")
              .replaceAll("Iris_Vance", "Kestrel_Tribe"),
          };

          currentWiki = makeFakeWikiState({
            pages: [
              s1NonCastawayV4,
              s1PagesV2[1]!,
              s1PagesV2[2]!,
              ...s2Pages,
              ...s2Castaways,
              irisVance,
              nonCastawayPage,
              tribecolor,
            ],
            historicalRevisions: [...s1PagesV1, s1PagesV2[0]!, s1BrokenDiscoveryV3],
          });

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(
                runScraperCli(["update", "1"]).pipe(Effect.provide(env.layer)),
              ),
            ),
          ).toBe(true);

          expect(yield* fs.readFileString(path.join(env.sourcesDir, "shared.json"))).toBe(
            sharedBeforeFail,
          );
          expect(yield* fs.readFileString(path.join(env.sourcesDir, "seasons", "1.json"))).toBe(
            s1ManifestBeforeFail,
          );
          expect(yield* fs.readFileString(path.join(env.dataDir, "seasons", "1.json"))).toBe(
            s1DataBeforeFail,
          );

          const nonCastawayReport = yield* fs.readFileString(env.reportPath);

          expect(nonCastawayReport).toContain("**Kept:** 1");
          expect(nonCastawayReport).toContain("link:non_castaway_page");
          expect(nonCastawayReport).toContain("Kestrel Tribe");
          expect(Result.isSuccess(generateSeedSqlFromDir(env.dataDir))).toBe(true);
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect(
    "update <season> rebuilds other Seasons sharing a moved castaway pin, keeps disjoint Seasons left out, and preserves old pins when all sharing Seasons fail",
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

          const renameNonDevon = (html: string, suffix: string): string =>
            html
              .replaceAll("Caleb Stone", `Caleb ${suffix}`)
              .replaceAll("Caleb_Stone", `Caleb_${suffix}`)
              .replaceAll("Nadia Reid", `Nadia ${suffix}`)
              .replaceAll("Nadia_Reid", `Nadia_${suffix}`)
              .replaceAll("Owen Brooks", `Owen ${suffix}`)
              .replaceAll("Owen_Brooks", `Owen_${suffix}`)
              .replaceAll("Tessa Cole", `Tessa ${suffix}`)
              .replaceAll("Tessa_Cole", `Tessa_${suffix}`)
              .replaceAll("Maya Lin", `Maya ${suffix}`)
              .replaceAll("Maya_Lin", `Maya_${suffix}`);

          const renameAllCast = (html: string, suffix: string): string =>
            renameNonDevon(html, suffix)
              .replaceAll("Devon Park", `Devon ${suffix}`)
              .replaceAll("Devon_Park", `Devon_${suffix}`);

          // Season 1 & Season 2 share Returnee Devon Park (90105); Season 3 has a completely disjoint cast.
          const sharedDevonV1 = makeCastawayPage({
            title: "Devon Park",
            pageId: 90105,
            revId: 901005,
            birthDateHtml: "1994-11-03",
          });

          const s1OtherCastaways = [
            makeCastawayPage({ title: "Caleb Stone", pageId: 90101, revId: 901001 }),
            makeCastawayPage({ title: "Nadia Reid", pageId: 90102, revId: 901002 }),
            makeCastawayPage({ title: "Owen Brooks", pageId: 90103, revId: 901003 }),
            makeCastawayPage({ title: "Tessa Cole", pageId: 90104, revId: 901004 }),
            makeCastawayPage({ title: "Maya Lin", pageId: 90106, revId: 901006 }),
          ];

          const s2OtherCastaways = [
            makeCastawayPage({ title: "Caleb Vance", pageId: 90201, revId: 902001 }),
            makeCastawayPage({ title: "Nadia Vance", pageId: 90202, revId: 902002 }),
            makeCastawayPage({ title: "Owen Vance", pageId: 90203, revId: 902003 }),
            makeCastawayPage({ title: "Tessa Vance", pageId: 90204, revId: 902004 }),
            makeCastawayPage({ title: "Maya Vance", pageId: 90206, revId: 902006 }),
          ];

          const s3Castaways = [
            makeCastawayPage({ title: "Caleb Marsh", pageId: 90301, revId: 903001 }),
            makeCastawayPage({ title: "Nadia Marsh", pageId: 90302, revId: 903002 }),
            makeCastawayPage({ title: "Owen Marsh", pageId: 90303, revId: 903003 }),
            makeCastawayPage({ title: "Tessa Marsh", pageId: 90304, revId: 903004 }),
            makeCastawayPage({ title: "Devon Marsh", pageId: 90305, revId: 903005 }),
            makeCastawayPage({ title: "Maya Marsh", pageId: 90306, revId: 903006 }),
          ];

          const makeSeasonSpec = (
            season: number,
            title: string,
            pageBase: number,
            revBase: number,
            seasonCastHtml: string,
            seasonVoteHtml: string,
          ) => [
            {
              title,
              pageId: pageBase + 1,
              ns: 0,
              revId: revBase + 1,
              revTimestamp: "2026-11-15T12:00:00Z",
              wikitext: `S${season} cast`,
              parsoidHtml: seasonCastHtml,
              properties: seasonInfoboxProps,
            },
            {
              title: `Template:S${season}epguide`,
              pageId: pageBase + 2,
              ns: 10,
              revId: revBase + 2,
              revTimestamp: "2026-11-15T12:05:00Z",
              wikitext: `S${season} ep`,
              parsoidHtml: epguideHtml,
            },
            {
              title: `Template:S${season}votetable`,
              pageId: pageBase + 3,
              ns: 10,
              revId: revBase + 3,
              revTimestamp: "2026-11-15T12:10:00Z",
              wikitext: `S${season} vt`,
              parsoidHtml: seasonVoteHtml,
            },
          ];

          const s1Pages = makeSeasonSpec(
            1,
            "Survivor: Crestfall",
            91000,
            910000,
            castHtml,
            votetableHtml,
          );

          const s2Pages = makeSeasonSpec(
            2,
            "Survivor: Tidebreak",
            92000,
            920000,
            renameNonDevon(castHtml, "Vance"),
            renameNonDevon(votetableHtml, "Vance"),
          );

          const s3Pages = makeSeasonSpec(
            3,
            "Survivor: Stormfront",
            93000,
            930000,
            renameAllCast(castHtml, "Marsh"),
            renameAllCast(votetableHtml, "Marsh"),
          );

          const tribecolor = makeTribecolorPage({ pageId: 900, revId: 9000 });

          let currentWiki = makeFakeWikiState({
            pages: [
              ...s1Pages,
              ...s2Pages,
              ...s3Pages,
              sharedDevonV1,
              ...s1OtherCastaways,
              ...s2OtherCastaways,
              ...s3Castaways,
              tribecolor,
            ],
          });

          const env = yield* makeCliTestEnv({
            responder: (req, url) => Effect.succeed(handleMediaWikiApi(currentWiki, req, url)),
          });

          for (const args of [
            ["add-season", "1", "Survivor: Crestfall"],
            ["add-season", "2", "Survivor: Tidebreak"],
            ["add-season", "3", "Survivor: Stormfront"],
          ]) {
            expect(
              Exit.isSuccess(
                yield* runWithTestClock(runScraperCli(args).pipe(Effect.provide(env.layer))),
              ),
            ).toBe(true);
          }

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["build"]).pipe(Effect.provide(env.layer))),
            ),
          ).toBe(true);

          const castawaysInitial = yield* Schema.decodeEffect(AuthoredCastawaysFromJson)(
            yield* fs.readFileString(path.join(env.dataDir, "castaways.json")),
          );

          const devonInitial = castawaysInitial.castaways.find((c) => c.wikiPageId === 90105)!;

          const s2ManifestInitial = yield* fs.readFileString(
            path.join(env.sourcesDir, "seasons", "2.json"),
          );

          const s3DataInitial = yield* fs.readFileString(
            path.join(env.dataDir, "seasons", "3.json"),
          );

          // 1. Rename Devon Park -> Devon Park-Chen (new rev & birthDate) and run filtered `update 1`.
          //    Season 2 MUST be rebuilt alongside Season 1; Season 3 stays left out!
          const sharedDevonV2 = makeCastawayPage({
            title: "Devon Park-Chen",
            pageId: 90105,
            revId: 901505,
            revTimestamp: "2026-11-20T11:30:00Z",
            birthDateHtml: "1994-11-05",
          });

          currentWiki = makeFakeWikiState({
            pages: [
              ...s1Pages,
              ...s2Pages,
              ...s3Pages,
              sharedDevonV2,
              ...s1OtherCastaways,
              ...s2OtherCastaways,
              ...s3Castaways,
              tribecolor,
            ],
            historicalRevisions: [sharedDevonV1],
            redirects: {
              "Devon Park": "Devon Park-Chen",
            },
          });

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(
                runScraperCli(["update", "1"]).pipe(Effect.provide(env.layer)),
              ),
            ),
          ).toBe(true);

          const report1 = yield* fs.readFileString(env.reportPath);

          expect(report1).toContain("**Published:** 2");
          expect(report1).toContain("**Kept:** 0");
          expect(report1).toContain("**Left out:** 1");
          expect(report1).toContain("### Season 1: Crestfall");
          expect(report1).toContain("### Season 2: Tidebreak");
          expect(report1).toContain("Season 3: Excluded by Season filter");

          const sharedAfterRename = yield* Schema.decodeEffect(SharedManifestFromJson)(
            yield* fs.readFileString(path.join(env.sourcesDir, "shared.json")),
          );

          expect(sharedAfterRename.castaways.find((c) => c.pageId === 90105)?.title).toBe(
            "Devon Park-Chen",
          );
          expect(sharedAfterRename.castaways.find((c) => c.pageId === 90105)?.revId).toBe(901505);

          const castawaysAfterRename = yield* Schema.decodeEffect(AuthoredCastawaysFromJson)(
            yield* fs.readFileString(path.join(env.dataDir, "castaways.json")),
          );

          const devonAfterRename = castawaysAfterRename.castaways.find(
            (c) => c.wikiPageId === 90105,
          )!;

          expect(devonAfterRename.id).toBe(devonInitial.id);
          expect(devonAfterRename.name).toBe("Devon Park-Chen");
          expect(devonAfterRename.birthDate).toBe("1994-11-05");
          expect(yield* fs.readFileString(path.join(env.sourcesDir, "seasons", "2.json"))).toBe(
            s2ManifestInitial,
          );
          expect(yield* fs.readFileString(path.join(env.dataDir, "seasons", "3.json"))).toBe(
            s3DataInitial,
          );

          // 2. Add a Season 2 birthDate Correction expecting 1994-11-05 -> 1994-11-06, build, then
          //    update Devon's wiki page to 1994-11-06 (making Season 2's Correction stale).
          //    Running `update 1` rebuilds Season 2, publishes Season 1, and marks Season 2 `kept`!
          yield* fs.makeDirectory(env.overridesDir, { recursive: true });
          yield* fs.writeFileString(
            path.join(env.overridesDir, "2.json"),
            JSON.stringify(
              {
                overrides: [
                  {
                    kind: "correction",
                    revision: 901505,
                    reason: "Fix Devon's birth date until wiki updates.",
                    patch: {
                      table: "castaway",
                      wikiPageId: 90105,
                      field: "birthDate",
                      expected: "1994-11-05",
                      value: "1994-11-06",
                    },
                  },
                ],
              },
              null,
              2,
            ),
          );

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["build"]).pipe(Effect.provide(env.layer))),
            ),
          ).toBe(true);

          const s2DataBeforeStale = yield* fs.readFileString(
            path.join(env.dataDir, "seasons", "2.json"),
          );

          const sharedDevonV3 = makeCastawayPage({
            title: "Devon Park-Chen",
            pageId: 90105,
            revId: 901605,
            revTimestamp: "2026-11-21T11:30:00Z",
            birthDateHtml: "1994-11-06",
          });

          currentWiki = makeFakeWikiState({
            pages: [
              ...s1Pages,
              ...s2Pages,
              ...s3Pages,
              sharedDevonV3,
              ...s1OtherCastaways,
              ...s2OtherCastaways,
              ...s3Castaways,
              tribecolor,
            ],
            historicalRevisions: [sharedDevonV1, sharedDevonV2],
            redirects: {
              "Devon Park": "Devon Park-Chen",
            },
          });

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(
                runScraperCli(["update", "1"]).pipe(Effect.provide(env.layer)),
              ),
            ),
          ).toBe(true);

          const report2 = yield* fs.readFileString(env.reportPath);

          expect(report2).toContain("**Published:** 1");
          expect(report2).toContain("**Kept:** 1");
          expect(report2).toContain("**Left out:** 1");
          expect(report2).toContain("## Kept Seasons");
          expect(report2).toContain("### Season 2: Tidebreak");
          expect(report2).toContain("override:override_redundant");
          expect(yield* fs.readFileString(path.join(env.dataDir, "seasons", "2.json"))).toBe(
            s2DataBeforeStale,
          );

          // 3. Move Devon to a malformed birthDate so BOTH Season 1 and Season 2 fail:
          //    both are kept, and Devon's pin in shared.json + data/ survive byte for byte!
          const sharedBeforeBrokenDevon = yield* fs.readFileString(
            path.join(env.sourcesDir, "shared.json"),
          );

          const castawaysBeforeBrokenDevon = yield* fs.readFileString(
            path.join(env.dataDir, "castaways.json"),
          );

          const s1DataBeforeBrokenDevon = yield* fs.readFileString(
            path.join(env.dataDir, "seasons", "1.json"),
          );

          const sharedDevonV4Broken = makeCastawayPage({
            title: "Devon Park-Chen",
            pageId: 90105,
            revId: 901705,
            revTimestamp: "2026-11-22T11:30:00Z",
            birthDateHtml: "not-a-valid-date",
          });

          currentWiki = makeFakeWikiState({
            pages: [
              ...s1Pages,
              ...s2Pages,
              ...s3Pages,
              sharedDevonV4Broken,
              ...s1OtherCastaways,
              ...s2OtherCastaways,
              ...s3Castaways,
              tribecolor,
            ],
            historicalRevisions: [sharedDevonV1, sharedDevonV2, sharedDevonV3],
            redirects: {
              "Devon Park": "Devon Park-Chen",
            },
          });

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(
                runScraperCli(["update", "1"]).pipe(Effect.provide(env.layer)),
              ),
            ),
          ).toBe(true);

          const report3 = yield* fs.readFileString(env.reportPath);

          expect(report3).toContain("**Published:** 0");
          expect(report3).toContain("**Kept:** 2");
          expect(report3).toContain("**Left out:** 1");
          expect(yield* fs.readFileString(path.join(env.sourcesDir, "shared.json"))).toBe(
            sharedBeforeBrokenDevon,
          );
          expect(yield* fs.readFileString(path.join(env.dataDir, "castaways.json"))).toBe(
            castawaysBeforeBrokenDevon,
          );
          expect(yield* fs.readFileString(path.join(env.dataDir, "seasons", "1.json"))).toBe(
            s1DataBeforeBrokenDevon,
          );
          expect(yield* fs.readFileString(path.join(env.dataDir, "seasons", "2.json"))).toBe(
            s2DataBeforeStale,
          );
          expect(Result.isSuccess(generateSeedSqlFromDir(env.dataDir))).toBe(true);
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );

  it.effect(
    "update batches lastrevid checks by 50 pageIds per request, skips fetches when unchanged, and aborts cleanly on a challenge without touching manifests or data/",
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

          const s1Castaways = [
            makeCastawayPage({ title: "Caleb Stone", pageId: 100101, revId: 1001001 }),
            makeCastawayPage({ title: "Nadia Reid", pageId: 100102, revId: 1001002 }),
            makeCastawayPage({ title: "Owen Brooks", pageId: 100103, revId: 1001003 }),
            makeCastawayPage({ title: "Tessa Cole", pageId: 100104, revId: 1001004 }),
            makeCastawayPage({ title: "Devon Park", pageId: 100105, revId: 1001005 }),
            makeCastawayPage({ title: "Maya Lin", pageId: 100106, revId: 1001006 }),
          ];

          const s1PagesV1 = [
            {
              title: "Survivor: Crestfall",
              pageId: 101001,
              ns: 0,
              revId: 1010001,
              revTimestamp: "2026-11-15T12:00:00Z",
              wikitext: "S1 v1",
              parsoidHtml: castHtml,
              properties: seasonInfoboxProps,
            },
            {
              title: "Template:S1epguide",
              pageId: 101002,
              ns: 10,
              revId: 1010002,
              revTimestamp: "2026-11-15T12:05:00Z",
              wikitext: "S1ep v1",
              parsoidHtml: epguideHtml,
            },
            {
              title: "Template:S1votetable",
              pageId: 101003,
              ns: 10,
              revId: 1010003,
              revTimestamp: "2026-11-15T12:10:00Z",
              wikitext: "S1vt v1",
              parsoidHtml: votetableHtml,
            },
          ];

          // Add 11 more Seasons (3 pages + 2 castaways each = 55 extra pages; total 65 pinned pages > 50).
          const extraFixtures = Array.from({ length: 11 }, (_, idx) =>
            makeSeasonWithSharedPages(idx + 2, {
              title: `Survivor: Batch ${idx + 2}`,
              pageIdBase: 110000 + idx * 1000,
              revIdBase: 1100000 + idx * 10000,
            }),
          );

          const tribecolor = makeTribecolorPage({ pageId: 900, revId: 9000 });

          let currentWiki = makeFakeWikiState({
            pages: [
              ...s1PagesV1,
              ...s1Castaways,
              ...extraFixtures.flatMap((f) => [...f.seasonPages, ...f.castawayPages]),
              tribecolor,
            ],
          });

          let challengeOnParse = false;

          const env = yield* makeCliTestEnv({
            responder: (req, url) => {
              if (challengeOnParse && url.searchParams.get("action") === "parse") {
                return Effect.succeed(
                  textWebResponse(req, "<html>Challenge</html>", {
                    status: 403,
                    headers: { "cf-mitigated": "challenge" },
                  }),
                );
              }

              return Effect.succeed(handleMediaWikiApi(currentWiki, req, url));
            },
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

          for (let idx = 0; idx < extraFixtures.length; idx++) {
            expect(
              Exit.isSuccess(
                yield* runWithTestClock(
                  runScraperCli(["add-season", String(idx + 2), `Survivor: Batch ${idx + 2}`]).pipe(
                    Effect.provide(env.layer),
                  ),
                ),
              ),
            ).toBe(true);
          }

          // Warm the entire cache and build Season 1.
          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["fetch"]).pipe(Effect.provide(env.layer))),
            ),
          ).toBe(true);
          expect(
            Exit.isSuccess(
              yield* runWithTestClock(
                runScraperCli(["build", "1"]).pipe(Effect.provide(env.layer)),
              ),
            ),
          ).toBe(true);

          const requestsBeforeUpdate = (yield* env.http.requests).length;

          // Unfiltered `update` with no wiki changes: must check all 65 pinned pageIds in 2 batches
          // (50 + 15), spaced >= 1000ms apart, with 0 revids= or parse requests!
          expect(
            Exit.isSuccess(
              yield* runWithTestClock(runScraperCli(["update"]).pipe(Effect.provide(env.layer))),
            ),
          ).toBe(true);

          const updateRequests = (yield* env.http.requests).slice(requestsBeforeUpdate);
          const pageIdRequests = updateRequests.filter((r) => r.url.searchParams.has("pageids"));

          expect(pageIdRequests).toHaveLength(2);
          expect(
            pageIdRequests.map((r) => r.url.searchParams.get("pageids")!.split("|").length),
          ).toEqual([50, 15]);
          expect(
            pageIdRequests[1]!.timestampMs - pageIdRequests[0]!.timestampMs,
          ).toBeGreaterThanOrEqual(1000);
          expect(updateRequests.some((r) => r.url.searchParams.has("revids"))).toBe(false);
          expect(updateRequests.some((r) => r.url.searchParams.get("action") === "parse")).toBe(
            false,
          );

          // Now move Season 1 to a new revision and inject a Cloudflare challenge during parse:
          // `update 1` must abort cleanly without touching manifests or data/.
          const s1ManifestBeforeChallenge = yield* fs.readFileString(
            path.join(env.sourcesDir, "seasons", "1.json"),
          );

          const sharedBeforeChallenge = yield* fs.readFileString(
            path.join(env.sourcesDir, "shared.json"),
          );

          const s1DataBeforeChallenge = yield* fs.readFileString(
            path.join(env.dataDir, "seasons", "1.json"),
          );

          const castawaysBeforeChallenge = yield* fs.readFileString(
            path.join(env.dataDir, "castaways.json"),
          );

          const s1PagesV2 = [
            {
              ...s1PagesV1[0]!,
              revId: 1010011,
              revTimestamp: "2026-11-20T12:00:00Z",
              wikitext: "S1 v2",
            },
            s1PagesV1[1]!,
            s1PagesV1[2]!,
          ];

          currentWiki = makeFakeWikiState({
            pages: [
              ...s1PagesV2,
              ...s1Castaways,
              ...extraFixtures.flatMap((f) => [...f.seasonPages, ...f.castawayPages]),
              tribecolor,
            ],
            historicalRevisions: [s1PagesV1[0]!],
          });

          challengeOnParse = true;

          const challengeExit = yield* runWithTestClock(
            runScraperCli(["update", "1"]).pipe(Effect.provide(env.layer)),
          );

          expect(Exit.isFailure(challengeExit)).toBe(true);
          expect(yield* fs.readFileString(path.join(env.sourcesDir, "seasons", "1.json"))).toBe(
            s1ManifestBeforeChallenge,
          );
          expect(yield* fs.readFileString(path.join(env.sourcesDir, "shared.json"))).toBe(
            sharedBeforeChallenge,
          );
          expect(yield* fs.readFileString(path.join(env.dataDir, "seasons", "1.json"))).toBe(
            s1DataBeforeChallenge,
          );
          expect(yield* fs.readFileString(path.join(env.dataDir, "castaways.json"))).toBe(
            castawaysBeforeChallenge,
          );

          // Also verify deleted-and-recreated castaway page during `update` triggers ADR 0007
          // guard and keeps Season 1 byte for byte with fix guidance.
          challengeOnParse = false;

          const recreatedCaleb = makeCastawayPage({
            title: "Caleb Stone",
            pageId: 109999,
            revId: 1099991,
          });

          currentWiki = makeFakeWikiState({
            pages: [
              ...s1PagesV1,
              recreatedCaleb,
              ...s1Castaways.filter((c) => c.pageId !== 100101),
              ...extraFixtures.flatMap((f) => [...f.seasonPages, ...f.castawayPages]),
              tribecolor,
            ],
            historicalRevisions: [s1Castaways[0]!],
          });

          expect(
            Exit.isSuccess(
              yield* runWithTestClock(
                runScraperCli(["update", "1"]).pipe(Effect.provide(env.layer)),
              ),
            ),
          ).toBe(true);

          const recreatedReport = yield* fs.readFileString(env.reportPath);

          expect(recreatedReport).toContain("**Kept:** 1");
          expect(recreatedReport).toContain("castaway_page_id_changed");
          expect(recreatedReport).toContain("100101");
          expect(recreatedReport).toContain("109999");
          expect(yield* fs.readFileString(path.join(env.sourcesDir, "seasons", "1.json"))).toBe(
            s1ManifestBeforeChallenge,
          );
          expect(yield* fs.readFileString(path.join(env.sourcesDir, "shared.json"))).toBe(
            sharedBeforeChallenge,
          );
          expect(yield* fs.readFileString(path.join(env.dataDir, "seasons", "1.json"))).toBe(
            s1DataBeforeChallenge,
          );
          expect(yield* fs.readFileString(path.join(env.dataDir, "castaways.json"))).toBe(
            castawaysBeforeChallenge,
          );
        }).pipe(Effect.provide(NodeServices.layer)),
      ),
  );
});

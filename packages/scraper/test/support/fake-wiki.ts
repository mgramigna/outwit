import { NodeServices } from "@effect/platform-node";
import {
  Clock,
  ConfigProvider,
  Duration,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Option,
  Path,
  Ref,
  Schema,
} from "effect";
import { CliOutput } from "effect/cli";
import {
  Headers,
  HttpClient,
  HttpClientError,
  type HttpClientRequest,
  HttpClientResponse,
} from "effect/http";
import { TestClock, TestConsole } from "effect/testing";
import {
  CASTAWAY_INFOBOX_TEMPLATE,
  ScraperConfigLive,
  ScraperServicesLive,
  sha1Hex,
  SurvivoRClient,
  type SurvivoRSha,
  type SurvivoRTableName,
  TRIBECOLOR_TITLE,
  WIKI_POLICY,
  WikiPolicy,
  type WikiPolicyData,
} from "../../src/index.ts";

export interface RecordedRequest {
  readonly url: URL;
  readonly method: string;
  readonly userAgent: string | undefined;
  readonly accept: string | undefined;
  readonly timestampMs: number;
}

export interface FakePageSpec {
  readonly title: string;
  readonly pageId: number;
  readonly ns?: number | undefined;
  readonly revId: number;
  readonly revTimestamp: string;
  readonly wikitext: string;
  readonly parsoidHtml: string;
  readonly sha1Override?: string | undefined;
  // Portable infobox values by `data-source` key, served as an infobox ahead of `parsoidHtml`.
  readonly infobox?: Readonly<Record<string, string>> | undefined;
  readonly templates?: ReadonlyArray<string> | undefined;
}

// An invented, minimal portable infobox: one `.pi-data` item per `data-source` key.
export const renderPortableInfobox = (fields: Readonly<Record<string, string>>): string => {
  const items = Object.entries(fields).map(
    ([source, value]) =>
      `<div class="pi-item pi-data" data-source="${source}"><h3 class="pi-data-label">${source}</h3><div class="pi-data-value">${value}</div></div>`,
  );

  return `<aside class="portable-infobox">${items.join("")}</aside>`;
};

// The Parsoid HTML the fake wiki serves (and so the revision cache stores) for a page.
export const servedParsoidHtml = (page: FakePageSpec): string =>
  page.infobox === undefined
    ? page.parsoidHtml
    : `${renderPortableInfobox(page.infobox)}${page.parsoidHtml}`;

export interface FakeWikiState {
  readonly pagesByTitle: ReadonlyMap<string, FakePageSpec>;
  readonly pagesByPageId: ReadonlyMap<number, FakePageSpec>;
  readonly pagesByRevId: ReadonlyMap<number, FakePageSpec>;
  readonly redirects: ReadonlyMap<string, string>;
  readonly normalized: ReadonlyMap<string, string>;
  readonly invalidTitles: ReadonlySet<string>;
}

export type FakeHttpResponder = (
  request: HttpClientRequest.HttpClientRequest,
  url: URL,
  attemptIndex: number,
) => Effect.Effect<HttpClientResponse.HttpClientResponse, HttpClientError.HttpClientError>;

export const jsonWebResponse = (
  request: HttpClientRequest.HttpClientRequest,
  body: Schema.Json,
  init?: {
    readonly status?: number | undefined;
    readonly headers?: Readonly<Record<string, string>> | undefined;
  },
): HttpClientResponse.HttpClientResponse =>
  HttpClientResponse.fromWeb(
    request,
    new Response(JSON.stringify(body), {
      status: init?.status ?? 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        ...init?.headers,
      },
    }),
  );

export const textWebResponse = (
  request: HttpClientRequest.HttpClientRequest,
  body: string,
  init?: {
    readonly status?: number | undefined;
    readonly headers?: Readonly<Record<string, string>> | undefined;
  },
): HttpClientResponse.HttpClientResponse =>
  HttpClientResponse.fromWeb(
    request,
    new Response(body, {
      status: init?.status ?? 200,
      headers: init?.headers ?? {},
    }),
  );

// A 200 whose body stream fails partway through, as when the connection drops mid-transfer.
export const truncatedWebResponse = (
  request: HttpClientRequest.HttpClientRequest,
): HttpClientResponse.HttpClientResponse =>
  HttpClientResponse.fromWeb(
    request,
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"query":'));
          controller.error(new Error("socket closed"));
        },
      }),
      { status: 200, headers: { "content-type": "application/json; charset=utf-8" } },
    ),
  );

export const transportError = (
  request: HttpClientRequest.HttpClientRequest,
  description: string,
): HttpClientError.HttpClientError =>
  new HttpClientError.HttpClientError({
    reason: new HttpClientError.TransportError({
      request,
      description,
    }),
  });

export const makeFakeWikiState = (options: {
  readonly pages: ReadonlyArray<FakePageSpec>;
  readonly historicalRevisions?: ReadonlyArray<FakePageSpec> | undefined;
  readonly redirects?: Readonly<Record<string, string>> | undefined;
  readonly normalized?: Readonly<Record<string, string>> | undefined;
  readonly invalidTitles?: ReadonlyArray<string> | undefined;
}): FakeWikiState => {
  const pagesByRevId = new Map<number, FakePageSpec>();

  for (const rev of options.historicalRevisions ?? []) {
    pagesByRevId.set(rev.revId, rev);
  }

  for (const page of options.pages) {
    pagesByRevId.set(page.revId, page);
  }

  return {
    pagesByTitle: new Map(options.pages.map((page) => [page.title, page] as const)),
    pagesByPageId: new Map(options.pages.map((page) => [page.pageId, page] as const)),
    pagesByRevId,
    redirects: new Map(Object.entries(options.redirects ?? {})),
    normalized: new Map(Object.entries(options.normalized ?? {})),
    invalidTitles: new Set(options.invalidTitles ?? []),
  };
};

export const makeCastTableHtml = (castLinks: ReadonlyArray<string>): string => {
  const rows = castLinks
    .map((link, index) => {
      const href = `./${encodeURIComponent(link.replace(/ /g, "_"))}`;
      const isWinner = index === castLinks.length - 1;

      const finish = isWinner
        ? "Sole Survivor"
        : `${index + 1}st Voted Out<br />Day ${index * 3 + 3}`;

      return `      <tr>
        <td data-mw='{"parts":[{"template":{"target":{"wt":"tribebox2"},"params":{"1":{"wt":"kestrel"}}}}]}'>
          <span typeof="mw:File"><a href="${href}" title="${link}"><img alt="${link}" /></a></span>
        </td>
        <td>
          <b><a rel="mw:WikiLink" href="${href}" title="${link}">${link}</a></b><br />
          <small>${25 + index}, Portland, Oregon<br />Engineer</small>
        </td>
        <td data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"kestrel"},"2":{"wt":"Kestrel"}}}}]}'>Kestrel</td>
        <td data-mw='{"parts":[{"template":{"target":{"wt":"tribebox"},"params":{"1":{"wt":"vespera"},"2":{"wt":"Vespera"}}}}]}'>Vespera</td>
        <td>${finish}</td>
        <td>${isWinner ? 0 : 2}</td>
      </tr>`;
    })
    .join("\n");

  return `<section data-mw-section-id="2">
  <h2 id="Castaways">Castaways</h2>
  <table class="wikitable sortable">
    <tbody>
      <tr>
        <th colspan="2" rowspan="2">Contestant</th>
        <th colspan="2">Tribe Affiliation</th>
        <th rowspan="2">Finish</th>
        <th rowspan="2">Votes Against</th>
      </tr>
      <tr>
        <th>Original</th>
        <th>Merged</th>
      </tr>
${rows}
    </tbody>
  </table>
</section>`;
};

export const makeCastawayPage = (options: {
  readonly title: string;
  readonly pageId: number;
  readonly revId: number;
  readonly revTimestamp?: string | undefined;
  readonly birthDateHtml?: string | undefined;
  readonly ns?: number | undefined;
  readonly templates?: ReadonlyArray<string> | undefined;
  readonly infobox?: Readonly<Record<string, string>> | undefined;
}): FakePageSpec => ({
  title: options.title,
  pageId: options.pageId,
  ns: options.ns ?? 0,
  revId: options.revId,
  revTimestamp: options.revTimestamp ?? "2026-11-15T11:30:00Z",
  wikitext: `{{Contestant|name=${options.title}}}`,
  parsoidHtml: `<section><p>${options.title}</p></section>`,
  templates: options.templates ?? [CASTAWAY_INFOBOX_TEMPLATE],
  infobox:
    options.infobox ??
    (options.birthDateHtml === undefined ? {} : { birthdate: options.birthDateHtml }),
});

export const makeTribecolorPage = (options?: {
  readonly pageId?: number | undefined;
  readonly revId?: number | undefined;
  readonly revTimestamp?: string | undefined;
  readonly wikitext?: string | undefined;
}): FakePageSpec => ({
  title: TRIBECOLOR_TITLE,
  pageId: options?.pageId ?? 900,
  ns: 10,
  revId: options?.revId ?? 9000,
  revTimestamp: options?.revTimestamp ?? "2026-11-15T11:00:00Z",
  wikitext:
    options?.wikitext ??
    "{{#switch:{{{1|}}}|kestrel=background:#c04020|osprey=background:#2060a0|vespera=background:#503080}}",
  parsoidHtml: "<p>Template:Tribecolor</p>",
});

export const makeSeasonPages = (
  season: number,
  options?: {
    readonly title?: string | undefined;
    readonly pageIdBase?: number | undefined;
    readonly revIdBase?: number | undefined;
    readonly castLinks?: ReadonlyArray<string> | undefined;
  },
): ReadonlyArray<FakePageSpec> => {
  const title = options?.title ?? `Survivor ${season}`;
  const pageIdBase = options?.pageIdBase ?? season * 1000;
  const revIdBase = options?.revIdBase ?? season * 10000;
  const castLinks = options?.castLinks ?? [`Castaway ${season}A`, `Castaway ${season}B`];

  return [
    {
      title,
      pageId: pageIdBase + 1,
      ns: 0,
      revId: revIdBase + 1,
      revTimestamp: "2026-11-15T12:00:00Z",
      wikitext: `== Castaways ==\nSeason ${season} cast`,
      parsoidHtml: makeCastTableHtml(castLinks),
      infobox: { days: "26" },
    },
    {
      title: `Template:S${season}epguide`,
      pageId: pageIdBase + 2,
      ns: 10,
      revId: revIdBase + 2,
      revTimestamp: "2026-11-15T12:05:00Z",
      wikitext: `{| class="wikitable"\n|-\n! Episode ${season}\n|}`,
      parsoidHtml: `<table><tr><th>Episode ${season}</th></tr></table>`,
    },
    {
      title: `Template:S${season}votetable`,
      pageId: pageIdBase + 3,
      ns: 10,
      revId: revIdBase + 3,
      revTimestamp: "2026-11-15T12:10:00Z",
      wikitext: `{| class="wikitable"\n|-\n! Votes ${season}\n|}`,
      parsoidHtml: `<table><tr><th>Votes ${season}</th></tr></table>`,
    },
  ];
};

export interface SeasonWithSharedPages {
  readonly seasonPages: ReadonlyArray<FakePageSpec>;
  readonly castawayPages: ReadonlyArray<FakePageSpec>;
  readonly tribecolorPage: FakePageSpec;
  readonly allPages: ReadonlyArray<FakePageSpec>;
}

export const makeSeasonWithSharedPages = (
  season: number,
  options?: {
    readonly title?: string | undefined;
    readonly pageIdBase?: number | undefined;
    readonly revIdBase?: number | undefined;
    readonly castLinks?: ReadonlyArray<string> | undefined;
    readonly castaways?: ReadonlyArray<FakePageSpec> | undefined;
    readonly tribecolor?: FakePageSpec | undefined;
  },
): SeasonWithSharedPages => {
  const pageIdBase = options?.pageIdBase ?? season * 1000;
  const revIdBase = options?.revIdBase ?? season * 10000;

  const castawayPages = options?.castaways ?? [
    makeCastawayPage({
      title: `Castaway ${season}A`,
      pageId: pageIdBase + 101,
      revId: revIdBase + 101,
      birthDateHtml:
        'June 14, 1984 <span style="display:none"> (<span class="bday">1984-06-14</span>) </span><span class="noprint ForceAgeToShow"> (age 42)</span>',
    }),
    makeCastawayPage({
      title: `Castaway ${season}B`,
      pageId: pageIdBase + 102,
      revId: revIdBase + 102,
    }),
  ];

  const castLinks = options?.castLinks ?? castawayPages.map((page) => page.title);

  const seasonPages = makeSeasonPages(season, {
    title: options?.title,
    pageIdBase,
    revIdBase,
    castLinks,
  });

  const tribecolorPage = options?.tribecolor ?? makeTribecolorPage();

  return {
    seasonPages,
    castawayPages,
    tribecolorPage,
    allPages: [...seasonPages, ...castawayPages, tribecolorPage],
  };
};

const defaultNamespaceForTitle = (title: string): number => {
  if (title.startsWith("Template:")) {
    return 10;
  }

  if (title.startsWith("Category:")) {
    return 14;
  }

  if (title.startsWith("File:")) {
    return 6;
  }

  return 0;
};

const followRedirectChain = (title: string, redirects: ReadonlyMap<string, string>): string => {
  let current = title;
  const seen = new Set<string>();

  while (!seen.has(current)) {
    seen.add(current);

    const next = redirects.get(current);

    if (next === undefined) {
      return current;
    }

    current = next;
  }

  return current;
};

export const handleMediaWikiApi = (
  state: FakeWikiState,
  request: HttpClientRequest.HttpClientRequest,
  url: URL,
): HttpClientResponse.HttpClientResponse => {
  if (url.pathname !== "/api.php") {
    return textWebResponse(request, "Not found", { status: 404 });
  }

  const action = url.searchParams.get("action");

  if (action === "query") {
    const titlesParam = url.searchParams.get("titles");

    if (titlesParam !== null) {
      const requestedTitles = titlesParam.split("|");
      const normalizedEntries: Array<{ readonly from: string; readonly to: string }> = [];
      const redirectEntries: Array<{ readonly from: string; readonly to: string }> = [];
      const pagesByResolvedTitle = new Map<string, Schema.Json>();

      for (const rawTitle of requestedTitles) {
        const normalizedTitle = state.normalized.get(rawTitle);

        if (normalizedTitle !== undefined) {
          normalizedEntries.push({ from: rawTitle, to: normalizedTitle });
        }

        const afterNormalize = normalizedTitle ?? rawTitle;

        if (state.invalidTitles.has(afterNormalize)) {
          pagesByResolvedTitle.set(afterNormalize, {
            title: afterNormalize,
            invalid: true,
            invalidreason: "The requested page title contains invalid characters.",
          });

          continue;
        }

        const redirected = followRedirectChain(afterNormalize, state.redirects);

        if (redirected !== afterNormalize) {
          redirectEntries.push({ from: afterNormalize, to: redirected });
        }

        const page = state.pagesByTitle.get(redirected);

        if (page === undefined) {
          pagesByResolvedTitle.set(redirected, {
            title: redirected,
            missing: true,
          });

          continue;
        }

        const requestedProps = (url.searchParams.get("prop") ?? "").split("|");
        const includeTemplates = requestedProps.includes("templates");
        const tlTitlesParam = url.searchParams.get("tltitles");
        const tlFilter = tlTitlesParam === null ? null : new Set(tlTitlesParam.split("|"));

        const matchedTemplates = includeTemplates
          ? (page.templates ?? []).filter(
              (templateTitle) => tlFilter === null || tlFilter.has(templateTitle),
            )
          : [];

        const pageEntry =
          matchedTemplates.length > 0
            ? {
                pageid: page.pageId,
                ns: page.ns ?? defaultNamespaceForTitle(page.title),
                title: page.title,
                lastrevid: page.revId,
                revisions: [
                  {
                    revid: page.revId,
                    timestamp: page.revTimestamp,
                    sha1: page.sha1Override ?? sha1Hex(page.wikitext),
                  },
                ],
                templates: matchedTemplates.map((templateTitle) => ({
                  ns: 10,
                  title: templateTitle,
                })),
              }
            : {
                pageid: page.pageId,
                ns: page.ns ?? defaultNamespaceForTitle(page.title),
                title: page.title,
                lastrevid: page.revId,
                revisions: [
                  {
                    revid: page.revId,
                    timestamp: page.revTimestamp,
                    sha1: page.sha1Override ?? sha1Hex(page.wikitext),
                  },
                ],
              };

        pagesByResolvedTitle.set(page.title, pageEntry);
      }

      const query =
        normalizedEntries.length > 0 && redirectEntries.length > 0
          ? {
              pages: Array.from(pagesByResolvedTitle.values()),
              normalized: normalizedEntries,
              redirects: redirectEntries,
            }
          : normalizedEntries.length > 0
            ? {
                pages: Array.from(pagesByResolvedTitle.values()),
                normalized: normalizedEntries,
              }
            : redirectEntries.length > 0
              ? {
                  pages: Array.from(pagesByResolvedTitle.values()),
                  redirects: redirectEntries,
                }
              : {
                  pages: Array.from(pagesByResolvedTitle.values()),
                };

      return jsonWebResponse(request, { batchcomplete: true, query });
    }

    const pageIdsParam = url.searchParams.get("pageids");

    if (pageIdsParam !== null) {
      const requestedPageIds = pageIdsParam.split("|").map((value) => Number.parseInt(value, 10));
      const requestedProps = (url.searchParams.get("prop") ?? "").split("|");
      const includeTemplates = requestedProps.includes("templates");
      const tlTitlesParam = url.searchParams.get("tltitles");
      const tlFilter = tlTitlesParam === null ? null : new Set(tlTitlesParam.split("|"));
      const pages: Array<Schema.Json> = [];

      for (const pageId of requestedPageIds) {
        const page = state.pagesByPageId.get(pageId);

        if (page === undefined) {
          pages.push({
            pageid: pageId,
            missing: true,
          });

          continue;
        }

        const matchedTemplates = includeTemplates
          ? (page.templates ?? []).filter(
              (templateTitle) => tlFilter === null || tlFilter.has(templateTitle),
            )
          : [];

        const pageEntry =
          matchedTemplates.length > 0
            ? {
                pageid: page.pageId,
                ns: page.ns ?? defaultNamespaceForTitle(page.title),
                title: page.title,
                lastrevid: page.revId,
                revisions: [
                  {
                    revid: page.revId,
                    timestamp: page.revTimestamp,
                    sha1: page.sha1Override ?? sha1Hex(page.wikitext),
                  },
                ],
                templates: matchedTemplates.map((templateTitle) => ({
                  ns: 10,
                  title: templateTitle,
                })),
              }
            : {
                pageid: page.pageId,
                ns: page.ns ?? defaultNamespaceForTitle(page.title),
                title: page.title,
                lastrevid: page.revId,
                revisions: [
                  {
                    revid: page.revId,
                    timestamp: page.revTimestamp,
                    sha1: page.sha1Override ?? sha1Hex(page.wikitext),
                  },
                ],
              };

        pages.push(pageEntry);
      }

      return jsonWebResponse(request, { batchcomplete: true, query: { pages } });
    }

    const revIdsParam = url.searchParams.get("revids");

    if (revIdsParam !== null) {
      const requestedRevIds = revIdsParam.split("|").map((value) => Number.parseInt(value, 10));
      const pages: Array<Schema.Json> = [];
      const badrevids: Record<string, Schema.Json> = {};

      for (const revId of requestedRevIds) {
        const page = state.pagesByRevId.get(revId);

        if (page === undefined) {
          badrevids[String(revId)] = { revid: revId };

          continue;
        }

        pages.push({
          pageid: page.pageId,
          title: page.title,
          revisions: [
            {
              revid: page.revId,
              timestamp: page.revTimestamp,
              sha1: page.sha1Override ?? sha1Hex(page.wikitext),
              slots: {
                main: {
                  content: page.wikitext,
                },
              },
            },
          ],
        });
      }

      const query: Record<string, Schema.Json> = {};

      if (pages.length > 0) {
        query["pages"] = pages;
      }

      if (Object.keys(badrevids).length > 0) {
        query["badrevids"] = badrevids;
      }

      return jsonWebResponse(request, { batchcomplete: true, query });
    }
  }

  if (action === "parse") {
    const oldidParam = url.searchParams.get("oldid");
    const revId = oldidParam === null ? Number.NaN : Number.parseInt(oldidParam, 10);
    const page = state.pagesByRevId.get(revId);

    if (page === undefined) {
      return jsonWebResponse(request, {
        error: {
          code: "nosuchrevid",
          info: `There is no revision with ID ${oldidParam}.`,
        },
      });
    }

    const parsePayload = {
      title: page.title,
      pageid: page.pageId,
      revid: page.revId,
      text: servedParsoidHtml(page),
    };

    return jsonWebResponse(request, { parse: parsePayload });
  }

  return jsonWebResponse(request, {
    error: {
      code: "badvalue",
      info: `Unsupported action "${action}"`,
    },
  });
};

export interface FakeHttpHandle {
  readonly layer: Layer.Layer<HttpClient.HttpClient>;
  readonly requests: Effect.Effect<ReadonlyArray<RecordedRequest>>;
  readonly maxConcurrent: Effect.Effect<number>;
}

export const makeFakeHttpClient = Effect.fn("Test.makeFakeHttpClient")(function* (
  responder: FakeHttpResponder,
): Effect.fn.Return<FakeHttpHandle> {
  const requestsRef = yield* Ref.make<ReadonlyArray<RecordedRequest>>([]);
  const activeRef = yield* Ref.make(0);
  const maxConcurrentRef = yield* Ref.make(0);

  const client = HttpClient.make((request, url) =>
    Effect.gen(function* () {
      const active = yield* Ref.updateAndGet(activeRef, (count) => count + 1);

      yield* Ref.update(maxConcurrentRef, (max) => Math.max(max, active));

      const timestampMs = yield* Clock.currentTimeMillis;

      const attemptIndex = yield* Ref.modify(requestsRef, (recorded) => [
        recorded.length,
        [
          ...recorded,
          {
            url,
            method: request.method,
            userAgent: Option.getOrUndefined(Headers.get(request.headers, "user-agent")),
            accept: Option.getOrUndefined(Headers.get(request.headers, "accept")),
            timestampMs,
          },
        ],
      ]);

      return yield* responder(request, url, attemptIndex).pipe(
        Effect.ensuring(Ref.update(activeRef, (count) => count - 1)),
      );
    }),
  );

  return {
    layer: Layer.succeed(HttpClient.HttpClient, client),
    requests: Ref.get(requestsRef),
    maxConcurrent: Ref.get(maxConcurrentRef),
  };
});

export const FAKE_SURVIVOR_SHA: SurvivoRSha = "5a1d2c3b4e5f60718293a4b5c6d7e8f901234567";

export type FakeSurvivoRTables = Partial<Record<SurvivoRTableName, ReadonlyArray<Schema.Json>>>;

export type FakeSurvivoRCall =
  | { readonly kind: "head" }
  | { readonly kind: "table"; readonly sha: string; readonly table: SurvivoRTableName };

export interface FakeSurvivoRHandle {
  readonly layer: Layer.Layer<SurvivoRClient>;
  readonly calls: Effect.Effect<ReadonlyArray<FakeSurvivoRCall>>;
  readonly setHead: (sha: SurvivoRSha) => Effect.Effect<void>;
}

// A SurvivoRClient that serves canned tables per commit; any table it wasn't given is `[]`, so a
// Season survivoR doesn't have is checked through Episode 0.
export const makeFakeSurvivoRClient = Effect.fn("Test.makeFakeSurvivoRClient")(
  function* (options?: {
    readonly head?: SurvivoRSha | undefined;
    readonly tablesBySha?: Readonly<Record<string, FakeSurvivoRTables>> | undefined;
  }): Effect.fn.Return<FakeSurvivoRHandle> {
    const headRef = yield* Ref.make<SurvivoRSha>(options?.head ?? FAKE_SURVIVOR_SHA);
    const callsRef = yield* Ref.make<ReadonlyArray<FakeSurvivoRCall>>([]);

    const record = (call: FakeSurvivoRCall) => Ref.update(callsRef, (calls) => [...calls, call]);

    const client = SurvivoRClient.of({
      resolveHead: () => record({ kind: "head" }).pipe(Effect.andThen(Ref.get(headRef))),
      fetchTable: (sha, table) =>
        record({ kind: "table", sha, table }).pipe(
          Effect.as(JSON.stringify(options?.tablesBySha?.[sha]?.[table] ?? [])),
        ),
    });

    return {
      layer: Layer.succeed(SurvivoRClient, client),
      calls: Ref.get(callsRef),
      setHead: (sha) => Ref.set(headRef, sha),
    };
  },
);

export const makeCliTestEnv = Effect.fn("Test.makeCliTestEnv")(function* (options: {
  readonly responder: FakeHttpResponder;
  readonly policy?: WikiPolicyData | undefined;
  readonly survivor?: FakeSurvivoRHandle | undefined;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: "outwit-scraper-test-" });
  const http = yield* makeFakeHttpClient(options.responder);
  const survivor = options.survivor ?? (yield* makeFakeSurvivoRClient());

  const configProvider = ConfigProvider.fromUnknown({ OUTWIT_REPO_ROOT: tempDir });

  const scraperLayer = Layer.mergeAll(ScraperServicesLive, survivor.layer).pipe(
    Layer.provideMerge(ScraperConfigLive),
    Layer.provide(Layer.succeed(WikiPolicy, options.policy ?? WIKI_POLICY)),
    Layer.provide(http.layer),
    Layer.provide(NodeServices.layer),
    Layer.provide(ConfigProvider.layer(configProvider)),
  );

  const layer = Layer.mergeAll(
    NodeServices.layer,
    scraperLayer,
    TestConsole.layer,
    CliOutput.layer(CliOutput.defaultFormatter({ colors: false })),
  );

  return {
    tempDir,
    dataDir: path.join(tempDir, "data"),
    sourcesDir: path.join(tempDir, "data", "sources"),
    overridesDir: path.join(tempDir, "packages", "scraper", "overrides"),
    cacheDir: path.join(tempDir, "packages", "scraper", ".cache", "wiki"),
    survivorCacheDir: path.join(tempDir, "packages", "scraper", ".cache", "survivor"),
    seedSqlPath: path.join(tempDir, "packages", "api", "seed", "seed.sql"),
    reportPath: path.join(tempDir, "packages", "scraper", ".cache", "report.md"),
    http,
    survivor,
    layer,
  };
});

const yieldEventLoop = Effect.callback<void>((resume) => {
  const handle = setImmediate(() => resume(Effect.void));

  return Effect.sync(() => {
    clearImmediate(handle);
  });
});

// Drives a forked effect to completion under TestClock. Only advances virtual time when
// a fiber is actually parked in TestClock.sleep, yielding to the host event loop while
// real temp-dir NodeFileSystem I/O finishes so virtual timestamps stay exact.
export const runWithTestClock = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<Exit.Exit<A, E>, never, R> =>
  TestClock.testClockWith((testClock) =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(effect);

      while (true) {
        const polled = fiber.pollUnsafe();

        if (polled !== undefined) {
          return polled;
        }

        const state = testClock.stateUnsafe();
        const nextSleep = state.sleeps[0];

        if (nextSleep !== undefined) {
          const [wakeAt] = nextSleep;
          const delta = Math.max(0, wakeAt - state.timestamp);

          yield* testClock.adjust(Duration.millis(delta));
        } else {
          yield* yieldEventLoop;
        }
      }
    }),
  );

const FIXTURES_DIR = new URL("../fixtures", import.meta.url).pathname;

// Season 1 "Crestfall" on the fake wiki: the plain Season (see support/plain-season.ts).
export const makePlainSeasonWikiPages = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const fixture = (dir: string) =>
    fs.readFileString(path.join(FIXTURES_DIR, dir, "plain-season.html"));

  const castHtml = yield* fixture("cast");
  const epguideHtml = yield* fixture("epguide");
  const votetableHtml = yield* fixture("votetable");

  const castawayPages = [
    ["Caleb Stone", "April 12, 1983 (1983-04-12)"],
    ["Nadia Reid", undefined],
    ["Owen Brooks", "July 19, 1990 (1990-07-19)"],
    ["Tessa Cole", "January 25, 1998 (1998-01-25)"],
    ["Devon Park", "November 3, 1994 (1994-11-03)"],
    ["Maya Lin", "August 30, 1992 (1992-08-30)"],
  ].map(([title, birthDateHtml], index) =>
    makeCastawayPage({
      title: title!,
      pageId: 10101 + index,
      revId: 101001 + index,
      birthDateHtml,
    }),
  );

  const seasonPages: ReadonlyArray<FakePageSpec> = [
    {
      title: "Survivor: Crestfall",
      pageId: 10001,
      ns: 0,
      revId: 100001,
      revTimestamp: "2026-11-15T12:00:00Z",
      wikitext: "== Castaways ==\nCrestfall cast",
      parsoidHtml: castHtml,
      infobox: {
        location: "Coral Atoll, Veridia",
        filmingdates: "March 1 – March 16, 2025",
        seasonrun: "May 1 – May 22, 2025",
        days: "16",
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

  return [...seasonPages, ...castawayPages, makeTribecolorPage()];
});

export const ID = {
  caleb: "US0101",
  nadia: "US0102",
  owen: "US0103",
  tessa: "US0104",
  devon: "US0105",
  maya: "US0106",
} as const;

// survivoR's raw tables for Season 1, as its JSON export has them, agreeing with the wiki. Rows
// from other versions (and an Australian namesake) must be filtered out before the check.
export const makeSurvivoRTables = (options?: {
  readonly winnerId?: string | undefined;
  readonly throughEpisode?: number | undefined;
  readonly summaryEnded?: string | undefined;
}): FakeSurvivoRTables => {
  const through = options?.throughEpisode ?? 4;
  const us = { version: "US", season: 1 };

  const cast: ReadonlyArray<readonly [string, string, string, string | null]> = [
    [ID.caleb, "Caleb Stone", "Caleb", "1983-04-12"],
    [ID.nadia, "Nadia Reid", "Nadia", null],
    [ID.owen, "Owen Brooks", "Owen", "1990-07-19"],
    [ID.tessa, "Tessa Cole", "Tessa", "1998-01-25"],
    [ID.devon, "Devon Park", "Devon", "1994-11-03"],
    [ID.maya, "Maya Lin", "Maya", "1992-08-30"],
  ];

  const ballot = (voter: string, target: string, order: number, episode: number) => ({
    ...us,
    episode,
    castaway_id: voter,
    vote_id: target,
    vote_order: 1,
    nullified: false,
    order,
  });

  const tribe = (castawayId: string, episode: number, name: string, status: string) => ({
    ...us,
    episode,
    castaway_id: castawayId,
    tribe: name,
    tribe_status: status,
  });

  const boots = [
    { ...us, castaway_id: ID.caleb, order: 1, episode: 1, day: 3, result: "1st voted out" },
    { ...us, castaway_id: ID.nadia, order: 2, episode: 2, day: 6, result: "Medically evacuated" },
    { ...us, castaway_id: ID.owen, order: 3, episode: 3, day: 12, result: "2nd voted out" },
    { ...us, castaway_id: ID.tessa, order: 4, episode: 4, day: 15, result: "3rd voted out" },
    { ...us, castaway_id: ID.devon, order: 5, episode: 4, day: 16, result: "Runner-up" },
    { ...us, castaway_id: ID.maya, order: 6, episode: 4, day: 16, result: "Sole Survivor" },
  ];

  const ballots = [
    ballot(ID.maya, ID.caleb, 1, 1),
    ballot(ID.owen, ID.caleb, 1, 1),
    ballot(ID.caleb, ID.owen, 1, 1),
    ballot(ID.maya, ID.owen, 3, 3),
    ballot(ID.devon, ID.owen, 3, 3),
    ballot(ID.tessa, ID.owen, 3, 3),
    { ...ballot(ID.owen, ID.maya, 3, 3), nullified: true },
    ballot(ID.maya, ID.tessa, 4, 4),
    ballot(ID.devon, ID.tessa, 4, 4),
  ];

  const tribes = [
    ...[1, 2].flatMap((episode) => [
      tribe(ID.caleb, episode, "Kestrel", "Original"),
      tribe(ID.owen, episode, "Kestrel", "Original"),
      tribe(ID.maya, episode, "Kestrel", "Original"),
      tribe(ID.nadia, episode, "Osprey", "Original"),
      tribe(ID.tessa, episode, "Osprey", "Original"),
      tribe(ID.devon, episode, "Osprey", "Original"),
    ]),
    ...[ID.owen, ID.tessa, ID.devon, ID.maya].map((id) => tribe(id, 3, "Vespera", "Merged")),
    ...[ID.tessa, ID.devon, ID.maya].map((id) => tribe(id, 4, "Vespera", "Merged")),
  ];

  const episodes = [
    ["First Tide", "2025-05-01"],
    ["Broken Compass", "2025-05-08"],
    ["High Water", "2025-05-15"],
    ["Crestfall", "2025-05-22"],
  ] as const;

  // Until the finale airs, survivoR has no Winner or end date (R's NA: the keys are omitted).
  const summary =
    through >= 4
      ? {
          ...us,
          n_cast: 6,
          winner_id: options?.winnerId ?? ID.maya,
          premiered: "2025-05-01",
          ended: options?.summaryEnded ?? "2025-05-22",
        }
      : { ...us, n_cast: 6, premiered: "2025-05-01" };

  return {
    season_summary: [
      { version: "AU", season: 1, n_cast: 24, winner_id: "AU0001", premiered: "2016-08-21" },
      summary,
    ],
    episodes: [
      ...episodes.slice(0, through).map(([title, airDate], index) => ({
        ...us,
        episode: index + 1,
        episode_title: title,
        episode_date: airDate,
        episode_label: index === 3 ? "Finale" : `Ep ${index + 1}`,
      })),
      ...(through >= 4
        ? [{ ...us, episode: 5, episode_title: "Reunion", episode_label: "Reunion" }]
        : []),
    ],
    castaways: [
      {
        version: "AU",
        season: 1,
        castaway_id: "AU0101",
        full_name: "Caleb Stone",
        castaway: "Caleb",
      },
      ...cast.map(([castaway_id, full_name, castaway]) => ({
        ...us,
        castaway_id,
        full_name,
        castaway,
      })),
    ],
    castaway_details: [
      { castaway_id: "AU0101", date_of_birth: "1970-01-01" },
      ...cast.map(([castaway_id, , , date_of_birth]) =>
        date_of_birth === null ? { castaway_id } : { castaway_id, date_of_birth },
      ),
    ],
    boot_order: boots.filter((row) => row.episode <= through),
    vote_history: ballots.filter((row) => row.episode <= through),
    jury_votes:
      through >= 4
        ? [ID.owen, ID.tessa].flatMap((juror) =>
            [ID.devon, ID.maya].map((finalist) => ({
              ...us,
              castaway_id: juror,
              finalist_id: finalist,
              vote: finalist === ID.maya ? 1 : 0,
            })),
          )
        : [],
    tribe_mapping: tribes.filter((row) => row.episode <= through),
  };
};

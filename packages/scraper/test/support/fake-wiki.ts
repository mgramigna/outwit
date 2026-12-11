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
  readonly properties?: Readonly<Record<string, Schema.Json>> | undefined;
  readonly templates?: ReadonlyArray<string> | undefined;
}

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
  readonly properties?: Readonly<Record<string, Schema.Json>> | undefined;
}): FakePageSpec => {
  const infoboxData =
    options.birthDateHtml === undefined
      ? []
      : [
          {
            type: "group",
            data: {
              value: [
                {
                  type: "data",
                  data: {
                    label: "Born",
                    source: "birthdate",
                    value: options.birthDateHtml,
                  },
                },
              ],
            },
          },
        ];

  return {
    title: options.title,
    pageId: options.pageId,
    ns: options.ns ?? 0,
    revId: options.revId,
    revTimestamp: options.revTimestamp ?? "2026-11-15T11:30:00Z",
    wikitext: `{{Contestant|name=${options.title}}}`,
    parsoidHtml: `<section><p>${options.title}</p></section>`,
    templates: options.templates ?? [CASTAWAY_INFOBOX_TEMPLATE],
    properties: options.properties ?? {
      infoboxes: JSON.stringify([
        {
          type: "infobox",
          data: infoboxData,
        },
      ]),
    },
  };
};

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
      properties: {
        infoboxes: JSON.stringify([
          {
            type: "infobox",
            data: [{ type: "data", data: { source: "days", value: "26" } }],
          },
        ]),
      },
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

    const prop = url.searchParams.get("prop") ?? "";
    const props = prop.split("|");

    const parsePayload = props.includes("properties")
      ? {
          title: page.title,
          pageid: page.pageId,
          revid: page.revId,
          text: page.parsoidHtml,
          properties: page.properties ?? {},
        }
      : {
          title: page.title,
          pageid: page.pageId,
          revid: page.revId,
          text: page.parsoidHtml,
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

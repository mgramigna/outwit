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
  ScraperConfigLive,
  ScraperServicesLive,
  sha1Hex,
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
  readonly revId: number;
  readonly revTimestamp: string;
  readonly wikitext: string;
  readonly parsoidHtml: string;
  readonly sha1Override?: string | undefined;
  readonly properties?: Readonly<Record<string, Schema.Json>> | undefined;
}

export interface FakeWikiState {
  readonly pagesByTitle: ReadonlyMap<string, FakePageSpec>;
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
  readonly redirects?: Readonly<Record<string, string>> | undefined;
  readonly normalized?: Readonly<Record<string, string>> | undefined;
  readonly invalidTitles?: ReadonlyArray<string> | undefined;
}): FakeWikiState => ({
  pagesByTitle: new Map(options.pages.map((page) => [page.title, page] as const)),
  pagesByRevId: new Map(options.pages.map((page) => [page.revId, page] as const)),
  redirects: new Map(Object.entries(options.redirects ?? {})),
  normalized: new Map(Object.entries(options.normalized ?? {})),
  invalidTitles: new Set(options.invalidTitles ?? []),
});

export const makeSeasonPages = (
  season: number,
  options?: {
    readonly title?: string | undefined;
    readonly pageIdBase?: number | undefined;
    readonly revIdBase?: number | undefined;
  },
): ReadonlyArray<FakePageSpec> => {
  const title = options?.title ?? `Survivor ${season}`;
  const pageIdBase = options?.pageIdBase ?? season * 1000;
  const revIdBase = options?.revIdBase ?? season * 10000;

  return [
    {
      title,
      pageId: pageIdBase + 1,
      revId: revIdBase + 1,
      revTimestamp: "2026-11-15T12:00:00Z",
      wikitext: `== Castaways ==\nSeason ${season} cast`,
      parsoidHtml: `<section><h2>Castaways</h2><p>Season ${season}</p></section>`,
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
      revId: revIdBase + 2,
      revTimestamp: "2026-11-15T12:05:00Z",
      wikitext: `{| class="wikitable"\n|-\n! Episode ${season}\n|}`,
      parsoidHtml: `<table><tr><th>Episode ${season}</th></tr></table>`,
    },
    {
      title: `Template:S${season}votetable`,
      pageId: pageIdBase + 3,
      revId: revIdBase + 3,
      revTimestamp: "2026-11-15T12:10:00Z",
      wikitext: `{| class="wikitable"\n|-\n! Votes ${season}\n|}`,
      parsoidHtml: `<table><tr><th>Votes ${season}</th></tr></table>`,
    },
  ];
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

        pagesByResolvedTitle.set(page.title, {
          pageid: page.pageId,
          title: page.title,
          lastrevid: page.revId,
          revisions: [
            {
              revid: page.revId,
              timestamp: page.revTimestamp,
              sha1: page.sha1Override ?? sha1Hex(page.wikitext),
            },
          ],
        });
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

export const makeCliTestEnv = Effect.fn("Test.makeCliTestEnv")(function* (options: {
  readonly responder: FakeHttpResponder;
  readonly policy?: WikiPolicyData | undefined;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: "outwit-scraper-test-" });
  const http = yield* makeFakeHttpClient(options.responder);

  const configProvider = ConfigProvider.fromUnknown({ OUTWIT_REPO_ROOT: tempDir });

  const scraperLayer = ScraperServicesLive.pipe(
    Layer.provide(ScraperConfigLive),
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
    sourcesDir: path.join(tempDir, "data", "sources"),
    cacheDir: path.join(tempDir, "packages", "scraper", ".cache", "wiki"),
    http,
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

import {
  Clock,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Predicate,
  Ref,
  Result,
  Schedule,
  Schema,
  Semaphore,
} from "effect";
import {
  Headers,
  HttpClient,
  HttpClientError,
  HttpClientRequest,
  type HttpClientResponse,
} from "effect/http";
import { ScraperConfig, WikiPolicy } from "../config.ts";
import {
  WikiApiError,
  WikiChallengeError,
  type WikiClientError,
  WikiDecodeError,
  WikiHttpError,
  WikiPageNotFoundError,
  WikiRevisionNotFoundError,
  WikiTransientError,
} from "../errors.ts";
import { Sha1Hex } from "../schema.ts";
import {
  FoundPageLatestRevision,
  MissingPageLatestRevision,
  type PageLatestRevision,
  ParsedRevision,
  ResolvedPageRevision,
  RevisionWikitext,
  WikiApiErrorEnvelope,
  WikiParseResponse,
  WikiQueryMetadataResponse,
  WikiQueryWikitextResponse,
} from "./schema.ts";

// MediaWiki caps anonymous clients at 50 titles / pageids / revids per query (ADR 0005 / #37).
export const WIKI_BATCH_LIMIT = 50;

export interface FetchParsoidHtmlOptions {
  readonly includeProperties?: boolean | undefined;
}

export interface ResolvePagesOptions {
  readonly checkTemplates?: ReadonlyArray<string> | undefined;
}

export interface WikiClientInterface {
  readonly resolvePages: (
    titles: ReadonlyArray<string>,
    options?: ResolvePagesOptions,
  ) => Effect.Effect<ReadonlyArray<ResolvedPageRevision>, WikiClientError>;
  readonly fetchLatestRevisionsByPageId: (
    pageIds: ReadonlyArray<number>,
    options?: ResolvePagesOptions,
  ) => Effect.Effect<ReadonlyMap<number, PageLatestRevision>, WikiClientError>;
  readonly fetchWikitexts: (
    revIds: ReadonlyArray<number>,
  ) => Effect.Effect<ReadonlyMap<number, RevisionWikitext>, WikiClientError>;
  readonly fetchParsoidHtml: (
    revId: number,
    options?: FetchParsoidHtmlOptions,
  ) => Effect.Effect<ParsedRevision, WikiClientError>;
}

export class WikiClient extends Context.Service<WikiClient, WikiClientInterface>()(
  "@outwit/scraper/WikiClient",
) {}

type WikiEndpoint = "api.php" | "rest.php";

const JsonFromString = Schema.fromJsonString(Schema.Json);

const chunkArray = <A>(items: ReadonlyArray<A>, size: number): ReadonlyArray<ReadonlyArray<A>> => {
  const chunks: Array<ReadonlyArray<A>> = [];

  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }

  return chunks;
};

const followRedirects = (title: string, redirects: ReadonlyMap<string, string>): string => {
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

const extractRetryAfterMs = (headers: Headers.Headers, nowMs: number): number | undefined => {
  const header = Headers.get(headers, "retry-after");

  if (Option.isNone(header)) {
    return undefined;
  }

  const parsed = Headers.parseRetryAfter(header.value);

  if (Result.isFailure(parsed)) {
    return undefined;
  }

  const delay = Headers.retryAfterDelay(parsed.success, nowMs);

  return Math.max(0, Math.ceil(Duration.toMillis(delay)));
};

export const WikiClientLive = Layer.effect(
  WikiClient,
  Effect.gen(function* () {
    const config = yield* ScraperConfig;
    const policy = yield* WikiPolicy;
    const httpClient = yield* HttpClient.HttpClient;

    // A single semaphore serialises every outgoing request and prevents other calls from
    // interleaving while one request is waiting on a Retry-After or backoff window.
    const serialSemaphore = yield* Semaphore.make(1);

    // Spacing runs from when the previous request actually started, not from when it was scheduled,
    // so a late wake (a suspended process, a slow event loop) can't let two requests through together.
    const lastRequestStartedAt = yield* Ref.make<number | undefined>(undefined);
    const intervalMs = Duration.toMillis(policy.requestInterval);

    const paceRequest = Effect.gen(function* () {
      const last = yield* Ref.get(lastRequestStartedAt);

      if (last !== undefined) {
        const waitMs = last + intervalMs - (yield* Clock.currentTimeMillis);

        if (waitMs > 0) {
          yield* Effect.sleep(Duration.millis(waitMs));
        }
      }

      yield* Ref.set(lastRequestStartedAt, yield* Clock.currentTimeMillis);
    });

    const retrySchedule = Schedule.exponential(policy.retryBaseDelay, 2).pipe(
      Schedule.setInputType<WikiClientError>(),
      Schedule.while(
        ({ attempt, input }) => input instanceof WikiTransientError && attempt < policy.maxAttempts,
      ),
      Schedule.modifyDelay(({ duration, input }) => {
        const capped = Duration.min(duration, policy.retryMaxDelay);

        if (input instanceof WikiTransientError && input.retryAfterMs !== undefined) {
          return Effect.succeed(Duration.max(capped, Duration.millis(input.retryAfterMs)));
        }

        return Effect.succeed(capped);
      }),
    );

    const buildRequest = (endpoint: WikiEndpoint, params: Readonly<Record<string, string>>) => {
      const searchParams = new URLSearchParams({
        ...params,
        format: "json",
        formatversion: "2",
        maxlag: String(policy.maxlag),
      });

      const url = `${config.wikiBaseUrl}/${endpoint}?${searchParams.toString()}`;

      const request = HttpClientRequest.get(url).pipe(
        HttpClientRequest.setHeader("user-agent", policy.userAgent),
        HttpClientRequest.acceptJson,
      );

      return { request, url };
    };

    const mapHttpClientError = (
      url: string,
      error: HttpClientError.HttpClientError,
    ): WikiTransientError | WikiHttpError => {
      if (error.reason instanceof HttpClientError.TransportError) {
        return new WikiTransientError({
          kind: "network",
          url,
          detail: error.message,
        });
      }

      return new WikiHttpError({
        status: error.response?.status ?? 0,
        url,
        detail: error.message,
      });
    };

    const readJsonResponse = Effect.fn("WikiClient.readJsonResponse")(function* (
      url: string,
      response: HttpClientResponse.HttpClientResponse,
    ): Effect.fn.Return<Schema.Json, WikiClientError> {
      const cfMitigated = Headers.get(response.headers, "cf-mitigated");

      if (Option.isSome(cfMitigated)) {
        return yield* new WikiChallengeError({
          kind: "cf_mitigated",
          status: response.status,
          url,
          detail: `cf-mitigated: ${cfMitigated.value}`,
        });
      }

      if (response.status === 403) {
        return yield* new WikiChallengeError({
          kind: "status_403",
          status: 403,
          url,
          detail: "HTTP 403 Forbidden",
        });
      }

      if (response.status === 429) {
        return yield* new WikiChallengeError({
          kind: "status_429",
          status: 429,
          url,
          detail: "HTTP 429 Too Many Requests",
        });
      }

      // A 5xx is still classified by its body first: an HTML or other non-JSON error page counts as a
      // challenge and aborts, and only a JSON 5xx is retried.
      if ((response.status < 200 || response.status >= 300) && response.status < 500) {
        return yield* new WikiHttpError({
          status: response.status,
          url,
          detail: `HTTP ${response.status}`,
        });
      }

      // A connection lost while reading the body is a network failure, so it is retried.
      const bodyText = yield* response.text.pipe(
        Effect.mapError(
          (error) => new WikiTransientError({ kind: "network", url, detail: error.message }),
        ),
      );

      const parsedJson = yield* Schema.decodeEffect(JsonFromString)(bodyText).pipe(
        Effect.mapError(
          () =>
            new WikiChallengeError({
              kind: "non_json",
              status: response.status,
              url,
              detail: "Expected JSON body from MediaWiki API",
            }),
        ),
      );

      if (response.status >= 500 && response.status <= 599) {
        const nowMs = yield* Clock.currentTimeMillis;
        const retryAfterMs = extractRetryAfterMs(response.headers, nowMs);

        return yield* retryAfterMs === undefined
          ? new WikiTransientError({
              kind: "http_5xx",
              url,
              status: response.status,
              detail: `HTTP ${response.status}`,
            })
          : new WikiTransientError({
              kind: "http_5xx",
              url,
              status: response.status,
              retryAfterMs,
              detail: `HTTP ${response.status}`,
            });
      }

      const apiError = Schema.decodeUnknownOption(WikiApiErrorEnvelope)(parsedJson);

      if (Option.isSome(apiError)) {
        if (apiError.value.error.code === "maxlag") {
          const nowMs = yield* Clock.currentTimeMillis;
          const retryAfterMs = extractRetryAfterMs(response.headers, nowMs);

          return yield* retryAfterMs === undefined
            ? new WikiTransientError({
                kind: "maxlag",
                url,
                status: response.status,
                detail: apiError.value.error.info,
              })
            : new WikiTransientError({
                kind: "maxlag",
                url,
                status: response.status,
                retryAfterMs,
                detail: apiError.value.error.info,
              });
        }

        return yield* new WikiApiError({
          code: apiError.value.error.code,
          info: apiError.value.error.info,
          url,
        });
      }

      return parsedJson;
    });

    const requestJson = <A, I, RE>(
      endpoint: WikiEndpoint,
      params: Readonly<Record<string, string>>,
      schema: Schema.Codec<A, I, never, RE>,
    ): Effect.Effect<A, WikiClientError> => {
      const { request, url } = buildRequest(endpoint, params);

      const attempt = Effect.gen(function* () {
        yield* paceRequest;

        const response = yield* httpClient
          .execute(request)
          .pipe(Effect.mapError((error) => mapHttpClientError(url, error)));

        const json = yield* readJsonResponse(url, response);

        return yield* Schema.decodeUnknownEffect(schema)(json).pipe(
          Effect.mapError(
            (cause) =>
              new WikiDecodeError({
                url,
                detail: cause.message,
                cause,
              }),
          ),
        );
      });

      return serialSemaphore.withPermits(1)(attempt.pipe(Effect.retry(retrySchedule)));
    };

    const decodeSha1 = Effect.fn("WikiClient.decodeSha1")(function* (
      url: string,
      rawSha1: string,
    ): Effect.fn.Return<Sha1Hex, WikiDecodeError> {
      return yield* Schema.decodeEffect(Sha1Hex)(rawSha1.toLowerCase()).pipe(
        Effect.mapError(
          (cause) =>
            new WikiDecodeError({
              url,
              detail: `Invalid SHA-1 digest "${rawSha1}"`,
              cause,
            }),
        ),
      );
    });

    const resolvePages = Effect.fn("WikiClient.resolvePages")(function* (
      titles: ReadonlyArray<string>,
      options?: ResolvePagesOptions,
    ): Effect.fn.Return<ReadonlyArray<ResolvedPageRevision>, WikiClientError> {
      if (titles.length === 0) {
        return [];
      }

      const checkTemplates = options?.checkTemplates ?? [];
      const uniqueTitles = Array.from(new Set(titles));
      const resolvedByRequested = new Map<string, ResolvedPageRevision>();

      for (const batch of chunkArray(uniqueTitles, WIKI_BATCH_LIMIT)) {
        const params =
          checkTemplates.length > 0
            ? {
                action: "query",
                titles: batch.join("|"),
                redirects: "1",
                prop: "info|revisions|templates",
                rvprop: "ids|timestamp|sha1",
                tltitles: checkTemplates.join("|"),
                tllimit: "max",
              }
            : {
                action: "query",
                titles: batch.join("|"),
                redirects: "1",
                prop: "info|revisions",
                rvprop: "ids|timestamp|sha1",
              };

        const response = yield* requestJson("api.php", params, WikiQueryMetadataResponse);

        const templatesByTitle = new Map<string, Set<string>>();

        const recordPageTemplates = (
          pages: ReadonlyArray<{
            readonly title?: string | undefined;
            readonly templates?: ReadonlyArray<{ readonly title: string }> | undefined;
          }>,
        ): void => {
          for (const page of pages) {
            if (page.title === undefined) {
              continue;
            }

            let set = templatesByTitle.get(page.title);

            if (set === undefined) {
              set = new Set<string>();
              templatesByTitle.set(page.title, set);
            }

            for (const entry of page.templates ?? []) {
              set.add(entry.title);
            }
          }
        };

        if (checkTemplates.length > 0) {
          recordPageTemplates(response.query.pages);

          // Follow MediaWiki `tlcontinue` pagination when templates span responses; ignore
          // non-template continuations (such as `rvcontinue` on multi-revision pages).
          const seenTlContinue = new Set<string>();
          let currentContinue = response.continue;

          while (
            currentContinue !== undefined &&
            Predicate.isString(currentContinue["tlcontinue"])
          ) {
            const tlcontinue = currentContinue["tlcontinue"];

            if (seenTlContinue.has(tlcontinue)) {
              return yield* new WikiDecodeError({
                url: `${config.wikiBaseUrl}/api.php`,
                detail: `MediaWiki repeated tlcontinue token "${tlcontinue}" for batch (${checkTemplates.join(", ")})`,
              });
            }

            seenTlContinue.add(tlcontinue);

            const continueToken = Predicate.isString(currentContinue["continue"])
              ? currentContinue["continue"]
              : "||";

            const nextResponse = yield* requestJson(
              "api.php",
              {
                action: "query",
                titles: batch.join("|"),
                redirects: "1",
                prop: "templates",
                tltitles: checkTemplates.join("|"),
                tllimit: "max",
                tlcontinue,
                continue: continueToken,
              },
              WikiQueryMetadataResponse,
            );

            recordPageTemplates(nextResponse.query.pages);
            currentContinue = nextResponse.continue;
          }
        }

        const normalized = new Map<string, string>();

        for (const entry of response.query.normalized ?? []) {
          normalized.set(entry.from, entry.to);
        }

        const redirects = new Map<string, string>();

        for (const entry of response.query.redirects ?? []) {
          redirects.set(entry.from, entry.to);
        }

        const pagesByTitle = new Map(
          response.query.pages
            .filter((page) => page.title !== undefined)
            .map((page) => [page.title!, page] as const),
        );

        for (const requestedTitle of batch) {
          const normalizedTitle = normalized.get(requestedTitle) ?? requestedTitle;
          const resolvedTitle = followRedirects(normalizedTitle, redirects);
          const page = pagesByTitle.get(resolvedTitle);

          if (page === undefined) {
            return yield* new WikiPageNotFoundError({
              requestedTitle,
              resolvedTitle,
              reason: "Page was not returned by MediaWiki",
            });
          }

          if (page.invalid === true) {
            return yield* new WikiPageNotFoundError({
              requestedTitle,
              resolvedTitle,
              reason: page.invalidreason ?? "Invalid page title",
            });
          }

          if (page.missing === true) {
            return yield* new WikiPageNotFoundError({
              requestedTitle,
              resolvedTitle,
              reason: "Page does not exist",
            });
          }

          const revision = page.revisions?.[0];

          const pageTitle = page.title;

          if (pageTitle === undefined || page.pageid === undefined || revision === undefined) {
            return yield* new WikiPageNotFoundError({
              requestedTitle,
              resolvedTitle,
              reason: "Page has no revisions",
            });
          }

          const sha1 = yield* decodeSha1(`${config.wikiBaseUrl}/api.php`, revision.sha1);

          const matchedTemplates =
            checkTemplates.length > 0
              ? Array.from(templatesByTitle.get(pageTitle) ?? [])
              : undefined;

          const resolvedPage =
            page.ns !== undefined && matchedTemplates !== undefined
              ? ResolvedPageRevision.make({
                  requestedTitle,
                  title: pageTitle,
                  pageId: page.pageid,
                  ns: page.ns,
                  revId: revision.revid,
                  sha1,
                  revTimestamp: revision.timestamp,
                  templates: matchedTemplates,
                })
              : page.ns !== undefined
                ? ResolvedPageRevision.make({
                    requestedTitle,
                    title: pageTitle,
                    pageId: page.pageid,
                    ns: page.ns,
                    revId: revision.revid,
                    sha1,
                    revTimestamp: revision.timestamp,
                  })
                : matchedTemplates !== undefined
                  ? ResolvedPageRevision.make({
                      requestedTitle,
                      title: pageTitle,
                      pageId: page.pageid,
                      revId: revision.revid,
                      sha1,
                      revTimestamp: revision.timestamp,
                      templates: matchedTemplates,
                    })
                  : ResolvedPageRevision.make({
                      requestedTitle,
                      title: pageTitle,
                      pageId: page.pageid,
                      revId: revision.revid,
                      sha1,
                      revTimestamp: revision.timestamp,
                    });

          resolvedByRequested.set(requestedTitle, resolvedPage);
        }
      }

      const ordered: Array<ResolvedPageRevision> = [];

      for (const title of titles) {
        const resolved = resolvedByRequested.get(title);

        if (resolved === undefined) {
          return yield* new WikiPageNotFoundError({
            requestedTitle: title,
            resolvedTitle: title,
            reason: "Page was not resolved",
          });
        }

        ordered.push(resolved);
      }

      return ordered;
    });

    const fetchLatestRevisionsByPageId = Effect.fn("WikiClient.fetchLatestRevisionsByPageId")(
      function* (
        pageIds: ReadonlyArray<number>,
        options?: ResolvePagesOptions,
      ): Effect.fn.Return<ReadonlyMap<number, PageLatestRevision>, WikiClientError> {
        const results = new Map<number, PageLatestRevision>();

        if (pageIds.length === 0) {
          return results;
        }

        const checkTemplates = options?.checkTemplates ?? [];
        const uniquePageIds = Array.from(new Set(pageIds));

        for (const batch of chunkArray(uniquePageIds, WIKI_BATCH_LIMIT)) {
          const pageIdsParam = batch.join("|");

          const params =
            checkTemplates.length > 0
              ? {
                  action: "query",
                  pageids: pageIdsParam,
                  prop: "info|revisions|templates",
                  rvprop: "ids|timestamp|sha1",
                  tltitles: checkTemplates.join("|"),
                  tllimit: "max",
                }
              : {
                  action: "query",
                  pageids: pageIdsParam,
                  prop: "info|revisions",
                  rvprop: "ids|timestamp|sha1",
                };

          const response = yield* requestJson("api.php", params, WikiQueryMetadataResponse);
          const templatesByPageId = new Map<number, Set<string>>();

          const recordPageTemplates = (
            pages: ReadonlyArray<{
              readonly pageid?: number | undefined;
              readonly templates?: ReadonlyArray<{ readonly title: string }> | undefined;
            }>,
          ): void => {
            for (const page of pages) {
              if (page.pageid === undefined) {
                continue;
              }

              let set = templatesByPageId.get(page.pageid);

              if (set === undefined) {
                set = new Set<string>();
                templatesByPageId.set(page.pageid, set);
              }

              for (const entry of page.templates ?? []) {
                set.add(entry.title);
              }
            }
          };

          if (checkTemplates.length > 0) {
            recordPageTemplates(response.query.pages);

            const seenTlContinue = new Set<string>();
            let currentContinue = response.continue;

            while (
              currentContinue !== undefined &&
              Predicate.isString(currentContinue["tlcontinue"])
            ) {
              const tlcontinue = currentContinue["tlcontinue"];

              if (seenTlContinue.has(tlcontinue)) {
                return yield* new WikiDecodeError({
                  url: `${config.wikiBaseUrl}/api.php`,
                  detail: `MediaWiki repeated tlcontinue token "${tlcontinue}" for pageids batch (${checkTemplates.join(", ")})`,
                });
              }

              seenTlContinue.add(tlcontinue);

              const continueToken = Predicate.isString(currentContinue["continue"])
                ? currentContinue["continue"]
                : "||";

              const nextResponse = yield* requestJson(
                "api.php",
                {
                  action: "query",
                  pageids: pageIdsParam,
                  prop: "templates",
                  tltitles: checkTemplates.join("|"),
                  tllimit: "max",
                  tlcontinue,
                  continue: continueToken,
                },
                WikiQueryMetadataResponse,
              );

              recordPageTemplates(nextResponse.query.pages);
              currentContinue = nextResponse.continue;
            }
          }

          const pagesByPageId = new Map(
            response.query.pages
              .filter((page) => page.pageid !== undefined)
              .map((page) => [page.pageid!, page] as const),
          );

          for (const pageId of batch) {
            const page = pagesByPageId.get(pageId);

            if (page === undefined) {
              results.set(
                pageId,
                MissingPageLatestRevision.make({
                  pageId,
                  reason: "Page was not returned by MediaWiki",
                }),
              );

              continue;
            }

            if (page.invalid === true) {
              results.set(
                pageId,
                MissingPageLatestRevision.make({
                  pageId,
                  reason: page.invalidreason ?? "Invalid page ID",
                }),
              );

              continue;
            }

            if (page.missing === true) {
              results.set(
                pageId,
                MissingPageLatestRevision.make({
                  pageId,
                  reason: "Page does not exist",
                }),
              );

              continue;
            }

            const revision = page.revisions?.[0];

            if (page.title === undefined || page.title.length === 0 || revision === undefined) {
              results.set(
                pageId,
                MissingPageLatestRevision.make({
                  pageId,
                  reason: "Page has no revisions",
                }),
              );

              continue;
            }

            const sha1 = yield* decodeSha1(`${config.wikiBaseUrl}/api.php`, revision.sha1);
            const lastRevId = page.lastrevid ?? revision.revid;

            const matchedTemplates =
              checkTemplates.length > 0
                ? Array.from(templatesByPageId.get(pageId) ?? [])
                : undefined;

            const found =
              page.ns !== undefined && matchedTemplates !== undefined
                ? FoundPageLatestRevision.make({
                    pageId,
                    title: page.title,
                    ns: page.ns,
                    lastRevId,
                    revId: revision.revid,
                    sha1,
                    revTimestamp: revision.timestamp,
                    templates: matchedTemplates,
                  })
                : page.ns !== undefined
                  ? FoundPageLatestRevision.make({
                      pageId,
                      title: page.title,
                      ns: page.ns,
                      lastRevId,
                      revId: revision.revid,
                      sha1,
                      revTimestamp: revision.timestamp,
                    })
                  : matchedTemplates !== undefined
                    ? FoundPageLatestRevision.make({
                        pageId,
                        title: page.title,
                        lastRevId,
                        revId: revision.revid,
                        sha1,
                        revTimestamp: revision.timestamp,
                        templates: matchedTemplates,
                      })
                    : FoundPageLatestRevision.make({
                        pageId,
                        title: page.title,
                        lastRevId,
                        revId: revision.revid,
                        sha1,
                        revTimestamp: revision.timestamp,
                      });

            results.set(pageId, found);
          }
        }

        return results;
      },
    );

    const fetchWikitexts = Effect.fn("WikiClient.fetchWikitexts")(function* (
      revIds: ReadonlyArray<number>,
    ): Effect.fn.Return<ReadonlyMap<number, RevisionWikitext>, WikiClientError> {
      const results = new Map<number, RevisionWikitext>();

      if (revIds.length === 0) {
        return results;
      }

      const uniqueRevIds = Array.from(new Set(revIds));

      for (const batch of chunkArray(uniqueRevIds, WIKI_BATCH_LIMIT)) {
        const response = yield* requestJson(
          "api.php",
          {
            action: "query",
            revids: batch.join("|"),
            prop: "revisions",
            rvprop: "ids|timestamp|sha1|content",
            rvslots: "main",
          },
          WikiQueryWikitextResponse,
        );

        for (const page of response.query.pages ?? []) {
          for (const revision of page.revisions) {
            const content = revision.slots.main.content;

            if (content === undefined) {
              return yield* new WikiRevisionNotFoundError({
                revId: revision.revid,
                detail:
                  revision.slots.main.texthidden === true
                    ? "Revision text is hidden"
                    : "Revision main slot content is missing",
              });
            }

            const sha1 = yield* decodeSha1(`${config.wikiBaseUrl}/api.php`, revision.sha1);

            results.set(
              revision.revid,
              RevisionWikitext.make({
                revId: revision.revid,
                pageId: page.pageid,
                title: page.title,
                sha1,
                revTimestamp: revision.timestamp,
                wikitext: content,
              }),
            );
          }
        }

        for (const revId of batch) {
          if (!results.has(revId)) {
            return yield* new WikiRevisionNotFoundError({
              revId,
              detail: "Revision was not returned by MediaWiki",
            });
          }
        }
      }

      return results;
    });

    const fetchParsoidHtml = Effect.fn("WikiClient.fetchParsoidHtml")(function* (
      revId: number,
      options?: FetchParsoidHtmlOptions,
    ): Effect.fn.Return<ParsedRevision, WikiClientError> {
      const includeProperties = options?.includeProperties === true;
      const prop = includeProperties ? "text|revid|properties" : "text|revid";

      const response = yield* requestJson(
        "api.php",
        {
          action: "parse",
          oldid: String(revId),
          parsoid: "1",
          prop,
        },
        WikiParseResponse,
      );

      if (response.parse.revid !== revId) {
        return yield* new WikiDecodeError({
          url: `${config.wikiBaseUrl}/api.php`,
          detail: `Requested oldid ${revId} but MediaWiki parsed revision ${response.parse.revid}`,
        });
      }

      if (includeProperties && response.parse.properties === undefined) {
        return yield* new WikiDecodeError({
          url: `${config.wikiBaseUrl}/api.php`,
          detail: `Requested properties for revision ${revId} but MediaWiki omitted parse.properties`,
        });
      }

      if (includeProperties && response.parse.properties !== undefined) {
        return ParsedRevision.make({
          revId: response.parse.revid,
          pageId: response.parse.pageid,
          title: response.parse.title,
          parsoidHtml: response.parse.text,
          properties: response.parse.properties,
        });
      }

      return ParsedRevision.make({
        revId: response.parse.revid,
        pageId: response.parse.pageid,
        title: response.parse.title,
        parsoidHtml: response.parse.text,
      });
    });

    return WikiClient.of({
      resolvePages,
      fetchLatestRevisionsByPageId,
      fetchWikitexts,
      fetchParsoidHtml,
    });
  }),
);

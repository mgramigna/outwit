import { Context, Duration, Effect, Layer, Schedule, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { DEFAULT_USER_AGENT } from "../config.ts";
import { SurvivoRClientError } from "../errors.ts";
import { SurvivoRSha, type SurvivoRTableName } from "./schema.ts";

export const SURVIVOR_REPO = "doehm/survivoR";

const GITHUB_API_BASE_URL = "https://api.github.com";
const GITHUB_RAW_BASE_URL = "https://raw.githubusercontent.com";
const MAX_ATTEMPTS = 3;

export interface SurvivoRClientInterface {
  // The commit at the tip of survivoR's default branch. The tickets call it `main`; the repository's
  // default branch is `master`, so this asks GitHub for `HEAD` rather than naming a branch.
  readonly resolveHead: () => Effect.Effect<SurvivoRSha, SurvivoRClientError>;
  // One table's raw JSON text (`dev/json/<table>.json`) at a commit.
  readonly fetchTable: (
    sha: SurvivoRSha,
    table: SurvivoRTableName,
  ) => Effect.Effect<string, SurvivoRClientError>;
}

export class SurvivoRClient extends Context.Service<SurvivoRClient, SurvivoRClientInterface>()(
  "@outwit/scraper/SurvivoRClient",
) {}

export const survivoRTableUrl = (sha: SurvivoRSha, table: SurvivoRTableName): string =>
  `${GITHUB_RAW_BASE_URL}/${SURVIVOR_REPO}/${sha}/dev/json/${table}.json`;

const isTransient = (error: SurvivoRClientError): boolean =>
  error.status === undefined || error.status >= 500;

export const SurvivoRClientLive = Layer.effect(
  SurvivoRClient,
  Effect.gen(function* () {
    const httpClient = yield* HttpClient.HttpClient;

    const retrySchedule = Schedule.exponential(Duration.seconds(1), 2).pipe(
      Schedule.setInputType<SurvivoRClientError>(),
      Schedule.while(({ attempt, input }) => isTransient(input) && attempt < MAX_ATTEMPTS),
    );

    const getText = Effect.fn("SurvivoRClient.getText")(function* (
      url: string,
      accept: string,
    ): Effect.fn.Return<string, SurvivoRClientError> {
      const request = HttpClientRequest.get(url).pipe(
        HttpClientRequest.setHeader("user-agent", DEFAULT_USER_AGENT),
        HttpClientRequest.setHeader("accept", accept),
      );

      const response = yield* httpClient
        .execute(request)
        .pipe(
          Effect.mapError(
            (cause) => new SurvivoRClientError({ url, detail: cause.message, cause }),
          ),
        );

      if (response.status < 200 || response.status >= 300) {
        return yield* new SurvivoRClientError({
          url,
          status: response.status,
          detail: `HTTP ${response.status}`,
        });
      }

      return yield* response.text.pipe(
        Effect.mapError((cause) => new SurvivoRClientError({ url, detail: cause.message, cause })),
      );
    });

    const resolveHead = Effect.fn("SurvivoRClient.resolveHead")(function* (): Effect.fn.Return<
      SurvivoRSha,
      SurvivoRClientError
    > {
      const url = `${GITHUB_API_BASE_URL}/repos/${SURVIVOR_REPO}/commits/HEAD`;

      const body = yield* getText(url, "application/vnd.github.sha").pipe(
        Effect.retry(retrySchedule),
      );

      return yield* Schema.decodeEffect(SurvivoRSha)(body.trim()).pipe(
        Effect.mapError(
          (cause) =>
            new SurvivoRClientError({
              url,
              detail: `Expected a commit SHA, got ${JSON.stringify(body.slice(0, 80))}`,
              cause,
            }),
        ),
      );
    });

    const fetchTable = Effect.fn("SurvivoRClient.fetchTable")(function* (
      sha: SurvivoRSha,
      table: SurvivoRTableName,
    ): Effect.fn.Return<string, SurvivoRClientError> {
      return yield* getText(survivoRTableUrl(sha, table), "application/json").pipe(
        Effect.retry(retrySchedule),
      );
    });

    return SurvivoRClient.of({ resolveHead, fetchTable });
  }),
);

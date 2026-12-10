import { PositiveInt } from "@outwit/domain";
import { Config, Context, Duration, Effect, Layer, Option, Path } from "effect";

export const SCRAPER_VERSION = "0.1.0";

export const DEFAULT_WIKI_BASE_URL = "https://survivor.fandom.com";

export const DEFAULT_USER_AGENT = `outwit-scraper/${SCRAPER_VERSION} (+https://github.com/mgramigna/outwit)`;

export interface ScraperConfigData {
  readonly wikiBaseUrl: string;
  readonly userAgent: string;
  readonly maxlag: number;
  readonly requestInterval: Duration.Duration;
  readonly maxAttempts: number;
  readonly retryBaseDelay: Duration.Duration;
  readonly retryMaxDelay: Duration.Duration;
  readonly sourcesDir: string;
  readonly cacheDir: string;
}

export class ScraperConfig extends Context.Service<ScraperConfig, ScraperConfigData>()(
  "@outwit/scraper/ScraperConfig",
) {}

const stripTrailingSlash = (url: string): string => (url.endsWith("/") ? url.slice(0, -1) : url);

export const ScraperConfigLive = Layer.effect(
  ScraperConfig,
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const defaultRepoRoot = path.resolve(import.meta.dirname, "../../..");

    const wikiBaseUrl = yield* Config.URL("OUTWIT_WIKI_BASE_URL").pipe(
      Config.map((url) => stripTrailingSlash(url.toString())),
      Config.withDefault(DEFAULT_WIKI_BASE_URL),
    );

    const userAgent = yield* Config.NonEmptyString("OUTWIT_WIKI_USER_AGENT").pipe(
      Config.withDefault(DEFAULT_USER_AGENT),
    );

    const maxlag = yield* Config.schema(PositiveInt, "OUTWIT_WIKI_MAXLAG").pipe(
      Config.withDefault(5),
    );

    const requestInterval = yield* Config.Duration("OUTWIT_WIKI_REQUEST_INTERVAL").pipe(
      Config.withDefault(Duration.seconds(1)),
    );

    const maxAttempts = yield* Config.schema(PositiveInt, "OUTWIT_WIKI_MAX_ATTEMPTS").pipe(
      Config.withDefault(3),
    );

    const retryBaseDelay = yield* Config.Duration("OUTWIT_WIKI_RETRY_BASE_DELAY").pipe(
      Config.withDefault(Duration.seconds(1)),
    );

    const retryMaxDelay = yield* Config.Duration("OUTWIT_WIKI_RETRY_MAX_DELAY").pipe(
      Config.withDefault(Duration.seconds(30)),
    );

    const repoRoot = yield* Config.NonEmptyString("OUTWIT_REPO_ROOT").pipe(
      Config.withDefault(defaultRepoRoot),
    );

    const sourcesDirOverride = yield* Config.option(Config.NonEmptyString("OUTWIT_SOURCES_DIR"));
    const cacheDirOverride = yield* Config.option(Config.NonEmptyString("OUTWIT_CACHE_DIR"));

    const sourcesDir = Option.getOrElse(sourcesDirOverride, () =>
      path.join(repoRoot, "data", "sources"),
    );

    const cacheDir = Option.getOrElse(cacheDirOverride, () =>
      path.join(repoRoot, "packages", "scraper", ".cache", "wiki"),
    );

    return ScraperConfig.of({
      wikiBaseUrl,
      userAgent,
      maxlag,
      requestInterval,
      maxAttempts,
      retryBaseDelay,
      retryMaxDelay,
      sourcesDir,
      cacheDir,
    });
  }),
);

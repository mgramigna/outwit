import { Config, Context, Duration, Effect, Layer, Option, Path } from "effect";

export const SCRAPER_VERSION = "0.1.0";

export const DEFAULT_WIKI_BASE_URL = "https://survivor.fandom.com";

export const DEFAULT_USER_AGENT = `outwit-scraper/${SCRAPER_VERSION} (+https://github.com/mgramigna/outwit)`;

// How the scraper treats the wiki (ADR 0005, #42). Fixed in code, never read from Config, so no
// environment can loosen the pacing, identity, maxlag or retry budget.
export interface WikiPolicyData {
  readonly userAgent: string;
  readonly maxlag: number;
  readonly requestInterval: Duration.Duration;
  readonly maxAttempts: number;
  readonly retryBaseDelay: Duration.Duration;
  readonly retryMaxDelay: Duration.Duration;
}

export const WIKI_POLICY: WikiPolicyData = {
  userAgent: DEFAULT_USER_AGENT,
  maxlag: 5,
  requestInterval: Duration.seconds(1),
  maxAttempts: 3,
  retryBaseDelay: Duration.seconds(1),
  retryMaxDelay: Duration.seconds(30),
};

export class WikiPolicy extends Context.Service<WikiPolicy, WikiPolicyData>()(
  "@outwit/scraper/WikiPolicy",
) {}

export const WikiPolicyLive = Layer.succeed(WikiPolicy, WIKI_POLICY);

export interface ScraperConfigData {
  readonly wikiBaseUrl: string;
  readonly dataDir: string;
  readonly sourcesDir: string;
  readonly overridesDir: string;
  readonly cacheDir: string;
  readonly survivorCacheDir: string;
  readonly seedSqlPath: string;
  readonly reportPath: string;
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

    const repoRoot = yield* Config.NonEmptyString("OUTWIT_REPO_ROOT").pipe(
      Config.withDefault(defaultRepoRoot),
    );

    const dataDirOverride = yield* Config.option(Config.NonEmptyString("OUTWIT_DATA_DIR"));
    const sourcesDirOverride = yield* Config.option(Config.NonEmptyString("OUTWIT_SOURCES_DIR"));

    const overridesDirOverride = yield* Config.option(
      Config.NonEmptyString("OUTWIT_OVERRIDES_DIR"),
    );

    const cacheDirOverride = yield* Config.option(Config.NonEmptyString("OUTWIT_CACHE_DIR"));

    const survivorCacheDirOverride = yield* Config.option(
      Config.NonEmptyString("OUTWIT_SURVIVOR_CACHE_DIR"),
    );

    const seedSqlOverride = yield* Config.option(Config.NonEmptyString("OUTWIT_SEED_SQL_PATH"));
    const reportPathOverride = yield* Config.option(Config.NonEmptyString("OUTWIT_REPORT_PATH"));

    const dataDir = Option.getOrElse(dataDirOverride, () => path.join(repoRoot, "data"));

    const sourcesDir = Option.getOrElse(sourcesDirOverride, () => path.join(dataDir, "sources"));

    const overridesDir = Option.getOrElse(overridesDirOverride, () =>
      path.join(repoRoot, "packages", "scraper", "overrides"),
    );

    const cacheDir = Option.getOrElse(cacheDirOverride, () =>
      path.join(repoRoot, "packages", "scraper", ".cache", "wiki"),
    );

    const survivorCacheDir = Option.getOrElse(survivorCacheDirOverride, () =>
      path.join(repoRoot, "packages", "scraper", ".cache", "survivor"),
    );

    const seedSqlPath = Option.getOrElse(seedSqlOverride, () =>
      path.join(repoRoot, "packages", "api", "seed", "seed.sql"),
    );

    const reportPath = Option.getOrElse(reportPathOverride, () =>
      path.join(repoRoot, "packages", "scraper", ".cache", "report.md"),
    );

    return ScraperConfig.of({
      wikiBaseUrl,
      dataDir,
      sourcesDir,
      overridesDir,
      cacheDir,
      survivorCacheDir,
      seedSqlPath,
      reportPath,
    });
  }),
);

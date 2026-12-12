import * as Cloudflare from "@alchemy.run/cloudflare";
import * as SQL from "@alchemy.run/cloudflare/D1/SQL";
import { AlchemyContext } from "alchemy/AlchemyContext";
import * as Http from "alchemy/Http";
import { Config, Effect, Layer, Option, Predicate } from "effect";
import { Digest } from "effect/crypto";
import { HttpRouter } from "effect/http";
import { ApiLive, responseVersion, ResponseVersionLive } from "../packages/api/src/index.ts";
import { Database } from "./database.ts";

const resolveBuildId = (execFileSync: typeof import("node:child_process").execFileSync) =>
  Config.option(Config.String("GITHUB_SHA")).pipe(
    Effect.map((fromEnv) => {
      const trimmed = Option.getOrUndefined(fromEnv)?.trim();

      if (trimmed !== undefined && trimmed !== "") {
        return trimmed;
      }

      try {
        const sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();

        return sha !== "" ? sha : "dev";
      } catch {
        return "dev";
      }
    }),
  );

// Plan/deploy-time only: Alchemy's bundler folds `globalThis.__ALCHEMY_RUNTIME__` to `true`,
// so the dynamic Node imports and seed-file read are dead-code-eliminated from the Worker bundle.
const buildWorkerProps = Effect.gen(function* () {
  if (globalThis.__ALCHEMY_RUNTIME__) {
    return { main: import.meta.url };
  }

  const context = yield* Effect.serviceOption(AlchemyContext);
  const workersDev = Option.isNone(context) || context.value.dev;

  const [{ readFile }, { execFileSync }] = yield* Effect.promise(() =>
    Promise.all([import("node:fs/promises"), import("node:child_process")]),
  );

  const seedSql = yield* Effect.promise(() =>
    readFile(new URL("../packages/api/seed/seed.sql", import.meta.url), "utf8"),
  );

  const buildId = yield* resolveBuildId(execFileSync);

  return {
    main: import.meta.url,
    workersDev,
    env: {
      RESPONSE_VERSION: yield* responseVersion({ seedSql, buildId }).pipe(
        Effect.provide(Digest.layerWebCrypto),
      ),
    },
  };
});

export default class Api extends Cloudflare.Worker<Api>()(
  "Api",
  buildWorkerProps,
  Effect.gen(function* () {
    // Serves repeat requests without running the Worker or reading D1; `http/caching.ts` sets what it keeps.
    yield* Cloudflare.cache();

    const database = yield* Cloudflare.D1.QueryDatabase(Database);
    const env = yield* Cloudflare.WorkerEnvironment;
    const rawVersion = env["RESPONSE_VERSION"];
    const version = Predicate.isString(rawVersion) ? rawVersion : "";

    if (globalThis.__ALCHEMY_RUNTIME__ && version === "") {
      return yield* Effect.die("Missing RESPONSE_VERSION environment binding.");
    }

    const fetch = yield* HttpRouter.toHttpEffect(
      ApiLive.pipe(
        Layer.provide(SQL.D1Layer(database)),
        Layer.provide(ResponseVersionLive(version !== "" ? version : "plan")),
        Layer.provide(Http.Platform),
      ),
    );

    return { fetch };
  }).pipe(Effect.provide(Cloudflare.D1.QueryDatabaseBinding)),
) {}

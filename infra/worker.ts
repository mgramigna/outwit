import * as Cloudflare from "@alchemy.run/cloudflare";
import * as SQL from "@alchemy.run/cloudflare/D1/SQL";
import * as Http from "alchemy/Http";
import { Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { ApiRoutes } from "../packages/api/src/index.ts";
import { Database } from "./database.ts";

export default class Api extends Cloudflare.Worker<Api>()(
  "Api",
  {
    main: import.meta.url,
  },
  Effect.gen(function* () {
    const database = yield* Cloudflare.D1.QueryDatabase(Database);

    const fetch = yield* HttpRouter.toHttpEffect(
      ApiRoutes.pipe(Layer.provide(SQL.D1Layer(database)), Layer.provide(Http.Platform)),
    );

    return { fetch };
  }).pipe(Effect.provide(Cloudflare.D1.QueryDatabaseBinding)),
) {}

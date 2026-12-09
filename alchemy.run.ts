import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { AlchemyContext } from "alchemy/AlchemyContext";
import { Stage } from "alchemy/Stage";
import { Effect, Layer } from "effect";
import { PRODUCTION_API_URL, productionRouting } from "./infra/production.ts";
import Api from "./infra/worker.ts";

export default Alchemy.Stack(
  "outwit",
  {
    providers: Cloudflare.providers(),
    state: Layer.unwrap(
      Effect.gen(function* () {
        const { dev } = yield* AlchemyContext;

        // Own store, not the account's shared `alchemy-state-store`, so upgrading or rotating
        // it never touches other projects' state.
        return dev ? Alchemy.localState() : Cloudflare.state({ workerName: "outwit-state-store" });
      }),
    ),
  },
  Effect.gen(function* () {
    const { dev } = yield* AlchemyContext;
    const stage = yield* Stage;

    if (!dev && stage !== "prod") {
      return yield* Effect.die("Live deployments must use --stage prod.");
    }

    const api = yield* Api;

    if (dev) {
      return { url: api.url };
    }

    yield* productionRouting(api);

    return { url: PRODUCTION_API_URL };
  }),
);

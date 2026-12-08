import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { AlchemyContext } from "alchemy/AlchemyContext";
import { Stage } from "alchemy/Stage";
import { Effect, Layer } from "effect";
import Api from "./infra/worker.ts";

export default Alchemy.Stack(
  "outwit",
  {
    providers: Cloudflare.providers(),
    state: Layer.unwrap(
      Effect.gen(function* () {
        const { dev } = yield* AlchemyContext;

        return dev ? Alchemy.localState() : Cloudflare.state();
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

    return { url: api.url };
  }),
);

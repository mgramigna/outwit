import { Console, Effect } from "effect";
import { SecureRandom } from "effect/crypto";
import { ID_PREFIXES, isIdPrefix } from "../src/ids.ts";

const args = process.argv.slice(2);

const prefix = args[0];

const program =
  args.length === 1 && prefix !== undefined && isIdPrefix(prefix)
    ? Effect.gen(function* () {
        const random = yield* SecureRandom.SecureRandom;

        yield* Console.log(`${prefix}_${yield* random.ulid}`);
      })
    : Console.error(
        `Usage: bun run mint-id <prefix>\nValid prefixes: ${ID_PREFIXES.join(", ")}`,
      ).pipe(Effect.andThen(Effect.sync(() => (process.exitCode = 1))));

await Effect.runPromise(program.pipe(Effect.provide(SecureRandom.layerWebCrypto)));

import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { OutwitApi } from "../api.ts";
import { fetchLimit, paginate, resolveLimit } from "../http/pagination.ts";
import { CastawayPathId } from "../http/path-ids.ts";
import { orInternalProblem } from "../http/problems.ts";
import { CastawayList, CastawaysCursor } from "./api.ts";
import { CastawayRepository } from "./repository.ts";

export const CastawaysHandlers = HttpApiBuilder.group(OutwitApi, "castaways", (handlers) =>
  Effect.gen(function* () {
    const castaways = yield* CastawayRepository;

    return handlers
      .handle("list", ({ query }) => {
        const limit = resolveLimit(query.limit);

        return castaways
          .list({
            limit: fetchLimit(limit),
            after: query.cursor,
            name: query.name,
          })
          .pipe(
            orInternalProblem,
            Effect.map((rows) =>
              CastawayList.make(
                paginate(
                  rows,
                  limit,
                  CastawaysCursor,
                  (castaway) => [castaway.name, castaway.id] as const,
                ),
              ),
            ),
          );
      })
      .handle("get", ({ params }) => CastawayPathId.find(params.id, castaways.findById));
  }),
);

import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { OutwitApi } from "../api.ts";
import { fetchPage } from "../http/pagination.ts";
import { CastawayPathId } from "../http/path-ids.ts";
import { orInternalProblem } from "../http/problems.ts";
import { CastawayList, CastawaysCursor } from "./api.ts";
import { CastawayRepository } from "./repository.ts";

export const CastawaysHandlers = HttpApiBuilder.group(OutwitApi, "castaways", (handlers) =>
  Effect.gen(function* () {
    const castaways = yield* CastawayRepository;

    return handlers
      .handle("list", ({ query }) =>
        fetchPage(
          CastawaysCursor,
          query,
          (window) =>
            orInternalProblem(
              castaways.list({ ...window, name: query.name, isReturnee: query.isReturnee }),
            ),
          (castaway) => [castaway.name, castaway.id] as const,
        ).pipe(Effect.map((page) => CastawayList.make(page))),
      )
      .handle("get", ({ params }) => CastawayPathId.find(params.id, castaways.findById));
  }),
);

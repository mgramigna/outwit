import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { OutwitApi } from "../api.ts";
import { fetchPage, type Page } from "../http/pagination.ts";
import { orInternalProblem } from "../http/problems.ts";
import { RankingList, RankingsCursor } from "./api.ts";
import { type RankingListItem, RankingRepository } from "./repository.ts";

const keyOf = (item: RankingListItem) => item.key;

const toRankingList = (page: Page<RankingListItem>) =>
  RankingList.make({
    data: page.data.map((item) => item.entry),
    nextCursor: page.nextCursor,
  });

export const RankingsHandlers = HttpApiBuilder.group(OutwitApi, "rankings", (handlers) =>
  Effect.gen(function* () {
    const rankings = yield* RankingRepository;

    return handlers.handle("list", ({ query }) => {
      const scope = query.scope ?? "career";

      return fetchPage(
        RankingsCursor,
        { ...query, scope },
        (window) =>
          orInternalProblem(
            rankings.list({ stat: query.stat, scope, season: query.season, ...window }),
          ),
        keyOf,
      ).pipe(Effect.map(toRankingList));
    });
  }),
);

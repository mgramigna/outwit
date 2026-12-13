import { afterAll, describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { get, json, serveD1, startDatabases } from "./support/app.ts";

import { castaway } from "./support/data.ts";

const { mf, seeded } = await startDatabases();
const web = serveD1(seeded);

afterAll(async () => {
  await web.dispose();
  await mf.dispose();
});

const IdPage = Schema.Struct({
  data: Schema.Array(Schema.Struct({ id: Schema.String })),
  nextCursor: Schema.NullOr(Schema.String),
});

const decodePage = Schema.decodeUnknownEffect(IdPage);

const walkIds = (path: string, query: string) =>
  Effect.gen(function* () {
    const ids: Array<string> = [];
    let cursor: string | null = null;

    do {
      const suffix: string = cursor === null ? "" : `&cursor=${cursor}`;
      const response = yield* get(web, `${path}?${query}${suffix}`);

      expect(response.status).toBe(200);

      const page: typeof IdPage.Type = yield* decodePage(yield* json(response));

      ids.push(...page.data.map((item) => item.id));
      cursor = page.nextCursor;
    } while (cursor !== null);

    return ids;
  });

describe("?order=", () => {
  it.effect.each([
    "/api/v1/seasons",
    "/api/v1/castaways",
    "/api/v1/appearances",
    "/api/v1/tribal-councils",
    `/api/v1/castaways/${castaway("Francesca Hogi").id}/appearances`,
    "/api/v1/seasons/2/appearances",
    "/api/v1/seasons/2/episodes",
    "/api/v1/seasons/2/tribes",
    "/api/v1/seasons/2/phases",
    "/api/v1/seasons/2/tribal-councils",
  ])("desc is asc backwards, across pages, on %s", (path) =>
    Effect.gen(function* () {
      const ascending = yield* walkIds(path, "limit=100");

      expect(ascending.length).toBeGreaterThan(1);
      expect(
        yield* walkIds(path, `${ascending.length > 100 ? "limit=73" : "limit=2"}&order=asc`),
      ).toEqual(ascending);
      expect(
        yield* walkIds(path, `${ascending.length > 100 ? "limit=73" : "limit=2"}&order=desc`),
      ).toEqual(ascending.toReversed());
    }),
  );
});

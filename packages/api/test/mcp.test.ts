import { afterAll, describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { CLIENT_IP_HEADER, RATE_LIMIT } from "../src/http/rate-limit.ts";
import { MCP_PATH } from "../src/index.ts";
import { PersistenceError } from "../src/persistence.ts";
import { SeasonRepository } from "../src/seasons/repository.ts";
import {
  captureLogs,
  get,
  json,
  serveD1,
  serveRepositories,
  startDatabases,
  type WebHandler,
} from "./support/app.ts";

const { mf, seeded } = await startDatabases();
const web = serveD1(seeded);

afterAll(async () => {
  await web.dispose();
  await mf.dispose();
});

type JsonObject = Readonly<Record<string, Schema.Json>>;

const PROTOCOL = "2026-07-28";

const post = (
  app: WebHandler,
  method: string,
  params: JsonObject,
  headers: Readonly<Record<string, string>> = {},
) =>
  Effect.promise(() =>
    app.handler(
      new Request(`http://outwit.test${MCP_PATH}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": PROTOCOL,
          "mcp-method": method,
          ...headers,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method,
          params: {
            ...params,
            _meta: {
              "io.modelcontextprotocol/protocolVersion": PROTOCOL,
              "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
              "io.modelcontextprotocol/clientCapabilities": {},
            },
          },
        }),
      }),
    ),
  );

const ToolResponse = Schema.Struct({
  result: Schema.Struct({
    isError: Schema.optional(Schema.Boolean),
    content: Schema.Array(Schema.Struct({ type: Schema.String, text: Schema.String })),
    structuredContent: Schema.optional(Schema.Unknown),
  }),
});

const callRaw = (
  app: WebHandler,
  name: string,
  args: JsonObject,
  headers: Readonly<Record<string, string>> = {},
) => post(app, "tools/call", { name, arguments: args }, { "mcp-name": name, ...headers });

const call = (name: string, args: JsonObject = {}, app = web) =>
  callRaw(app, name, args).pipe(
    Effect.flatMap(json),
    Effect.flatMap(Schema.decodeUnknownEffect(ToolResponse)),
    Effect.map(({ result }) => result),
  );

const expectToolError = (name: string, args: JsonObject, text: string) =>
  Effect.map(call(name, args), (result) => {
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain(text);
  });

describe("MCP endpoint", () => {
  it.effect("lists every tool as read-only", () =>
    Effect.gen(function* () {
      const response = yield* post(web, "tools/list", {});

      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("etag")).toBeNull();

      expect(yield* json(response)).toMatchObject({
        result: {
          tools: [
            "list_seasons",
            "get_season",
            "get_castaway",
            "get_votes",
            "search_appearances",
            "rank_castaways",
          ].map((name) => ({ name, annotations: { readOnlyHint: true, openWorldHint: false } })),
        },
      });
    }),
  );

  it.effect("only accepts POST", () =>
    Effect.gen(function* () {
      const response = yield* get(web, MCP_PATH);

      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("POST");
    }),
  );

  it.effect("shares one rate limit with the API", () =>
    Effect.gen(function* () {
      const headers = { [CLIENT_IP_HEADER]: "203.0.113.7" };

      const app = serveRepositories(
        Layer.mock(SeasonRepository, { list: () => Effect.succeed([]) }),
      );

      yield* Effect.gen(function* () {
        for (let count = 0; count < RATE_LIMIT; count++) {
          yield* get(app, "/api/v1/seasons", headers);
        }

        const limited = yield* callRaw(app, "list_seasons", {}, headers);

        expect(yield* json(limited)).toMatchObject({
          error: { code: -32000, message: expect.stringContaining("Try again in") },
        });

        // Listing tools never reaches D1.
        expect((yield* post(app, "tools/list", {}, headers)).status).toBe(200);
      }).pipe(Effect.ensuring(Effect.promise(() => app.dispose())));
    }),
  );

  it.effect("logs a failed query and answers with a generic error", () =>
    Effect.gen(function* () {
      const logs = captureLogs();

      const app = serveRepositories(
        Layer.mock(SeasonRepository, {
          list: () =>
            Effect.fail(new PersistenceError({ operation: "list", cause: "secret detail" })),
        }),
        logs.layer,
      );

      const result = yield* call("list_seasons", {}, app).pipe(
        Effect.ensuring(Effect.promise(() => app.dispose())),
      );

      expect(result.isError).toBe(true);
      expect(JSON.stringify(result)).not.toContain("secret detail");
      expect(logs.lines.some((line) => line.startsWith("Error:"))).toBe(true);
    }),
  );

  it.effect("rejects an unknown argument instead of ignoring it", () =>
    expectToolError("list_seasons", { winner: "Richard" }, 'at ["winner"]'),
  );
});

describe("MCP tools", () => {
  it.effect("list_seasons returns every Season with its Winner", () =>
    Effect.gen(function* () {
      const result = yield* call("list_seasons");

      expect(result.structuredContent).toHaveProperty("seasons.length", 50);
      expect(result.structuredContent).toHaveProperty("seasons.0", {
        number: 1,
        title: "Borneo",
        location: expect.any(String),
        premiereDate: expect.any(String),
        finaleDate: "2000-08-23",
        days: 39,
        winner: "Richard",
      });
    }),
  );

  it.effect("get_season defaults to the latest Season", () =>
    Effect.gen(function* () {
      const result = yield* call("get_season");

      expect(result.structuredContent).toMatchObject({ season: { number: 50 } });
    }),
  );

  it.effect("get_season lists the cast from the Winner down, with Tribes and Jury Votes", () =>
    Effect.gen(function* () {
      const result = yield* call("get_season", { season: 1 });

      expect(result.structuredContent).toMatchObject({
        cast: expect.arrayContaining([
          expect.objectContaining({ castaway: "Richard Hatch", season: 1 }),
        ]),
        phases: expect.arrayContaining([expect.objectContaining({ kind: "original" })]),
        juryVotes: expect.arrayContaining([
          { juror: expect.any(String), votedFor: expect.any(String) },
        ]),
      });

      expect(result.structuredContent).toHaveProperty("cast.0.placement", 1);
    }),
  );

  it.effect("get_castaway finds people by part of a name, ignoring case", () =>
    Effect.gen(function* () {
      const result = yield* call("get_castaway", { castaway: "HATCH" });

      expect(result.structuredContent).toMatchObject({
        castaway: "Richard Hatch",
        appearances: [{ season: 1 }, { season: 8, isReturnee: true }],
      });
    }),
  );

  it.effect("get_votes lists only the Votes by the voter", () =>
    Effect.gen(function* () {
      const result = yield* call("get_votes", { voter: "Richard Hatch", season: 1 });

      const { councils } = yield* Schema.decodeUnknownEffect(
        Schema.Struct({
          councils: Schema.Array(
            Schema.Struct({
              season: Schema.Finite,
              votes: Schema.Array(Schema.Struct({ voter: Schema.NullOr(Schema.String) })),
            }),
          ),
        }),
      )(result.structuredContent);

      const votes = councils.flatMap((council) => council.votes);

      expect(councils.every((council) => council.season === 1)).toBe(true);
      expect(votes.length).toBeGreaterThan(0);
      expect(new Set(votes.map((vote) => vote.voter))).toEqual(new Set(["Richard"]));
    }),
  );

  it.effect("search_appearances pages with a cursor tied to its filters", () =>
    Effect.gen(function* () {
      const Page = Schema.Struct({
        appearances: Schema.Array(Schema.Struct({ castaway: Schema.String })),
        nextCursor: Schema.NullOr(Schema.String),
      });

      const page = (args: JsonObject) =>
        call("search_appearances", args).pipe(
          Effect.flatMap((result) => Schema.decodeUnknownEffect(Page)(result.structuredContent)),
        );

      const first = yield* page({ isFinalist: true, limit: 1 });
      const second = yield* page({ isFinalist: true, limit: 1, cursor: first.nextCursor });

      expect(first.nextCursor).not.toBeNull();
      expect(second.appearances).toHaveLength(1);
      expect(second.appearances).not.toEqual(first.appearances);

      yield* expectToolError(
        "search_appearances",
        { isFinalist: false, cursor: first.nextCursor },
        "other filters",
      );
    }),
  );

  it.effect("rank_castaways adds up a career, and reports a tie cut off by the limit", () =>
    Effect.gen(function* () {
      const result = yield* call("rank_castaways", { stat: "appearances", limit: 1 });

      expect(result.structuredContent).toMatchObject({
        ranking: [{ rank: 1, castaway: "Cirie Fields", total: 5, seasons: [12, 16, 20, 34, 50] }],
        tieCutOff: true,
      });
    }),
  );

  it.effect("explains input the model can fix", () =>
    Effect.gen(function* () {
      yield* expectToolError("get_season", { season: 99 }, "no Season 99");
      yield* expectToolError("get_castaway", { castaway: "Boston Rob" }, "surname");
      yield* expectToolError("get_castaway", { castaway: "an" }, "Call again with a full name");
      yield* expectToolError("get_votes", {}, "Give a season");
      yield* expectToolError("get_votes", { episode: 1, voter: "Hatch" }, "needs a season");
    }),
  );
});

describe("MCP castaway lookup", () => {
  it.effect("accepts a castawayId", () =>
    Effect.gen(function* () {
      const result = yield* call("get_castaway", {
        castaway: "cst_01M9K3HSXHX0PJAQTEM0G7W1BK",
      });

      expect(result.structuredContent).toMatchObject({ castaway: "Richard Hatch" });
    }),
  );
});

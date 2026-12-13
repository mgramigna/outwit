import { Effect, Layer } from "effect";
import { McpProtocol, McpSchema, McpServer } from "effect/ai";
import { ClientRateLimit, ClientRateLimitLive, RATE_LIMIT_DETAIL } from "../http/rate-limit.ts";
import { SurvivorToolHandlers } from "./handlers.ts";
import { SurvivorTools } from "./tools.ts";

export const MCP_PATH = "/api/mcp" as const;

// From the range MCP leaves to implementations (-32000 to -32019).
const RATE_LIMITED_CODE = -32000;

const INSTRUCTIONS = `
Outwit answers questions about US Survivor from a dataset compiled from the Survivor Wiki: Seasons, Castaways, Placements, Tribes, Tribal Council votes, exits and Jury Votes.

Answer from tool results, not from memory. When the two disagree, go with the tools. If the tools can't answer, say so, and say clearly when something you add is from memory.

The dataset does not have: who won challenges, rewards or immunity; idols and advantages found or played (only the Votes an idol cancelled); alliances, strategy, confessionals or ratings; or any non-US version.

- An Appearance is one Castaway in one Season; someone who returns has several.
- Placement 1 is the Winner. Tied Finalists share a Placement.
- null means unknown, not zero or none.
- Results name people as that Season billed them, so a short name like "Rob" can mean someone else in another Season.
- For "most" and "record" questions use rank_castaways rather than counting results yourself.
`.trim();

// Runs around tool calls only, since listing the tools never reaches D1.
const ToolCallRateLimit = McpServer.middleware(
  Effect.map(
    ClientRateLimit,
    ({ consume }) =>
      (effect, { headers }) =>
        consume(headers).pipe(
          Effect.mapError(
            ({ retryAfterSeconds }) =>
              new McpSchema.McpErrorBase({
                code: RATE_LIMITED_CODE,
                message: `${RATE_LIMIT_DETAIL} Try again in ${retryAfterSeconds} seconds.`,
              }),
          ),
          Effect.andThen(effect),
        ),
  ),
);

const Registrations = McpServer.toolkit(SurvivorTools).pipe(
  Layer.provide(ToolCallRateLimit.layer),
  Layer.provide(SurvivorToolHandlers),
  Layer.provide(ClientRateLimitLive),
);

// Only the sessionless protocol: earlier ones keep a session in memory, and a Worker's next request can reach
// an isolate that has never seen it.
export const McpRoutes = McpServer.layerHttpRequestScoped({
  name: "outwit",
  version: "1.0.0",
  description: "Answers questions about US Survivor from the Outwit dataset.",
  websiteUrl: "https://outwit.dev",
  instructions: INSTRUCTIONS,
  path: MCP_PATH,
  protocols: [McpProtocol.v2026_07_28],
  registrations: Registrations,
  // Only fails when given a protocol with sessions.
}).pipe(Layer.orDie);

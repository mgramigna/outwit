import { HttpApi, OpenApi } from "effect/http-api";
import { AppearancesApi } from "./appearances/api.ts";
import { CastawaysApi } from "./castaways/api.ts";
import { EpisodesApi } from "./episodes/api.ts";
import { FinalTribalCouncilsApi } from "./final-tribal-councils/api.ts";
import { RATE_LIMIT, RateLimit } from "./http/rate-limit.ts";
import { PhasesApi } from "./phases/api.ts";
import { RankingsApi } from "./rankings/api.ts";
import { SeasonsApi } from "./seasons/api.ts";
import { TribalCouncilsApi } from "./tribal-councils/api.ts";
import { TribesApi } from "./tribes/api.ts";

const API_DESCRIPTION = [
  "Read-only HTTP API for US _Survivor_ data: seasons, castaways, appearances, episodes, tribes, phases, tribal councils, final tribal councils, and rankings.",
  "",
  "## Season numbers",
  "",
  "Wherever a path takes a Season's ID, it also takes the Season's number: `/api/v1/seasons/45/episodes`.",
  "",
  "## Lists",
  "",
  "List endpoints return `{ data, nextCursor }` and share these rules:",
  "",
  "- **Filters:** comma-separated values match any of them (`exitKind=quit,medevac`); separate parameters must all match.",
  "- **Order:** each list has one fixed order. `order=desc` reverses it, so `/api/v1/seasons?order=desc&limit=1` is the latest Season.",
  "- **Pages:** pass `nextCursor` back as `cursor` with the same filters and `order` to get the next page; only `limit` may change.",
  "- **Unknown parameters** are an error on every endpoint, so a mistyped filter never returns an unfiltered list.",
  "",
  "## Errors",
  "",
  "All error responses use RFC 9457 Problem Details (`application/problem+json`) with `type`, `title`, `status`, and `detail` fields. Clients should branch on `type`; `detail` is for humans and may change.",
  "",
  "### Problem: Not Found",
  "",
  "Returned with HTTP `404` when a route does not exist, an ID does not match any resource, a collection's parent resource does not exist, or a Season has not yet reached its Final Tribal Council.",
  "",
  "### Problem: Invalid Request",
  "",
  "Returned with HTTP `400` when request query parameters are invalid (such as an unknown parameter, an out-of-range `limit`, a malformed filter, or a `cursor` from a list with other filters or another order). Includes an `invalidParams` array of `{ name, reason }` entries.",
  "",
  "### Problem: Too Many Requests",
  "",
  `Returned with HTTP \`429\` when one client address sends more than about ${RATE_LIMIT} requests per minute. Wait the number of seconds in the \`Retry-After\` header, then try again. Requests that revalidate a current \`ETag\` with \`If-None-Match\` don't count.`,
  "",
  "### Problem: Internal",
  "",
  "Returned with HTTP `500` when an unexpected server error occurs. The failure is logged server-side and no internal details are exposed in `detail`.",
  "",
  "## MCP server",
  "",
  "The same data is served as [Model Context Protocol](https://modelcontextprotocol.io) tools at `https://outwit.dev/api/mcp` (Streamable HTTP, MCP protocol `2026-07-28` only), so an AI assistant can answer Survivor questions from the dataset. Tool calls count against the same rate limit as the API. See the [README](https://github.com/mgramigna/outwit#mcp-server) for the tools and how to connect.",
  "",
  "## Report a data problem",
  "",
  "Spotted a wrong vote, a missing Exit, a misspelled name, or anything else that doesn't match what aired? Please [open a GitHub issue](https://github.com/mgramigna/outwit/issues/new). Include the Season, the Castaway or Episode involved, what the API returns (the request URL or resource ID helps), what you expected, and a source if you have one.",
  "",
  "## Data sources and license",
  "",
  "Outwit's Seasons are compiled from the [Survivor Wiki](https://survivor.fandom.com/) at Fandom, whose text is licensed under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). Each wiki-derived Season has a revision manifest in [data/sources/](https://github.com/mgramigna/outwit/tree/main/data/sources) listing the exact revisions it was built from. The dataset is available under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). See [THIRD_PARTY_NOTICES.md](https://github.com/mgramigna/outwit/blob/main/THIRD_PARTY_NOTICES.md) for the full attribution notice. _Survivor_ is a trademark of CBS. Outwit is an unofficial fan project, not affiliated with or endorsed by CBS, Fandom, or the Survivor Wiki.",
  "",
  "**Personal data removal:** If you are a Castaway and would like personal details (such as your birth date or billed hometown) removed from the dataset, please [open a GitHub issue](https://github.com/mgramigna/outwit/issues/new). Requests are handled with a committed `nullField` override whose `reason` notes only that the field was removed at the Castaway's request and never restates the removed value.",
].join("\n");

// The whole public contract under /api. Add each resource's group here.
export const OutwitApi = HttpApi.make("outwit")
  .add(SeasonsApi)
  .add(CastawaysApi)
  .add(AppearancesApi)
  .add(EpisodesApi)
  .add(TribalCouncilsApi)
  .add(TribesApi)
  .add(PhasesApi)
  .add(FinalTribalCouncilsApi)
  .add(RankingsApi)
  .middleware(RateLimit)
  .prefix("/api")
  .annotate(HttpApi.QueryParseOptions, { errors: "all", onExcessProperty: "error" })
  .annotateMerge(
    OpenApi.annotations({
      title: "Outwit API",
      version: "1.0.0",
      description: API_DESCRIPTION,
      license: {
        name: "CC BY-SA 4.0",
        url: "https://creativecommons.org/licenses/by-sa/4.0/",
      },
      servers: [{ url: "/" }],
      // Scalar shows this as a link next to the page title. It goes through `override` because
      // Effect only applies its own `externalDocs` annotation to groups and endpoints.
      override: {
        externalDocs: {
          description: "GitHub",
          url: "https://github.com/mgramigna/outwit",
        },
      },
    }),
  );

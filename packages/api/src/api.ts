import { HttpApi, OpenApi } from "effect/http-api";
import { AppearancesApi } from "./appearances/api.ts";
import { CastawaysApi } from "./castaways/api.ts";
import { EpisodesApi } from "./episodes/api.ts";
import { FinalTribalCouncilsApi } from "./final-tribal-councils/api.ts";
import { PhasesApi } from "./phases/api.ts";
import { SeasonsApi } from "./seasons/api.ts";
import { TribalCouncilsApi } from "./tribal-councils/api.ts";
import { TribesApi } from "./tribes/api.ts";

const API_DESCRIPTION = [
  "Read-only HTTP API for US _Survivor_ data: seasons, castaways, appearances, episodes, tribes, phases, tribal councils, and final tribal councils.",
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
  "Returned with HTTP `400` when request query parameters are invalid (such as an out-of-range `limit`, an undecodable or mismatched `cursor`, or a malformed filter). Includes an `invalidParams` array of `{ name, reason }` entries.",
  "",
  "### Problem: Internal",
  "",
  "Returned with HTTP `500` when an unexpected server error occurs. The failure is logged server-side and no internal details are exposed in `detail`.",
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
  .prefix("/api")
  .annotate(HttpApi.QueryParseOptions, { errors: "all" })
  .annotateMerge(
    OpenApi.annotations({
      title: "Outwit API",
      version: "1.0.0",
      description: API_DESCRIPTION,
      servers: [{ url: "/" }],
    }),
  );

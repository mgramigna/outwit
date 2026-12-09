import * as Cloudflare from "@alchemy.run/cloudflare";
import { Effect } from "effect";
import type Api from "./worker.ts";

export const PRODUCTION_DOMAIN = "outwit.dev";
export const PRODUCTION_API_ROUTE_PATTERN = `${PRODUCTION_DOMAIN}/api*`;

// No trailing wildcard: matches only the bare domain's root, which the Worker redirects to the docs.
export const PRODUCTION_ROOT_ROUTE_PATTERN = `${PRODUCTION_DOMAIN}/`;
export const PRODUCTION_API_URL = `https://${PRODUCTION_DOMAIN}/api`;

export const productionRouting = Effect.fn("productionRouting")(function* (
  api: Effect.Success<typeof Api>,
) {
  const zone = Cloudflare.Zone.Zone.lookup({ name: PRODUCTION_DOMAIN });

  // Workers routes only trigger on proxied hostnames; give the apex a proxied AAAA placeholder.
  const apexRecord = yield* Cloudflare.DNS.Record("ApexPlaceholder", {
    zoneId: zone.zoneId,
    name: PRODUCTION_DOMAIN,
    type: "AAAA",
    content: "100::",
    proxied: true,
  });

  const apiRoute = yield* Cloudflare.Workers.WorkerRoute("ApiRoute", {
    zoneId: zone.zoneId,
    pattern: PRODUCTION_API_ROUTE_PATTERN,
    script: api.workerName,
  });

  const rootRoute = yield* Cloudflare.Workers.WorkerRoute("RootRoute", {
    zoneId: zone.zoneId,
    pattern: PRODUCTION_ROOT_ROUTE_PATTERN,
    script: api.workerName,
  });

  return { apexRecord, apiRoute, rootRoute };
});

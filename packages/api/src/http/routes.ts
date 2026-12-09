import { FindMyWay, type HttpMethod } from "effect/http";
import { HttpApi, type HttpApiGroup } from "effect/http-api";

const isPathInput = (path: string): path is FindMyWay.PathInput =>
  path === "*" || path.startsWith("/");

// Which methods a request URL supports: every HttpApi endpoint plus `extraGetPaths` served outside
// the HttpApi (the docs). GET implies HEAD. An empty result means no route matches the path.
export const routeMethodsLookup = <Id extends string, Groups extends HttpApiGroup.Constraint>(
  api: HttpApi.HttpApi<Id, Groups>,
  extraGetPaths: ReadonlyArray<FindMyWay.PathInput>,
  config: Partial<FindMyWay.RouterConfig>,
) => {
  const router = FindMyWay.make<true>(config);
  const registeredMethods = new Set<HttpMethod.HttpMethod>();

  for (const path of extraGetPaths) {
    router.on("GET", path, true);
    registeredMethods.add("GET");
  }

  HttpApi.reflect(api, {
    onGroup: () => {},
    onEndpoint: ({ endpoint }) => {
      if (isPathInput(endpoint.path)) {
        router.on(endpoint.method, endpoint.path, true);
        registeredMethods.add(endpoint.method);
      }
    },
  });

  const methods = Array.from(registeredMethods);

  return (url: string): ReadonlyArray<HttpMethod.HttpMethod> => {
    const allowed: Array<HttpMethod.HttpMethod> = [];

    for (const method of methods) {
      if (router.find(method, url) !== undefined) {
        allowed.push(method);

        if (method === "GET" && !registeredMethods.has("HEAD")) {
          allowed.push("HEAD");
        }
      }
    }

    return allowed;
  };
};

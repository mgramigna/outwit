import { Effect, Function as Fn, Layer } from "effect";
import { HttpBody, HttpRouter, HttpServerResponse } from "effect/http";
import { HttpApiScalar, OpenApi } from "effect/http-api";
import { OutwitApi } from "../api.ts";

export const OPENAPI_PATH = "/api/openapi.json" as const;

export const DOCS_PATH = "/api/docs" as const;

// The bare domain has nothing of its own to serve, so it sends visitors to the docs.
export const ROOT_PATH = "/" as const;

// GET routes served outside the HttpApi, so the problem boundary and caching know they exist.
export const DOCS_GET_PATHS = [OPENAPI_PATH, DOCS_PATH, ROOT_PATH] as const;

// Matches the @scalar/api-reference version bundled in effect 4.2.1 whose heading-slug and
// hash-routing logic we verified, while keeping the 4.9 MB inline bundle out of the Worker.
export const SCALAR_VERSION = "1.81.0" as const;

// A static asset served ahead of the Worker, so the app has no route for it. Browsers cache it for
// good, so its contents must never change without the version in its name changing.
export const SCALAR_SCRIPT_PATH = `/api/docs/scalar-${SCALAR_VERSION}.js` as const;

// Scalar 1.81.0 namespaces description headings under `#description/<slug>` (with DOM ids
// `<docSlug>/description/<slug>`). Rewriting `#problem-*` fragments before Scalar boots lets
// RFC 9457 problem `type` URIs (`https://outwit.dev/api/docs#problem-*`) jump directly to
// their section in both Scalar's sidebar and page body.
const PROBLEM_ANCHOR_SCRIPT = `<script>(function(){var r=/^#problem-(not-found|invalid-request|too-many-requests|internal)$/;if(r.test(location.hash)){history.replaceState(null,"","#description/"+location.hash.slice(1))}addEventListener("hashchange",function(){if(r.test(location.hash)){location.hash="#description/"+location.hash.slice(1)}})})();</script>`;

// HttpApiScalar.layerCdn has no option for where the script loads from.
const SCALAR_CDN_URL = /https:\/\/cdn\.jsdelivr\.net\/[^"]+/;

const customizeDocsPage = (
  response: HttpServerResponse.HttpServerResponse,
): HttpServerResponse.HttpServerResponse => {
  if (!(response.body instanceof HttpBody.Uint8Array)) {
    return response;
  }

  const html = new TextDecoder().decode(response.body.body);

  return HttpServerResponse.html(
    html
      .replace("<body>", `<body>\n    ${PROBLEM_ANCHOR_SCRIPT}`)
      .replace(SCALAR_CDN_URL, SCALAR_SCRIPT_PATH),
  );
};

const DocsPageMiddleware = HttpRouter.middleware((effect) =>
  Effect.map(effect, customizeDocsPage),
).layer;

const makeOpenApiResponse = Fn.memoize(
  (api: typeof OutwitApi): HttpServerResponse.HttpServerResponse =>
    HttpServerResponse.jsonUnsafe(OpenApi.fromApi(api)),
);

const OpenApiRoute = HttpRouter.add(
  "GET",
  OPENAPI_PATH,
  Effect.sync(() => makeOpenApiResponse(OutwitApi)),
);

const DocsPageRoute = HttpApiScalar.layerCdn(OutwitApi, {
  path: DOCS_PATH,
  version: SCALAR_VERSION,
}).pipe(Layer.provide(DocsPageMiddleware));

// 302, not 301: browsers cache a permanent redirect indefinitely, and the root may serve its own page later.
const RootRedirectRoute = HttpRouter.add(
  "GET",
  ROOT_PATH,
  Effect.succeed(HttpServerResponse.redirect(DOCS_PATH)),
);

export const DocsRoutes = Layer.mergeAll(OpenApiRoute, DocsPageRoute, RootRedirectRoute);

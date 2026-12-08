import { Layer } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { OutwitApi } from "./api.ts";
import { ProblemBoundary } from "./http/problem-boundary.ts";
import { SeasonsHandlers } from "./seasons/handlers.ts";
import { SeasonRepositoryLive } from "./seasons/repository.ts";

// Routes and error boundary; needs every repository. Tests provide mocks here.
export const ApiLiveNoDeps = Layer.mergeAll(
  HttpApiBuilder.layer(OutwitApi).pipe(Layer.provide(SeasonsHandlers)),
  ProblemBoundary,
);

// D1-backed repositories; needs a SqlClient.
export const RepositoriesLive = SeasonRepositoryLive;

// The full app over a SqlClient: what the Worker serves and Seam A tests drive.
export const ApiLive = ApiLiveNoDeps.pipe(Layer.provide(RepositoriesLive));

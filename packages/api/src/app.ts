import { Layer } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { OutwitApi } from "./api.ts";
import { AppearancesHandlers } from "./appearances/handlers.ts";
import { AppearanceRepositoryLive } from "./appearances/repository.ts";
import { CastawaysHandlers } from "./castaways/handlers.ts";
import { CastawayRepositoryLive } from "./castaways/repository.ts";
import { EpisodesHandlers } from "./episodes/handlers.ts";
import { EpisodeRepositoryLive } from "./episodes/repository.ts";
import { FinalTribalCouncilsHandlers } from "./final-tribal-councils/handlers.ts";
import { FinalTribalCouncilRepositoryLive } from "./final-tribal-councils/repository.ts";
import { CachingMiddleware } from "./http/caching.ts";
import { DocsRoutes } from "./http/docs.ts";
import { ProblemBoundary } from "./http/problem-boundary.ts";
import { PhasesHandlers } from "./phases/handlers.ts";
import { PhaseRepositoryLive } from "./phases/repository.ts";
import { SeasonsHandlers } from "./seasons/handlers.ts";
import { SeasonRepositoryLive } from "./seasons/repository.ts";
import { TribalCouncilsHandlers } from "./tribal-councils/handlers.ts";
import { TribalCouncilRepositoryLive } from "./tribal-councils/repository.ts";
import { TribesHandlers } from "./tribes/handlers.ts";
import { TribeRepositoryLive } from "./tribes/repository.ts";

// Routes, docs, error boundary, and HTTP caching; needs every repository and ResponseVersion.
// CachingMiddleware is provided to ProblemBoundary so it always registers first on HttpRouter
// (running outermost around ProblemBoundary's 400/404/405/500 responses).
// One line per resource group: add yours to both lists.
const Handlers = Layer.mergeAll(
  SeasonsHandlers,
  CastawaysHandlers,
  AppearancesHandlers,
  EpisodesHandlers,
  TribalCouncilsHandlers,
  TribesHandlers,
  PhasesHandlers,
  FinalTribalCouncilsHandlers,
);

export const ApiLiveNoDeps = Layer.mergeAll(
  HttpApiBuilder.layer(OutwitApi).pipe(Layer.provide(Handlers)),
  DocsRoutes,
  ProblemBoundary.pipe(Layer.provide(CachingMiddleware)),
);

// D1-backed repositories; needs a SqlClient.
export const RepositoriesLive = Layer.mergeAll(
  SeasonRepositoryLive,
  CastawayRepositoryLive,
  AppearanceRepositoryLive,
  EpisodeRepositoryLive,
  TribalCouncilRepositoryLive,
  TribeRepositoryLive,
  PhaseRepositoryLive,
  FinalTribalCouncilRepositoryLive,
);

// The full app over a SqlClient: what the Worker serves and Seam A tests drive.
export const ApiLive = ApiLiveNoDeps.pipe(Layer.provide(RepositoriesLive));

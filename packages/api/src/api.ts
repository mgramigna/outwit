import { HttpApi } from "effect/http-api";
import { SeasonsApi } from "./seasons/api.ts";

// The whole public contract under /api. Add each resource's group here.
export const OutwitApi = HttpApi.make("outwit").add(SeasonsApi).prefix("/api");

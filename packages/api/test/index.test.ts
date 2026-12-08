import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { API_VERSION } from "../src/index.ts";

describe("api", () => {
  it.effect("exposes the API version", () =>
    Effect.sync(() => {
      expect(API_VERSION).toBe("v1");
    }),
  );
});

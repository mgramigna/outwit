import { PositiveInt } from "@outwit/domain";
import { describe, expect, it } from "@effect/vitest";
import { Result, Schema } from "effect";
import { Base64Url } from "effect/encoding";
import {
  DEFAULT_LIST_LIMIT,
  fetchLimit,
  listCursor,
  listResponse,
  paginate,
  queryFingerprint,
  resolveLimit,
} from "../src/http/pagination.ts";

const SeasonsCursor = listCursor("seasons", [PositiveInt]);
const TribesCursor = listCursor("tribes", [PositiveInt, Schema.String]);

describe("listCursor", () => {
  it("roundtrips a single-column sort key cursor as base64url JSON", () => {
    const token = SeasonsCursor.encode({
      fingerprint: 7,
      key: [2, "szn_01M9BT4N6HYTPMQXV0PV6DN1W2"],
    });

    const rawJson = Base64Url.decodeString(token);

    expect(Result.isSuccess(rawJson) && JSON.parse(rawJson.success)).toEqual([
      "seasons",
      7,
      2,
      "szn_01M9BT4N6HYTPMQXV0PV6DN1W2",
    ]);

    const decoded = SeasonsCursor.decode(token);

    expect(Result.isSuccess(decoded) && decoded.success).toEqual({
      fingerprint: 7,
      key: [2, "szn_01M9BT4N6HYTPMQXV0PV6DN1W2"],
    });
  });

  it("roundtrips a multi-column sort key cursor", () => {
    const token = TribesCursor.encode({
      fingerprint: 7,
      key: [1, "Taku", "trb_01M9BT4N6HYTPMQXV0PV6DN1W2"],
    });

    const decoded = TribesCursor.decode(token);

    expect(Result.isSuccess(decoded) && decoded.success).toEqual({
      fingerprint: 7,
      key: [1, "Taku", "trb_01M9BT4N6HYTPMQXV0PV6DN1W2"],
    });
  });

  it.each([
    ["an empty string", ""],
    ["non-base64url characters", "not+valid/cursor!"],
    ["valid base64url that is not JSON", Base64Url.encode("{not json")],
    ["a JSON object instead of a tuple", Base64Url.encode(JSON.stringify({ tag: "seasons" }))],
    [
      "a cursor with another list's tag",
      TribesCursor.encode({ fingerprint: 7, key: [1, "Taku", "trb_123"] }),
    ],
    [
      "a cursor with another list's tag and matching arity",
      Base64Url.encode(JSON.stringify(["episodes", 7, 1, "eps_123"])),
    ],
    ["a cursor missing the trailing id", Base64Url.encode(JSON.stringify(["seasons", 7, 1]))],
    [
      "a cursor with extra tuple elements",
      Base64Url.encode(JSON.stringify(["seasons", 7, 1, "szn_123", "extra"])),
    ],
    [
      "a cursor with a wrong sort-key type",
      Base64Url.encode(JSON.stringify(["seasons", 7, "1", "szn_123"])),
    ],
    [
      "a cursor with a non-positive integer sort key",
      Base64Url.encode(JSON.stringify(["seasons", 7, 0, "szn_123"])),
    ],
    [
      "a cursor without a query fingerprint",
      Base64Url.encode(JSON.stringify(["seasons", 1, "szn_123"])),
    ],
    ["a cursor with an empty id", Base64Url.encode(JSON.stringify(["seasons", 7, 1, ""]))],
  ] as const)("rejects %s", (_, invalid) => {
    const decoded = SeasonsCursor.decode(invalid);

    expect(Result.isFailure(decoded)).toBe(true);
  });
});

describe("paginate", () => {
  const items = [
    { number: 1, id: "szn_1" },
    { number: 2, id: "szn_2" },
    { number: 3, id: "szn_3" },
  ] as const;

  it("slices lookahead rows and emits a cursor for the last returned item", () => {
    const page = paginate(items, 2, SeasonsCursor, 7, (item) => [item.number, item.id] as const);

    expect(page.data).toEqual([
      { number: 1, id: "szn_1" },
      { number: 2, id: "szn_2" },
    ]);
    expect(page.nextCursor).toBe(SeasonsCursor.encode({ fingerprint: 7, key: [2, "szn_2"] }));
  });

  it("sets nextCursor to null when rows do not exceed limit", () => {
    const page = paginate(items, 3, SeasonsCursor, 7, (item) => [item.number, item.id] as const);

    expect(page.data).toEqual(items);
    expect(page.nextCursor).toBeNull();
  });

  it("returns an empty page with null nextCursor for empty input", () => {
    const page = paginate(
      [],
      2,
      SeasonsCursor,
      7,
      (item: { number: number; id: string }) => [item.number, item.id] as const,
    );

    expect(page).toEqual({ data: [], nextCursor: null });
  });
});

describe("queryFingerprint", () => {
  const base = queryFingerprint({ limit: 1, name: "rob", isReturnee: true });

  it("ignores page position, parameter order, absent parameters and a spelled-out default order", () => {
    const cursor = { fingerprint: 1, key: ["Rob", "cst_1"] };

    expect(
      queryFingerprint({
        isReturnee: true,
        name: "rob",
        season: undefined,
        limit: 3,
        cursor,
        order: "asc",
      }),
    ).toBe(base);
  });

  it.each([
    ["another filter value", { limit: 1, name: "bob", isReturnee: true }],
    ["a missing filter", { limit: 1, name: "rob" }],
    ["another order", { limit: 1, name: "rob", isReturnee: true, order: "desc" }],
  ] as const)("changes with %s", (_, query) => {
    expect(queryFingerprint(query)).not.toBe(base);
  });
});

describe("limit helpers and listResponse", () => {
  it("defaults omitted limit to 50 and computes limit + 1 lookahead fetch", () => {
    expect(resolveLimit(undefined)).toBe(DEFAULT_LIST_LIMIT);
    expect(resolveLimit(10)).toBe(10);
    expect(fetchLimit(10)).toBe(11);
  });

  it("builds a typed { data, nextCursor } envelope schema", () => {
    const StringList = listResponse("StringList", Schema.String);

    const decoded = Schema.decodeResult(StringList)({
      data: ["a", "b"],
      nextCursor: null,
    });

    expect(Result.isSuccess(decoded) && decoded.success).toEqual({
      data: ["a", "b"],
      nextCursor: null,
    });
  });
});

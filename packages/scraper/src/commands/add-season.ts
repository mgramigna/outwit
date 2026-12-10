import { PositiveInt } from "@outwit/domain";
import { Console, Effect, Schema } from "effect";
import { Argument, Command } from "effect/cli";
import { type ManifestError, SeasonManifestExistsError, type WikiClientError } from "../errors.ts";
import { Manifests } from "../manifest.ts";
import { SeasonManifest, SeasonManifestPage } from "../schema.ts";
import { WikiClient } from "../wiki/client.ts";

export interface AddSeasonInput {
  readonly season: number;
  readonly title: string;
}

export const addSeason = Effect.fn("Scraper.addSeason")(function* (
  input: AddSeasonInput,
): Effect.fn.Return<
  string,
  SeasonManifestExistsError | ManifestError | WikiClientError,
  Manifests | WikiClient
> {
  const manifests = yield* Manifests;
  const wikiClient = yield* WikiClient;

  const exists = yield* manifests.seasonExists(input.season);

  if (exists) {
    return yield* new SeasonManifestExistsError({
      season: input.season,
      path: manifests.seasonPath(input.season),
    });
  }

  const epguideTitle = `Template:S${input.season}epguide`;
  const votetableTitle = `Template:S${input.season}votetable`;

  const resolved = yield* wikiClient.resolvePages([input.title, epguideTitle, votetableTitle]);

  const seasonPage = resolved[0];
  const epguidePage = resolved[1];
  const votetablePage = resolved[2];

  if (seasonPage === undefined || epguidePage === undefined || votetablePage === undefined) {
    return yield* Effect.die("resolvePages returned fewer pages than requested");
  }

  const manifest = SeasonManifest.make({
    season: input.season,
    pages: [
      SeasonManifestPage.make({
        role: "season",
        title: seasonPage.title,
        pageId: seasonPage.pageId,
        revId: seasonPage.revId,
        sha1: seasonPage.sha1,
        revTimestamp: seasonPage.revTimestamp,
      }),
      SeasonManifestPage.make({
        role: "epguide",
        title: epguidePage.title,
        pageId: epguidePage.pageId,
        revId: epguidePage.revId,
        sha1: epguidePage.sha1,
        revTimestamp: epguidePage.revTimestamp,
      }),
      SeasonManifestPage.make({
        role: "votetable",
        title: votetablePage.title,
        pageId: votetablePage.pageId,
        revId: votetablePage.revId,
        sha1: votetablePage.sha1,
        revTimestamp: votetablePage.revTimestamp,
      }),
    ],
  });

  const writtenPath = yield* manifests.writeSeason(manifest);

  yield* Console.log(
    `Added Season ${input.season} (${seasonPage.title}, rev ${seasonPage.revId}) -> ${writtenPath}`,
  );

  return writtenPath;
});

const seasonArg = Argument.Int("season").pipe(
  Argument.withSchema(PositiveInt),
  Argument.withDescription("Season number (e.g. 1, 45)"),
);

const titleArg = Argument.String("title").pipe(
  Argument.withSchema(Schema.NonEmptyString),
  Argument.withDescription("Survivor wiki page title for the Season"),
);

export const addSeasonCommand = Command.make(
  "add-season",
  {
    season: seasonArg,
    title: titleArg,
  },
  (config) => addSeason(config).pipe(Effect.asVoid),
).pipe(
  Command.withDescription(
    "Resolve a Season page and its epguide/votetable templates and write its revision manifest",
  ),
);

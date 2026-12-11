import { NonNegativeInt, PositiveInt } from "@outwit/domain";
import { Schema } from "effect";
import { SeasonIssue, SeasonNotice } from "./assemble/schema.ts";
import { formatFindingSource, formatSurvivoRLocation } from "./check/schema.ts";
import { formatAcknowledgementSubject } from "./overrides/schema.ts";

export const PublishedSeasonSummary = Schema.Struct({
  status: Schema.tag("published"),
  season: PositiveInt,
  title: Schema.NullOr(Schema.NonEmptyString),
  appearances: NonNegativeInt,
  episodes: NonNegativeInt,
  tribes: NonNegativeInt,
  phases: NonNegativeInt,
  tribalCouncils: NonNegativeInt,
  votes: NonNegativeInt,
  exits: NonNegativeInt,
  juryVotes: NonNegativeInt,
  notices: Schema.Array(SeasonNotice),
  survivorSha: Schema.NonEmptyString,
  // survivoR's last Episode of the Season; later Episodes were published unchecked by survivoR.
  survivorCheckedThroughEpisode: NonNegativeInt,
});

export interface PublishedSeasonSummary extends Schema.Schema.Type<typeof PublishedSeasonSummary> {}

export const KeptSeasonSummary = Schema.Struct({
  status: Schema.tag("kept"),
  season: PositiveInt,
  title: Schema.NullOr(Schema.NonEmptyString),
  issues: Schema.NonEmptyArray(SeasonIssue),
});

export interface KeptSeasonSummary extends Schema.Schema.Type<typeof KeptSeasonSummary> {}

export const BlockedSeasonSummary = Schema.Struct({
  status: Schema.tag("blocked"),
  season: PositiveInt,
  title: Schema.NullOr(Schema.NonEmptyString),
  issues: Schema.NonEmptyArray(SeasonIssue),
});

export interface BlockedSeasonSummary extends Schema.Schema.Type<typeof BlockedSeasonSummary> {}

export const LeftOutSeasonSummary = Schema.Struct({
  status: Schema.tag("left_out"),
  season: PositiveInt,
  reason: Schema.NonEmptyString,
});

export interface LeftOutSeasonSummary extends Schema.Schema.Type<typeof LeftOutSeasonSummary> {}

export const BuildSeasonSummary = Schema.Union([
  PublishedSeasonSummary,
  KeptSeasonSummary,
  BlockedSeasonSummary,
  LeftOutSeasonSummary,
]).pipe(Schema.toTaggedUnion("status"));

export type BuildSeasonSummary = typeof BuildSeasonSummary.Type;

export const BuildReport = Schema.Struct({
  seasons: Schema.Array(BuildSeasonSummary),
  publishedCount: NonNegativeInt,
  keptCount: NonNegativeInt,
  blockedCount: NonNegativeInt,
  leftOutCount: NonNegativeInt,
  castawayCount: NonNegativeInt,
  reportPath: Schema.NonEmptyString,
});

export interface BuildReport extends Schema.Schema.Type<typeof BuildReport> {}

export const formatSeasonIssue = (issue: SeasonIssue): string => {
  switch (issue.kind) {
    case "source":
      return `[${issue.stage}:${issue.errorKind}] ${issue.page} @ rev ${issue.revId} (${issue.cell}): ${issue.detail}`;

    case "validation":
      return `[validation] ${issue.path}: ${issue.message}`;

    case "finding":
      return `[check:${issue.check}] (${formatAcknowledgementSubject(issue.subject)}) ${issue.fact} — ours: ${JSON.stringify(issue.ours)} (${formatFindingSource(issue.oursSource)}) vs other: ${JSON.stringify(issue.other)} (${formatFindingSource(issue.otherSource)})`;

    case "survivor":
      return `[survivor:${issue.errorKind}] ${formatSurvivoRLocation(issue)}: ${issue.detail}`;
  }
};

export const formatSurvivoRCoverage = (entry: PublishedSeasonSummary): string =>
  `survivoR-checked through Episode ${entry.survivorCheckedThroughEpisode}`;

const statusLabel = (entry: BuildSeasonSummary): string =>
  entry.status === "left_out" ? "left out" : entry.status;

const summaryDetails = (entry: BuildSeasonSummary): string => {
  switch (entry.status) {
    case "published": {
      const namePrefix = entry.title === null ? "" : `${entry.title} — `;

      const noticeSuffix = entry.notices.length > 0 ? `, ${entry.notices.length} notice(s)` : "";

      return `${namePrefix}${entry.appearances} appearances, ${entry.episodes} episodes, ${entry.tribalCouncils} councils, ${entry.exits} exits, ${entry.juryVotes} jury votes, ${formatSurvivoRCoverage(entry)}${noticeSuffix}`;
    }

    case "kept":
    case "blocked": {
      const first = formatSeasonIssue(entry.issues[0]);

      return entry.issues.length === 1
        ? `1 issue — ${first}`
        : `${entry.issues.length} issues — ${first}`;
    }

    case "left_out":
      return entry.reason;
  }
};

export const formatSummaryTable = (report: BuildReport): string => {
  const lines: Array<string> = [];

  if (report.seasons.length === 0) {
    lines.push("No Seasons to build (no revision manifests found).");
  } else {
    const rows = report.seasons.map((entry) => ({
      season: String(entry.season),
      status: statusLabel(entry),
      details: summaryDetails(entry),
    }));

    const seasonWidth = Math.max("Season".length, ...rows.map((row) => row.season.length));
    const statusWidth = Math.max("Status".length, ...rows.map((row) => row.status.length));

    lines.push(`${"Season".padEnd(seasonWidth)} | ${"Status".padEnd(statusWidth)} | Details`);
    lines.push(`${"-".repeat(seasonWidth)}-+-${"-".repeat(statusWidth)}-+-${"-".repeat(40)}`);

    for (const row of rows) {
      lines.push(
        `${row.season.padEnd(seasonWidth)} | ${row.status.padEnd(statusWidth)} | ${row.details}`,
      );
    }
  }

  lines.push("");
  lines.push(
    `Summary: ${report.publishedCount} published, ${report.keptCount} kept, ${report.blockedCount} blocked, ${report.leftOutCount} left out (${report.castawayCount} castaway(s) written).`,
  );
  lines.push(`Report written to ${report.reportPath}`);

  return lines.join("\n");
};

const escapeMarkdownCell = (value: string): string =>
  value.replace(/\|/g, "\\|").replace(/\n/g, " ");

const appendIssueSeasonsSection = (
  lines: Array<string>,
  heading: string,
  entries: ReadonlyArray<KeptSeasonSummary | BlockedSeasonSummary>,
): void => {
  if (entries.length === 0) {
    return;
  }

  lines.push(heading, "");

  for (const entry of entries) {
    const subheading =
      entry.title === null
        ? `### Season ${entry.season}`
        : `### Season ${entry.season}: ${entry.title}`;

    lines.push(subheading, "");

    for (const issue of entry.issues) {
      if (issue.kind === "finding") {
        lines.push(
          `- **[check:${issue.check}]** (\`${formatAcknowledgementSubject(issue.subject)}\`) ${issue.fact}`,
        );
        lines.push(
          `  - **Ours:** \`${JSON.stringify(issue.ours)}\` (${formatFindingSource(issue.oursSource)})`,
        );
        lines.push(
          `  - **Other:** \`${JSON.stringify(issue.other)}\` (${formatFindingSource(issue.otherSource)})`,
        );
      } else {
        lines.push(`- ${formatSeasonIssue(issue)}`);
      }
    }

    lines.push("");
  }
};

export const formatMarkdownReport = (report: BuildReport): string => {
  const lines: Array<string> = [
    "# Scraper Build Report",
    "",
    `- **Published:** ${report.publishedCount}`,
    `- **Kept:** ${report.keptCount}`,
    `- **Blocked:** ${report.blockedCount}`,
    `- **Left out:** ${report.leftOutCount}`,
    `- **Castaways written:** ${report.castawayCount}`,
    "",
  ];

  if (report.seasons.length === 0) {
    lines.push("No Seasons were attempted (no revision manifests found).");
    lines.push("");

    return lines.join("\n");
  }

  lines.push("| Season | Status | Details |");
  lines.push("| --- | --- | --- |");

  for (const entry of report.seasons) {
    lines.push(
      `| ${entry.season} | ${statusLabel(entry)} | ${escapeMarkdownCell(summaryDetails(entry))} |`,
    );
  }

  lines.push("");

  const published = report.seasons.filter((entry) => entry.status === "published");

  if (published.length > 0) {
    lines.push("## Published Seasons", "");

    for (const entry of published) {
      const heading =
        entry.title === null
          ? `### Season ${entry.season}`
          : `### Season ${entry.season}: ${entry.title}`;

      lines.push(heading, "");
      lines.push(
        `- Appearances: ${entry.appearances}, Episodes: ${entry.episodes}, Tribes: ${entry.tribes}, Phases: ${entry.phases}, Tribal Councils: ${entry.tribalCouncils}, Votes: ${entry.votes}, Exits: ${entry.exits}, Jury Votes: ${entry.juryVotes}`,
      );
      lines.push(`- ${formatSurvivoRCoverage(entry)} (survivoR @ ${entry.survivorSha})`);

      for (const notice of entry.notices) {
        lines.push(
          `- Notice [${notice.kind}] (${notice.page} @ rev ${notice.revId}): ${notice.detail}`,
        );
      }

      lines.push("");
    }
  }

  const kept = report.seasons.filter((entry) => entry.status === "kept");

  appendIssueSeasonsSection(lines, "## Kept Seasons", kept);

  const blocked = report.seasons.filter((entry) => entry.status === "blocked");

  appendIssueSeasonsSection(lines, "## Blocked Seasons", blocked);

  const leftOut = report.seasons.filter((entry) => entry.status === "left_out");

  if (leftOut.length > 0) {
    lines.push("## Left Out Seasons", "");

    for (const entry of leftOut) {
      lines.push(`- Season ${entry.season}: ${entry.reason}`);
    }

    lines.push("");
  }

  return lines.join("\n");
};

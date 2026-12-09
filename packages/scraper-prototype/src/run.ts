// PROTOTYPE (#44): `bun src/run.ts [season…]` — extract → assemble → overrides → validateDataset, per Season,
// against the cached pages in manifest.json. Writes the assembled JSON to .cache/prototype-out/ (gitignored).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { Result } from "effect";
import { validateDataset } from "@outwit/domain";
import { assemble } from "./assemble.ts";
import { extractCast, extractEpisodes, extractSeason, extractVoteTable, type ExtractIssue } from "./extract.ts";
import { OVERRIDES } from "./overrides.ts";

const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url), "utf8"));
const load = (rev: number) => readFile(new URL(`../../../.cache/wiki/${rev}.html`, import.meta.url), "utf8");
const OUT = new URL("../../../.cache/prototype-out/", import.meta.url);
await mkdir(OUT, { recursive: true });

const wanted = process.argv.slice(2).map(Number);
for (const n of wanted.length ? wanted : Object.keys(manifest).map(Number)) {
  const [page, ep, vt] = manifest[n];
  const extractIssues: Array<ExtractIssue> = [];
  const seasonHtml = await load(page.revisionId);
  const extracted = {
    number: n,
    season: extractSeason(seasonHtml, page.title),
    cast: extractCast(seasonHtml, extractIssues),
    episodes: extractEpisodes(await load(ep.revisionId), extractIssues),
    votes: extractVoteTable(await load(vt.revisionId), extractIssues),
  };
  const { castaways, seasonFile, issues } = assemble(extracted, OVERRIDES[n]);
  await writeFile(new URL(`${n}.json`, OUT), JSON.stringify(seasonFile, null, 2));
  const result = validateDataset([
    { path: "castaways.json", content: { castaways } },
    { path: `seasons/${n}.json`, content: seasonFile },
  ]);
  const s = seasonFile;
  console.log(`\n=== Season ${n}: ${page.title}  (${manifest[n].map((p: any) => `${p.title}@${p.revisionId}`).join(", ")})`);
  console.log(`rows: ${extracted.cast.length} cast, ${extracted.episodes.length} episodes, ${extracted.votes.columns.length} vote columns, ${extracted.votes.voters.length} voters`);
  console.log(`dataset: ${s.appearances.length} appearances, ${s.tribes.length} tribes, ${s.phases.length} phases, ${s.tribeMemberships.length} memberships, ${s.tribalCouncils.length} councils, ${s.tribalCouncils.reduce((a: number, c: any) => a + c.votes.length, 0)} votes, ${s.exits.length} exits, ${s.finalTribalCouncil?.juryVotes.length ?? 0} jury votes`);
  for (const i of extractIssues) console.log(`  extract[${i.table}] ${i.where}: ${i.message}`);
  for (const i of issues) console.log(`  assemble[${i.kind}] ${i.where}: ${i.message}`);
  if (Result.isSuccess(result)) console.log("  VALID");
  else for (const v of result.failure.violations) console.log(`  validate: ${v.path.replace(/^seasons\/\d+\.json\.?/, "")}: ${v.message}`);
}

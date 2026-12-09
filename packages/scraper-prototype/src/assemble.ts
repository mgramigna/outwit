// PROTOTYPE (#44): `assemble` — pure, extracted rows → the dataset's authored JSON shape (castaways + one Season file).
// Untyped JSON on purpose: the domain validator is what decides whether it holds.
import { createHash } from "node:crypto";
import type { CastRow, Departure, EpisodeRow, FinishBlock, SeasonFacts, VoteColumn, VoteTable } from "./extract.ts";

export interface Extracted {
  readonly number: number;
  readonly season: SeasonFacts;
  readonly cast: ReadonlyArray<CastRow>;
  readonly episodes: ReadonlyArray<EpisodeRow>;
  readonly votes: VoteTable;
}

/** Season-specific knowledge the tables can't give, applied during assembly (see overrides.ts). */
export interface Overrides {
  /** Phase label (as in the cast table) → Episode number it starts in, when the vote table has no such phase. */
  readonly phaseStarts?: Readonly<Record<string, number>>;
  /** Voted Out markers that are a council of their own with no Exit (S7's Outcast vote), not a revote round. */
  readonly councilMarkers?: ReadonlyArray<string>;
}

export interface AssembleIssue {
  readonly kind: "parser" | "source" | "domain";
  readonly where: string;
  readonly message: string;
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
// Deterministic stand-in for minted ULIDs: ID policy across re-scrapes is #43's question, not this prototype's.
export function id(prefix: string, ...key: Array<string | number>): string {
  const bytes = createHash("sha256").update(key.join("\u0000")).digest();
  let body = "0";
  for (let i = 0; i < 25; i++) body += CROCKFORD[bytes[i]! % 32];
  return `${prefix}_${body}`;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function isoDate(text: string | null | undefined): string | null {
  const m = text?.trim().match(/^([A-Z][a-z]+) (\d{1,2}), (\d{4})$/);
  if (!m) return null;
  const month = MONTHS.indexOf(m[1]!) + 1;
  return month ? `${m[3]}-${String(month).padStart(2, "0")}-${m[2]!.padStart(2, "0")}` : null;
}

const normPhase = (label: string) => label.toLowerCase().replace(/\s*tribes?$/, "").trim();
const isTally = (t: string) => /^\d+(-\d+)+$/.test(t.trim());
const REVOTE_MARKERS = new Set(["Tie", "Deadlock", "Null"]);

export function assemble(x: Extracted, overrides: Overrides = {}) {
  const issues: Array<AssembleIssue> = [];
  const issue = (kind: AssembleIssue["kind"], where: string, message: string) => issues.push({ kind, where, message });
  const n = x.number;

  // ---- Season
  const [filmStart, filmEnd] = (x.season.filming ?? "").split(/\s+-\s+/);
  const [premiere, finale] = (x.season.run ?? "").split(/\s+-\s+/);
  const season = {
    id: id("szn", n),
    number: n,
    title: x.season.title.replace(/^Survivor(?: \d+)?: /, ""),
    location: x.season.location,
    filmingStart: isoDate(filmStart),
    filmingEnd: isoDate(filmEnd),
    premiereDate: isoDate(premiere),
    finaleDate: isoDate(finale),
    dayCount: x.season.days,
  };

  // ---- Episodes. A trailing "Reunion" row is in the numbered list (7, 27, 50 at these revisions), but the
  // Glossary says a reunion-only broadcast is not an Episode. A general pattern, so a parser rule, not an override.
  const reunions = x.episodes.filter((e) => /^Reunion$/i.test(e.title ?? "") && e.departures.length === 0);
  for (const r of reunions) issue("parser", `episode ${r.number}`, `dropped "Reunion" row from the numbered Episode list`);
  const episodes = x.episodes.filter((e) => !reunions.includes(e)).map((e) => ({
    id: id("epi", n, e.number),
    number: e.number,
    title: e.title,
    airDate: isoDate(e.airDate),
    // No Day range exists anywhere in the tables (#39).
    firstDay: null,
    lastDay: null,
  }));
  const episodeId = (num: number) => {
    if (!x.episodes.some((e) => e.number === num)) issue("source", `episode ${num}`, "vote table names an Episode the episode guide lacks");
    return id("epi", n, num);
  };

  // ---- Castaways + Appearances (identity is the wiki page title; real identity is #43's question)
  const castaways = x.cast.map((r) => ({ id: id("cst", r.page), name: r.page, birthDate: null }));
  const appearanceId = (page: string) => id("apr", n, page);
  const appearances = x.cast.map((r) => ({
    id: appearanceId(r.page),
    castawayId: id("cst", r.page),
    // The cast table has the page title, not a Billed name (#39).
    billedName: r.page,
    age: r.age,
    hometown: r.hometown,
    occupation: r.occupation,
  }));
  const castPages = new Set(x.cast.map((r) => r.page));

  // ---- Short-name resolution: the Voted Out row's image links map short name → page.
  const shortToPage = new Map<string, string>();
  for (const c of x.votes.columns) {
    if (!c.votedOut.page || c.votedOut.marker) continue;
    const prev = shortToPage.get(c.votedOut.text);
    if (prev && prev !== c.votedOut.page) issue("source", `vote column ${c.col}`, `"${c.votedOut.text}" links both ${prev} and ${c.votedOut.page}`);
    shortToPage.set(c.votedOut.text, c.votedOut.page);
    if (!castPages.has(c.votedOut.page)) issue("source", `vote column ${c.col}`, `Voted Out links "${c.votedOut.page}", not a cast-table page (redirect?)`);
  }
  const resolve = (short: string, where: string): string | null => {
    const page = shortToPage.get(short.trim());
    if (page) return appearanceId(page);
    issue("parser", where, `short name "${short}" resolves to no Appearance`);
    return null;
  };

  // ---- Tribes (from the cast table's tribebox cells; slug is identity, name and colour from the cell)
  const tribesBySlug = new Map<string, { id: string; name: string; color: string | null }>();
  for (const r of x.cast)
    for (const t of r.tribes)
      if (t.slug && !tribesBySlug.has(t.slug)) tribesBySlug.set(t.slug, { id: id("trb", n, t.slug), name: t.name ?? t.slug, color: t.color });
  const tribes = [...tribesBySlug.values()];

  // ---- Phases: labels from the cast table, start Episodes from the vote table's phase header row.
  const phaseLabels = x.cast[0]?.tribes.map((t) => t.phaseLabel) ?? [];
  const phases = phaseLabels.flatMap((label, i) => {
    const first = x.votes.columns.find((c) => normPhase(c.phaseLabel) === normPhase(label));
    const start = overrides.phaseStarts?.[label] ?? first?.episode;
    if (start === undefined) {
      issue("source", `phase "${label}"`, "cast-table phase has no columns in the vote table and no override");
      return [];
    }
    return [{ _label: label, id: id("phs", n, label), ordinal: i + 1, kind: i === 0 ? "original" : /merged/i.test(label) ? "merged" : "swap", startEpisodeId: episodeId(start), startDay: null }];
  });
  const phaseIdByLabel = new Map(phases.map((p) => [p._label, p.id]));

  // ---- Tribe Memberships: one per cast row per phase with a tribe cell.
  const tribeMemberships = x.cast.flatMap((r) =>
    r.tribes.flatMap((t) => {
      const phaseId = phaseIdByLabel.get(t.phaseLabel);
      if (!t.slug || !phaseId) return [];
      return [{ id: id("mbr", n, r.page, t.phaseLabel), appearanceId: appearanceId(r.page), phaseId, tribeId: tribesBySlug.get(t.slug)!.id, startEpisodeId: null, startDay: null }];
    }),
  );

  // ---- Departure lookups from the episode guide, for Exit kind and Day.
  const departureFor = (episode: number, short: string, side: boolean): Departure | undefined =>
    x.episodes.find((e) => e.number === episode)?.[side ? "sideDepartures" : "departures"].find((d) => d.names.includes(short));
  const dayOf = (blocks: ReadonlyArray<FinishBlock> | undefined) => blocks?.find((b) => b.day !== null)?.day ?? null;

  // ---- Councils, Votes and Exits: walk the vote table's columns left to right.
  // The jury block's Episode, not the guide's last row: S50's guide lists a 14th (reunion) row.
  const lastEpisode = x.votes.columns.find((c) => c.isJury)?.episode ?? Math.max(...x.episodes.map((e) => e.number));
  const rounds: Array<Array<VoteColumn>> = [];
  for (const c of x.votes.columns) {
    if (c.isJury) continue;
    const prev = rounds.at(-1);
    if (prev && prev[0]!.tallyId === c.tallyId) prev.push(c);
    else rounds.push([c]);
  }

  const tribalCouncils: Array<any> = [];
  const exits: Array<any> = [];
  let open: { council: any; round: number } | null = null;
  let flushedThrough = 0;
  function flushSideDepartures(throughEpisode: number) {
    for (const e of x.episodes) {
      if (e.number <= flushedThrough || e.number > throughEpisode) continue;
      for (const dep of e.sideDepartures) {
        const events = dep.finish.flatMap((b) => b.events);
        if (events.some((ev) => ev.kind === "returned") || events.length === 0) continue;
        if (dep.names.length > 1) issue("domain", `ep ${e.number}`, `${dep.names.length} leave at once (${dep.names.join(", ")}): Exit order among them is not in the source`);
        for (const name of dep.names)
          addExit(resolve(name, `ep ${e.number} side`), events.some((ev) => ev.kind === "quit") ? "quit" : "other", e.number, dayOf(dep.finish), null, "side");
      }
    }
    flushedThrough = Math.max(flushedThrough, throughEpisode);
  }
  const colIndex = new Map(x.votes.columns.map((c, i) => [c.col, i]));

  const addExit = (appearance: string | null, kind: string, episode: number, day: number | null, council: any | null, why: string) => {
    if (!appearance) return;
    exits.push({ id: id("ext", n, exits.length + 1), appearanceId: appearance, order: exits.length + 1, kind, episodeId: episodeId(episode), day, tribalCouncilId: council?.id ?? null, _why: why });
    if (council && council.day === null) council.day = day;
  };

  for (const round of rounds) {
    const head = round[0]!;
    const ci = colIndex.get(head.col)!;
    const where = `ep ${head.episode} col ${head.col} "${head.votedOut.text}"`;

    // 1. Side departures (RI duel losers, EoE return-challenge losers, quitting RI/EoE) come from the episode
    //    guide's Redemption Island / Edge of Extinction columns, placed before the Episode's first council.
    //    Not from the vote table: its "Eliminated" status cell can't tell S27 Katie's rock draw from her RI
    //    duel loss when the two are adjacent.
    flushSideDepartures(head.episode);

    // 2. This column's round.
    const marker = head.votedOut.marker || overrides.councilMarkers?.includes(head.votedOut.text) ? head.votedOut.text : null;
    if (marker && overrides.councilMarkers?.includes(marker)) {
      open = null;
      const council = { id: id("tc", n, tribalCouncils.length + 1), number: tribalCouncils.length + 1, episodeId: episodeId(head.episode), day: null, tribeIds: [] as Array<string>, votes: [] as Array<any> };
      tribalCouncils.push(council);
      addVotes(council, 1, head, where);
      issue("domain", where, `"${marker}" is a council with no Exit (override)`);
      continue;
    }
    if (marker && !REVOTE_MARKERS.has(marker)) {
      issue("parser", where, `unknown round marker "${marker}"`);
      continue;
    }
    const hasBallots = x.votes.voters.some((v) => v.cells[ci]?.some((c) => c.kind === "vote"));
    const continuing = open !== null && open.council.episodeId === episodeId(head.episode);
    let council: any = null;
    let roundNo = 1;
    if (continuing) {
      council = open!.council;
      roundNo = open!.round + 1;
    } else if (hasBallots) {
      council = { id: id("tc", n, tribalCouncils.length + 1), number: tribalCouncils.length + 1, episodeId: episodeId(head.episode), day: null, tribeIds: [] as Array<string>, votes: [] as Array<any> };
      tribalCouncils.push(council);
    }
    if (council && hasBallots) addVotes(council, roundNo, head, where);
    if (marker) {
      // Null and Deadlock rounds have no Exit; the chain continues into the next column.
      open = { council: council ?? open!.council, round: roundNo };
      continue;
    }
    open = null;

    // 3. Exits named by this round (two for a one-council double boot).
    const tally = head.tally.trim();
    for (const c of round) {
      for (const short of c.votedOut.text.split(/\s*&\s*/)) {
        const dep = departureFor(c.episode, short, false);
        const events = dep?.finish.flatMap((b) => b.events) ?? [];
        let kind: string;
        if (isTally(tally)) kind = "voted_out";
        else if (/^(Lottery|Tiebreaker)$/.test(tally)) kind = continuing ? "rock_draw" : "other";
        else if (/^No vote$/i.test(tally)) {
          if (events.some((e) => e.kind === "quit")) kind = "quit";
          else if (events.some((e) => e.kind === "evacuated")) kind = "medevac";
          else if (events.some((e) => e.kind === "eliminated") && c.episode === lastEpisode) {
            kind = "fire_making";
            issue("parser", where, `"Eliminated (no vote)" in the final Episode read as fire-making: the tables never say so (#39)`);
          } else {
            kind = "other";
            issue("domain", where, `no Exit kind for "${dep?.finish.map((b) => b.raw).join(" § ") ?? tally}"`);
          }
        } else {
          kind = "other";
          issue("parser", where, `unknown Vote-row value "${tally}"`);
        }
        const day = dayOf(dep?.finish);
        if (!dep) issue("source", where, `${short} leaves in the vote table but not in the episode guide's Episode ${c.episode}`);
        // A "No vote" exit is not at a Tribal Council (quit, medevac, switch, fire-making).
        addExit(resolve(short, where), kind, c.episode, day, /^No vote$/i.test(tally) ? null : council, "main");
      }
    }
  }

  function addVotes(council: any, round: number, column: VoteColumn, where: string) {
    const ci = colIndex.get(column.col)!;
    const groups = new Set<string>();
    for (const v of x.votes.voters) {
      // A voter who casts a ballot is in the game again (a Redemption/Extinction/Outcast returnee).
      for (const cell of v.cells[ci] ?? []) {
        if (cell.kind !== "vote") continue;
        if (cell.groupKey) groups.add(cell.groupKey);
        const targets = cell.target.split(/\s*&\s*/);
        if (targets.length > 1 && !issues.some((i) => i.where === where && /Double Duo/.test(i.message)))
          issue("domain", where, `ballots against a pair ("${cell.target}", Double Duo): one Vote per member doubles the tally`);
        for (const t of targets) {
          const target = resolve(t, where);
          const voter = resolve(v.name, where);
          if (!target) continue;
          council.votes.push({ id: id("vot", n, council.number, round, v.name, council.votes.length), round, voterId: voter, targetId: target, nullified: cell.nullified });
        }
      }
    }
    if (round === 1) {
      for (const g of groups) {
        const tribe = tribesBySlug.get(g);
        if (tribe) council.tribeIds.push(tribe.id);
        else if (g !== "none") issue("source", where, `ballot group "${g}" is not a cast-table Tribe`);
        else issue("domain", where, `a group that isn't a Tribe attended (split council)`);
      }
    }
  }

  flushSideDepartures(Number.POSITIVE_INFINITY);

  // ---- Final Tribal Council: the jury block in the last Episode.
  const juryCols = x.votes.columns.filter((c) => c.isJury);
  const winner = x.cast.find((r) => r.finish.some((b) => b.events.some((e) => e.kind === "sole_survivor")));
  let finalTribalCouncil: any = null;
  if (juryCols.length > 0 && winner) {
    const juryVotes: Array<any> = [];
    for (const v of x.votes.voters)
      juryCols.forEach((c) => {
        const cell = v.cells[colIndex.get(c.col)!]?.[0];
        if (cell?.kind !== "vote") return;
        const finalist = c.votedOut.page ? appearanceId(c.votedOut.page) : null;
        const juror = resolve(v.name, `jury col ${c.col}`);
        if (finalist && juror) juryVotes.push({ id: id("jvt", n, v.name), jurorId: juror, finalistId: finalist });
      });
    finalTribalCouncil = { id: id("ftc", n), episodeId: episodeId(juryCols[0]!.episode), day: x.season.days, winnerId: appearanceId(winner.page), juryVotes };
  } else issue("source", "jury", "no jury block or no Sole Survivor");

  // ---- Cross-check: exits per Appearance vs the cast table's Finish + return-status blocks.
  for (const r of x.cast) {
    const expected = [...r.finish, ...(r.returnStatus ?? [])].flatMap((b) => b.events).filter((e) => /^(voted_out|eliminated|quit|evacuated|switched|ejected)$/.test(e.kind)).length;
    const got = exits.filter((e) => e.appearanceId === appearanceId(r.page)).length;
    if (expected !== got) issue("parser", `cast ${r.page}`, `cast table implies ${expected} departure(s), assembled ${got}`);
  }

  const seasonFile = { ...season, episodes, tribes, phases: phases.map(({ _label, ...p }) => p), appearances, tribeMemberships, tribalCouncils, exits: exits.map(({ _why, ...e }) => e), finalTribalCouncil };
  return { castaways, seasonFile, issues };
}

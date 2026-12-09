// PROTOTYPE (#44), throwaway. Fetches Parsoid HTML for the three pages each Season needs, pinned by revision,
// into the gitignored `.cache/wiki/`. Writes `manifest.json` (titles + IDs only, no wiki content).
import { mkdir, writeFile, exists } from "node:fs/promises";
import { SEASONS } from "./seasons.ts";

const API = "https://survivor.fandom.com/api.php";
const UA = "survivor-table-prototype/0.1 (read-only research client)";
const CACHE = new URL("../../../.cache/wiki/", import.meta.url).pathname;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function api(params: Record<string, string>): Promise<any> {
  const url = `${API}?${new URLSearchParams({ format: "json", formatversion: "2", ...params })}`;
  const res = await fetch(url, { headers: { "User-Agent": UA, "Accept-Encoding": "gzip" } });
  if (res.status !== 200 || res.headers.get("cf-mitigated")) {
    throw new Error(`challenge or error ${res.status} for ${url}`);
  }
  await sleep(1100);
  return res.json();
}

await mkdir(CACHE, { recursive: true });
const titles = SEASONS.flatMap((s) => [s.page, `Template:S${s.number}epguide`, `Template:S${s.number}votetable`]);
const info = await api({ action: "query", redirects: "1", prop: "info", titles: titles.join("|") });
const redirects = new Map<string, string>(info.query.redirects?.map((r: any) => [r.from, r.to]) ?? []);
const byTitle = new Map<string, any>(info.query.pages.map((p: any) => [p.title, p]));

const manifest: Record<number, Array<{ title: string; pageId: number; revisionId: number }>> = {};
for (const s of SEASONS) {
  manifest[s.number] = [];
  for (const t of [s.page, `Template:S${s.number}epguide`, `Template:S${s.number}votetable`]) {
    const page = byTitle.get(redirects.get(t) ?? t);
    if (!page || page.missing) throw new Error(`missing page ${t}`);
    manifest[s.number]!.push({ title: page.title, pageId: page.pageid, revisionId: page.lastrevid });
    const file = `${CACHE}${page.lastrevid}.html`;
    if (await exists(file)) continue;
    const parsed = await api({ action: "parse", oldid: String(page.lastrevid), parsoid: "1", prop: "text" });
    await writeFile(file, parsed.parse.text);
    console.log(`fetched ${page.title} @ ${page.lastrevid}`);
  }
}
await writeFile(new URL("../manifest.json", import.meta.url), JSON.stringify(manifest, null, 2) + "\n");
console.log("manifest written");

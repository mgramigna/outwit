// PROTOTYPE (#44): `bun src/dump.ts <revisionId> [tableIndex]` prints the expanded grid of a cached page's table.
import { readFile } from "node:fs/promises";
import { dump, expandTable, loadDocument } from "./grid.ts";

const [revision, index = "0"] = process.argv.slice(2);
const html = await readFile(new URL(`../../../.cache/wiki/${revision}.html`, import.meta.url), "utf8");
const doc = loadDocument(html);
const tables = [...doc.querySelectorAll("table")].filter((t) => !t.parentElement?.closest("table"));
console.log(`${tables.length} top-level tables:`, tables.map((t) => t.getAttribute("class")).join(", "));
console.log(dump(expandTable(tables[Number(index)]!)));

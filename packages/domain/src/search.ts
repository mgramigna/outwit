// Case- and accent-insensitive form of a name or title, so "kaoh rong" finds "Kaôh Rōng". Stored text
// and search terms both go through it, because SQLite's LIKE only folds ASCII case. Letters that don't
// decompose into a base letter plus marks (e.g. "ø") stay as they are.
export function foldForSearch(value: string): string {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}

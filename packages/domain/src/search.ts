// Makes "kaoh rong" match "Kaôh Rōng". NFKD splits a letter from its accents so they can be dropped;
// letters with no such decomposition (e.g. "ø") stay as they are.
export function foldForSearch(value: string): string {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}

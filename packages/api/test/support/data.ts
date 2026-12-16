import castawayData from "../../../../data/castaways.json" with { type: "json" };
import borneo from "../../../../data/seasons/1.json" with { type: "json" };
import palau from "../../../../data/seasons/10.json" with { type: "json" };
import panama from "../../../../data/seasons/12.json" with { type: "json" };
import cookIslands from "../../../../data/seasons/13.json" with { type: "json" };
import australianOutback from "../../../../data/seasons/2.json" with { type: "json" };
import redemptionIsland from "../../../../data/seasons/22.json" with { type: "json" };
import philippines from "../../../../data/seasons/25.json" with { type: "json" };
import caramoan from "../../../../data/seasons/26.json" with { type: "json" };
import bloodVsWater from "../../../../data/seasons/27.json" with { type: "json" };
import ghostIsland from "../../../../data/seasons/36.json" with { type: "json" };
import edgeOfExtinction from "../../../../data/seasons/38.json" with { type: "json" };
import season42 from "../../../../data/seasons/42.json" with { type: "json" };
import season50 from "../../../../data/seasons/50.json" with { type: "json" };
import pearlIslands from "../../../../data/seasons/7.json" with { type: "json" };
import worldsApart from "../../../../data/seasons/30.json" with { type: "json" };

export {
  australianOutback,
  bloodVsWater,
  borneo,
  caramoan,
  cookIslands,
  edgeOfExtinction,
  ghostIsland,
  palau,
  panama,
  pearlIslands,
  philippines,
  redemptionIsland,
  season42,
  season50,
  worldsApart,
};

export const castaways = castawayData.castaways;

export function find<T>(rows: ReadonlyArray<T>, predicate: (row: T) => boolean): T {
  const row = rows.find(predicate);

  if (row === undefined) throw new Error("Expected row in scraped data");

  return row;
}

export const castaway = (name: string) => find(castaways, (row) => row.name === name);

export const appearance = (
  season: { appearances: ReadonlyArray<{ id: string; castawayId: string; billedName: string }> },
  billedName: string,
) => {
  const { id, castawayId } = find(season.appearances, (row) => row.billedName === billedName);

  return { id, castawayId, billedName };
};

export const episode = (
  season: { episodes: ReadonlyArray<{ id: string; number: number; title: string | null }> },
  number: number,
) => {
  const { id, title } = find(season.episodes, (row) => row.number === number);

  return { id, number, title };
};

export const council = (
  season: { tribalCouncils: ReadonlyArray<{ id: string; number: number }> },
  number: number,
) => {
  const { id } = find(season.tribalCouncils, (row) => row.number === number);

  return { id, number };
};

export const seasonSummary = ({
  id,
  number,
  title,
}: {
  id: string;
  number: number;
  title: string | null;
}) => ({ id, number, title });

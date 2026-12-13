import { energyMapAxes } from "./energyMapAxes";
import { verifiedCount } from "./readWithTimeout";
import { BANDS, OLD_ROLE_VALUES, ROLE_VALUES, bandQuery } from "./tasteProfile";

type Reading<T> = { value: T | null; stale: boolean };
type Counts = {
  total: Reading<number>;
  untagged: Reading<number>;
  energy: Reading<number[]>;
  second: Reading<number[]>;
  roles: Reading<Record<string, number>>;
  grid: Reading<number[][]>;
  tagCoverage: Reading<number>;
  energyCoverage: Reading<number>;
  secondCoverage: Reading<number>;
};

const fresh = <T>(value: T | null): Reading<T> => ({ value, stale: false });
const sum = (counts: number[]) => counts.reduce((total, count) => total + count, 0);

export async function readEnergyMap(
  profile: "dj" | "therapy",
  scope: string,
  request: (query: string, within?: string) => Promise<{ count: number }>,
): Promise<Counts> {
  const therapy = profile === "therapy";
  const axes = energyMapAxes(profile);
  const count = async (q: string, within = scope) => verifiedCount(await request(q, within));
  const read = <T>(value: Promise<T>) => value.catch(() => null);
  const [energy, second, roles, untagged, total, grid] = await Promise.all([
    read(Promise.all(
      (therapy ? Array.from({ length: 10 }, (_, i) => `energy:${i + 1}`) : BANDS.energy.map((_, i) => bandQuery("energy", i + 1)))
        .map(q => count(q)),
    )),
    read(Promise.all(
      (therapy ? Array.from({ length: 10 }, (_, i) => `valence:${i + 1}`) : BANDS.darkness.map((_, i) => bandQuery("darkness", i + 1)))
        .map(q => count(q)),
    )),
    read(therapy ? Promise.resolve({}) : Promise.all(
      [...ROLE_VALUES, ...OLD_ROLE_VALUES].map(async code => [code, await count(`role:${code}`)] as const),
    ).then(entries => Object.fromEntries(entries))),
    read(count("untagged")),
    // The total is the search itself (including a limit), without a second scope.
    read(count(scope, "")),
    read(Promise.all(axes.rows.bands.map(r => Promise.all(axes.cols.bands.map(c => count(axes.cellQuery(c, r))))))),
  ]);
  const ratio = (value: number | null) => total === null || value === null ? null : total === 0 ? 0 : value / total;
  return {
    energy: fresh(energy), second: fresh(second), roles: fresh(roles), grid: fresh(grid),
    total: fresh(total), untagged: fresh(untagged),
    tagCoverage: fresh(ratio(total === null || untagged === null ? null : total - untagged)),
    energyCoverage: fresh(ratio(energy === null ? null : sum(energy))),
    secondCoverage: fresh(ratio(second === null ? null : sum(second))),
  };
}

export function retainEnergyMap(previous: Counts | null, current: Counts): Counts {
  const keep = <T>(next: Reading<T>, old?: Reading<T>): Reading<T> =>
    next.value === null && old?.value != null ? { value: old.value, stale: true } : next;
  return {
    total: keep(current.total, previous?.total),
    untagged: keep(current.untagged, previous?.untagged),
    energy: keep(current.energy, previous?.energy),
    second: keep(current.second, previous?.second),
    roles: keep(current.roles, previous?.roles),
    grid: keep(current.grid, previous?.grid),
    tagCoverage: keep(current.tagCoverage, previous?.tagCoverage),
    energyCoverage: keep(current.energyCoverage, previous?.energyCoverage),
    secondCoverage: keep(current.secondCoverage, previous?.secondCoverage),
  };
}

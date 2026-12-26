import { segKey } from "../../lib/stripes";

type Pt = [number, number];
/** A stretch of road and whose it is: one day's colour, or several joined with "|". */
export interface Stretch {
  coords: Pt[];
  colors: string;
}

/**
 * The replay's roads, prepared once: pieces are numbered up front, so working out what the first `n` ways look like
 * is quick enough to do at every stop. `ways[i]` leads to stop i; null draws nothing here.
 */
export function roadsOf(ways: ({ coords: Pt[]; color: string } | null)[]) {
  const ids = new Map<string, number>();
  const numbered = ways.map((w) =>
    w?.coords.slice(1).map((p, i) => {
      const k = segKey(w.coords[i], p);
      let id = ids.get(k);
      if (id === undefined) ids.set(k, (id = ids.size));
      return id;
    }),
  );
  /** Every stretch travelled so far, each drawn once, in the colours of all the days that have used it by then. */
  return (n: number): Stretch[] => {
    const users: (string[] | undefined)[] = new Array(ids.size);
    for (let w = 0; w < n; w++)
      for (const id of numbered[w] ?? []) {
        const u = (users[id] ??= []);
        if (!u.includes(ways[w]!.color)) u.push(ways[w]!.color);
      }
    const names = new Map<string[], string>();
    const nameOf = (u: string[]) => names.get(u) ?? (names.set(u, [...u].sort().join("|")), names.get(u)!);
    const done = new Uint8Array(ids.size);
    const out: Stretch[] = [];
    for (let w = 0; w < n; w++) {
      const segs = numbered[w];
      if (!segs) continue;
      const { coords } = ways[w]!;
      let run: Stretch | null = null;
      segs.forEach((id, i) => {
        if (done[id]) return void (run = null);
        done[id] = 1;
        const colors = nameOf(users[id]!);
        if (run?.colors !== colors) out.push((run = { coords: [coords[i]], colors }));
        run.coords.push(coords[i + 1]);
      });
    }
    return out;
  };
}

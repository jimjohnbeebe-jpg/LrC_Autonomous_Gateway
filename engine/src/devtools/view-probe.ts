// What `npm run view:probe` (view-probe-cli.ts, GitHub issue #324) reads from its answers, apart so it is tested.

/** Whether exactly the photo `uuid` is selected, in a get_selection answer. */
export const selectionWas = (sel: { count: number; photos: Array<{ uuid?: string | undefined }> }, uuid: string): boolean => sel.count === 1 && sel.photos[0]?.uuid === uuid;

/** bridge.log's lines on a selection that did not hold, and its stalls in ms. */
export function viewLines(log: string): { did_not_hold: string[]; stalls_ms: number[] } {
  return {
    did_not_hold: log.split(/\r?\n/).filter((l) => l.includes("did not hold")),
    stalls_ms: [...log.matchAll(/stall-diag: stall (\d+) ms/g)].map((m) => Number(m[1])),
  };
}

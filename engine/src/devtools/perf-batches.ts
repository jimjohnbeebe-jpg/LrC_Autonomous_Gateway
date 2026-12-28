// `npm run perf:check -- --batches` (GitHub issue #369): how long a long list of file names and the metadata of many photos
// take, and how long a ping waits meanwhile. Read only, on the catalog that is open. The names are the catalog's own; when
// it has fewer, names it does not have fill the list, which Lightroom has to look for just the same.

import type { BridgeClient } from "../bridge/index.js";
import { CATALOG_READ_TIMEOUT_MS, MAX_PAGE, NAMES_PER_SEARCH, nameCriteria, readEvery } from "../library/index.js";

export const NAME_COUNTS = [100, 1000, 5000] as const;
export const PHOTO_COUNTS = [500, 3000] as const;
const PING_EVERY_MS = 1000;
export type Batch = { what: string; asked: number; done: number; ms: number; longest_ping_ms: number; pings: number; ping_errors: number };

/** `fn` timed, with a ping every second beside it; `fn` returns how many it did. */
export async function beside(client: BridgeClient, what: string, asked: number, fn: () => Promise<number>, every = PING_EVERY_MS): Promise<Batch> {
  let [longest, pings, errors, on] = [0, 0, 0, true];
  const pinging = (async () => {
    while (on) {
      const t = performance.now();
      try {
        await client.request("ping", {}, { timeoutMs: CATALOG_READ_TIMEOUT_MS });
        pings++;
      } catch {
        errors++;
      }
      longest = Math.max(longest, performance.now() - t);
      await new Promise((r) => setTimeout(r, every));
    }
  })();
  const t0 = performance.now();
  let [done, ms] = [0, 0];
  try {
    done = await fn();
    ms = Math.round(performance.now() - t0);
  } finally {
    on = false;
    await pinging;
  }
  return { what, asked, done, ms, longest_ping_ms: Math.round(longest), pings, ping_errors: errors };
}

export async function measureBatches(client: BridgeClient, say: (l: string) => void, r: Record<string, unknown>): Promise<void> {
  const listed: Array<{ uuid?: string | undefined; filename?: string | undefined }> = [];
  const most = Math.max(...NAME_COUNTS, ...PHOTO_COUNTS);
  for (let offset = 0, count = Infinity; offset < Math.min(count, most); offset += MAX_PAGE) {
    const page = await client.request("search_photos", { criteria: [], offset, limit: MAX_PAGE }, { timeoutMs: CATALOG_READ_TIMEOUT_MS });
    count = page.count;
    listed.push(...page.photos);
  }
  const own = [...new Set(listed.flatMap((p) => (p.filename ? [p.filename] : [])))];
  const uuids = listed.flatMap((p) => (p.uuid ? [p.uuid] : []));
  say(`Catalog: ${listed.length} photos read for this, ${own.length} different names. Reading only.`);
  const batches: Batch[] = [];
  const time = async (what: string, asked: number, fn: () => Promise<number>): Promise<void> => {
    const b = await beside(client, what, asked, fn);
    batches.push(b);
    say(`  ${what.padEnd(16)} ${String(asked).padStart(5)} asked, ${b.done} done in ${(b.ms / 1000).toFixed(1)} s; a ping took ${b.longest_ping_ms} ms at most (${b.pings} pings, ${b.ping_errors} failed)`);
  };
  for (const n of NAME_COUNTS) {
    const names = Array.from({ length: n }, (_, i) => own[i] ?? `AVG no such name ${i}.NEF`);
    await time("file names", n, async () => {
      for (let i = 0; i < n; i += NAMES_PER_SEARCH) {
        const criteria = [nameCriteria(names.slice(i, i + NAMES_PER_SEARCH))];
        await readEvery((offset, limit) => client.request("search_photos", { criteria, offset, limit }, { timeoutMs: CATALOG_READ_TIMEOUT_MS }));
      }
      return n;
    });
  }
  for (const n of PHOTO_COUNTS) {
    if (n > PHOTO_COUNTS[0] && uuids.length <= PHOTO_COUNTS[0]) break; // the same photos again
    await time("photos' metadata", n, async () => {
      const some = uuids.slice(0, n);
      for (const photo_uuid of some) await client.request("get_metadata", { photo_uuid });
      return some.length;
    });
  }
  r["batches"] = batches;
}

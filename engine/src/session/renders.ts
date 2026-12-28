// The renders of an edit, kept in memory so that any pass can be looked at again (issue #407): each pass's last
// render (io.ts recordPass) and each photo's render before pass 0 (pass0.ts, variants.ts). Never on disk, and gone with
// the engine or at the next session (manager.ts) [stated: Jim, issue #407: "On its own in memory"].

import type { PassEntry } from "../log/index.js";

/** The JPEG bytes one edit may keep. 16 passes on three copies at 1 MB a render is 48 MB [inference: a 1600 px JPEG at quality 75 is well under 1 MB]. */
export const RENDERS_LIMIT_BYTES = 64 * 1024 * 1024;

export type PassRef = number | "original";
type Photo = PassEntry["target"];
export type KeptRender = { target: Photo; pass: PassRef; jpeg: Buffer; hash: string; width: number; height: number };

export class RenderStore {
  private readonly kept: KeptRender[] = [];
  private readonly dropped = new Set<string>();
  private readonly limit: number;

  constructor(limit: number = RENDERS_LIMIT_BYTES) {
    this.limit = limit;
  }

  /** Keep a render; over the limit the oldest passes go first, an original never. */
  keep(target: Photo, pass: PassRef, r: Pick<KeptRender, "jpeg" | "hash" | "width" | "height">): void {
    const { jpeg, hash, width, height } = r;
    this.kept.push({ target, pass, jpeg, hash, width, height });
    while (this.bytes() > this.limit) {
      const i = this.kept.findIndex((k) => k.pass !== "original");
      if (i < 0 || i === this.kept.length - 1) return; // the newest render always stays
      const [old] = this.kept.splice(i, 1);
      if (old) this.dropped.add(`${old.target} ${old.pass}`);
    }
  }

  get(target: Photo, pass: PassRef): KeptRender | null {
    return this.kept.findLast((k) => k.target === target && k.pass === pass) ?? null;
  }

  /** What is kept of a photo, the original first, then in pass order. */
  of(target: Photo): KeptRender[] {
    return this.kept.filter((k) => k.target === target).sort((a, b) => order(a.pass) - order(b.pass));
  }

  wasDropped(target: Photo, pass: PassRef): boolean {
    return this.dropped.has(`${target} ${pass}`);
  }

  /** The bytes kept; a render shared by two photos (a copy that starts as its master) counts once. */
  bytes(): number {
    return [...new Set(this.kept.map((k) => k.jpeg))].reduce((sum, b) => sum + b.length, 0);
  }
}

const order = (p: PassRef): number => (p === "original" ? -1 : p);

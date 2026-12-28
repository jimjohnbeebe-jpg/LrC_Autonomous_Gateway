// The temporary virtual copies of lr_compare_edits (tools-compare-edits.ts; GitHub issue #309, group 3): made one by one
// with the plugin's copy_photo, removed together with its remove_photos. What is removed is only what this call made:
//   * a copy copy_photo answered with, when it is a virtual copy carrying the name asked for; the name holds a random
//     part new for each call, so no other copy has it;
//   * after a copy_photo without a clean answer (time out, lost connection, an error), a virtual copy with exactly that
//     name, looked for in the catalog, for `lateMs` when Lightroom may still be making it.
// A photo that is neither is never removed, only named. removeAll() never throws: a copy it could not see gone is in
// `left_behind` with its uuid (null when only its name is known), its name, and what to do.
// The search by copy name (findPhotos "copyname", "all" [handle: D:\Developer\LightRoom Classic Dev Kit\API Reference\
// modules\LrCatalog.html findPhotos]) and copy names read in a batch of a just-made copy worked in Lightroom [handle: docs\reports\phase11\REVIEW-309.md run 1]; the
// file name is asked for as well, which found photos on LrC 16.1 [handle: docs\reports\phase11\LIBRARY-309.md].

import { setTimeout as sleep } from "node:timers/promises";
import { BridgeError, type CriteriaUnion } from "../bridge/index.js";
import { CATALOG_READ_TIMEOUT_MS, readEvery } from "../library/index.js";
import { WRITE_TIMEOUT_MS, mayHaveLanded } from "../sync/target.js";
import { ToolError, toToolError } from "./errors.js";
import type { ToolContext } from "./tools-shared.js";

/** `writeMs`: the wait for one plugin command that changes the catalog. `lateMs`: how long a copy or a removal without an answer is looked for, every `pollMs` [inference: 30 s and 1 s]. */
export type CopyTiming = { writeMs: number; lateMs: number; pollMs: number };
export const COPY_TIMING: CopyTiming = { writeMs: WRITE_TIMEOUT_MS, lateMs: 30_000, pollMs: 1000 };

export type TempCopy = { uuid: string; copy_name: string };
export type LeftBehind = { uuid: string | null; copy_name: string | null; reason: string; what_to_do: string };

const message = (err: unknown): string => toToolError(err).message;

export class TempCopies {
  private readonly ctx: ToolContext;
  private readonly source: { uuid: string; filename: string | null };
  private readonly prefix: string;
  private readonly timing: CopyTiming;
  /** uuid -> name: the copies this call made, the only photos it removes. */
  private readonly made = new Map<string, string>();
  /** Names asked for without a clean answer; true: Lightroom may still make the copy. */
  private readonly unsure = new Map<string, boolean>();
  /** Photos copy_photo answered with that cannot be told to be this call's copy. */
  private readonly foreign: LeftBehind[] = [];

  /** Whether the user's Library filter is on again (issue #467); once false it stays so, since the next command finds the filter off and has nothing to turn on. */
  private filterBack: boolean | undefined;

  /** `prefix`: "AVG compare <random>", unique to the call. */
  constructor(ctx: ToolContext, source: { uuid: string; filename: string | null }, prefix: string, timing: CopyTiming) {
    this.ctx = ctx;
    this.source = source;
    this.prefix = prefix;
    this.timing = timing;
  }

  private noteFilter(restored: boolean | undefined): void {
    if (restored !== undefined && this.filterBack !== false) this.filterBack = restored;
  }

  /** Copy number `n` of the source photo, or an error; either way removeAll() knows what may have been made. */
  async make(n: number): Promise<TempCopy> {
    const name = `${this.prefix} ${n}`;
    this.unsure.set(name, true);
    let r;
    try {
      r = await this.ctx.deps.client.request("copy_photo", { photo_uuid: this.source.uuid, copy_name: name }, { timeoutMs: this.timing.writeMs });
    } catch (err) {
      if (err instanceof BridgeError && err.code === "not_connected") this.unsure.delete(name); // never sent
      else this.unsure.set(name, mayHaveLanded(err));
      throw err;
    }
    this.noteFilter(r.filter_restored);
    const copy = r.copy;
    const uuid = copy?.uuid;
    const mine = uuid !== undefined && uuid !== this.source.uuid && copy?.["is_virtual_copy"] === true && copy.copy_name === name;
    if (mine) {
      this.made.set(uuid, name);
      this.unsure.delete(name);
    } else {
      this.unsure.set(name, false);
      if (copy) this.foreign.push(this.left(uuid ?? null, copy.copy_name ?? null, `Lightroom answered the request for the copy "${name}" with this photo, which could not be told to be that copy, so it was not removed`));
    }
    if (!mine || r.status !== "copied") throw new ToolError("COPY_FAILED", `Lightroom did not make the temporary copy as asked: ${r.reason ?? r.status}`, true);
    return { uuid, copy_name: name };
  }

  /** Remove every copy this call made and see it gone. `filter_restored`: over every copy made and the removal. Never throws. */
  async removeAll(): Promise<{ removed: TempCopy[]; left_behind: LeftBehind[]; filter_restored?: boolean }> {
    const lost = await this.recover();
    const { left, reason } = await this.remove([...this.made.keys()]);
    const entry = (uuid: string): TempCopy => ({ uuid, copy_name: this.made.get(uuid) as string });
    return {
      ...(this.filterBack !== undefined ? { filter_restored: this.filterBack } : {}),
      removed: [...this.made.keys()].filter((u) => !left.includes(u)).map(entry),
      left_behind: [
        ...left.map((u) => this.left(u, this.made.get(u) as string, reason)),
        ...lost,
        ...this.foreign.filter((f) => f.uuid === null || !this.made.has(f.uuid)),
      ],
    };
  }

  /** Look for the copies asked for without a clean answer; what is found joins `made`, what may still appear is returned. */
  private async recover(): Promise<LeftBehind[]> {
    const notYet = "Lightroom did not answer in time and may still make this copy; it was not in the catalog when looked for";
    let problem = notYet;
    const deadline = performance.now() + this.timing.lateMs;
    while (this.unsure.size > 0) {
      try {
        await this.ctx.deps.ensureBridge(this.timing.lateMs);
        for (const copy of await this.findByName([...this.unsure.keys()])) {
          this.made.set(copy.uuid, copy.copy_name);
          this.unsure.delete(copy.copy_name);
        }
        problem = notYet;
        for (const [name, late] of this.unsure) if (!late) this.unsure.delete(name); // answered, and it is not there
      } catch (err) {
        problem = `Lightroom may have made this copy, and the catalog could not be searched for it (${message(err)})`;
      }
      if (this.unsure.size === 0 || performance.now() >= deadline) break;
      await sleep(this.timing.pollMs);
    }
    return [...this.unsure.keys()].map((name) => this.left(null, name, problem));
  }

  /** The virtual copies in the catalog with exactly one of these names. */
  private async findByName(names: string[]): Promise<TempCopy[]> {
    const entries: CriteriaUnion["entries"] = [{ criteria: "copyname", operation: "all", value: this.prefix }];
    if (this.source.filename) entries.push({ criteria: "filename", operation: "all", value: this.source.filename });
    const criteria: CriteriaUnion[] = [{ combine: "union", entries }];
    const photos = await readEvery((offset, limit) => this.ctx.deps.client.request("search_photos", { criteria, offset, limit }, { timeoutMs: CATALOG_READ_TIMEOUT_MS }));
    return photos.flatMap((p) => (p.uuid !== undefined && p.uuid !== this.source.uuid && p.is_virtual_copy === true && p.copy_name !== undefined && names.includes(p.copy_name) ? [{ uuid: p.uuid, copy_name: p.copy_name }] : []));
  }

  /**
   * One remove_photos for all, sent again once when it was refused or got no answer and the copies are still there.
   * An answered `failed` is not repeated: Lightroom may be asking the user to confirm that very removal (Remove.lua).
   */
  private async remove(uuids: string[]): Promise<{ left: string[]; reason: string }> {
    let left = uuids;
    let reason = "";
    for (let attempt = 0; attempt < 2 && left.length > 0; attempt++) {
      let again = false;
      let wait = this.timing.lateMs;
      this.ctx.deps.allowQuiet?.();
      try {
        await this.ctx.deps.ensureBridge(this.timing.lateMs);
        const r = await this.ctx.deps.client.request("remove_photos", { photo_uuids: left, confirm: true }, { timeoutMs: this.timing.writeMs });
        this.noteFilter(r.filter_restored);
        left = left.filter((u) => !r.removed.includes(u)); // a `missing` one is looked up below
        reason = r.reason ?? `Lightroom answered ${r.status} without removing it`;
      } catch (err) {
        reason = message(err);
        again = true;
        if (!mayHaveLanded(err)) wait = 0;
      }
      left = await this.stillThere(left, wait);
      if (!again) break;
    }
    return { left, reason };
  }

  /** Those of `uuids` not seen gone within `waitMs`; a photo that cannot be read counts as still there. */
  private async stillThere(uuids: string[], waitMs: number): Promise<string[]> {
    const deadline = performance.now() + waitMs;
    let left = uuids;
    for (;;) {
      const now: string[] = [];
      for (const uuid of left) if (!(await this.gone(uuid))) now.push(uuid);
      left = now;
      if (left.length === 0 || performance.now() >= deadline) return left;
      await sleep(this.timing.pollMs);
    }
  }

  private async gone(uuid: string): Promise<boolean> {
    try {
      await this.ctx.deps.client.request("get_settings", { photo_uuid: uuid });
      return false;
    } catch (err) {
      return err instanceof BridgeError && err.code === "unknown_photo";
    }
  }

  private left(uuid: string | null, copyName: string | null, reason: string): LeftBehind {
    const what_to_do =
      uuid !== null
        ? `Tell the user. If it is a temporary copy, lr_remove_photos with uuids ["${uuid}"] and confirm: true removes it, once the user agrees; or the user removes it in Lightroom.`
        : `Tell the user. Look for a virtual copy of ${this.source.filename ?? "the photo"} with this copy name (lr_search_photos lists copy_name and uuid); if it is there, lr_remove_photos with its uuid removes it, once the user agrees.`;
    return { uuid, copy_name: copyName, reason, what_to_do };
  }
}

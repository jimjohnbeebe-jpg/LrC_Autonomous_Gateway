// What a parity check is, and what it is given to work with (parity\kit.ts makes it, parity\run.ts runs the checks).

import type { BridgeClient } from "../../bridge/index.js";
import type { Tools } from "../../mcp/index.js";
import type { ParamMap } from "../../params/index.js";
import type { PreviewService } from "../../preview/index.js";
import type { Lab } from "../batch-probe-lab.js";
import type { Json } from "../library-check.js";

export type Photo = { uuid: string; filename: string; path: string };
export type Seen = { checks: Record<string, boolean>; detail: unknown };
export type Kit = {
  client: BridgeClient;
  tools: Tools;
  map: ParamMap;
  previews: PreviewService;
  /** Settings, renders (kept in `out`), virtual copies and masks of one photo (batch-probe-lab.ts). */
  lab: Lab;
  /** This check's own folder, for pictures and dumps worth keeping. */
  out: string;
  fixture: (file: string) => string;
  /** Copies of these files, imported, in the same order; `with_`: more arguments for lr_import_photos. */
  photos: (files: readonly string[], with_?: Json) => Promise<Photo[]>;
  /** A tool's answer, or `{ code, message, details }` when it refused. */
  call: (name: string, args: Json) => Promise<Json>;
  /** What must hold; one that does not makes the check FAILED, and the next step still runs. */
  step: (name: string, fn: () => Promise<Seen>) => Promise<void>;
  /** An answer a probe was made for, kept in the results by name. */
  finding: (name: string, value: unknown) => void;
  /** Jim's y or n, kept in the results. */
  ask: (question: string) => Promise<string>;
  /** The uuids of the photos Jim selected for `what`, at least `atLeast`: asked again while there are fewer. Throws Skip when Jim has none. */
  selected: (atLeast: number, what: string) => Promise<string[]>;
  say: (l: string) => void;
};

/** Thrown by a check that cannot run here (no suitable photo): SKIPPED, with the reason. */
export class Skip extends Error {}
/** Thrown by a check after which Lightroom may hang: FAILED, and its photos stay. The run goes on only when Lightroom still answers and renders (stillAnswers in parity\kit.ts). */
export class RestartNeeded extends Error {}

type About = {
  title: string;
  issues: readonly number[];
  /** Asks Jim something: a probe with this waits for `parity:session`, which runs it first. */
  asks?: true;
};
/** `run` works through the kit; `command` is an existing check that asks nothing, run by itself: `npm run <command>`. */
export type ParityCheck = About & ({ run: (kit: Kit) => Promise<void> } | { command: string; args?: readonly string[] });
/** What a check came to. `stop`: nothing can go on (Lightroom closed, another catalog): the check stays to be done. `then_stop`: this check is done, and the run ends after it, with this to do first, unless Lightroom still answers. */
export type Outcome = { status: "WORKED" | "FAILED" | "SKIPPED"; why?: string; result?: unknown; then_stop?: string } | { stop: string };

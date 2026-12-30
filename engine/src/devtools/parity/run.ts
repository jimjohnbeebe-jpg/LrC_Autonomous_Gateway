// The parity runner (parity-cli.ts): which checks a stage has, in which order, what a run remembers, and its summary.
// One file per check in probes\, auto\ or session\: the file's name is the check's id and the names give the order, so
// two pull requests that each add a check never touch the same file. A check that fails does not stop the others,
// unless Lightroom no longer answers after it. The results are written after every check, so a run that was cut off goes on where it stopped.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import type { Outcome, ParityCheck } from "./check.js";

export const STAGES = ["probes", "auto", "session"] as const;
export type Stage = (typeof STAGES)[number];

export type Registered = { id: string; check: ParityCheck };

const rowSchema = z.object({
  title: z.string(),
  issues: z.array(z.number()).readonly(),
  status: z.enum(["WORKED", "FAILED", "SKIPPED", "running"]),
  started: z.string(),
  ms: z.number().exactOptional(),
  why: z.string().exactOptional(),
  interrupted_before: z.literal(true).exactOptional(),
  result: z.unknown().optional(),
});
const stateSchema = z.object({ stage: z.enum(STAGES), build: z.string(), started: z.string(), finished: z.string().exactOptional(), planned: z.array(z.string()), checks: z.record(z.string(), rowSchema) });
export type Row = z.infer<typeof rowSchema>;
export type Status = Row["status"];
export type RunState = z.infer<typeof stateSchema>;

/** The checks of a stage's folder. Read from the sources: `dist` can hold a check of another branch, which tsc never removes. */
export async function register(srcDir: string, distDir: string, stage: Stage): Promise<Registered[]> {
  const of = async (folder: Stage): Promise<Registered[]> => {
    const dir = path.join(srcDir, folder);
    const ids = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".ts")).map((f) => f.slice(0, -3)).sort() : [];
    return Promise.all(
      ids.map(async (id) => {
        const mod = (await import(pathToFileURL(path.join(distDir, folder, `${id}.js`)).href)) as { check?: ParityCheck };
        if (!mod.check) throw new Error(`${folder}\\${id}.ts exports no \`check\``);
        return { id, check: mod.check };
      }),
    );
  };
  const probes = stage === "auto" ? [] : await of("probes");
  if (stage === "probes") return probes.filter((p) => !p.check.asks);
  return stage === "auto" ? of("auto") : [...probes.filter((p) => p.check.asks), ...(await of("session"))];
}

const FILE = "results.json";
export function save(dir: string, state: RunState): void {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, FILE);
  writeFileSync(`${file}.tmp`, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(`${file}.tmp`, file); // never half a file, whenever the run is cut off
}

/** The newest run of this stage, when it is unfinished and of this build; its folder. A file that is not a run's is not gone on with. */
export function unfinished(stageDir: string, build: string): { dir: string; state: RunState } | null {
  const last = existsSync(stageDir) ? readdirSync(stageDir).filter((d) => d.startsWith("run-") && existsSync(path.join(stageDir, d, FILE))).sort().at(-1) : undefined;
  if (last === undefined) return null;
  const dir = path.join(stageDir, last);
  let saved: unknown;
  try {
    saved = JSON.parse(readFileSync(path.join(dir, FILE), "utf8"));
  } catch {
    return null;
  }
  const state = stateSchema.safeParse(saved).data;
  return state && state.finished === undefined && state.build === build ? { dir, state } : null;
}

export type RunDeps = {
  dir: string;
  state: RunState;
  checks: readonly Registered[];
  attempt: (r: Registered) => Promise<Outcome>;
  /** Asked after a check that wants Lightroom restarted: null when it still works, else what is wrong. */
  answers: () => Promise<string | null>;
  say: (l: string) => void;
};

/** Runs what the run still owes, in order. Returns why it stopped, or null when every planned check has a result. */
export async function runAll({ dir, state, checks, attempt, answers, say }: RunDeps): Promise<string | null> {
  const due = checks.filter((c) => state.planned.includes(c.id) && (state.checks[c.id]?.status ?? "running") === "running");
  for (const [i, r] of due.entries()) {
    const { title, issues } = r.check;
    say(`[${i + 1}/${due.length}] ${r.id}: ${title}`);
    const row: Row = { title, issues, status: "running", started: new Date().toISOString(), ...(state.checks[r.id] ? { interrupted_before: true } : {}) };
    state.checks[r.id] = row;
    save(dir, state);
    const t0 = performance.now();
    const out = await attempt(r).catch((err: unknown): Outcome => ({ status: "FAILED", why: String(err) }));
    if ("stop" in out) {
      delete state.checks[r.id];
      save(dir, state);
      return out.stop;
    }
    const { then_stop, ...done } = out;
    Object.assign(row, done, { ms: Math.round(performance.now() - t0) });
    save(dir, state);
    say(`    ${row.status}${row.why ? `: ${row.why}` : ""} (${((row.ms ?? 0) / 1000).toFixed(1)} s)`);
    if (then_stop === undefined) continue;
    const wrong = i < due.length - 1 ? await answers().catch(String) : null;
    if (wrong !== null) return `${then_stop} (${wrong})`; // the rest stays to be done
    say(i < due.length - 1 ? "    Lightroom still answers, so the run goes on." : then_stop);
  }
  state.finished = new Date().toISOString();
  save(dir, state);
  return null;
}

/** WORKED only when every planned check worked; a skipped one is named, never counted as worked. */
export function summary(state: RunState): { headline: "WORKED" | "FAILED" | "NOT FINISHED"; lines: string[] } {
  const of = (s: Status | undefined): string[] => state.planned.filter((id) => state.checks[id]?.status === s);
  const [worked, failed, skipped] = [of("WORKED"), of("FAILED"), of("SKIPPED")];
  const left = state.planned.length - worked.length - failed.length - skipped.length;
  const headline = left > 0 ? "NOT FINISHED" : failed.length > 0 || worked.length === 0 ? "FAILED" : "WORKED";
  const row = (id: string): string => `  ${(state.checks[id]?.status ?? "not run").padEnd(8)} ${id}${state.checks[id]?.why ? `: ${state.checks[id].why}` : ""}`;
  return { headline, lines: [...state.planned.map(row), `${worked.length} worked, ${failed.length} failed, ${skipped.length} skipped, ${left} not run`] };
}

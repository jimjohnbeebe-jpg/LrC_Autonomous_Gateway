// `npm run parity:probes`, `parity:auto` and `parity:session` (vault: PARITY_FINISH_TEST_PLAN.md): every check of one
// stage, in order, against the Lightroom that is open on the marked checks catalog. Each check is one file in
// parity\probes, parity\auto or parity\session (parity\run.ts); docs\DEVELOPMENT.md says how to add one.
//   -- --fixtures <folder>   the test photos (default: fixtures\ here)
//   -- --only <id>,<id>      these checks only, as a run of their own
//   -- --new                 start over instead of going on with an unfinished run
//   -- --list                name the checks and stop
// Results: %TEMP%\LrC-AVG\parity\<stage>\run-<time>\results.json, written after every check. The same command goes on
// where a run stopped. Exit code 0: every check worked; 1: one failed; 2: not finished.

import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { attempt, guarded, runOf, stillAnswers } from "./parity/kit.js";
import type { Outcome } from "./parity/check.js";
import { buildName } from "./parity/build.js";
import { register, runAll, STAGES, summary, unfinished, type Registered, type RunState, type Stage } from "./parity/run.js";
import { describeError } from "./phase1-check.js";
import { redactHome } from "./phase2-check.js";

const ROOT = path.join(os.tmpdir(), "LrC-AVG", "parity");
const [stageArg, ...argv] = process.argv.slice(2);
const value = (flag: string): string | undefined => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
const say = (l: string): void => console.log(redactHome(l, os.homedir()));

/** An existing check, by itself: it has its own guard, results and put-back. */
function command(name: string, args: readonly string[]): Outcome {
  const r = spawnSync("npm", ["run", name, "--", ...args.map((a) => `"${a}"`)], { shell: true, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
  const tail = `${r.stdout ?? ""}${r.stderr ?? ""}`.trimEnd().split(/\r?\n/).slice(-15);
  return r.status === 0 ? { status: "WORKED", result: { tail } } : { status: "FAILED", why: `npm run ${name} ended with ${r.status ?? r.error?.message}`, result: { tail } };
}

async function main(): Promise<number> {
  const stage = STAGES.find((s) => s === stageArg) as Stage | undefined;
  if (!stage) throw new Error(`name a stage: ${STAGES.join(", ")}`);
  const here = path.dirname(fileURLToPath(import.meta.url));
  const all = await register(path.resolve(here, "../../src/devtools/parity"), path.join(here, "parity"), stage);
  if (argv.includes("--list")) {
    for (const { id, check } of all) say(`${id}: ${check.title}`);
    return 0;
  }
  const only = value("--only")?.split(",");
  const unknown = only?.filter((id) => !all.some((c) => c.id === id)) ?? [];
  if (unknown.length > 0) throw new Error(`no such check: ${unknown.join(", ")}. The names: ${all.map((c) => c.id).join(", ")}`);
  const checks = only ? all.filter((c) => only.includes(c.id)) : all;
  if (checks.length === 0) throw new Error(`no checks are registered for ${stage} yet`);

  const build = buildName();
  const stageDir = path.join(ROOT, stage);
  const before = only || argv.includes("--new") ? null : unfinished(stageDir, build);
  const started = new Date().toISOString();
  const { dir, state } = before ?? {
    dir: path.join(stageDir, `run-${started.replace(/[:.]/g, "-")}`),
    state: { stage, build, started, planned: checks.map((c) => c.id), checks: {} } satisfies RunState,
  };
  const fixtures = path.resolve(value("--fixtures") ?? "fixtures");
  say(`Parity ${stage}, build ${build}: ${state.planned.length} checks${before ? `, going on with the run of ${state.started}` : ""}. Do not click in Lightroom unless asked.`);

  /** What a command's args can name: the test photos, and the commit for the checks that take --build. */
  const filled: Record<string, string> = { "{fixtures}": fixtures, "{build}": build.split("+")[0] as string };
  const one = (r: Registered): Promise<Outcome> => {
    const run = runOf(r.check);
    const place = { root: ROOT, out: path.join(dir, r.id), fixtures, say };
    // A command check goes through the same guard first: Lightroom open, the checks catalog, this build's plugin.
    return attempt(run ?? (async (kit) => kit.finding("guard", "passed")), place, guarded).then((out) =>
      "stop" in out || out.status === "FAILED" || !("command" in r.check) ? out : command(r.check.command, (r.check.args ?? []).map((a) => filled[a] ?? a)));
  };
  mkdirSync(ROOT, { recursive: true });
  const stopped = await runAll({ dir, state, checks, attempt: one, answers: () => stillAnswers(guarded), say });
  const { headline, lines } = summary(state);
  say("");
  for (const l of lines) say(l);
  if (stopped) say(`Stopped: ${stopped} Then run the same command: it goes on from here.`);
  say(`Parity ${stage}: ${headline}`);
  say(`Results saved automatically: ${path.join(dir, "results.json")}`);
  return headline === "WORKED" ? 0 : headline === "FAILED" ? 1 : 2;
}

// exitCode, not process.exit(): exiting at once can cut off the last lines of output on Windows (phase1-check-cli.ts).
main().then(
  (code) => { process.exitCode = code; },
  (err: unknown) => {
    console.error(describeError(err));
    process.exitCode = 2;
  },
);

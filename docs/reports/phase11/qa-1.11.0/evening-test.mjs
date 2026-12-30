// LrC-AVG evening test, 2026-12-30: a guided part and a free part, for Jim at the keyboard.
// Start: node "<this file>"   Stop: q. Start it again and it goes on where you stopped.
// It changes nothing in Lightroom. It writes only two files beside itself: the results page and its memory.
// "--check" lists every step without asking. Nothing else to install.
import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { JOBS, IDEAS, CATALOG_NAME, CATALOG_LOCK, MAIN_FOLDER, BUILD, BASH, BEFORE, AFTER } from "./evening-steps.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const STATE = join(HERE, "evening-test.state.json");
const RESULTS = join(HERE, "LrC_AVG_EVENING_TEST_RESULTS.md");
const WINDOWS = process.platform === "win32";
const colour = process.stdout.isTTY ? (n) => (s) => `\x1b[${n}m${s}\x1b[0m` : () => (s) => s;
const bold = colour(1), dim = colour(2), cyan = colour(36), green = colour(32), red = colour(31), yellow = colour(33);
const say = (s = "") => console.log(s);

const steps = JOBS.flatMap((job, j) => job.steps.map((step, i) => ({ ...step, job, id: `${j + 1}.${i + 1}` })));

if (process.argv.includes("--check")) {
  for (const s of steps) say(`${s.id}  ${s.do ? "do" : "prompt"}  ${(s.do ?? s.prompt).slice(0, 100)}\n      ${s.ask ?? "(no question)"}`);
  const odd = [...steps.map((s) => s.prompt), ...IDEAS.map((i) => i.prompt)].filter((p) => p && /[^\x20-\x7e\n]/.test(p));
  say(`${steps.length} steps in ${JOBS.length} jobs, ${IDEAS.length} ideas, ${odd.length} prompts the clipboard could garble`);
  const open = JSON.stringify(steps).match(/TODO-[\w.-]+/g) ?? [];
  if (open.length) say(`Still to fill in: ${[...new Set(open)].join(", ")}`);
  process.exit(odd.length || open.length ? 1 : 0);
}

let state = { started: new Date().toISOString(), answers: {}, notes: [], used: [], build: null, testBuildIn: false };
if (existsSync(STATE)) state = { ...state, ...JSON.parse(readFileSync(STATE, "utf8")) };

const clock = (iso) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const cell = (s) => String(s ?? "").replaceAll("|", "\\|").replaceAll("\n", " ");

function put(file, text) {
  // Write beside it first, so that a crash never leaves half a page.
  writeFileSync(`${file}.new`, text, "utf8");
  renameSync(`${file}.new`, file);
}

function save() {
  put(STATE, JSON.stringify(state, null, 2));
  const all = Object.values(state.answers);
  const count = (a) => all.filter((x) => x.answer === a).length;
  const out = [
    "---", "title: LrC-AVG Evening Test, results", "document_type: test_results", "project: LrC_Autonomous_Gateway",
    "created: 2026-12-30", "tags: [lrc-avg, test-session]", "---", "",
    "# LrC-AVG Evening Test, results", "",
    `Written by the evening script as you answer. Build in the main folder: ${state.build ?? "not read"}.`, "",
    `**${count("y")} yes, ${count("n")} no, ${count("skip")} skipped, ${steps.filter((s) => s.ask && !state.answers[s.id]).length} not reached. ${state.notes.length} free notes.**`, "",
  ];
  for (const job of JOBS) {
    const rows = steps.filter((s) => s.job === job && state.answers[s.id]);
    if (!rows.length) continue;
    out.push(`## ${job.title}`, "", "| # | Question | Answer | What you saw | Time |", "|---|---|---|---|---|");
    for (const s of rows) {
      const a = state.answers[s.id];
      out.push(`| ${s.id} | ${cell(s.ask ?? s.do)} | ${a.answer} | ${cell(a.note)} | ${clock(a.at)} |`);
    }
    out.push("");
  }
  if (state.notes.length) {
    out.push("## Free notes", "", "| Time | Kind | Note | While at |", "|---|---|---|---|");
    for (const n of state.notes) out.push(`| ${clock(n.at)} | ${n.kind} | ${cell(n.text)} | ${cell(n.where)} |`);
    out.push("");
  }
  put(RESULTS, out.join("\n"));
}

function copy(text) {
  if (!WINDOWS) return false;
  return spawnSync("clip.exe", { input: text }).status === 0;
}

/** Whether the running Lightroom has the checks catalog open: "yes", "closed" (no Lightroom) or "other". */
function catalogOpen() {
  if (!WINDOWS) return "other";
  const r = spawnSync("powershell.exe", ["-NoProfile", "-Command", "(Get-Process Lightroom -ErrorAction SilentlyContinue).Id"], { encoding: "utf8" });
  const ids = (r.stdout ?? "").split(/\s+/).filter(Boolean);
  if (!ids.length) return "closed";
  try {
    return ids.includes(readFileSync(CATALOG_LOCK, "utf8").split(/\r?\n/)[1]?.trim()) ? "yes" : "other";
  } catch { return "other"; }
}

/** The commit in the main folder, read from git's own files; nothing is written there. */
function readBuild() {
  try {
    const head = readFileSync(join(MAIN_FOLDER, ".git", "HEAD"), "utf8").trim();
    if (!head.startsWith("ref: ")) return head.slice(0, 8);
    const ref = head.slice(5);
    const loose = join(MAIN_FOLDER, ".git", ref);
    if (existsSync(loose)) return readFileSync(loose, "utf8").trim().slice(0, 8);
    const packed = readFileSync(join(MAIN_FOLDER, ".git", "packed-refs"), "utf8").split("\n").find((l) => l.endsWith(` ${ref}`));
    return packed ? packed.slice(0, 8) : null;
  } catch { return null; }
}

const rl = createInterface({ input: process.stdin, terminal: false });
const lines = rl[Symbol.asyncIterator]();
async function ask(prompt) {
  process.stdout.write(prompt);
  const { value, done } = await lines.next();
  if (done) { save(); say("\nSaved."); process.exit(0); }
  return value.trim();
}
const running = (name) => WINDOWS && spawnSync("tasklist.exe", ["/FI", `IMAGENAME eq ${name}`, "/NH"], { encoding: "utf8" }).stdout.toLowerCase().includes(name.toLowerCase());

async function closed(name, title, how) {
  while (running(name)) await ask(`${yellow(`${title} is still open.`)} ${how} Then press Enter. `);
}
async function bothClosed() {
  await closed("Lightroom.exe", "Lightroom", "Close it; if it offers a catalog backup, skip it.");
  // Not looked up: Claude Code's program is called claude.exe too.
  await ask("Quit Claude Desktop: right-click its icon beside the clock and choose Quit. Then press Enter. ");
}
const script = (path) => spawnSync(BASH, [path], { stdio: ["ignore", "inherit", "inherit"] }).status === 0;

/** Puts the test build in. The mark is saved first, so that a half-finished switch is also put back. */
async function putIn() {
  say(`\n${bold("First, the test build goes in.")} Your released 1.10.0 is put back at the end.`);
  say(red(`From now until I say that 1.10.0 is back, keep your usual catalog closed. The test build would change it for good, so that 1.10.0 no longer works in it.`));
  await ask("Press Enter to begin. ");
  await bothClosed();
  say("Working. This takes about 2 minutes, and Lightroom opens by itself. Please touch nothing until I ask you something.");
  state.testBuildIn = true;
  save();
  const ok = script(BEFORE);
  state.build = readBuild();
  save();
  if (ok && state.build?.startsWith(BUILD)) {
    say(green(`\nThe test build ${BUILD} is in.`));
    return ask("Start Claude Desktop, wait until its window is there, then press Enter. ");
  }
  say(red(bold(`\nThe test build did not go in as it should (found: ${state.build ?? "nothing readable"}).`)));
  await putBack();
  say(`${bold("Start Claude Desktop again")}, then write in the project thread that the start failed. I can only reach this PC while Claude Desktop runs.`);
  process.exit(1);
}

/** Puts 1.10.0 back and says which build is in. */
async function putBack() {
  say(bold("\nNow your released 1.10.0 goes back."));
  let ok = false;
  for (;;) {
    await bothClosed();
    ok = script(AFTER);
    if (ok) break;
    const again = await ask(red("That did not work. ") + "Usually Lightroom or Claude Desktop is still open. Press Enter to try again, or type stop: ");
    if (again.toLowerCase() === "stop") break;
  }
  state.build = readBuild() ?? state.build;
  if (ok) state.testBuildIn = false;
  save();
  say(ok ? green(bold("\n1.10.0 is back. You can open your usual catalog and Claude Desktop again."))
    : red(bold("\n1.10.0 is NOT back yet. Keep your usual catalog closed, start Claude Desktop again and write in the project thread. I can only reach this PC while Claude Desktop runs.")));
  return ok;
}

let quitting = false;
async function quit() {
  save();
  if (quitting || !state.testBuildIn) process.exit(0);
  quitting = true;
  say(green("\nSaved."));
  say("  1  Short break: the test build stays in, so keep your usual catalog closed\n  2  That's it for tonight: put 1.10.0 back");
  for (;;) {
    const a = await ask("1 or 2: ");
    if (a === "1") { say(red("The TEST BUILD is still in.") + " Start the same command again to go on, or to put 1.10.0 back."); process.exit(0); }
    if (a === "2") { await putBack(); process.exit(0); }
  }
}
process.on("SIGINT", () => { save(); say(red(state.testBuildIn ? "\nStopped. The TEST BUILD is still in: keep your usual catalog closed. Start the same command again, then type q and 2 to put 1.10.0 back." : "\nStopped.")); process.exit(1); });

async function note(where, first = "") {
  const kinds = { g: "good", b: "bug", i: "idea" };
  let text = first || (await ask("Your note: "));
  if (!text) return;
  let kind = "";
  while (!kinds[kind]) kind = (await ask("Is it g = good, b = bug or i = idea? ")).toLowerCase().slice(0, 1);
  state.notes.push({ at: new Date().toISOString(), kind: kinds[kind], text, where });
  save();
  say(green("Noted."));
}

async function rightCatalog() {
  for (;;) {
    const open = catalogOpen();
    if (open === "yes") return;
    say(red(bold(open === "closed" ? "\nSTOP: Lightroom is closed." : "\nSTOP: Lightroom doesn't seem to have the checks catalog open.")));
    say(open === "closed" ? `Open it with a double-click on D:\\${CATALOG_NAME}\\${CATALOG_NAME}.lrcat, not from the Start menu.`
      : `Look in Lightroom under Edit > Catalog Settings > General. The file name must be ${bold(`${CATALOG_NAME}.lrcat`)}. If it is another one, close Lightroom now and write in the thread.`);
    const a = (await ask("Press Enter to look again, or type ok if you saw that file name there (q stops): ")).toLowerCase();
    if (a === "ok") return;
    if (a === "q") await quit();
  }
}

const KEYS = "y = yes   n = no   s = skip   note = write something down   p = copy the prompt again   b = back   menu = other job   q = stop";

function show(step) {
  say("\n" + dim("-".repeat(72)));
  say(`${cyan(bold(step.job.title))}   ${dim(`step ${step.id}, ${steps.indexOf(step) + 1} of ${steps.length}`)}\n`);
  if (step.open && WINDOWS) spawnSync("explorer.exe", [step.open]);
  if (step.do) say(`${bold("Do this:")} ${step.do}`);
  if (step.prompt) {
    const copied = copy(step.prompt);
    say(`${bold(step.fresh ? "Open a NEW chat in Claude Desktop, then paste this:" : "Paste this into the same chat:")} ${copied ? green("(it is on the clipboard, press Ctrl+V)") : yellow("(copy it from here)")}\n`);
    say(step.prompt.split("\n").map((l) => `    ${l}`).join("\n"));
  }
  if (step.expect) say(`\n${bold("You should see:")} ${step.expect}`);
}

/** Shows one step and takes its answer; returns the index of the step to show next. */
async function run(index) {
  const step = steps[index];
  show(step);
  for (;;) {
    const a = await ask(step.ask ? `\n${yellow(step.ask)} (y / n / ?) ` : "\nPress Enter when done (? for more) ");
    const word = a.toLowerCase().split(/\s+/)[0] ?? "";
    const rest = a.slice(word.length).trim();
    if (word === "q") await quit();
    else if (word === "?") say(KEYS);
    else if (word === "p" && step.prompt) say(copy(step.prompt) ? "Copied." : "The clipboard did not take it; copy it from the screen.");
    else if (word === "note") await note(step.id, rest);
    else if (word === "b") return Math.max(0, index - 1);
    else if (word === "menu") return menu();
    else if (["y", "yes", "n", "no", "s", "skip"].includes(word) || (word === "" && !step.ask)) {
      const answer = word === "" ? "done" : { y: "y", n: "n", s: "skip" }[word[0]];
      const text = answer === "n" && !rest ? await ask("What did you see instead? ") : rest;
      state.answers[step.id] = { answer, note: text, at: new Date().toISOString() };
      save();
      if (answer === "n" && step.endJobOnNo) {
        say(yellow(step.endJobOnNo));
        for (const later of steps.slice(index + 1).filter((x) => x.job === step.job)) state.answers[later.id] = { answer: "skip", note: `depends on ${step.id}`, at: new Date().toISOString() };
        save();
        const next = steps.findIndex((x, i) => i > index && x.job !== step.job);
        return next === -1 ? steps.length : next;
      }
      return index + 1;
    } else say(step.ask ? "Please type y or n. You can add words after it, such as: n the sky is grey" : "Press Enter when done, or ? for more.");
  }
}

/** The list of jobs; returns the index of the first open step of the chosen one, or steps.length for free play. */
async function menu() {
  say(bold("\nWhat next?"));
  JOBS.forEach((job, i) => {
    const mine = steps.filter((s) => s.job === job);
    const done = mine.filter((s) => state.answers[s.id]).length;
    say(`  ${i + 1}  ${job.title}  ${done === mine.length ? green("done") : dim(`${done} of ${mine.length}`)}`);
  });
  say("  f  Free play: try what you like, and note it here\n  q  Stop for now");
  for (;;) {
    const a = (await ask("Number, f or q: ")).toLowerCase();
    if (a === "q") await quit();
    if (a === "f") return steps.length;
    const job = JOBS[Number(a) - 1];
    if (job) {
      const mine = steps.filter((s) => s.job === job);
      return steps.indexOf(mine.find((s) => !state.answers[s.id]) ?? mine[0]);
    }
  }
}

/** Free play until the user leaves it; returns the index to go on with. */
async function play() {
  say("\n" + dim("-".repeat(72)) + `\n${cyan(bold("Free play"))}\n`);
  say("Do real work the way you would after the release, in Claude Desktop and Lightroom.");
  say("Come here only to write down what you notice.\n");
  for (;;) {
    const a = await ask(`\nType a note, ${bold("i")} for an idea to try, ${bold("menu")} or ${bold("done")}: `);
    const word = a.toLowerCase();
    if (word === "q") await quit();
    if (word === "menu") return menu();
    if (word === "done") return -1;
    if (word === "i") {
      const left = IDEAS.filter((x) => !state.used.includes(x.name));
      if (!left.length) { say("That was the last idea."); continue; }
      const idea = left[Math.floor(Math.random() * left.length)];
      state.used.push(idea.name);
      save();
      say(`\n${bold(idea.name)}${idea.needs ? dim(`  (${idea.needs})`) : ""} ${copy(idea.prompt) ? green("on the clipboard") : ""}\n\n    ${idea.prompt}`);
    } else if (a) await note("free play", a);
  }
}

say(bold("\nLrC-AVG evening test"));
say(`One step at a time. Every answer is saved at once. ${bold("?")} shows the keys, ${bold("q")} stops, and you can go on later.`);
if (state.testBuildIn) say(red("The test build is still in from before: keep your usual catalog closed."));
else await putIn();
await rightCatalog();
say("Please don't switch to another catalog while this runs, not even between two steps.");
let at = Object.keys(state.answers).length ? await menu() : 0;
let lastJob;
while (at !== -1) {
  if (at >= steps.length) { at = await play(); continue; }
  if (steps[at].job !== lastJob) {
    if (lastJob) await rightCatalog();
    lastJob = steps[at].job;
    say(`\n${bold(lastJob.title)}\n${lastJob.why}`);
  }
  at = await run(at);
}
const differed = await ask(`\n${yellow("Last question: was anything in Lightroom different from what Claude told you?")} Write what, or press Enter for no: `);
if (differed) state.notes.push({ at: new Date().toISOString(), kind: "bug", text: differed, where: "last question: Lightroom differed from what Claude said" });
save();
say(green(bold("\nThank you, that's all.")));
await putBack();
say(`Then write ${bold("done")} in the project thread. Your answers are already in the Vault.`);
process.exit(0);

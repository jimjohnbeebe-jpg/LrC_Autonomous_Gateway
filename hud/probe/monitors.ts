// The Deck on two monitors (GitHub issue #308): it opens on Lightroom's monitor, at the spot it was last left at
// there, or bottom centre the first time. Run by Jim as `npm run deck:monitors`, with two monitors connected,
// Lightroom open and Claude Desktop quit. It starts the Deck that `npm run deck:build` built, without installing it,
// and a stand-in engine sends made-up states (kit.ts StandIn): no photo is edited and nothing goes to the catalog.
// Jim moves Lightroom and drags the Deck; the Deck's log says where it opened. window.json is put back at the end.
// Results: %TEMP%\LrC-AVG\deck-monitors\monitors_<run>.json, with a copy of the Deck's log.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { HudLauncher } from "../../engine/dist/hud/launch.js";
import { monitorCount } from "./check/budgets.ts";
import { DECK_IMAGE, REPO, StandIn, WINDOW_JSON, closeInput, deckLog, enter, events, lightroomRunning, liveEngine, stopDeck, waitEvent, yes, type DeckEvent } from "./kit.ts";

type Line = { id: string; what: string; ok: boolean; detail?: unknown };
type Spot = { left: number; bottom: number; width: number };
type Opened = { home: string; spot: DeckEvent; got: number[] };

const EXE = path.join(REPO, "hud", "src-tauri", "target", "release", DECK_IMAGE);
const out = path.join(tmpdir(), "LrC-AVG", "deck-monitors");
const results: Line[] = [];
const record = (id: string, what: string, ok: boolean, detail?: unknown): void => {
  results.push({ id, what, ok, ...(detail === undefined ? {} : { detail }) });
  console.log(`  ${ok ? "YES" : "NO "}  ${id} ${what}`);
};
const stop = (why: string): never => {
  console.log(`\nDeck on two monitors: FAILED before it started. ${why}`);
  process.exit(1);
};
const near = (a: number | undefined, b: number): boolean => a !== undefined && Math.abs(a - b) <= 2;

if (!lightroomRunning()) stop("Lightroom is not running: open it, then run this again.");
if (liveEngine() !== null) stop("Claude Desktop's engine is running: quit Claude Desktop (File > Exit), then run this again.");
if (!existsSync(EXE)) stop("The Deck is not built yet: Claude Code runs `npm run deck:build` first.");
if (monitorCount() < 2) stop("Only one monitor is connected: connect the second one, then run this again.");

stopDeck();
const before = existsSync(WINDOW_JSON) ? readFileSync(WINDOW_JSON, "utf8") : null;
const engine = new StandIn();
let ended = false;
/** The Deck stopped and its spots as they were. Also at an exit half way; after a whole run it is called, since the open channel keeps Node from ending. */
const putBack = (): void => {
  if (ended) return;
  ended = true;
  engine.channel.close();
  stopDeck(); // before window.json: the Deck writes it
  if (before === null) rmSync(WINDOW_JSON, { force: true });
  else writeFileSync(WINDOW_JSON, before);
};
process.once("exit", putBack);
process.once("SIGINT", () => process.exit(130));
rmSync(WINDOW_JSON, { force: true });

await engine.channel.open();
const started = Date.now();
const log = (): string | null => deckLog(started);
new HudLauncher({ exe: () => EXE }).start("deck-monitors");
if (!(await engine.waitClient(5000))) stop("The Deck did not connect within 5 s of its start.");

let edits = 0;
const askedAgain: { ask: string; from: number; until: number }[] = [];
/** A new edit, and where the Deck opened for it. */
async function edit(): Promise<Opened> {
  const t = Date.now();
  engine.begin(++edits);
  const spot = await waitEvent(log, t, (e) => e.ev === "spot", 10_000);
  const place = spot && (await waitEvent(log, spot.t, (e) => e.ev === "place", 5000));
  if (!spot || !place) throw new Error(`the Deck did not say where it opened for edit ${edits}`);
  await new Promise((r) => setTimeout(r, 1000)); // a change of scale may resize it once more (window.rs refit)
  const last = events(log()).filter((e) => e.ev === "place" && e.t >= place.t).at(-1) ?? place;
  return { home: JSON.stringify(spot["home"]), spot, got: last["got"] as number[] };
}
/** An edit with Lightroom on another monitor than `from`; asked again when it is still on that one. */
async function moved(from: string, ask: string): Promise<Opened> {
  for (let i = 0; i < 3; i++) {
    await enter(ask);
    const o = await edit();
    if (o.home !== from) return o;
    console.log("  Lightroom is still on the same monitor.");
  }
  throw new Error("Lightroom did not come onto the other monitor");
}
/** The spot the Deck saved after a drag; asked again when it saved none. Each such time is kept in the results, since a drag the Deck lost looks the same. */
async function drag(ask = "Drag the Deck, the small AVG window, not Lightroom's window: hold the mouse button on the words on the Deck's bar and move it to another spot on the SAME monitor. Then drag the Deck's right edge to change its width."): Promise<Spot> {
  const t = Date.now();
  for (let i = 0; i < 3; i++) {
    await enter(ask);
    await new Promise((r) => setTimeout(r, 600)); // it saves at its next 250 ms tick
    const saved = events(log()).filter((e) => e.t >= t && e.ev === "saved").at(-1);
    if (saved) return { left: Number(saved["left"]), bottom: Number(saved["bottom"]), width: Number(saved["width"]) };
    askedAgain.push({ ask, from: t, until: Date.now() });
    console.log("  The Deck has saved no new spot: it was not dragged, or it missed the drag.");
  }
  throw new Error("the Deck saved no spot after three requests to drag it");
}
const at = (o: Opened, s: Spot): boolean => {
  const [left, top, width, height] = o.got;
  return o.spot["remembered"] === true && near(left, s.left) && near(width, s.width) && near((top ?? NaN) + (height ?? NaN), s.bottom);
};
const MOVE = "Move Lightroom to the OTHER monitor: click its title bar, then press Windows+Shift+Right arrow. Leave the Deck where it is.";

try {
  const a1 = await edit();
  record("M1", "the first time on the first monitor, it took the default spot", a1.spot["remembered"] === false, a1);
  record("M1.jim", "Jim: bottom centre of Lightroom's monitor", await yes("The Deck is at the bottom centre of the monitor Lightroom is on."));
  const spotA = await drag();

  const b1 = await moved(a1.home, MOVE);
  record("M2", "the first time on the second monitor, it took the default spot there", b1.spot["remembered"] === false, b1);
  record("M2.jim", "Jim: bottom centre of the monitor Lightroom moved to", await yes("The Deck moved to the bottom centre of the monitor Lightroom is on now, and its width and text look right."));
  const spotB = await drag();

  const a2 = await moved(b1.home, MOVE);
  record("M3", "back on the first monitor, it opened at that monitor's spot and width", a2.home === a1.home && at(a2, spotA), { left_at: spotA, opened: a2 });
  const b2 = await moved(a2.home, MOVE);
  record("M4", "on the second again, it opened at that one's spot and width", b2.home === b1.home && at(b2, spotB), { left_at: spotB, opened: b2 });

  const off = await drag("Now drag the Deck, the small AVG window, onto the OTHER monitor by the words on its bar. Leave Lightroom's window where it is.");
  const [left = 0, , right = 0] = b1.spot["home"] as number[];
  const middle = off.left + off.width / 2;
  record("M5.drag", "the Deck was dragged off Lightroom's monitor", middle < left || middle >= right || off.bottom !== spotB.bottom, off);
  const b3 = await edit();
  record("M5", "a Deck dragged off Lightroom's monitor came back to its spot there at the next edit", b3.home === b1.home && at(b3, spotB), { left_at: spotB, opened: b3 });
  record("M5.jim", "Jim: it came back", await yes("The Deck is back on Lightroom's monitor, where you had left it there."));
} catch (err) {
  record("END", err instanceof Error ? err.message : String(err), false);
}
closeInput();
putBack();

mkdirSync(out, { recursive: true });
const run = new Date(started).toISOString().replace(/[:.]/g, "-");
const deckFile = log();
if (deckFile) copyFileSync(deckFile, path.join(out, `monitors_${run}_${path.basename(deckFile)}`));
const failed = results.filter((l) => !l.ok).map((l) => l.id);
writeFileSync(path.join(out, `monitors_${run}.json`), JSON.stringify({ run, worked: failed.length === 0, failed, asked_again: askedAgain, results }, null, 2));
console.log(`\nDeck on two monitors: ${failed.length === 0 ? "WORKED" : `FAILED (${failed.join(", ")})`}. Results saved: monitors_${run}.json; tell Claude Code "done".`);
if (askedAgain.length > 0) console.log(`  A drag was asked for again ${askedAgain.length} time(s): noted in the results.`);
process.exitCode = failed.length === 0 ? 0 : 1;

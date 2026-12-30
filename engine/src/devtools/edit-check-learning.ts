// `npm run edit:check -- learning` (issue #482, step M2): the memory learns from a slider moved by hand. Five accepted edits
// with one look, in each of which Vibrance is pulled down behind the session's back (written through the bridge past the
// session, as edit-check-user-moves.ts does it); then the proposal, the yes, the learned start of the next edit, the list
// and forget. The memory is a folder of this run's own (edit-check-cli.ts), never the user's. The photo is left as the
// five accepted edits made it. Report: docs\reports\phase11\LEARNING-482.md.

import { MIN_EDITS } from "../memory/index.js";
import { answered, openedSettings, settingsOf, type EditCheck } from "./edit-check.js";
import { call, step, type Json } from "./library-check.js";

export const SOURCES = ["20260907-_OZ80093.NEF"] as const;
const LOOK = "portrait_natural_light";
/** What the hand takes off Vibrance in each edit; the proposal is half of it. */
const BY = 8;

export async function run(c: EditCheck): Promise<void> {
  const [raw] = c.uuids as [string];
  await openedSettings(c, raw);
  const behind = (settings: Json, name: string) => c.client.request("apply_settings", { target_uuid: raw, settings, history_name: `AVG check ${name}` }, { timeoutMs: 60_000 });
  const vibrance = async (): Promise<number> => Number((await settingsOf(c, raw))["Vibrance"]);
  const begin = async (extra: Json = {}): Promise<Json> => answered(await call(c.tools, "lr_begin_session", { intent_id: LOOK, return_image: "none", max_passes: 4, ...extra }));
  const pass = async (session_id: string, settings: Json): Promise<Json> => answered(await call(c.tools, "lr_step", { session_id, settings, rationale: "edit check", return_image: "none" }));
  /** lr_end_session as the server sends it: with what the memory adds to the result (mcp\server.ts). */
  const end = async (session_id: string, outcome: "accept" | "revert"): Promise<Json> => c.tools.addMemory({ name: "lr_end_session", groups: ["develop"] }, { json: answered(await call(c.tools, "lr_end_session", { session_id, outcome })) }).json;
  const review = async (args: Json = {}): Promise<Json> => answered(await call(c.tools, "lr_review_memory", args));
  const list = (j: Json, key: string): Json[] => (Array.isArray(j[key]) ? (j[key] as Json[]) : []);
  const offered = (j: Json): Json[] => list((j["memory_proposals"] as Json | undefined) ?? {}, "proposals");
  /** One accepted edit: a pass that raises Vibrance, the hand that lowers it by BY, a pass that sees the move, accept. */
  const edit = async (): Promise<{ moves: Json[]; end: Json }> => {
    const session_id = (await begin())["session_id"] as string;
    await pass(session_id, { vibrance: 6 });
    await behind({ Vibrance: (await vibrance()) - BY }, "a hand on Vibrance");
    const seen = await pass(session_id, { contrast: 2 });
    return { moves: list(seen, "user_moves"), end: await end(session_id, "accept") };
  };

  let proposal: Json | undefined;
  await step(c, `${MIN_EDITS} accepted edits with Vibrance lowered by hand: the last one carries the proposal`, async () => {
    const edits: Array<{ moves: Json[]; end: Json }> = [];
    for (let i = 0; i < MIN_EDITS; i++) edits.push(await edit());
    const last = edits.at(-1);
    [proposal] = offered(last?.end ?? {});
    return {
      checks: {
        "each move was seen": edits.every((e) => e.moves.length === 1 && e.moves[0]?.["name"] === "vibrance"),
        "no proposal before the last": edits.slice(0, -1).every((e) => offered(e.end).length === 0),
        "the last carries one, for Vibrance": proposal?.["name"] === "vibrance" && offered(last?.end ?? {}).length === 1,
        "half the move, downward": proposal?.["offset"] === -BY / 2,
        "with its numbers": String(proposal?.["in_words"]).includes(`${MIN_EDITS} of the last ${MIN_EDITS}`) && String(proposal?.["in_words"]).includes("usually by about 8"),
        "for this look only": String(proposal?.["applies_to"]).includes(LOOK),
        "in the look's terms": String(proposal?.["in_words"]).includes("4 lower than the look does, so +1 instead of +5"),
      },
      detail: { proposals: edits.map((e) => offered(e.end)), moves: edits.map((e) => e.moves) },
    };
  });
  let dryBefore: unknown;
  await step(c, "nothing is learned without a yes", async () => {
    const listed = await review();
    dryBefore = ((await begin({ dry_run: true }))["pass0"] as { changes: Json }).changes["vibrance"];
    const refused = await call(c.tools, "lr_review_memory", { accept: proposal?.["id"], confirmed: false });
    return { checks: { "listed as a proposal": list(listed, "proposals").some((p) => p["id"] === proposal?.["id"]), "nothing learned yet": list(listed, "learned").length === 0, "refused without confirmed": refused["code"] === "NOT_CONFIRMED" }, detail: { listed, refused: refused["code"], dryBefore } };
  });
  let learnedId: unknown;
  await step(c, "after the yes, the next edit starts from it", async () => {
    const accepted = await review({ accept: proposal?.["id"], confirmed: true });
    learnedId = (accepted["learned"] as Json | undefined)?.["id"];
    const dryAfter = ((await begin({ dry_run: true }))["pass0"] as { changes: Json }).changes["vibrance"];
    const was = await vibrance();
    const began = await begin();
    const now = await vibrance();
    const ended = await end(began["session_id"] as string, "revert");
    const told = list(began, "learned");
    return {
      checks: {
        "accepted": typeof learnedId === "string",
        "the plan starts 4 lower": Number(dryAfter) === Number(dryBefore) - BY / 2,
        "lr_begin_session names it": told.length === 1 && told[0]?.["name"] === "vibrance" && told[0]?.["offset"] === -BY / 2,
        "Lightroom holds the learned start": now === Number(dryAfter),
        "the revert puts Vibrance back": (await vibrance()) === was,
      },
      detail: { accepted, dryBefore, dryAfter, was, now, learned: told, note: began["learned_note"], ended: ended["outcome"] },
    };
  });
  await step(c, "it is listed with its evidence, and forgotten on the user's word", async () => {
    const listed = list(await review(), "learned");
    const gone = await review({ forget: learnedId, confirmed: true });
    const after = await review();
    const dry = ((await begin({ dry_run: true }))["pass0"] as { changes: Json }).changes["vibrance"];
    return {
      checks: { "listed": listed.length === 1 && listed[0]?.["id"] === learnedId && String(listed[0]?.["in_words"]).includes("Vibrance starts 4 lower than the look does"), "forgotten": (gone["forgotten"] as Json | undefined)?.["id"] === learnedId && list(after, "learned").length === 0, "not proposed again from the same edits": list(after, "proposals").length === 0, "the plan is as before": Number(dry) === Number(dryBefore) },
      detail: { listed, gone, dry },
    };
  });
}

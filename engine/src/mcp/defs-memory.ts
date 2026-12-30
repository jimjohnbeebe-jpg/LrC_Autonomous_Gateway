// The MCP definitions of the memory tools (tools-memory.ts; GitHub issue #482, steps M1, M2 and M4).

import { z } from "zod";
import { MAX_TEXT, STAGES } from "../memory/index.js";
import type { ToolDef } from "./defs-shared.js";

const stage = z.enum(STAGES);
const STAGE_TEXT = '"develop" (editing and masks), "library" (catalog, collections, keywords, metadata), "culling" (rating, picking, comparing), "files" (import, export, publish) or "any"';
const intentId = z.string().min(1).max(64).optional();
const category = z.string().min(1).max(40).optional();
const pipeline = z.enum(["raw", "rendered"]).optional();

const rememberArgs = z.object({
  text: z.string().trim().min(1).max(MAX_TEXT).describe(`the preference in the user's own words, one thing only, at most ${MAX_TEXT} characters ("Never crush the blacks on portraits.")`),
  stage: stage.describe(`the kind of work it is about: ${STAGE_TEXT}`),
  intent_id: intentId.describe("only when the user said it holds for one look: that intent's id (lr_list_intents)"),
  category: category.describe('only when the user said it holds for one kind of photo: an intent category, such as "portrait" or "landscape"'),
  pipeline: pipeline.describe('only when the user said it holds for raw files only ("raw") or for JPEG, TIFF and the like only ("rendered")'),
  this_catalog: z.boolean().optional().describe("true only when the user said it holds for the catalog open now; otherwise it holds in every catalog"),
  replaces: z.string().min(1).optional().describe("the id of the preference this one takes the place of, when the user changed their mind"),
  // A boolean rather than literal(true), so that false gets NOT_CONFIRMED (defs-intents.ts).
  confirmed: z.boolean().describe("true only after the user asked for this to be remembered, or approved these exact words, in the chat"),
});
const reviewArgs = z.object({
  forget: z.string().min(1).optional().describe("the id of a stated or a learned preference or of a habit to forget; without forget, accept or decline the tool only lists"),
  accept: z.string().min(1).optional().describe("the id of a proposal the user said yes to: edits of its kind start from it from now on, or it is the user's usual way of that work"),
  decline: z.string().min(1).optional().describe("the id of a proposal the user said no to: nothing is learned"),
  confirmed: z.boolean().optional().describe("with forget, accept or decline: true only after the user gave that answer in the chat"),
});
const getArgs = z.object({
  offset: z.number().int().min(0).optional().describe("how many of the newest to pass over: the `next_offset` of the call before, when it had `more`"),
  stage: stage.optional().describe(`only the preferences for one kind of work: ${STAGE_TEXT}`),
  intent_id: intentId.describe("with category and pipeline: only what holds for an edit with this look"),
  category: category.describe("an intent category"),
  pipeline: pipeline.describe('"raw" or "rendered"'),
});

export const MEMORY_DEFS: ToolDef[] = [
  {
    name: "lr_remember",
    groups: ["core"],
    title: "Remember a preference",
    description:
      "Remember something the user asks you to keep in mind from now on, in their own words: a standing preference for how they edit, organise, pick or deliver " +
      '("never crush the blacks on portraits", "web exports at 2048 px", "keyword every client shoot with the client\'s name"). ONLY call this after the user asked for it to be ' +
      "remembered or approved the exact words in this chat; `confirmed: true` states that they did. Never store your own conclusion about their taste, and never a Develop value " +
      "meant to be applied by itself: a look with values is an intent (lr_save_intent). One preference per call. It holds in every catalog and for every look unless the user " +
      "narrowed it (intent_id, category, pipeline, this_catalog). From then on it comes back in the `memory` field of lr_begin_session and of the tools for that kind of work, " +
      "so you need not read it yourself. `replaces` swaps an older one. Does not touch Lightroom.",
    schema: rememberArgs,
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    run: (tools, args) => tools.remember(args as z.infer<typeof rememberArgs>),
  },
  {
    name: "lr_review_memory",
    groups: ["core"],
    title: "Review what is remembered",
    description:
      "Show the user everything LrC-AVG remembers for them. `preferences`: what they told you to remember, each with its id, its kind of work and what it is limited to. " +
      "`learned`: what the engine learned from the sliders they moved by hand after your edits and they approved, one slider's starting offset for one kind of edit, " +
      "with the evidence in words and how the edits since went (`since_then`). `habits`: how they usually have an import, an export, a look through a card or a search for near-identical photos done, counted from those calls and approved by them. " +
      "`proposals`: what it has found and not yet asked about, a slider's start or a habit: tell the user each with its numbers " +
      "and ask. `accept` or `decline` with a proposal's id and `confirmed: true`, after the user answered in this chat, settles it; an accepted one is in force from the " +
      "next edit of its kind (lr_begin_session `learned`), as a start the user can still move; an accepted habit is what \"as usual\" means (lr_get_memory `habits`). `forget` with `confirmed: true` takes a stated or a learned preference or a habit out; " +
      "the memory folder's history.jsonl keeps it. The engine counts, no model does, and nothing is learned without the user's yes. `folder` is where the files are. Does not touch Lightroom.",
    schema: reviewArgs,
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    run: (tools, args) => tools.reviewMemory(args as z.infer<typeof reviewArgs>),
  },
  {
    name: "lr_get_memory",
    groups: ["core"],
    title: "Read remembered preferences",
    description:
      "Read the user's stated preferences, newest first, optionally for one kind of work or one look. The preferences that apply arrive by themselves in the " +
      "`memory` field of lr_begin_session and of the other tools' results, so you seldom need this. Call it first when the user leaves something to habit (\"import from my usual card\", \"export as always\"), " +
      "before you ask them; when that field has `more`; or when the user asks what you remember about something. A result with `more` goes on with `offset` set to its `next_offset`. " +
      "`habits`: how the user usually has that kind of work done, counted by the engine and approved by them, each with the `tool` and the `arguments` to pass on as they are; `habit_proposals`: counted and not yet approved, so ask before you use one. " +
      "Changes nothing; does not need Lightroom.",
    schema: getArgs,
    annotations: { readOnlyHint: true, openWorldHint: false },
    run: (tools, args) => tools.getMemory(args as z.infer<typeof getArgs>),
  },
];

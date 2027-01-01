// Photo locks (GitHub issue #403): the plugin's lists cover every command, nothing but the user unlocks, and the tools'
// answers for a locked photo. What the plugin does with the field is in plugin\spec\Locks_spec.lua.

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { COMMANDS } from "../src/bridge/protocol.js";
import { UNLOCK_STEPS } from "../src/mcp/errors.js";
import { TOOL_DEFS, toToolError } from "../src/mcp/index.js";
import { CHECKED, EXEMPT, installLocks, locksLua } from "./helpers/locks-sim.js";
import { avgPlugin, codeOnly } from "./helpers/lua-code.js";
import { addCopy, clean, lr, plugin, sent, sync, tools, useSyncHarness } from "./helpers/sync-harness.js";
import { setDevelopSettings } from "../src/mcp/tools-develop.js";

useSyncHarness();

const MASTER = "SIM-UUID";
async function call(name: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const def = TOOL_DEFS.find((d) => d.name === name);
  if (!def) throw new Error(`no tool ${name}`);
  try {
    return (await def.run(tools, def.schema.parse(args) as Record<string, unknown>)).json;
  } catch (err) {
    const e = toToolError(err);
    return { code: e.code, message: e.message };
  }
}

describe("the plugin's lists (Locks.lua)", () => {
  it("name every bridge command once, as checked or as let through", () => {
    expect([...CHECKED, ...EXEMPT].sort()).toEqual(Object.keys(COMMANDS).sort());
  });

  it("give the same unlock steps as the engine", () => {
    expect(/Locks\.STEPS = "([^"]+)"/.exec(locksLua)?.[1]).toBe(UNLOCK_STEPS);
  });
});

describe("only the user unlocks", () => {
  it("no other plugin file writes the field, and Locks.release is called for new copies only", () => {
    const code = (f: string): string => readFileSync(path.join(avgPlugin, f), "utf8").replace(/--.*/g, "");
    const files = readdirSync(avgPlugin).filter((f) => f.endsWith(".lua") && f !== "Locks.lua");
    expect(files.filter((f) => code(f).includes("editLock"))).toEqual(["MetadataDefinition.lua"]);
    expect(files.filter((f) => code(f).includes("Locks.release"))).toEqual(["Catalog.lua"]);
  });

  it("no tool and no tool argument offers it", () => {
    expect(TOOL_DEFS.filter((d) => /unlock/i.test(d.name)).map((d) => d.name)).toEqual([]);
    const lock = TOOL_DEFS.find((d) => d.name === "lr_lock_photos");
    expect(lock?.schema.safeParse({ uuids: ["a"] }).data).toEqual({ uuids: ["a"] });
    expect(lock?.schema.safeParse({ uuids: ["a"], locked: false }).data ?? {}).not.toHaveProperty("locked");
  });
});

describe("lr_lock_photos", () => {
  it("locks each photo, counts those locked already, and gives the unlock steps", async () => {
    const locked = installLocks(plugin, lr);
    const a = addCopy(1);
    locked.add(MASTER);
    const out = await call("lr_lock_photos", { uuids: [MASTER, a] });
    expect(out).toMatchObject({ locked: 1, already_locked: 1, failed: [] });
    expect(out["photos"]).toEqual([expect.objectContaining({ uuid: MASTER, was_locked: true }), expect.objectContaining({ uuid: a, was_locked: false })]);
    expect(out["note"]).toContain(UNLOCK_STEPS);
    expect([...locked]).toEqual([MASTER, a]);
  });
});

describe("a locked photo", () => {
  it("lr_begin_session refuses it before it writes a snapshot, and says how to unlock", async () => {
    clean();
    installLocks(plugin, lr).add(MASTER);
    const out = await call("lr_begin_session", { intent_id: "test_plain", return_image: "none" });
    expect(out["code"]).toBe("EDIT_PROTECTED");
    expect(out["message"]).toContain(UNLOCK_STEPS);
    expect(sent("create_snapshot")).toEqual([]);
    expect(sent("apply_settings")).toEqual([]);
  });

  it("lr_set_develop_settings on it alone logs a failed call and offers nothing to undo", async () => {
    clean();
    installLocks(plugin, lr).add(MASTER);
    const out = await tools.call(setDevelopSettings, { uuids: [MASTER], settings: { Exposure2012: 0.5 } });
    expect(out.json).toMatchObject({ photos: [], failed: [expect.objectContaining({ code: "EDIT_PROTECTED" })], undo: expect.stringMatching(/nothing to undo/) });
    expect(out.log).toMatchObject({ ok: false, counts: { failed: 1, edit_protected: 1 } });
  });

  it("lr_get_active_photo_context says edit_protected", async () => {
    clean();
    const locked = installLocks(plugin, lr);
    expect(await call("lr_get_active_photo_context")).toMatchObject({ edit_protected: false });
    locked.add(MASTER);
    expect(await call("lr_get_active_photo_context")).toMatchObject({ edit_protected: true });
  });

  it("a sync skips it and writes the others", async () => {
    clean();
    const [a, b] = [addCopy(1), addCopy(2)];
    installLocks(plugin, lr).add(a);
    const out = await sync({ source: { settings: { contrast: 15 } }, targets: { uuids: [a, b] }, adaptive_exposure: false, return_image: "none" });
    expect(out.json).toMatchObject({ applied: 1, skipped: [expect.objectContaining({ uuid: a, code: "EDIT_PROTECTED" })] });
    expect(lr.writes.map((w) => w.uuid)).toEqual([b]);
  });

  it("locked during an edit: the next step is refused, and a revert still puts the photo back", async () => {
    clean();
    const locked = installLocks(plugin, lr);
    const id = (await call("lr_begin_session", { intent_id: "test_plain", return_image: "none" }))["session_id"];
    await call("lr_step", { session_id: id, settings: { contrast: 20 }, rationale: "t", return_image: "none" });
    expect(lr.settings["Contrast2012"]).toBe(20);
    locked.add(MASTER);
    expect(await call("lr_step", { session_id: id, settings: { contrast: 25 }, rationale: "t", return_image: "none" })).toMatchObject({ code: "EDIT_PROTECTED" });
    expect(await call("lr_end_session", { session_id: id, outcome: "revert" })).toMatchObject({ outcome: "revert", revert: { differing: [] } });
    expect(lr.settings["Contrast2012"]).toBe(0);
    expect(sent("apply_snapshot").at(-1)).toMatchObject({ put_back: true });
  });
});

describe("a lock set while a command waits (Greptile, PR #440)", () => {
  const read = (f: string): string => codeOnly(readFileSync(path.join(avgPlugin, f), "utf8"));

  it("the files that change how a photo looks open the write gate through Locks.write only", () => {
    for (const f of ["Develop.lua", "DevelopTools.lua", "MaskClean.lua", "Presets.lua", "Snapshots.lua", "Upright.lua"]) {
      expect(read(f), f).toMatch(/Locks\.write/);
      expect(read(f), f).not.toMatch(/Gate\.(write|run)/);
    }
  });

  it("the changes that take no gate ask Locks.late in the lines right before", () => {
    const calls: Array<[string, RegExp]> = [
      ["Denoise.lua", /if has then LrDevelopController\.changeDenoiseAmount\(amount\)/],
      ["DevelopTools.lua", /LrTasks\.pcall\(LrDevelopController\.setProcessVersion/],
      ["DevelopTools.lua", /local before = Develop\.readSettings\(catalog, photo\)\s+local ok, err = LrTasks\.pcall\(call\)/],
      ["Masks.lua", /dc\("", "", subtype\)/],
      ["Remove.lua", /LrSelection\.removeFromCatalog\(\)/],
      ["Rotate.lua", /photo:rotateLeft\(\)/],
      ["Upright.lua", /LrDevelopController\.setValue\(mode\.param/],
    ];
    for (const [f, call] of calls) {
      const code = read(f);
      const at = code.search(call);
      expect(at, `${f} ${String(call)}`).toBeGreaterThan(0);
      expect(code.slice(0, at).split("\n").slice(-9).join("\n"), f).toMatch(/Locks\.late\(/);
    }
  });
});

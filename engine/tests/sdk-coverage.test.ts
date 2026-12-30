// Issue #384: docs/SDK_COVERAGE.md lists the Lightroom Classic SDK's features against our tools, and is checked
// against the committed name pin docs/sdk/sdk-16.1.json (tools/sdk-pin.ts), so CI needs no SDK kit.
// It checks that every tool and every SDK module is named, not every function; `npm run sdk:diff` lists a new SDK's functions.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { TOOL_DEFS } from "../src/mcp/index.js";
import { LRC_FEATURES, toolsText } from "../src/mcp/lightroom-support.js";

type Pin = { version: string; build: string; modules: Record<string, Record<string, { since?: string }>>; developParameters: string[] };

const HEADER = "| ID | Feature | SDK calls | Tool | Status | Issue | Priority | Version | Added |";
const SECTIONS = ["SDK features", "Not from the SDK"];

const cellsOf = (line: string): string[] => line.replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim());
/** The backticked names of a cell that may hold nothing else but separators; null when it does. */
const ticked = (cell: string): string[] | null =>
  /^`[^`]+`(\s*[,;]?\s*`[^`]+`)*$/.test(cell) ? [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? "") : null;

/** Every problem of the page, as text; an empty list means it passes. No table line is skipped unreported. */
function check(page: string, pin: Pin, tools: string[]): string[] {
  const problems: string[] = [];
  const registered = new Set(tools);
  const known = new Set([...pin.developParameters, ...Object.keys(pin.modules), ...Object.values(pin.modules).flatMap(Object.keys)]);
  const inToolCell = new Set<string>();
  const calls = new Set<string>();
  const ids = new Set<string>();
  const seenSections = new Set<string>();
  let section = "";
  let table: "none" | "separator" | "rows" = "none";

  for (const [i, raw] of page.split(/\r?\n/).entries()) {
    const line = raw.trim();
    const bad = (what: string) => problems.push(`line ${i + 1}: ${what}`);
    if (line.includes("<!--")) bad("an HTML comment could hide rows");
    const heading = /^##?\s+(.*)$/.exec(line);
    if (heading) {
      section = SECTIONS.includes(heading[1] ?? "") ? (heading[1] as string) : "";
      if (section) seenSections.add(section);
      table = "none";
      continue;
    }
    if (!section) {
      if (line === HEADER || (seenSections.size > 0 && line.startsWith("|"))) bad("a table outside the two feature sections");
      continue;
    }
    if (!line.startsWith("|")) {
      if (table !== "none" && line !== "") bad("a table row without a leading |");
      if (line === "") table = "none";
      continue;
    }
    if (table === "none") {
      if (line !== HEADER) bad("a table in a feature section without the feature header");
      table = "separator";
      continue;
    }
    if (table === "separator") {
      if (!/^\|(\s*:?-+:?\s*\|){9}$/.test(line)) bad("no separator row under the header");
      table = "rows";
      continue;
    }
    const cells = cellsOf(line);
    if (!line.endsWith("|") || cells.length !== 9) {
      bad(`a row needs 9 cells, has ${cells.length}`);
      continue;
    }
    const [id = "", feature = "", sdk = "", tool = "", status = "", issue = "", priority = "", version = "", added = ""] = cells;
    if (!id || !feature) bad("ID and Feature must not be empty");
    if (ids.has(id)) bad(`ID ${id} is used twice`);
    ids.add(id);

    if (section === "Not from the SDK") {
      if (sdk !== "-") bad("SDK calls must be - outside the SDK");
    } else {
      const names = ticked(sdk);
      if (!names) bad(`SDK calls must be backticked names: ${sdk}`);
      for (const name of names ?? []) {
        calls.add(name);
        if (!known.has(name)) bad(`not in the pin: ${name}`);
      }
    }
    const names = tool === "none" ? [] : ticked(tool);
    if (!names || names.some((n) => !n.startsWith("lr_"))) bad(`Tool must be backticked lr_ names or none: ${tool}`);
    for (const name of names ?? []) inToolCell.add(name);

    const planned = /^planned #(\d+)$/.exec(status)?.[1];
    if (!planned && !["have", "partial", "not planned", "internal"].includes(status)) bad(`unknown status: ${status}`);
    const link = /^\[#(\d+)\]\(https:\/\/github\.com\/jimjohnbeebe-jpg\/LrC_Autonomous_Gateway\/issues\/(\d+)\)$/.exec(issue);
    if (issue !== "-" && (!link || link[1] !== link[2])) bad(`Issue must be - or a full issue link: ${issue}`);
    if ((planned || status === "partial") && !link) bad(`${status} row without an issue link`);
    if (["have", "partial"].includes(status) && [tool, version, added].some((c) => c === "none" || c === "-")) bad(`${status} row without a tool, version or date`);
    if ((planned || status === "not planned") && (tool !== "none" || version !== "-" || added !== "-")) bad(`${status} row with a tool, version or date`);
    if (planned && link && link[1] !== planned) bad(`status says #${planned}, Issue says #${link[1]}`);
    if (!/^(P[0-3]|-)$/.test(priority)) bad(`Priority must be P0-P3 or -: ${priority}`);
    if (!/^(\d+\.\d+\.\d+|unreleased|-)$/.test(version)) bad(`Version must be x.y.z, unreleased or -: ${version}`);
    if (!/^(\d{4}-\d{2}-\d{2}|-)$/.test(added)) bad(`Added must be YYYY-MM-DD or -: ${added}`);
  }

  for (const s of SECTIONS) if (!seenSections.has(s)) problems.push(`no "## ${s}" section`);
  for (const t of tools) if (!inToolCell.has(t)) problems.push(`registered tool in no Tool cell: ${t}`);
  for (const t of new Set(page.match(/\blr_[a-z_]+\b/g))) if (!registered.has(t)) problems.push(`not a registered tool: ${t}`);
  for (const [module, entries] of Object.entries(pin.modules)) {
    if (!calls.has(module) && !Object.keys(entries).some((e) => calls.has(e))) problems.push(`SDK module no row names: ${module}`);
  }
  return problems;
}

const read = (rel: string): string => readFileSync(fileURLToPath(new URL(`../../docs/${rel}`, import.meta.url)), "utf8");
const pin = JSON.parse(read("sdk/sdk-16.1.json")) as Pin;

it("pins SDK 16.1 by version, build and names", () => {
  expect([pin.version, pin.build]).toEqual(["16.1", "202612111216-abc68d7a"]);
  expect(Object.keys(pin.modules)).toHaveLength(66);
  expect(pin.developParameters).toEqual(expect.arrayContaining(["Exposure", "Glow", "local_ColorgradeShadowHue"]));
});

it("docs/SDK_COVERAGE.md covers every registered tool and SDK module", () => {
  expect(check(read("SDK_COVERAGE.md"), pin, TOOL_DEFS.map((d) => d.name))).toEqual([]);
});

describe("the Lightroom version each feature needs (issue #394, src/mcp/lightroom-support.ts)", () => {
  const since = new Map(Object.values(pin.modules).flatMap((entries) => Object.entries(entries).map(([name, e]) => [name, e.since] as const)));
  const number = (version: string): number => Number(version.split(".")[0]) * 100 + Number(version.split(".")[1] ?? 0);

  it("is the newest of its calls in the SDK pin, but for AI Denoise", () => {
    const newest = (calls: readonly string[]) => calls.map((c) => since.get(c) ?? `${c} has none`).sort((a, b) => number(b) - number(a))[0];
    const differ = LRC_FEATURES.filter((f) => f.calls && newest(f.calls) !== f.since).map((f) => [f.name, f.since, newest(f.calls ?? [])]);
    // setEnhance is documented from 15.3; the plugin looks for it from 14.5 on (Needs.lua) [stated: Jim, 2026-12-27, "Go with it"].
    expect(differ).toEqual([["AI Denoise", "14.5", "15.3"]]);
    expect(LRC_FEATURES.filter((f) => !f.calls).map((f) => f.name)).toEqual(["Accessibility text", "Color grading in a mask", "Glow in a mask", "Glow and Projection", "Zooming to fit or fill", "The list of AI edits", "Showing or hiding the filter bar"]);
  });

  it("names registered tools and their arguments", () => {
    for (const f of LRC_FEATURES) {
      for (const [tool, use] of Object.entries(f.tools)) {
        const def = TOOL_DEFS.find((d) => d.name === tool);
        expect(def, tool).toBeDefined();
        if (use !== true) expect(Object.keys(def?.schema.shape ?? {}), tool).toEqual(expect.arrayContaining([...use]));
      }
      for (const tool of f.also?.match(/lr_\w+/g) ?? []) expect(TOOL_DEFS.map((d) => d.name)).toContain(tool);
    }
  });

  it("is what the tools' own texts say", () => {
    const wrong = TOOL_DEFS.flatMap((d) => {
      const known = LRC_FEATURES.filter((f) => new RegExp(`\\b${d.name}\\b`).test(toolsText(f))).map((f) => number(f.since));
      const text = d.description + JSON.stringify(z.toJSONSchema(d.schema, { io: "input" }));
      return [...text.matchAll(/Lightroom Classic (\d+(?:\.\d+)?)/g)].filter((m) => !known.includes(number(m[1] ?? ""))).map((m) => `${d.name}: ${m[0]}`);
    });
    expect(wrong).toEqual([]);
  });

  it("is on the page", () => {
    const rows = LRC_FEATURES.map((f) => `| ${f.name} | ${f.since} | ${toolsText(f)} |`);
    expect(read("SDK_COVERAGE.md").replaceAll("\r", "")).toContain(["| Feature | Lightroom Classic | Tools |", "|---|---|---|", ...rows, ""].join("\n"));
  });
});

describe("the check fails on", () => {
  const small: Pin = { version: "0", build: "0", modules: { LrA: { "a:get": {} }, LrMD5: {} }, developParameters: ["Glow"] };
  const link = "[#7](https://github.com/jimjohnbeebe-jpg/LrC_Autonomous_Gateway/issues/7)";
  const good = [
    "## SDK features", "", HEADER, "|---|---|---|---|---|---|---|---|---|",
    "| S1 | Get | `a:get`, `Glow` | `lr_a` | have | - | - | 1.5.0 | 2026-12-01 |",
    `| S2 | Hash | \`LrMD5\` | none | planned #7 | ${link} | P1 | - | - |`,
    "", "## Not from the SDK", "", HEADER, "|---|---|---|---|---|---|---|---|---|",
    "| N1 | Help | - | `lr_b` | have | - | - | unreleased | 2026-12-02 |",
  ].join("\n");
  const run = (from: string, to: string, tools = ["lr_a", "lr_b"]) => check(good.replace(from, to), small, tools).join("\n");

  it("nothing in a good page", () => expect(run("", "")).toBe(""));
  it.each([
    ["a registered tool missing from the page", "`lr_b`", "none", "registered tool in no Tool cell: lr_b"],
    ["an lr_ name that is not registered", "| Help |", "| Help, see lr_gone |", "not a registered tool: lr_gone"],
    ["a call not in the pin", "`a:get`", "`a:set`", "not in the pin: a:set"],
    ["an unbackticked call", "`a:get`,", "a:set,", "SDK calls must be backticked names"],
    ["a planned row without an issue number", `planned #7 | ${link}`, "planned | -", "unknown status: planned"],
    ["a planned row without an issue link", `| ${link} |`, "| - |", "planned #7 row without an issue link"],
    ["an unknown status", "| have |", "| done |", "unknown status: done"],
    ["a row with a missing cell", "| have | - |", "| have |", "a row needs 9 cells, has 8"],
    ["a row without a leading pipe", "| S2 |", "S2 |", "a table row without a leading |"],
    ["a have row without a date", "1.5.0 | 2026-12-01", "1.5.0 | -", "have row without a tool, version or date"],
    ["a planned row that names a tool", "`LrMD5` | none", "`LrMD5` | `lr_a`", "planned #7 row with a tool, version or date"],
    ["a table under another heading", "\n## Not from", "\n## Extra\n| S3 |\n## Not from", "a table outside the two feature sections"],
    ["commented-out rows", "## Not from", "<!-- x -->\n## Not from", "an HTML comment could hide rows"],
    ["an SDK module no row names", "`LrMD5`", "`a:get`", "SDK module no row names: LrMD5"],
  ])("%s", (_name, from, to, message) => expect(run(from, to)).toContain(message));
});

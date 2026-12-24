// `npm run library:check`'s pure parts (GitHub issue #309 group 1); the Lightroom run is docs\reports\phase11\LIBRARY-309.md.

import { expect, it } from "vitest";
import { call, runSteps, verdict, type Check, type Step } from "../src/devtools/library-check.js";
import type { Tools } from "../src/mcp/index.js";

const step = (ok: boolean): Step => ({ step: "a step", ok, ms: 1, detail: { wrong: ok ? [] : ["not turned"], seen: null } });

it("works only when every step, every answer and the put-back did", () => {
  expect(verdict([step(true)], ["y"], true)).toEqual({ worked: true, lines: ["YES a step", "YES Jim's answer 1: y"] });
  expect(verdict([step(true), step(false)], ["y"], true)).toMatchObject({ worked: false, lines: ["YES a step", "NO  a step: not turned", "YES Jim's answer 1: y"] });
  expect(verdict([step(true)], ["n"], true).worked).toBe(false);
  expect(verdict([step(true)], ["y"], false).worked).toBe(false);
  expect(verdict([], [], true).worked).toBe(false);
});

it("counts a tool this engine lacks as an answer with a code, not as a pass", async () => {
  expect(await call({} as Tools, "lr_no_such_tool", {})).toMatchObject({ code: "NO_SUCH_TOOL" });
});

it("passes no step when every tool fails, and still ends", async () => {
  const c: Check = {
    tools: {} as Tools,
    photos: { one: "u1", two: "u2", copy: "u3", names: ["a.NEF", "b.JPG"], files: ["Z:\\none\\a.NEF", "Z:\\none\\b.JPG"] },
    run: "t",
    catalogPath: "C:\\x.lrcat",
    say: () => undefined,
    ask: () => Promise.resolve("y"),
    steps: [],
    answers: [],
  };
  await runSteps(c);
  expect(c.steps.length).toBeGreaterThanOrEqual(14);
  expect(c.steps.filter((s) => s.ok)).toEqual([]);
});

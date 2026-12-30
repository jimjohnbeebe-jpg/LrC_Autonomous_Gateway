// The questions of the parity test session (engine\src\devtools\parity\session\): every building is tried, a no fails the
// check, and the head's box is taken from the mask's shape (issues #363, #364).

import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { GRID } from "../src/devtools/batch-probe-measure.js";
import type { Kit } from "../src/devtools/parity/check.js";
import { boxAround } from "../src/devtools/parity/session/s10-crop-choices.js";
import { check } from "../src/devtools/parity/session/s11-suggested-guides.js";

vi.mock("node:fs", async (original) => ({ ...(await original<object>()), existsSync: () => true, readdirSync: () => ["2-building.jpg", "1-building.jpg", "1-building.xmp", "portrait.jpg"] }));
vi.mock("../src/devtools/parity/show.js", () => ({ showPicture: () => "" }));

const line = (x: number) => ({ x1: x, y1: 0.1, x2: x, y2: 0.9 });
const PICK = { status: "pick_two", reason: "r", lines: ["A", "B", "C"].map((l, i) => ({ line: l, ...line(0.1 + 0.3 * i) })) };
let rows: Array<Record<string, unknown>>;
let asked: string[];
let set: unknown[];
beforeEach(() => { [rows, asked, set] = [[], [], []]; });

const run = async (say: (question: string) => string): Promise<string | null> => {
  const image = await sharp({ create: { width: 60, height: 40, channels: 3, background: "#888" } }).jpeg().toBuffer();
  const kit = {
    photos: (files: string[]) => Promise.resolve(files.map((_, i) => ({ uuid: String(i) }))),
    finding: () => undefined, say: () => undefined, out: "",
    previews: { render: () => Promise.resolve({ jpeg: image }) },
    ask: (q: string) => (asked.push(q), Promise.resolve(say(q))),
    tools: { call: (_: unknown, a: { uuids?: string[]; items?: unknown[] }) => (a.items && set.push(...a.items), Promise.resolve({ json: { photos: a.uuids ? [rows[Number(a.uuids[0])]] : [] }, image })) },
  } as unknown as Kit;
  return ("run" in check ? check.run(kit) : Promise.reject(new Error("no run"))).then(() => null, (e: Error) => e.message);
};

describe("suggested guides", () => {
  it("tries every building, sets the two lines Jim takes, and passes on his yes", async () => {
    rows = [{ status: "suggested", guides: [line(0.2), line(0.8)] }, PICK];
    expect(await run((q) => (q.includes("line B") ? "n" : "y"))).toBeNull();
    expect(set).toEqual([{ uuid: "0", guides: [line(0.2), line(0.8)] }, { uuid: "1", guides: [line(0.1), line(0.7)] }]);
    expect(asked.filter((q) => q.startsWith("1-building.jpg"))).toHaveLength(2);
  });

  it("fails on a no and on a photo without lines, and names each photo", async () => {
    rows = [{ status: "suggested", guides: [line(0.2), line(0.8)] }, { status: "nothing_found", reason: "none" }];
    expect(await run((q) => (q.includes("AFTER") ? "n" : "y"))).toBe("1-building.jpg: not upright after; 2-building.jpg: no lines: none");
    rows = [PICK, PICK];
    expect(await run(() => "n")).toMatch(/1-building.jpg: no two of its lines.*2-building.jpg: no two/);
  });
});

it("measures the head's box from the masks' shape, without specks", () => {
  const shape = new Uint8Array(GRID * GRID);
  for (let y = 30; y < 190; y++) shape.fill(1, y * GRID + 100, y * GRID + 160);
  shape[250 * GRID + 5] = 1;
  const box = boxAround(shape)!;
  for (const [got, want] of [[box.x, 100], [box.y, 30], [box.x + box.w, 160], [box.y + box.h, 190]] as const) expect(Math.abs(got * GRID - want)).toBeLessThanOrEqual(3);
  expect(boxAround(new Uint8Array(GRID * GRID))).toBeNull();
});

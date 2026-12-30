// The questions of the parity test session (engine\src\devtools\parity\session\): every building is tried, Jim is asked
// once, a no fails the check, and the head's box is taken from the mask's shape (issues #363, #364).

import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { GRID } from "../src/devtools/batch-probe-measure.js";
import type { Kit } from "../src/devtools/parity/check.js";
import { boxAround } from "../src/devtools/parity/session/s10-crop-choices.js";
import { check, leanAfter } from "../src/devtools/parity/session/s11-suggested-guides.js";

vi.mock("node:fs", async (original) => ({ ...(await original<object>()), existsSync: () => true, readdirSync: () => ["2-building.jpg", "1-building.jpg", "1-building.xmp", "portrait.jpg"] }));
vi.mock("../src/devtools/parity/show.js", () => ({ showPicture: () => "" }));

const line = (x: number) => ({ x1: x, y1: 0.1, x2: x, y2: 0.9 });
const SURE = { status: "suggested", guides: [line(0.2), line(0.8)] };
const PICK = { status: "pick_two", reason: "r", lines: [{ line: "A", ...line(0.1) }, { line: "B", ...line(0.7) }] };

/** The check on two buildings with these answers; `lean`: how the walls lean in the render after. What it threw, or null. */
async function run(rows: Array<Record<string, unknown>>, says = "y", lean = 0, blank = false): Promise<{ error: string | null; asked: string[]; set: string[] }> {
  const [asked, set]: [string[], string[]] = [[], []];
  const [width, height] = [600, 400];
  const data = Uint8Array.from({ length: width * height }, (_, i) => {
    const [x, y] = [i % width, Math.floor(i / width)];
    return !blank && x > 120 + lean * y && x < 480 - lean * y ? 60 : 210;
  });
  const image = await sharp(data, { raw: { width, height, channels: 1 } }).toColourspace("srgb").jpeg().toBuffer();
  const kit = {
    photos: (files: string[]) => Promise.resolve(files.map((_, i) => ({ uuid: String(i) }))),
    finding: () => undefined, say: () => undefined, out: "",
    previews: { render: () => Promise.resolve({ jpeg: image, width, height }) },
    ask: (q: string) => (asked.push(q), Promise.resolve(says)),
    tools: {
      call: (_: unknown, a: { uuids?: string[]; items?: Array<{ uuid: string }> }) => {
        set.push(...(a.items ?? []).map((i) => i.uuid));
        return Promise.resolve({ json: { photos: a.uuids ? [rows[Number(a.uuids[0])]] : [{ status: "set" }] }, image });
      },
    },
  } as unknown as Kit;
  const error = await ("run" in check ? check.run(kit) : Promise.reject(new Error("no run"))).then(() => null, (e: Error) => e.message);
  return { error, asked, set };
}

describe("suggested guides", () => {
  it("tries every building, sets what the tool is sure of, and asks Jim once", async () => {
    const both = await run([SURE, SURE]);
    expect(both).toMatchObject({ error: null, set: ["0", "1"] });
    expect(both.asked).toEqual([expect.stringContaining("1-building.jpg")]);
    expect(await run([PICK, SURE])).toMatchObject({ error: null, set: ["1"], asked: [expect.stringContaining("2-building.jpg")] });
  });

  it("fails on Jim's no, on walls that still lean, on no lines, and when it was sure of none", async () => {
    expect((await run([SURE, PICK], "n")).error).toMatch(/1-building.jpg: Jim said/);
    expect((await run([PICK, SURE], "y", 0.08)).error).toMatch(/2-building.jpg: it still leans, by 0.08/);
    expect((await run([PICK, SURE], "y", 0, true)).error).toMatch(/2-building.jpg: not measured/);
    expect((await run([SURE, { status: "nothing_found", reason: "none" }])).error).toBe("2-building.jpg: no lines: none");
    expect((await run([PICK, PICK])).error).toMatch(/sure of no building/);
  });
});

it("measures the walls after Upright, not the slanted white borders it leaves", async () => {
  // As on Jim's building: the borders lean by .17 and .08. The walls lean towards each other, the more the further out.
  const [width, height] = [1600, 1067];
  const drawn = (lean: number, walls: readonly number[]): Promise<Buffer> => {
    const data = Uint8Array.from({ length: width * height }, (_, i) => {
      const [x, y] = [i % width, Math.floor(i / width)];
      if (x < 5 + 0.17 * y || x > 1590 - 0.08 * y) return 255;
      return walls.filter((w) => x > w + ((800 - w) / 600) * lean * (height / 2 - y)).length % 2 ? 90 : 200;
    });
    return sharp(data, { raw: { width, height, channels: 1 } }).toColourspace("srgb").jpeg({ quality: 85 }).toBuffer();
  };
  const walls = [230, 420, 610, 1000, 1200, 1390];
  expect(await leanAfter(await drawn(0, walls), { width, height })).toBeLessThan(0.005);
  expect(await leanAfter(await drawn(0.12, walls), { width, height })).toBeGreaterThan(0.04);
  expect(await leanAfter(await drawn(0, []), { width, height })).toBeNull();
});

it("measures the head's box from the masks' shape, without specks", () => {
  const shape = new Uint8Array(GRID * GRID);
  for (let y = 30; y < 190; y++) shape.fill(1, y * GRID + 100, y * GRID + 160);
  shape[250 * GRID + 5] = 1;
  const box = boxAround(shape)!;
  for (const [got, want] of [[box.x, 100], [box.y, 30], [box.x + box.w, 160], [box.y + box.h, 190]] as const) expect(Math.abs(got * GRID - want)).toBeLessThanOrEqual(3);
  expect(boxAround(new Uint8Array(GRID * GRID))).toBeNull();
});

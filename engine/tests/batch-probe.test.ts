// What `npm run batch:probe` measures (engine\src\devtools\batch-probe-measure.ts, issue #347).

import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { BridgeClient } from "../src/bridge/index.js";
import { GRID, aiParts, footprint, settled, shares, withPings } from "../src/devtools/batch-probe-measure.js";
import { C, IMAGE, M, WHAT, type Correction } from "../src/params/mask-table.js";
import { FakePlugin } from "./helpers/fake-plugin.js";

/** Rows `from` to `to` (of GRID) set. */
const rows = (from: number, to: number): Uint8Array => Uint8Array.from({ length: GRID * GRID }, (_, i) => (i >= from * GRID && i < to * GRID ? 1 : 0));

describe("batch probe: where a render darkened", () => {
  const own = rows(0, 100);
  const source = rows(0, 40);

  it("tells the target's own sky from the source's", () => {
    expect(shares(own, own, source).where).toBe("the target's sky");
    expect(shares(source, own, source).where).toBe("the source's sky");
    expect(shares(rows(200, 256), own, source).where).toBe("neither");
    expect(shares(rows(0, 0), own, source).where).toBe("no change");
    expect(shares(own, own, own).where).toBe("the two skies cover the same pixels");
  });

  it("marks the pixels that got darker", async () => {
    const grey = (v: number): Promise<Buffer> => sharp({ create: { width: 8, height: 8, channels: 3, background: { r: v, g: v, b: v } } }).png().toBuffer();
    expect((await footprint(await grey(200), await grey(100))).every((v) => v === 1)).toBe(true);
    expect((await footprint(await grey(100), await grey(200))).every((v) => v === 0)).toBe(true);
  });
});

describe("batch probe: pings during a command", () => {
  it("counts the pings and answers a failed command instead of throwing", async () => {
    const slow = await withPings(async () => {}, () => new Promise((resolve) => setTimeout(() => resolve("done"), 60)), 10);
    expect([slow.value, slow.pings.failed, slow.pings.sent > 1]).toEqual(["done", 0, true]);
    expect(slow.pings.late).toBe(0);
    const failed = await withPings(() => Promise.reject(new Error("no ping")), () => Promise.reject(new Error("no answer")), 10);
    expect([failed.error, failed.pings.failed]).toEqual([expect.stringContaining("no answer"), 1]);
  });
});

describe("batch probe: a blocked bridge", () => {
  it("counts a ping the client waited out as late, not as answered in time", async () => {
    const plugin = await FakePlugin.start();
    let silentUntil = 0;
    plugin.handlers.set("ping", async () => {
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, silentUntil - Date.now())));
      return { ok: true, payload: { pong: true } };
    });
    const client = new BridgeClient({ heartbeatMs: 40, connectGapMs: 5, commandPort: plugin.commandPort, eventPort: plugin.eventPort, readToken: () => plugin.token, silenceAllowanceMs: () => 5000 });
    try {
      client.start();
      await client.waitConnected(2000);
      silentUntil = Date.now() + 400;
      const { pings } = await withPings(() => client.request("ping", {}, { timeoutMs: 100 }), () => new Promise((resolve) => setTimeout(resolve, 500)), 10, 200);
      expect([pings.failed, pings.late]).toEqual([0, 1]);
      expect(pings.max_ms).toBeGreaterThan(200);
    } finally {
      client.stop();
      await plugin.close();
    }
  });
});

describe("batch probe: a mask table's AI parts", () => {
  const entry = (name: string, fields: Record<string, unknown>) => ({ [C.name]: name, [C.masks]: [{ [M.what]: WHAT.image, ...fields }] }) as unknown as Correction;

  it("records ErrorReason and stops waiting on it", () => {
    const failed = aiParts([entry("Subject", { [IMAGE.errorReason]: 1 })]);
    expect(failed[0]?.fields[IMAGE.errorReason]).toBe(1);
    expect(settled(failed)).toBe(true);
    expect(settled(aiParts([entry("Sky", { [IMAGE.errorReason]: 0 })]))).toBe(false);
    expect(settled(aiParts([entry("Sky", { [IMAGE.digest]: "d" })]))).toBe(true);
  });
});

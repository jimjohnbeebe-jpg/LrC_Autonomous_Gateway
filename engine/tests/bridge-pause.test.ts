// The bridge client rides out a plugin pause while the engine allows a longer silence
// (silenceAllowanceMs: a session is open; PHASE5_PLAN row 5, decision D1): no drop, and a request the
// paused plugin answers late still resolves. Past the allowance the heartbeat drops as before, and a
// request the plugin leaves unanswered while it still answers pings times out as before.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BridgeClient, BridgeError, RetryingBridgeClient } from "../src/bridge/index.js";
import { FakePlugin, type FakeReply } from "./helpers/fake-plugin.js";
import { retryableRead } from "../src/mcp/write-record.js";

// Heartbeat 40 ms, 3 missed beats: without the allowance the bridge drops after 120 ms of silence.
const FAST = { reconnectMs: 30, heartbeatMs: 40, missedBeats: 3, connectGapMs: 5, handshakeTimeoutMs: 500 };
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

let plugin: FakePlugin;
let client: BridgeClient;
let allowance: number;
/** True while the plugin is "paused": it answers nothing, not even pings. */
let paused: boolean;
/** Ends the pause: pings get pongs again, and the late request is answered once `hold` is off. */
let unpause: () => void;
/** While true, the late request stays unanswered after the pause, as a command Lightroom is still working on. */
let hold: boolean;

const pong = (nonce: unknown): FakeReply => ({ ok: true, payload: { pong: true, ...(nonce ? { nonce } : {}) } });

beforeEach(async () => {
  plugin = await FakePlugin.start();
  allowance = 0;
  paused = false;
  hold = false;
  const resumed = new Promise<void>((resolve) => {
    unpause = () => {
      paused = false;
      resolve();
    };
  });
  plugin.handlers.set("ping", async (p) => {
    if (p["nonce"] === "late") {
      // The request the test waits on: answered once the pause is over.
      if (paused) await resumed;
      while (hold) await sleep(5);
      return pong("late");
    }
    return paused ? "silent" : pong(p["nonce"]);
  });
  client = new BridgeClient({ ...FAST, commandPort: plugin.commandPort, eventPort: plugin.eventPort, readToken: () => plugin.token, silenceAllowanceMs: () => allowance });
  client.start();
  await client.waitConnected(2000);
});

afterEach(async () => {
  client.stop();
  await plugin.close();
});

async function rejection(p: Promise<unknown>): Promise<BridgeError> {
  try {
    await p;
  } catch (err) {
    if (err instanceof BridgeError) return err;
    throw err;
  }
  throw new Error("expected a rejection");
}

/** A 300 ms wait, timed with Date.now: two times cut to whole milliseconds, and a timer that fires early, make it read a little less (299 in CI on PR #459). */
const WAITED_300 = 295;

describe("bridge client: a plugin pause", () => {
  it("while allowed, waits out a pause longer than three beats: no drop, and the late answer arrives", async () => {
    allowance = 1000;
    paused = true;
    const late = client.request("ping", { nonce: "late" }, { timeoutMs: 150 });
    await sleep(400); // over three beats (120 ms) and over the request's own timeout
    unpause();
    expect((await late).nonce).toBe("late");
    expect([client.getState(), client.stats.drops]).toEqual(["connected", 0]);
  });

  it("after the pause, a request Lightroom is still working on gets its timeout again, not one more beat", async () => {
    // Pongs come at once after the pause, so pluginPaused() turns false while the late answer is held;
    // the request's next check used to fail it a beat later (issue #127 review).
    allowance = 1000;
    paused = true;
    hold = true;
    const late = client.request("ping", { nonce: "late" }, { timeoutMs: 300 });
    await sleep(400);
    unpause();
    while (client.pluginPaused()) await sleep(5);
    await sleep(120); // three beats with the pause over: the old client had failed the request by now
    hold = false;
    expect((await late).nonce).toBe("late");
    expect(client.stats.drops).toBe(0);
  });

  it("waits out a pause with a request whose timeout is shorter than three beats", async () => {
    // A HUD update's 5 s against three 2 s beats (Greptile, PR #47): here 80 ms against 120 ms.
    allowance = 1000;
    paused = true;
    const late = client.request("ping", { nonce: "late" }, { timeoutMs: 80 });
    await sleep(400);
    unpause();
    expect((await late).nonce).toBe("late");
    expect(client.stats.drops).toBe(0);
  });

  it("with no session open, a long read outlasts a silence shorter than its own timeout (issue #325)", async () => {
    // lr_list_keywords: 60 s for the call, 18.5 s of silence, three beats of 2 s; here 1000, 300 and 40 ms.
    plugin.handlers.set("list_keywords", async () => {
      paused = true;
      await sleep(300);
      paused = false;
      return { ok: true, payload: { count: 1, keywords: ["Night"] } };
    });
    expect((await client.request("list_keywords", { offset: 0, limit: 1 }, { timeoutMs: 1000 })).keywords).toEqual(["Night"]);
    expect(client.stats.drops).toBe(0);
    // Answered: a plugin that is gone now is dropped after three beats again.
    paused = true;
    const started = Date.now();
    while (client.stats.drops === 0 && Date.now() - started < 900) await sleep(5);
    expect(client.stats.drops).toBe(1);
    expect(Date.now() - started).toBeLessThan(400);
  });

  it("without a session, a silence longer than the request's timeout drops the bridge and fails it", async () => {
    paused = true;
    const started = Date.now();
    const e = await rejection(client.request("ping", { nonce: "late" }, { timeoutMs: 300 }));
    unpause();
    expect(e.code).toBe("disconnected");
    expect(Date.now() - started).toBeGreaterThanOrEqual(WAITED_300);
    expect(client.stats.last_drop_reason).toMatch(/heartbeat/);
  });

  it("past the allowance, drops as before", async () => {
    allowance = 300;
    paused = true;
    const started = Date.now();
    const e = await rejection(client.request("ping", { nonce: "late" }, { timeoutMs: 150 }));
    const waited = Date.now() - started;
    unpause();
    expect(e.code).toBe("disconnected");
    expect(client.stats.last_drop_reason).toMatch(/heartbeat/);
    expect(waited).toBeGreaterThanOrEqual(WAITED_300);
  });

  it("a request the plugin leaves unanswered while it still answers pings times out as before", async () => {
    allowance = 1000;
    plugin.handlers.set("get_prefs", () => "silent");
    const e = await rejection(client.request("get_prefs", {}, { timeoutMs: 150 }));
    expect(e.code).toBe("timeout");
    expect(client.stats.drops).toBe(0);
  });
});

describe("a read the bridge dropped (issue #325)", () => {
  /** Sends `name` through a retrying client whose connection the plugin closes on the first `drops` askings. */
  async function dropped(name: "list_keywords" | "set_rating", drops: number): Promise<{ asked: number; outcome: unknown }> {
    client.stop();
    const retrying = new RetryingBridgeClient(retryableRead, { ...FAST, commandPort: plugin.commandPort, eventPort: plugin.eventPort, readToken: () => plugin.token });
    let asked = 0;
    plugin.handlers.set(name, () => {
      if (++asked <= drops) plugin.dropEventClient();
      return asked <= drops ? "silent" : { ok: true, payload: { count: 0, keywords: [] } };
    });
    retrying.start();
    await retrying.waitConnected(2000);
    const call = name === "set_rating" ? retrying.request(name, { photo_uuid: "u", rating: 1 }) : retrying.request(name, { offset: 0, limit: 1 });
    const outcome = await call.then((r) => r, (e: BridgeError) => e.code);
    retrying.stop();
    return { asked, outcome };
  }

  it("is sent once more when the plugin is back, and only once", async () => {
    expect(await dropped("list_keywords", 1)).toEqual({ asked: 2, outcome: { count: 0, keywords: [] } });
    expect(await dropped("list_keywords", 9)).toEqual({ asked: 2, outcome: "disconnected" });
  });

  it("never repeats a write, nor a read that moves Lightroom's view", async () => {
    expect(await dropped("set_rating", 1)).toEqual({ asked: 1, outcome: "disconnected" });
    expect([retryableRead("hold_view"), retryableRead("export_preview"), retryableRead("get_metadata")]).toEqual([false, false, true]);
  });
});

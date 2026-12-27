// The bridge gate's short answer (src/mcp/bridge-gate.ts REFUSED_MS, issue #394): a port that refuses or a missing token
// file means Lightroom is closed or still starting, and is answered before the usual wait ends; a plugin that is there but
// silent, or a link just lost, keeps the whole wait. Times are scaled down: the wait 900 ms, the short answer from 150 ms.

import { afterEach, describe, expect, it } from "vitest";
import { BridgeClient, type BridgeClientOptions } from "../src/bridge/index.js";
import { BridgeGate, toToolError } from "../src/mcp/index.js";
import { FakePlugin, waitUntil } from "./helpers/fake-plugin.js";

const WAIT = 900;
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
});

async function plugin(ports?: { command: number; event: number }): Promise<FakePlugin> {
  const p = await FakePlugin.start(ports);
  cleanup.push(() => p.close());
  return p;
}

/** Two ports that were free a moment ago. */
async function closedPorts(): Promise<{ command: number; event: number }> {
  const p = await FakePlugin.start();
  await p.close();
  return { command: p.commandPort, event: p.eventPort };
}

function gateOn(ports: { command: number; event: number }, options: BridgeClientOptions = {}) {
  const client = new BridgeClient({ commandPort: ports.command, eventPort: ports.event, connectGapMs: 5, reconnectMs: 60, readToken: () => "fake-token", ...options });
  const gate = new BridgeGate(client, async () => ({ ok: true, lock: { port: 1, release: async () => {} } }), { waitMs: WAIT, refusedMs: 150 });
  cleanup.push(() => gate.release());
  return { client, gate };
}

async function answer(waiting: Promise<void>): Promise<{ took: number; message: string | null }> {
  const started = performance.now();
  const err = await waiting.then(
    () => null,
    (e: unknown) => toToolError(e),
  );
  if (err) expect(err.body()).toMatchObject({ code: "BRIDGE_DISCONNECTED", recoverable: true });
  return { took: performance.now() - started, message: err?.message ?? null };
}

describe("bridge gate: Lightroom closed or still starting", () => {
  it.each([
    ["the port refuses", {}, /ECONNREFUSED/],
    ["there is no token file", { readToken: () => null }, /no bridge token/],
  ])("answers soon, after trying again, when %s", async (_, options, why) => {
    const { client, gate } = gateOn(await closedPorts(), options);
    const { took, message } = await answer(gate.ready());
    expect(took).toBeGreaterThanOrEqual(149);
    expect(took).toBeLessThan(WAIT - 200);
    expect(client.stats.connect_failures).toBeGreaterThanOrEqual(2);
    expect(message).toMatch(/plugin enabled.*closed or still starting; starting can take a minute or more, so try again then/);
    expect(message).toMatch(why);
  });

  it("connects when the plugin starts listening within the short wait", async () => {
    const ports = await closedPorts();
    const { client, gate } = gateOn(ports);
    const waiting = answer(gate.ready());
    await waitUntil(() => client.stats.connect_failures >= 1);
    await plugin(ports);
    expect((await waiting).message).toBeNull();
  });

  it("does not take a refusal from before for this try's: a connection under way is waited for", async () => {
    const ports = await closedPorts();
    const { client, gate } = gateOn(ports, { connectGapMs: 400 });
    await gate.start();
    await waitUntil(() => client.stats.connect_failures >= 3);
    await plugin(ports);
    const { took, message } = await answer(gate.ready());
    expect(message).toBeNull();
    expect(took).toBeGreaterThan(300); // well past the short answer's 150 ms
  });

  it("keeps a wait its caller gave", async () => {
    const { gate } = gateOn(await closedPorts());
    const { took, message } = await answer(gate.ready(500));
    expect(took).toBeGreaterThanOrEqual(499);
    expect(message).toMatch(/not connected within 500 ms/);
  });
});

describe("bridge gate: Lightroom open", () => {
  it.each(["hello", "event port"])("keeps the whole wait when the plugin does not answer (%s)", async (silent) => {
    const p = await plugin();
    p.handlers.set("hello", () => "silent");
    const event = silent === "hello" ? p.eventPort : (await closedPorts()).event;
    const { gate } = gateOn({ command: p.commandPort, event }, { handshakeTimeoutMs: 100 });
    const { took, message } = await answer(gate.ready());
    expect(took).toBeGreaterThanOrEqual(WAIT - 1);
    expect(message).toMatch(/not connected within 900 ms/);
  });

  it("keeps the whole wait after a link just lost, though the port refuses", async () => {
    const p = await FakePlugin.start();
    const { client, gate } = gateOn({ command: p.commandPort, event: p.eventPort });
    await gate.ready();
    await p.close();
    await waitUntil(() => client.stats.connect_failures >= 1);
    expect((await answer(gate.ready())).took).toBeGreaterThanOrEqual(WAIT - 1);
    // Longer ago than the wait: Lightroom is closed, and the old drop is not given as the reason.
    const { took, message } = await answer(gate.ready());
    expect(took).toBeLessThan(WAIT - 200);
    expect(message).toMatch(/still starting.*ECONNREFUSED/);
  });

  it("measures how long ago the link was lost at the call: a plugin back late in the wait still connects", async () => {
    const p = await FakePlugin.start();
    const ports = { command: p.commandPort, event: p.eventPort };
    const { gate } = gateOn(ports);
    await gate.ready();
    await p.close();
    await new Promise((r) => setTimeout(r, WAIT * 0.7));
    const waiting = answer(gate.ready());
    await new Promise((r) => setTimeout(r, WAIT * 0.5)); // 1.2 waits after the drop, 0.5 into the call
    await plugin(ports);
    expect((await waiting).message).toBeNull();
  });
});

// Which way of writing a develop setting to a raw without a Temperature is taken? Throwaway catalog only.
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os"; import path from "node:path"; import { pathToFileURL } from "node:url";
const R = "D:/Developer/LrC_Autonomous_Gateway"; const m = (p) => import(pathToFileURL(`${R}/engine/dist/${p}`).href);
const [{ BridgeClient }, mcp, { IntentLibrary }, { loadDefaultParamMap }, { PreviewService }, { call }, { requireThrowaway }] = await Promise.all(["bridge/index.js", "mcp/index.js", "intents/index.js", "params/index.js", "preview/index.js", "devtools/library-check.js", "devtools/throwaway.js"].map(m));
const dev = mcp.devOverrides(), map = loadDefaultParamMap();
const client = new BridgeClient({ engineVersion: mcp.ENGINE_VERSION, log: () => {}, silenceAllowanceMs: () => 60000, ...dev.bridge });
const gate = new mcp.BridgeGate(client, () => mcp.acquireInstanceLock(dev.lockPort));
const tools = new mcp.Tools({ client, map, previews: new PreviewService(client), intents: new IntentLibrary({ map }), sessionLogDir: mkdtempSync(path.join(os.tmpdir(), "avg-fw-")), engineVersion: mcp.ENGINE_VERSION, ensureBridge: (w) => gate.ready(w), hud: false });
const stamp = Date.now().toString(36), dir = path.join(os.tmpdir(), "LrC-AVG", "fresh-write", `photos-${stamp}`), out = path.join(os.tmpdir(), "LrC-AVG", "fresh-write", `race-${stamp}.json`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const T = { timeoutMs: 60000 };
const read = async (uuid) => { const s = (await client.request("get_settings", { photo_uuid: uuid })).settings; return { exp: s.Exposure2012, T: s.Temperature ?? null }; };
const poll = async (uuid, want, sec = 6) => { const t0 = Date.now(), seen = []; let last = ""; while (Date.now() - t0 < sec * 1000) { const v = await read(uuid), k = JSON.stringify(v); if (k !== last) { seen.push({ s: ((Date.now() - t0) / 1000).toFixed(1), ...v }); last = k; } await sleep(400); } return { taken: (await read(uuid)).exp === want, seen }; };
const direct = (uuid, v) => client.request("apply_settings", { photo_uuid: uuid, settings: { Exposure2012: v }, history_name: "AVG fresh-write" }, T);
const indev = (uuid, v) => client.request("set_develop_settings", { photo_uuid: uuid, settings: { Exposure2012: v }, history_name: "AVG fresh-write", snapshot_name: `AVG fw ${v}` }, T);
const now = (r) => ({ exp: r.read_back.Exposure2012, T: r.read_back.Temperature ?? null, status: r.status });
const twice = async (uuid, w) => { const a = now(await w(uuid, 1)); const p1 = await poll(uuid, 1); const b = now(await w(uuid, 0.5)); const p2 = await poll(uuid, 0.5, 3); return { first: a, p1, second: b, p2 }; };
const previews = new PreviewService(client);
const one = async (u, w) => { const t0 = Date.now(); const a = now(await w(u, 1)); return { ms: Date.now() - t0, first: a, p1: await poll(u, 1, 4) }; };
const opened = (d) => async (u) => { const t0 = Date.now(); await client.request("select_photo", { uuid: u, in_develop: true }, T); const open_ms = Date.now() - t0, at = await read(u); await sleep(d); return { open_ms, at, before: await read(u), ...(await one(u, direct)) }; };
const arms = {
  rendered: async (u) => { const r = await previews.render({ photoUuid: u, longEdge: 1024, quality: 80 }).catch((e) => ({ error: String(e) })); return { preview: r.error ?? "ok", before: await read(u), ...(await one(u, indev)) }; },
  open0: opened(0), open500: opened(500), open1000: opened(1000), open3000: opened(3000),
};
const uuids = [], res = [];
try {
  await gate.ready(); requireThrowaway(client); mkdirSync(dir, { recursive: true });
  const order = ["rendered","rendered","rendered","rendered","open0","open0","open500","open500","open1000","open1000","open3000","open3000"];
  order.forEach((a, i) => copyFileSync(`${R}/fixtures/${Math.floor(i / 2) % 2 ? "20260907-_OZ80093" : "20260906-_OZ80005"}.NEF`, path.join(dir, `FW${stamp}-${i}-${a}.NEF`)));
  const j = await call(tools, "lr_import_photos", { source: dir }); const imp = j.imported ?? []; uuids.push(...imp.map((p) => p.uuid));
  for (const [i, a] of order.entries()) {
    const u = imp.find((p) => path.basename(p.path).startsWith(`FW${stamp}-${i}-`))?.uuid; const start = await read(u);
    const r = await arms[a](u).catch((e) => ({ error: String(e) })); res.push({ i, arm: a, start, ...r }); console.log(JSON.stringify(res.at(-1)));
  }
} catch (e) { console.log("STOPPED", String(e)); } finally {
  if (uuids.length) { const b = await call(tools, "lr_remove_photos", { uuids, confirm: true }); console.log("removed:", b.status); if (b.status === "removed") rmSync(dir, { recursive: true, force: true }); }
  writeFileSync(out, JSON.stringify(res, null, 1)); console.log(out); await gate.release(); process.exitCode = 0;
}

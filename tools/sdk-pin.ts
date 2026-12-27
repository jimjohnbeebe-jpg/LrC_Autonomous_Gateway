// Issue #384: the Lightroom Classic SDK name pin.
//   npm run sdk:pin -- <kit folder>     writes docs/sdk/sdk-<version>.json
//   npm run sdk:diff -- <old> <new>     each a kit folder or a pin json
// Names, argument names, the version Adobe's page first supports an entry in (`since`, issue #394; not every entry gives
// one) and a hash of its text only: Adobe's reference is copyrighted and is never written out.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

type Entry = { args: string; hash: string; since?: string };
type Pin = { version: string; build: string; modules: Record<string, Record<string, Entry>>; developParameters: string[] };

const sorted = <T>(o: Record<string, T>): Record<string, T> => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k] as T]));
const text = (html: string): string =>
  html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

/** One module page: the summary's function and property names, each hashed from its detail block. */
function readModule(name: string, html: string): Record<string, Entry> {
  const details = new Map<string, string>();
  for (const block of html.split(/(?=<dt><a name=")/).slice(1)) {
    const id = /^<dt><a name="([^"]+)"/.exec(block)?.[1] ?? "";
    const body = block.split(/<h2|<\/div>\s*<!-- id="content"/)[0] ?? "";
    details.set(id, (details.get(id) ?? "") + text(body)); // a repeated anchor (overload) keeps both texts in the hash
  }
  const entries: Record<string, Entry> = {};
  for (const m of html.matchAll(/<div class="(?:function|property)_name"><a href="#([^"]+)">([^<]+)<\/a>(.*?)<\/div>/g)) {
    const [, anchor = "", entry = "", rest = ""] = m;
    if (entry in entries) throw new Error(`${name}: ${entry} is in the summary twice; the pin would lose one`);
    const detail = details.get(anchor);
    if (detail === undefined) console.warn(`warning: ${name}: ${entry} has no detail block`);
    const args = text(rest).replace(/^\(\s*|\s*\)$/g, "");
    // The first one: a later one is of an argument added since (photo:updateAISettings, 13.3 and then 15.4).
    const since = /first supported (?:in|as of) (?:[a-z]+ )?(\d+(?:\.\d+)*)/i.exec(detail ?? "")?.[1];
    entries[entry] = { args, hash: createHash("sha256").update(detail ?? "").digest("hex").slice(0, 8), ...(since ? { since } : {}) };
    details.delete(anchor);
  }
  if (details.size > 0) console.warn(`warning: ${name}: detail without a summary line, not pinned: ${[...details.keys()].join(", ")}`);
  return sorted(entries);
}

function readKit(dir: string): Pin {
  const readmeFile = path.join(dir, "Readme.txt");
  const modulesDir = path.join(dir, "API Reference", "modules");
  if (!existsSync(readmeFile) || !existsSync(modulesDir)) throw new Error(`not an SDK kit (needs Readme.txt and API Reference/modules): ${dir}`);
  const readme = readFileSync(readmeFile, "utf8");
  const version = /Lightroom Classic ([\d.]+) Software Development Kit/.exec(readme)?.[1];
  const build = /Build:\s*"([^"]+)"/.exec(readme)?.[1];
  if (!version || !build) throw new Error(`not an SDK kit (no version or build in ${readmeFile})`);
  const modules: Pin["modules"] = {};
  let developParameters: string[] = [];
  for (const file of readdirSync(modulesDir).filter((f) => f.endsWith(".html"))) {
    const name = file.slice(0, -".html".length);
    const html = readFileSync(path.join(modulesDir, file), "utf8");
    modules[name] = readModule(name, html);
    if (name === "LrDevelopController") {
      const pre = /class="module_description">[\s\S]*?<pre>([\s\S]*?)<\/pre>/.exec(html)?.[1] ?? "";
      developParameters = [...new Set([...pre.matchAll(/(?:"|&quot;)([A-Za-z0-9_]+)(?:"|&quot;)/g)].map((m) => m[1] ?? ""))].sort();
    }
  }
  if (developParameters.length === 0) throw new Error(`no Develop parameter names found in LrDevelopController.html under ${dir}`);
  return { version, build, modules: sorted(modules), developParameters };
}

function load(source: string): Pin {
  if (!existsSync(source)) throw new Error(`no such kit folder or pin: ${source}`);
  return statSync(source).isDirectory() ? readKit(source) : (JSON.parse(readFileSync(source, "utf8")) as Pin);
}

function diff(a: Pin, b: Pin): string {
  const entries = (p: Pin) => new Map<string, Pin["modules"][string][string]>(Object.entries(p.modules).flatMap(([m, es]) => Object.entries(es).map(([n, e]) => [`${m} ${n}`, e] as const)));
  const [ea, eb] = [entries(a), entries(b)];
  const out = [`SDK ${a.version} (${a.build}) -> ${b.version} (${b.build})`];
  const section = (title: string, items: string[]) => out.push("", `${title}: ${items.length}`, ...items.map((i) => `  ${i}`));
  const minus = (x: Iterable<string>, y: Iterable<string>) => {
    const s = new Set(y);
    return [...x].filter((i) => !s.has(i));
  };
  section("new modules", minus(Object.keys(b.modules), Object.keys(a.modules)));
  section("removed modules", minus(Object.keys(a.modules), Object.keys(b.modules)));
  section("new entries", minus(eb.keys(), ea.keys()).map((k) => `${k}(${eb.get(k)?.args})`));
  section("changed entries", [...eb].flatMap(([k, e]) => {
    const old = ea.get(k);
    if (!old || (old.args === e.args && old.hash === e.hash)) return [];
    return [old.args === e.args ? `${k} (description)` : `${k} (${old.args}) -> (${e.args})`];
  }));
  section("removed entries", minus(ea.keys(), eb.keys()));
  section("new develop parameters", minus(b.developParameters, a.developParameters));
  section("removed develop parameters", minus(a.developParameters, b.developParameters));
  return out.join("\n");
}

const [command, first, second] = process.argv.slice(2);
if (command === "pin" && first) {
  const pin = readKit(first);
  const dir = path.resolve(import.meta.dirname, "..", "docs", "sdk");
  mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `sdk-${pin.version}.json`);
  writeFileSync(out, JSON.stringify(pin, null, 2) + "\n");
  const count = Object.values(pin.modules).reduce((n, m) => n + Object.keys(m).length, 0);
  console.log(`wrote ${out}: ${Object.keys(pin.modules).length} modules, ${count} entries, ${pin.developParameters.length} develop parameters`);
} else if (command === "diff" && first && second) {
  console.log(diff(load(first), load(second)));
} else {
  console.error("usage: npm run sdk:pin -- <kit folder> | npm run sdk:diff -- <old kit or pin> <new kit or pin>");
  process.exitCode = 1;
}

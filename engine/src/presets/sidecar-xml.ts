// A strict reader for an .xmp sidecar, which any program may have written (GitHub issue #399): xmp-parse.ts reads preset
// files only and skips what it does not know. Here every "<" must be a tag, a comment or a processing instruction; a
// DOCTYPE is refused, so there are no entity definitions and nothing outside the file is ever read. Names are resolved
// through their xmlns, so a program that calls the camera-raw namespace something else is read the same.

import { unescapeXml, type XmlNode } from "./xmp-parse.js";

const PREFIXES: Readonly<Record<string, string>> = {
  "http://ns.adobe.com/camera-raw-settings/1.0/": "crs",
  "http://ns.adobe.com/xap/1.0/": "xmp",
  "http://purl.org/dc/elements/1.1/": "dc",
  "http://ns.adobe.com/photoshop/1.0/": "photoshop",
  "http://www.w3.org/1999/02/22-rdf-syntax-ns#": "rdf",
  "adobe:ns:meta/": "x",
};
const TAG = /<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/y;
const ATTR = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const MAX_DEPTH = 64;

type Scope = ReadonlyMap<string, string>;
type Open = { node: XmlNode; raw: string; scope: Scope };

const bad = (why: string): never => {
  throw new Error(`XMP: ${why}`);
};
const codePoint = (n: number): string => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "\ufffd");
// The numbered ones first, but not one whose "&" is itself escaped: "&amp;#38;" is the text "&#38;".
const text = (s: string): string =>
  s.replace(/&(?:#x([\da-f]+)|#(\d+)|(?:lt|gt|quot|apos|amp));/gi, (whole, hex?: string, dec?: string) => (hex !== undefined ? codePoint(parseInt(hex, 16)) : dec !== undefined ? codePoint(Number(dec)) : unescapeXml(whole)));

/** An element's or attribute's name `raw` with the prefix this file's reader uses for its namespace; an unknown namespace keeps the file's own prefix, marked so it cannot pass for a known one. */
function resolved(raw: string, scope: Scope, isElement: boolean): string {
  const colon = raw.indexOf(":");
  // The default namespace (a bare xmlns) is an element's, never an attribute's.
  if (colon < 0) return isElement && PREFIXES[scope.get("") ?? ""] !== undefined ? `${PREFIXES[scope.get("") as string]}:${raw}` : raw;
  const prefix = raw.slice(0, colon);
  if (prefix === "xml" || prefix === "xmlns") return raw;
  const known = PREFIXES[scope.get(prefix) ?? ""];
  return `${known ?? `?${prefix}`}${raw.slice(colon)}`;
}

function element(raw: string, attrSource: string, outer: Scope): Open {
  const pairs = [...attrSource.matchAll(ATTR)].map((m) => [m[1] as string, text(m[2] ?? m[3] ?? "")] as const);
  const declared = pairs.filter(([k]) => k === "xmlns" || k.startsWith("xmlns:"));
  const scope = declared.length === 0 ? outer : new Map([...outer, ...declared.map(([k, v]) => [k.slice(6), v] as const)]);
  const attrs = new Map(pairs.filter(([k]) => !k.startsWith("xmlns")).map(([k, v]) => [resolved(k, scope, false), v]));
  return { node: { name: resolved(raw, scope, true), attrs, children: [], text: "" }, raw, scope };
}

/** Where the comment or processing instruction at `at` ends. Throws on any other "<!". */
function skipped(source: string, at: number): number | null {
  const [open, close] = source.startsWith("<!--", at) ? ["<!--", "-->"] : source.startsWith("<?", at) ? ["<?", "?>"] : [null, null];
  if (open === null) return source.startsWith("<!", at) ? bad("a DOCTYPE or CDATA part, which is not read") : null;
  const end = source.indexOf(close, at + open.length);
  return end < 0 ? bad(`${open} is not closed`) : end + close.length;
}

/** The document's root element. Throws on anything that is not well-formed. */
export function parseSidecar(source: string): XmlNode {
  const root: Open = { node: { name: "#document", attrs: new Map(), children: [], text: "" }, raw: "", scope: new Map() };
  const stack = [root];
  for (let at = 0; ; ) {
    const top = stack[stack.length - 1] as Open;
    const next = source.indexOf("<", at);
    top.node.text += source.slice(at, next < 0 ? source.length : next);
    if (next < 0) break;
    const past = skipped(source, next);
    if (past !== null) {
      at = past;
      continue;
    }
    TAG.lastIndex = next;
    const m = TAG.exec(source) ?? bad(`no tag at character ${next}`);
    at = TAG.lastIndex;
    if (m[1]) {
      if (top.raw !== m[2] || stack.length === 1) bad(`</${m[2]}> closes <${top.raw}>`);
      top.node.text = text(top.node.text.trim());
      stack.pop();
      continue;
    }
    const open = element(m[2] as string, m[3] as string, top.scope);
    top.node.children.push(open.node);
    if (!m[4] && stack.push(open) > MAX_DEPTH) bad(`more than ${MAX_DEPTH} levels`);
  }
  if (stack.length !== 1) bad(`<${(stack[stack.length - 1] as Open).raw}> is not closed`);
  return root.node.children[0] ?? bad("no element");
}

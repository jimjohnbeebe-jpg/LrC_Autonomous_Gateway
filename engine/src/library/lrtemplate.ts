// Reads a Lightroom .lrtemplate file (GitHub issue #309, lr_list_export_presets): Lua source of the form `s = { ... }`,
// written by Lightroom and by other programs' installers. The text is parsed and never run, here or in Lightroom, so a
// file dropped into a preset folder cannot execute anything. The grammar is upstream's [upstream claim:
// Automaat/lightroom-mcp@c1cda03 plugin/LightroomMCP.lrplugin/ExportPresets.lua:38-230], rewritten: strings, long strings,
// numbers, booleans, nested tables, LOC "..." and ZSTR "...", comments, and a bare name, which is an unset global and so
// nil. Anything else (a call, an operator, a second statement) is refused with its line.
//
// The text is one character per byte (latin1), so that a "\195\169" escape and raw UTF-8 bytes both come out as the same
// UTF-8 string.

export type LuaValue = string | number | boolean | LuaTable | undefined;
/** A Map, not an object: a file's key may be "__proto__". */
export type LuaTable = Map<string | number, LuaValue>;

const MAX_DEPTH = 32;

export class TemplateError extends Error {}

const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", f: "\f", v: "\v", "\\": "\\", '"': '"', "'": "'", "\n": "\n" };
const NAME = /[A-Za-z_][A-Za-z0-9_]*/y;
const NUMBER = /-?(?:0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/y;
const LONG_OPEN = /\[(=*)\[/y;
const utf8 = (bytes: string): string => Buffer.from(bytes, "latin1").toString("utf8");

/** LOC "$$$/Key=Text" shows Text. */
const localized = (text: string): string => /^\$\$\$[^=]*=([\s\S]*)$/.exec(text)?.[1] ?? text;

class Parser {
  private pos = 0;
  private readonly src: string;

  constructor(src: string) {
    this.src = src;
  }

  fail(message: string): never {
    const line = this.src.slice(0, this.pos).split("\n").length;
    throw new TemplateError(`${message} at line ${line}`);
  }

  private match(re: RegExp): RegExpExecArray | null {
    re.lastIndex = this.pos;
    return re.exec(this.src);
  }

  private take(re: RegExp): string | null {
    const m = this.match(re);
    if (m) this.pos += m[0].length;
    return m?.[0] ?? null;
  }

  /** The text up to the closing bracket of the long bracket that starts here, or null when none starts here. */
  private longBracket(what: string): string | null {
    const open = this.match(LONG_OPEN);
    if (!open) return null;
    const close = `]${open[1]}]`;
    const from = this.pos + open[0].length;
    const end = this.src.indexOf(close, from);
    if (end < 0) this.fail(`unfinished ${what}`);
    this.pos = end + close.length;
    return this.src.slice(from, end);
  }

  private space(): void {
    for (;;) {
      this.take(/\s+/y);
      if (!this.src.startsWith("--", this.pos)) return;
      this.pos += 2;
      if (this.longBracket("comment") === null) this.take(/[^\n]*/y);
    }
  }

  private expect(char: string): void {
    this.space();
    if (this.src[this.pos] !== char) this.fail(`expected '${char}'`);
    this.pos++;
  }

  private escape(): string {
    const digits = this.take(/\d{1,3}/y);
    if (digits !== null) return Number(digits) <= 255 ? String.fromCharCode(Number(digits)) : this.fail("invalid escape");
    if (this.take(/\r\n?/y) !== null) return "\n";
    return ESCAPES[this.src[this.pos++] ?? ""] ?? this.fail("invalid escape");
  }

  /** A string that starts here, or null. */
  private string(): string | null {
    const long = this.longBracket("long string");
    if (long !== null) return utf8(long.replace(/^\r?\n/, ""));
    const quote = this.src[this.pos];
    if (quote !== '"' && quote !== "'") return null;
    this.pos++;
    const parts: string[] = [];
    for (;;) {
      const plain = this.take(/[^\\"'\r\n]+/y);
      if (plain !== null) parts.push(plain);
      const c = this.src[this.pos];
      if (c === undefined || c === "\n" || c === "\r") this.fail("unfinished string");
      this.pos++;
      if (c === quote) return utf8(parts.join(""));
      parts.push(c === "\\" ? this.escape() : c);
    }
  }

  /** What follows LOC or ZSTR: a string, in parentheses or not. */
  private localizedString(word: string): string {
    this.space();
    const parens = this.src[this.pos] === "(";
    if (parens) {
      this.pos++;
      this.space();
    }
    const text = this.string() ?? this.fail(`expected a string after ${word}`);
    if (parens) this.expect(")");
    return localized(text);
  }

  private value(depth: number): LuaValue {
    this.space();
    if (this.src[this.pos] === "{") return this.table(depth);
    const text = this.string();
    if (text !== null) return text;
    const word = this.take(NAME);
    if (word === "LOC" || word === "ZSTR") return this.localizedString(word);
    if (word !== null) return word === "true" ? true : word === "false" ? false : undefined;
    const number = this.take(NUMBER);
    if (number === null) return this.fail(this.pos < this.src.length ? "expected a value" : "unexpected end of the file");
    return number.startsWith("-") ? -Number(number.slice(1)) : Number(number);
  }

  /** `name =` or `[value] =` before a table entry; null for a positional one. */
  private key(depth: number): { key: LuaValue } | null {
    if (this.src[this.pos] === "[" && !this.match(LONG_OPEN)) {
      this.pos++;
      const key = this.value(depth);
      this.expect("]");
      this.expect("=");
      return { key };
    }
    const start = this.pos;
    const name = this.take(NAME);
    if (name !== null) {
      this.space();
      if (this.src[this.pos] === "=") {
        this.pos++;
        return { key: name };
      }
    }
    this.pos = start;
    return null;
  }

  table(depth: number): LuaTable {
    if (depth > MAX_DEPTH) this.fail("tables nested too deeply");
    this.expect("{");
    const out: LuaTable = new Map();
    let index = 1;
    for (;;) {
      this.space();
      if (this.src[this.pos] === "}") {
        this.pos++;
        return out;
      }
      const named = this.key(depth + 1);
      const value = this.value(depth + 1);
      const key = named ? named.key : index++;
      if (typeof key === "string" || typeof key === "number") out.set(key, value);
      this.space();
      if (this.src[this.pos] === "," || this.src[this.pos] === ";") this.pos++;
      else if (this.src[this.pos] !== "}") this.fail("expected ',' or '}'");
    }
  }

  preset(): LuaTable {
    this.space();
    if (this.take(NAME) !== "s") this.fail("expected 's = {'");
    this.expect("=");
    this.space();
    const table = this.table(1);
    this.space();
    this.take(/;/y);
    this.space();
    if (this.pos < this.src.length) this.fail("unexpected text after the preset");
    return table;
  }
}

/** The table a .lrtemplate file assigns to `s`. Throws TemplateError. */
export function parseTemplate(file: Buffer): LuaTable {
  const bom = file.length >= 3 && file[0] === 0xef && file[1] === 0xbb && file[2] === 0xbf ? 3 : 0;
  return new Parser(file.toString("latin1", bom)).preset();
}

// What the tool log keeps of a call's arguments: all of them, but for a client's own message (lr_client_favorites `list`,
// GitHub issue #367), of which only the length. Every way into the log goes through here: a call that ran, one still
// running at its deadline, and one refused before it ran, whose arguments may be anything (Greptile, PR #435).

const PRIVATE: Readonly<Record<string, string>> = { lr_client_favorites: "list" };

export function loggedArgs(tool: string, args: unknown): unknown {
  const key = PRIVATE[tool];
  if (key === undefined || typeof args !== "object" || args === null || !(key in args)) return args;
  const { [key]: text, ...rest } = args as Record<string, unknown>;
  return text === undefined ? rest : { ...rest, [`${key}_length`]: typeof text === "string" ? text.length : JSON.stringify(text).length };
}

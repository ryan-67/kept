/**
 * Parse a command log. Supported records:
 *
 *   $ npm test
 *   ...output...
 *   exit: 0
 *
 *   {"command":"npm test","exitCode":0,"output":"..."}
 */
export function parseCommandLog(raw) {
  const text = String(raw || "").trim();
  if (!text) return { ok: false, entries: [], reason: "empty command log" };

  if (looksLikeJson(text)) {
    try {
      const parsed = JSON.parse(text);
      const entries = normalizeJsonEntries(parsed);
      return { ok: entries.length > 0, entries, reason: entries.length ? null : "no commands in JSON log" };
    } catch {
      // Continue with the text formats.
    }
  }

  if (text.split(/\r?\n/).every((line) => !line.trim() || line.trim().startsWith("{"))) {
    const entries = [];
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        entries.push(...normalizeJsonEntries(JSON.parse(line)));
      } catch {
        // Ignore malformed lines; the remaining records still count.
      }
    }
    if (entries.length) return { ok: true, entries };
  }

  const entries = parseDollarLog(text);
  return {
    ok: entries.length > 0,
    entries,
    reason: entries.length ? null : "could not parse command log",
  };
}

function looksLikeJson(text) {
  return (text.startsWith("{") && text.endsWith("}")) || (text.startsWith("[") && text.endsWith("]"));
}

function normalizeJsonEntries(value) {
  const list = Array.isArray(value) ? value : value.commands || value.entries || [value];
  return list
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const command = item.command || item.cmd || item.argv;
      if (!command) return null;
      const exit = item.exitCode ?? item.exit ?? item.code ?? item.status;
      return {
        command: Array.isArray(command) ? command.join(" ") : String(command),
        exit: exit == null ? null : Number(exit),
        output: String(item.output || item.stdout || item.stderr || ""),
      };
    })
    .filter(Boolean);
}

function parseDollarLog(text) {
  const entries = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let current = null;

  const push = () => {
    if (current) entries.push(current);
    current = null;
  };

  for (const line of lines) {
    const start = line.match(/^\$\s+(.+)$/);
    if (start) {
      push();
      current = { command: start[1].trim(), exit: null, output: "" };
      continue;
    }
    if (!current) continue;
    const exit = line.match(/^(?:exit|exit code|status):\s*(-?\d+)\s*$/i);
    if (exit) {
      current.exit = Number(exit[1]);
      continue;
    }
    current.output += (current.output ? "\n" : "") + line;
  }
  push();
  return entries.filter((entry) => entry.command);
}

export function findCommand(entries, claimed) {
  const needle = normalizeCmd(claimed);
  if (!needle) return null;

  const exact = entries.filter((entry) => normalizeCmd(entry.command) === needle);
  if (exact.length) return exact[exact.length - 1];

  const contains = entries.filter((entry) => {
    const hay = normalizeCmd(entry.command);
    return hay.includes(needle) || needle.includes(hay);
  });
  if (contains.length) return contains[contains.length - 1];

  const head = needle.split(" ")[0];
  const byHead = entries.filter((entry) => normalizeCmd(entry.command).split(" ")[0] === head);
  return byHead.length ? byHead[byHead.length - 1] : null;
}

function normalizeCmd(command) {
  return String(command || "")
    .trim()
    .replace(/^\$\s*/, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

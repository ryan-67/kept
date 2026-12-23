import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { open, stat } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";

/** Untracked files larger than this are listed, but their contents are not read. */
export const MAX_UNTRACKED_BYTES = 1 * 1024 * 1024;
const BINARY_SAMPLE_BYTES = 8000;

const execFileAsync = promisify(execFile);

export async function findRepoRoot(cwd) {
  try {
    return (await git(cwd, ["rev-parse", "--show-toplevel"])).trim();
  } catch {
    return null;
  }
}

export async function collectGitEvidence(cwd, { base, ignorePaths = [] } = {}) {
  const root = (await findRepoRoot(cwd)) || cwd;

  try {
    await git(root, ["rev-parse", "--is-inside-work-tree"]);
  } catch {
    return {
      ok: false,
      reason: "not a git repository",
      files: [],
      patch: "",
      base: null,
      root,
    };
  }

  const ignored = new Set(
    ignorePaths
      .map((item) => repoRelative(root, item))
      .filter(Boolean),
  );

  const resolved = await resolveBase(root, base, ignored);
  const files = (await listChangedFiles(root, resolved)).filter((file) => !ignored.has(file.path));
  const patch = stripIgnoredHunks(await buildPatch(root, resolved, files, ignored), ignored);

  let latestCommitFiles = [];
  let note = null;
  if (!base && resolved.mode === "worktree" && (await hasParent(root))) {
    latestCommitFiles = (await listCommitFiles(root, "HEAD~1", "HEAD")).filter(
      (file) => !ignored.has(file.path),
    );
    if (latestCommitFiles.length) {
      note = "latest commit is outside this window; pass --base HEAD~1 to include it";
    }
  }

  return {
    ok: true,
    root,
    base: resolved.label,
    mode: resolved.mode,
    files,
    patch,
    dirty: files.length > 0,
    latestCommitFiles,
    note,
  };
}

async function resolveBase(cwd, requested, ignored = new Set()) {
  if (requested) {
    await git(cwd, ["rev-parse", "--verify", requested]);
    return { ref: requested, label: requested, mode: "ref" };
  }

  const porcelain = await git(cwd, ["status", "--porcelain", "-z"]);
  if (hasRelevantDirt(porcelain, ignored)) {
    const head = await hasHead(cwd);
    return head
      ? { ref: "HEAD", label: "working tree vs HEAD", mode: "worktree" }
      : { ref: await emptyTree(cwd), label: "working tree vs empty tree", mode: "worktree" };
  }

  if (await hasParent(cwd)) {
    return { ref: "HEAD~1", label: "HEAD~1..HEAD", mode: "commit" };
  }

  if (await hasHead(cwd)) {
    return { ref: await emptyTree(cwd), label: "HEAD vs empty tree", mode: "commit" };
  }

  return { ref: await emptyTree(cwd), label: "empty tree", mode: "worktree" };
}

async function listChangedFiles(cwd, base) {
  const files = [];
  const seen = new Set();

  const nameStatus = await git(cwd, ["diff", "--name-status", "-z", "--find-renames", base.ref]);
  for (const file of parseNameStatusZ(nameStatus)) {
    if (!file.path || seen.has(file.path)) continue;
    seen.add(file.path);
    files.push(file);
  }

  if (base.mode === "worktree") {
    const untracked = await git(cwd, ["ls-files", "-z", "--others", "--exclude-standard"]);
    for (const path of splitNul(untracked)) {
      if (!path || seen.has(path)) continue;
      seen.add(path);
      files.push({ path, status: "A", raw: "??" });
    }
  }

  files.sort((a, b) => a.path.localeCompare(b.path));
  return files;
}

async function listCommitFiles(cwd, from, to) {
  const nameStatus = await git(cwd, ["diff", "--name-status", "-z", "--find-renames", from, to]);
  return parseNameStatusZ(nameStatus);
}

async function buildPatch(cwd, base, files, ignored) {
  let patch = "";
  try {
    patch = await git(cwd, ["diff", "--find-renames", base.ref]);
  } catch {
    patch = "";
  }

  if (base.mode === "worktree") {
    // `git diff HEAD` already compares the working tree to HEAD, so it includes
    // staged and unstaged edits that are still present. Appending `git diff --cached`
    // would duplicate those hunks and revive staged-then-reverted lines.
    for (const file of files.filter((item) => item.raw === "??")) {
      if (ignored.has(file.path)) continue;
      patch += await untrackedHunk(cwd, file.path);
    }
  }

  return patch;
}

async function untrackedHunk(cwd, filePath) {
  const header = `\ndiff --git a/${filePath} b/${filePath}\nnew file\n--- /dev/null\n+++ b/${filePath}\n`;
  try {
    const loaded = await readUntrackedText(resolve(cwd, filePath));
    if (loaded.skip) {
      return `${header}omitted ${loaded.skip} untracked file ${filePath}\n`;
    }
    const body = loaded.text
      .split("\n")
      .map((line) => `+${line}`)
      .join("\n");
    return `${header}${body}\n`;
  } catch {
    return `\nnew file ${filePath}\n`;
  }
}

/**
 * Read an untracked file only when it is a regular text file under the size cap.
 * Oversized and binary files are skipped so a single path cannot exhaust memory.
 */
export async function readUntrackedText(absPath, { maxBytes = MAX_UNTRACKED_BYTES } = {}) {
  const info = await stat(absPath);
  if (!info.isFile()) return { skip: "non-file" };
  if (info.size > maxBytes) return { skip: "oversized" };

  const handle = await open(absPath, "r");
  try {
    const buf = Buffer.alloc(info.size);
    const { bytesRead } = await handle.read(buf, 0, info.size, 0);
    const slice = buf.subarray(0, bytesRead);
    if (isBinary(slice)) return { skip: "binary" };
    return { text: slice.toString("utf8") };
  } finally {
    await handle.close();
  }
}

export function isBinary(buf) {
  const sample = buf.subarray(0, Math.min(buf.length, BINARY_SAMPLE_BYTES));
  return sample.includes(0);
}

function stripIgnoredHunks(patch, ignored) {
  if (!ignored.size || !patch) return patch;
  const parts = patch.split(/(?=^diff --git )/m);
  return parts
    .filter((part) => {
      const paths = parseDiffGitPaths(part);
      if (!paths) return true;
      return !ignored.has(paths.to) && !ignored.has(paths.from);
    })
    .join("");
}

function hasRelevantDirt(porcelain, ignored) {
  for (const path of parsePorcelainZ(porcelain)) {
    if (path && ignored.has(path)) continue;
    return true;
  }
  return false;
}

function parsePorcelainZ(text) {
  const tokens = splitNul(text);
  const paths = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const entry = tokens[i];
    if (!entry) continue;
    const code = entry.slice(0, 2);
    const path = entry.slice(3);
    paths.push(path);
    if (code[0] === "R" || code[0] === "C" || code[1] === "R" || code[1] === "C") {
      i += 1; // rename/copy source path follows the destination in -z output
    }
  }
  return paths;
}

function parseNameStatusZ(text) {
  const tokens = splitNul(text);
  const files = [];
  for (let i = 0; i < tokens.length; ) {
    const code = tokens[i++];
    if (!code) continue;
    const status = code[0];
    if (status === "R" || status === "C") {
      i += 1; // skip source path
      const path = tokens[i++];
      if (path) files.push({ path, status: mapStatus(status), raw: code });
    } else {
      const path = tokens[i++];
      if (path) files.push({ path, status: mapStatus(status), raw: code });
    }
  }
  return files;
}

function splitNul(text) {
  const tokens = String(text || "").split("\0");
  if (tokens[tokens.length - 1] === "") tokens.pop();
  return tokens;
}

export function parseDiffGitPaths(part) {
  const line = String(part || "").split("\n")[0];
  if (!line.startsWith("diff --git ")) return null;
  const rest = line.slice("diff --git ".length);

  if (rest.startsWith('"')) {
    const match = rest.match(/^("(?:\\.|[^"\\])*") ("(?:\\.|[^"\\])*")$/);
    if (!match) return null;
    return {
      from: stripDiffPrefix(unquoteGitPath(match[1])),
      to: stripDiffPrefix(unquoteGitPath(match[2])),
    };
  }

  const splitAt = rest.lastIndexOf(" b/");
  if (splitAt === -1 || !rest.startsWith("a/")) return null;
  return {
    from: rest.slice(2, splitAt),
    to: rest.slice(splitAt + 3),
  };
}

function stripDiffPrefix(path) {
  if (path.startsWith("a/") || path.startsWith("b/")) return path.slice(2);
  return path;
}

export function unquoteGitPath(value) {
  const text = String(value || "");
  if (!(text.startsWith('"') && text.endsWith('"'))) return text;
  const inner = text.slice(1, -1);
  let out = "";
  for (let i = 0; i < inner.length; i += 1) {
    if (inner[i] !== "\\") {
      out += inner[i];
      continue;
    }
    const next = inner[i + 1];
    if (next >= "0" && next <= "7") {
      const octal = inner.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)?.[0] || next;
      out += String.fromCharCode(parseInt(octal, 8));
      i += octal.length;
      continue;
    }
    const escaped = { n: "\n", t: "\t", r: "\r", '"': '"', "\\": "\\" };
    out += escaped[next] ?? next ?? "";
    i += 1;
  }
  return out;
}

function repoRelative(root, filePath) {
  if (!filePath) return null;
  const abs = resolve(filePath);
  const rel = relative(root, abs);
  if (!rel || rel.startsWith("..") || rel.startsWith(`..${sep}`)) return null;
  return rel.split(sep).join("/");
}

function mapStatus(code) {
  if (code === "A") return "A";
  if (code === "D") return "D";
  if (code === "R") return "R";
  if (code === "C") return "C";
  return "M";
}

async function hasHead(cwd) {
  try {
    await git(cwd, ["rev-parse", "--verify", "HEAD"]);
    return true;
  } catch {
    return false;
  }
}

async function hasParent(cwd) {
  try {
    await git(cwd, ["rev-parse", "--verify", "HEAD~1"]);
    return true;
  } catch {
    return false;
  }
}

async function emptyTree(cwd) {
  return (await git(cwd, ["hash-object", "-t", "tree", "/dev/null"])).trim();
}

async function git(cwd, args) {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
  return stdout;
}

export function matchFile(files, claimed) {
  if (!claimed || !files) return null;
  const needle = claimed.replace(/^\.\//, "");
  const exact = files.find((file) => file.path === needle);
  if (exact) return exact;
  const suffix = files.filter((file) => file.path === needle || file.path.endsWith(`/${needle}`));
  if (suffix.length === 1) return suffix[0];
  return null;
}

export function addedLinesForFile(patch, claimed) {
  const text = String(patch || "");
  if (!claimed) return addedLines(text);

  if (!/^diff --git /m.test(text)) return addedLines(text);

  const needle = claimed.replace(/^\.\//, "");
  const parts = text.split(/(?=^diff --git )/m);
  const matched = parts.filter((part) => {
    const paths = parseDiffGitPaths(part);
    if (!paths) return false;
    return pathMatches(paths.to, needle) || pathMatches(paths.from, needle);
  });

  if (matched.length === 1) return addedLines(matched[0]);
  if (matched.length > 1) return addedLines(matched.join("\n"));
  return "";
}

function pathMatches(path, needle) {
  return path === needle || path.endsWith(`/${needle}`);
}

function addedLines(patch) {
  return patch
    .split("\n")
    .filter((line) => line.startsWith("+") && !line.startsWith("+++"))
    .join("\n")
    .toLowerCase();
}

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const execFileAsync = promisify(execFile);

export async function collectGitEvidence(cwd, { base } = {}) {
  try {
    await git(cwd, ["rev-parse", "--is-inside-work-tree"]);
  } catch {
    return {
      ok: false,
      reason: "not a git repository",
      files: [],
      patch: "",
      base: null,
    };
  }

  const resolved = await resolveBase(cwd, base);
  const files = await listChangedFiles(cwd, resolved);
  const patch = await buildPatch(cwd, resolved, files);

  return {
    ok: true,
    base: resolved.label,
    files,
    patch,
    dirty: files.length > 0,
  };
}

async function resolveBase(cwd, requested) {
  if (requested) {
    await git(cwd, ["rev-parse", "--verify", requested]);
    return { ref: requested, label: requested, mode: "ref" };
  }

  const porcelain = await git(cwd, ["status", "--porcelain"]);
  if (porcelain.trim()) {
    const head = await hasHead(cwd);
    return head
      ? { ref: "HEAD", label: "working tree vs HEAD", mode: "worktree" }
      : { ref: emptyTree(cwd), label: "working tree vs empty tree", mode: "worktree" };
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

  const nameStatus = await git(cwd, ["diff", "--name-status", "--find-renames", base.ref]);
  for (const line of nameStatus.split("\n")) {
    if (!line.trim()) continue;
    const parts = line.split("\t");
    const code = parts[0];
    const status = code[0];
    const path = status === "R" || status === "C" ? parts[2] : parts[1];
    if (!path || seen.has(path)) continue;
    seen.add(path);
    files.push({ path, status: mapStatus(status), raw: code });
  }

  if (base.mode === "worktree") {
    const untracked = await git(cwd, ["ls-files", "--others", "--exclude-standard"]);
    for (const path of untracked.split("\n")) {
      if (!path.trim() || seen.has(path)) continue;
      seen.add(path);
      files.push({ path, status: "A", raw: "??" });
    }

    const staged = await git(cwd, ["diff", "--name-status", "--cached"]);
    for (const line of staged.split("\n")) {
      if (!line.trim()) continue;
      const parts = line.split("\t");
      const status = parts[0][0];
      const path = status === "R" || status === "C" ? parts[2] : parts[1];
      if (!path || seen.has(path)) continue;
      seen.add(path);
      files.push({ path, status: mapStatus(status), raw: parts[0] });
    }
  }

  files.sort((a, b) => a.path.localeCompare(b.path));
  return files;
}

async function buildPatch(cwd, base, files) {
  let patch = "";
  try {
    patch = await git(cwd, ["diff", "--find-renames", base.ref]);
  } catch {
    patch = "";
  }

  if (base.mode === "worktree") {
    try {
      const staged = await git(cwd, ["diff", "--cached"]);
      if (staged.trim()) patch += (patch ? "\n" : "") + staged;
    } catch {
      // Ignore staged diff failures; unstaged evidence still stands.
    }

    for (const file of files.filter((item) => item.raw === "??")) {
      try {
        const body = await readFile(join(cwd, file.path), "utf8");
        patch += `\ndiff --git a/${file.path} b/${file.path}\nnew file\n--- /dev/null\n+++ b/${file.path}\n`;
        patch += body
          .split("\n")
          .map((line) => `+${line}`)
          .join("\n");
        patch += "\n";
      } catch {
        patch += `\nnew file ${file.path}\n`;
      }
    }
  }

  return patch;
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
  const needle = claimed.replace(/^\.\//, "");
  const exact = files.find((file) => file.path === needle);
  if (exact) return exact;
  const suffix = files.filter((file) => file.path === needle || file.path.endsWith(`/${needle}`));
  if (suffix.length === 1) return suffix[0];
  return null;
}

export function fileExistsInPatch(patch, claimed) {
  return patch.includes(claimed);
}

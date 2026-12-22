import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  collectGitEvidence,
  MAX_UNTRACKED_BYTES,
  readUntrackedText,
} from "../src/git.js";

const execFileAsync = promisify(execFile);

async function git(cwd, args) {
  await execFileAsync("git", args, { cwd, encoding: "utf8" });
}

async function makeRepo() {
  const dest = await mkdtemp(join(tmpdir(), "kept-git-"));
  await git(dest, ["init"]);
  await mkdir(join(dest, "src"));
  await writeFile(join(dest, "src/calc.js"), "export function add(a, b) { return a + b; }\n");
  await git(dest, ["add", "."]);
  await git(dest, [
    "-c",
    "user.name=Kept Fixture",
    "-c",
    "user.email=kept@example.invalid",
    "commit",
    "-m",
    "baseline",
  ]);
  return dest;
}

describe("untracked file safety", () => {
  it("reads a small text file and skips oversized or binary files", async () => {
    const dest = await mkdtemp(join(tmpdir(), "kept-untracked-"));
    try {
      const textPath = join(dest, "ok.js");
      const bigPath = join(dest, "huge.txt");
      const binPath = join(dest, "blob.bin");
      await writeFile(textPath, "export const n = 1;\n");
      await writeFile(bigPath, "OVERSIZE_MARKER_" + "A".repeat(MAX_UNTRACKED_BYTES));
      await writeFile(binPath, Buffer.from([0x00, 0x01, 0x02, ...Buffer.from("BINARY_MARKER")]));

      const text = await readUntrackedText(textPath);
      assert.equal(text.text, "export const n = 1;\n");

      const oversized = await readUntrackedText(bigPath);
      assert.equal(oversized.skip, "oversized");
      assert.equal(oversized.text, undefined);

      const binary = await readUntrackedText(binPath);
      assert.equal(binary.skip, "binary");
      assert.equal(binary.text, undefined);
    } finally {
      await rm(dest, { recursive: true, force: true });
    }
  });

  it("lists oversized and binary untracked files without putting their contents in the patch", async () => {
    const dest = await makeRepo();
    try {
      await writeFile(join(dest, "notes.txt"), "plain untracked note\n");
      await writeFile(join(dest, "huge.txt"), "OVERSIZE_MARKER_" + "B".repeat(MAX_UNTRACKED_BYTES));
      await writeFile(
        join(dest, "blob.bin"),
        Buffer.from([0x89, 0x50, 0x00, 0x47, ...Buffer.from("BINARY_MARKER")]),
      );

      const evidence = await collectGitEvidence(dest);
      const paths = evidence.files.map((file) => file.path);
      assert.ok(paths.includes("notes.txt"));
      assert.ok(paths.includes("huge.txt"));
      assert.ok(paths.includes("blob.bin"));

      assert.match(evidence.patch, /plain untracked note/);
      assert.equal(evidence.patch.includes("OVERSIZE_MARKER_"), false);
      assert.equal(evidence.patch.includes("BINARY_MARKER"), false);
      assert.match(evidence.patch, /omitted oversized untracked file huge\.txt/);
      assert.match(evidence.patch, /omitted binary untracked file blob\.bin/);
    } finally {
      await rm(dest, { recursive: true, force: true });
    }
  });
});

describe("worktree patch evidence", () => {
  it("does not duplicate staged hunks already present in git diff HEAD", async () => {
    const dest = await makeRepo();
    try {
      await writeFile(
        join(dest, "src/calc.js"),
        "export function add(a, b) { return a + b; }\nUNIQUE_STAGED_MARKER\n",
      );
      await git(dest, ["add", "src/calc.js"]);
      const evidence = await collectGitEvidence(dest);
      const hits = evidence.patch.split("UNIQUE_STAGED_MARKER").length - 1;
      assert.equal(hits, 1);
    } finally {
      await rm(dest, { recursive: true, force: true });
    }
  });

  it("does not revive staged-then-reverted lines as patch evidence", async () => {
    const dest = await makeRepo();
    try {
      await writeFile(
        join(dest, "src/calc.js"),
        "export function add(a, b) { return a + b; }\nSTAGED_THEN_REVERTED\n",
      );
      await git(dest, ["add", "src/calc.js"]);
      await writeFile(join(dest, "src/calc.js"), "export function add(a, b) { return a + b; }\n");
      await writeFile(join(dest, "README.md"), "dirty so the tree stays in worktree mode\n");

      const evidence = await collectGitEvidence(dest);
      assert.equal(evidence.patch.includes("STAGED_THEN_REVERTED"), false);
      assert.equal(
        evidence.files.some((file) => file.path === "src/calc.js"),
        false,
      );
    } finally {
      await rm(dest, { recursive: true, force: true });
    }
  });
});

describe("quoted git paths", () => {
  it("lists files with spaces and non-ASCII names without git quoting", async () => {
    const dest = await makeRepo();
    try {
      await writeFile(join(dest, "src/file with spaces.js"), "export const spaced = true;\n");
      await writeFile(join(dest, "src/café.js"), "export const cafe = true;\n");
      await git(dest, ["add", "src/file with spaces.js"]);

      const evidence = await collectGitEvidence(dest);
      const paths = evidence.files.map((file) => file.path);
      assert.ok(paths.includes("src/file with spaces.js"));
      assert.ok(paths.includes("src/café.js"));
      assert.equal(paths.some((path) => path.includes('"')), false);
    } finally {
      await rm(dest, { recursive: true, force: true });
    }
  });

  it("ignores a quoted report path with spaces", async () => {
    const dest = await makeRepo();
    try {
      const report = join(dest, "closing statement.md");
      await writeFile(join(dest, "src/calc.js"), "export function add(a, b) { return a + b + 0; }\n");
      await writeFile(report, "I updated `src/calc.js`.\n");
      const evidence = await collectGitEvidence(dest, { ignorePaths: [report] });
      assert.equal(
        evidence.files.some((file) => file.path === "closing statement.md"),
        false,
      );
      assert.equal(evidence.patch.includes("I updated `src/calc.js`."), false);
    } finally {
      await rm(dest, { recursive: true, force: true });
    }
  });
});


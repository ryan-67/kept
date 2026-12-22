import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { runCheck } from "../src/run.js";

const execFileAsync = promisify(execFile);

async function git(cwd, args) {
  await execFileAsync("git", args, { cwd, encoding: "utf8" });
}

async function makeRepo() {
  const dest = await mkdtemp(join(tmpdir(), "kept-repo-"));
  await git(dest, ["init"]);
  await mkdir(join(dest, "src"));
  await writeFile(join(dest, "src/calc.js"), "export function add(a, b) { return a + b; }\n");
  await writeFile(join(dest, "README.md"), "# calc\n");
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

describe("real repo trust", () => {
  it("does not treat the report file as work the agent did", async () => {
    const dest = await makeRepo();
    try {
      await writeFile(
        join(dest, "src/calc.js"),
        "export function add(a, b) { return a + b; }\nexport function subtract(a, b) { return a - b; }\n",
      );
      await writeFile(
        join(dest, "report.md"),
        "I updated `src/calc.js` and added a multiply function.\n",
      );
      const outcome = await runCheck({
        cwd: dest,
        report: join(dest, "report.md"),
      });
      const sentence = outcome.result.verdicts.find((item) =>
        item.claim.text.includes("multiply function"),
      );
      assert.equal(sentence.status, "broken");
      assert.equal(
        outcome.result.omissions.some((item) => item.path === "report.md"),
        false,
      );
    } finally {
      await rm(dest, { recursive: true, force: true });
    }
  });

  it("does not call a committed file missing just because another file is dirty", async () => {
    const dest = await makeRepo();
    try {
      await writeFile(
        join(dest, "src/calc.js"),
        "export function add(a, b) { return a + b; }\nexport function multiply(a, b) { return a * b; }\n",
      );
      await git(dest, ["add", "src/calc.js"]);
      await git(dest, [
        "-c",
        "user.name=Kept Fixture",
        "-c",
        "user.email=kept@example.invalid",
        "commit",
        "-m",
        "add multiply",
      ]);
      await writeFile(join(dest, "README.md"), "# calc\n\ntouched\n");
      await writeFile(join(dest, "report.md"), "I updated `src/calc.js`.\nI did not modify `README.md`.\n");
      const outcome = await runCheck({
        cwd: dest,
        report: join(dest, "report.md"),
      });
      const updated = outcome.result.verdicts.find((item) => item.claim.text.includes("src/calc.js"));
      assert.equal(updated.status, "unverifiable");
      assert.match(updated.reason, /latest commit/);
      const readme = outcome.result.verdicts.find((item) => item.claim.text.includes("README.md"));
      assert.equal(readme.status, "broken");
    } finally {
      await rm(dest, { recursive: true, force: true });
    }
  });

  it("does not keep a claim from staged-then-reverted lines", async () => {
    const dest = await makeRepo();
    try {
      await writeFile(
        join(dest, "src/calc.js"),
        "export function add(a, b) { return a + b; }\nexport function multiply(a, b) { return a * b; }\n",
      );
      await git(dest, ["add", "src/calc.js"]);
      await writeFile(join(dest, "src/calc.js"), "export function add(a, b) { return a + b; }\n");
      await writeFile(join(dest, "README.md"), "# calc\n\nstill dirty\n");
      await writeFile(join(dest, "report.md"), "I updated `src/calc.js` and added a multiply function.\n");
      const outcome = await runCheck({
        cwd: dest,
        report: join(dest, "report.md"),
      });
      const sentence = outcome.result.verdicts.find((item) =>
        item.claim.text.includes("multiply function"),
      );
      assert.equal(sentence.status, "broken");
    } finally {
      await rm(dest, { recursive: true, force: true });
    }
  });

  it("resolves a relative report against --cwd, not process.cwd()", async () => {
    const dest = await makeRepo();
    const decoy = await mkdtemp(join(tmpdir(), "kept-cwd-"));
    const previous = process.cwd();
    try {
      await writeFile(
        join(dest, "src/calc.js"),
        "export function add(a, b) { return a + b; }\nexport function multiply(a, b) { return a * b; }\n",
      );
      await writeFile(join(dest, "report.md"), "I updated `src/calc.js` and added a multiply function.\n");
      await writeFile(join(decoy, "report.md"), "I updated `README.md`.\n");
      process.chdir(decoy);
      const outcome = await runCheck({
        cwd: dest,
        report: "report.md",
      });
      assert.equal(
        outcome.result.verdicts.some((item) => item.claim.text.includes("src/calc.js")),
        true,
      );
      assert.equal(
        outcome.result.verdicts.some((item) => item.claim.text.includes("README.md")),
        false,
      );
      const sentence = outcome.result.verdicts.find((item) =>
        item.claim.text.includes("multiply function"),
      );
      assert.equal(sentence.status, "kept");
    } finally {
      process.chdir(previous);
      await rm(dest, { recursive: true, force: true });
      await rm(decoy, { recursive: true, force: true });
    }
  });
});

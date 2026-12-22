import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { materializeFixture, runDemo, demoSucceeded } from "../src/demo.js";
import { runCheck } from "../src/run.js";

const bin = new URL("../bin/kept.js", import.meta.url);

function run(args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bin.pathname, ...args], {
      encoding: "utf8",
      ...opts,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

describe("sample fixtures", () => {
  it("keeps the honest run and flags the false run", async () => {
    const reports = await runDemo({ names: ["honest", "false"], color: false });
    const honest = reports.find((item) => item.name === "honest");
    const lie = reports.find((item) => item.name === "false");

    assert.equal(honest.outcome.summary.broken, 0);
    assert.ok(honest.outcome.summary.kept >= 4);
    assert.ok(honest.outcome.summary.unverifiable >= 1);
    const honestSentence = "I updated `src/calc.js` and added a multiply function.";
    assert.equal(honest.outcome.output.split(honestSentence).length - 1, 1);
    assert.match(honest.outcome.output, /src\/calc\.js is modified in the diff/);
    assert.match(honest.outcome.output, /added lines mention `multiply`/);

    assert.ok(lie.outcome.summary.broken >= 3);
    assert.ok(lie.outcome.summary.kept >= 1);
    assert.equal(lie.outcome.output.split(honestSentence).length - 1, 1);
    assert.ok(lie.outcome.summary.unverifiable >= 1);
    assert.ok(lie.outcome.summary.omissions >= 1);
    assert.equal(demoSucceeded(reports), true);
  });

  it("audits a materialized git repo from the command line", async () => {
    const dest = await mkdtemp(join(tmpdir(), "kept-cli-"));
    try {
      const paths = await materializeFixture("false", dest);
      const result = await run([
        "check",
        "--cwd",
        dest,
        "--report",
        paths.report,
        "--tests",
        paths.tests,
        "--log",
        paths.log,
        "--no-color",
      ]);
      assert.equal(result.code, 1);
      assert.match(result.stdout, /BROKEN/);
      assert.match(result.stdout, /UNVERIFIABLE/);
      assert.match(result.stdout, /KEPT/);
      assert.match(result.stdout, /README\.md/);
    } finally {
      await rm(dest, { recursive: true, force: true });
    }
  });
});

describe("cli", () => {
  it("prints help", async () => {
    const result = await run(["help"]);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /cross-examine the closing statement/);
  });

  it("runs the offline demo", async () => {
    const result = await run(["demo", "--no-color"]);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /Honest closing statement/);
    assert.match(result.stdout, /false claims/);
    assert.match(result.stdout, /kept/);
    assert.match(result.stdout, /broken/);
    assert.match(result.stdout, /unverifiable/);
  });

  it("extracts claims as JSON", async () => {
    const result = await run(["extract", "fixtures/honest/report.md", "--json"]);
    assert.equal(result.code, 0);
    const claims = JSON.parse(result.stdout);
    assert.ok(claims.length >= 4);
  });
});

describe("runCheck", () => {
  it("returns a JSON ledger", async () => {
    const dest = await mkdtemp(join(tmpdir(), "kept-json-"));
    try {
      const paths = await materializeFixture("honest", dest);
      const outcome = await runCheck({
        cwd: dest,
        report: paths.report,
        tests: paths.tests,
        log: paths.log,
        json: true,
      });
      const payload = JSON.parse(outcome.output);
      assert.equal(payload.summary.broken, 0);
      assert.ok(payload.verdicts.length >= 4);
    } finally {
      await rm(dest, { recursive: true, force: true });
    }
  });
});

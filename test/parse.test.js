import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseTestOutput } from "../src/parse-tests.js";
import { parseCommandLog, findCommand } from "../src/parse-commands.js";

describe("parseTestOutput", () => {
  it("reads node:test summaries", () => {
    const result = parseTestOutput("# tests 3\n# pass 3\n# fail 0\n");
    assert.equal(result.ok, true);
    assert.equal(result.passed, 3);
    assert.equal(result.failed, 0);
    assert.equal(result.runner, "node:test");
  });

  it("reads pytest summaries", () => {
    const result = parseTestOutput("======= 2 passed, 1 failed in 0.04s =======");
    assert.equal(result.ok, true);
    assert.equal(result.passed, 2);
    assert.equal(result.failed, 1);
  });

  it("reads jest summaries", () => {
    const result = parseTestOutput("Tests: 1 failed, 4 passed, 5 total");
    assert.equal(result.runner, "jest");
    assert.equal(result.passed, 4);
    assert.equal(result.failed, 1);
  });
});

describe("parseCommandLog", () => {
  it("reads dollar logs with exit codes", () => {
    const log = parseCommandLog("$ npm test\nall good\nexit: 0\n\n$ npm run lint\nexit: 1\n");
    assert.equal(log.ok, true);
    assert.equal(log.entries.length, 2);
    assert.equal(findCommand(log.entries, "npm test").exit, 0);
    assert.equal(findCommand(log.entries, "npm run lint").exit, 1);
  });

  it("reads JSON command logs", () => {
    const log = parseCommandLog(JSON.stringify([{ command: "npm test", exitCode: 0 }]));
    assert.equal(log.entries[0].command, "npm test");
    assert.equal(log.entries[0].exit, 0);
  });
});

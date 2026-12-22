import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { checkClaims } from "../src/check.js";

const git = {
  ok: true,
  base: "HEAD",
  files: [
    { path: "src/calc.js", status: "M" },
    { path: "test/calc.test.js", status: "A" },
  ],
  patch: "+export function multiply(a, b) {\n+  return a * b;\n+}\n",
};

describe("checkClaims", () => {
  it("keeps a file claim the diff supports", () => {
    const { verdicts } = checkClaims(
      [{ id: "c1", kind: "file_changed", text: "I updated `src/calc.js`.", subject: "src/calc.js" }],
      { git, tests: { ok: false }, commands: { ok: false } },
    );
    assert.equal(verdicts[0].status, "kept");
  });

  it("breaks an untouched claim when the file changed", () => {
    const { verdicts } = checkClaims(
      [{ id: "c1", kind: "file_untouched", text: "I did not modify `src/calc.js`.", subject: "src/calc.js" }],
      { git, tests: { ok: false }, commands: { ok: false } },
    );
    assert.equal(verdicts[0].status, "broken");
  });

  it("breaks a passing-test claim when the exhibit shows a failure", () => {
    const { verdicts } = checkClaims(
      [{ id: "c1", kind: "tests_passed", text: "All tests passed.", subject: "all" }],
      {
        git,
        tests: { ok: true, runner: "node:test", passed: 2, failed: 1 },
        commands: { ok: false },
      },
    );
    assert.equal(verdicts[0].status, "broken");
  });

  it("leaves a test claim unverifiable when no test output is provided", () => {
    const { verdicts } = checkClaims(
      [{ id: "c1", kind: "tests_passed", text: "All tests passed.", subject: "all" }],
      { git, tests: { ok: false, reason: "no test output was provided" }, commands: { ok: false } },
    );
    assert.equal(verdicts[0].status, "unverifiable");
  });

  it("breaks a success claim when the command log shows a nonzero exit", () => {
    const { verdicts } = checkClaims(
      [{ id: "c1", kind: "command_ok", text: "I ran `npm test` and it succeeded.", subject: "npm test" }],
      {
        git,
        tests: { ok: false },
        commands: { ok: true, entries: [{ command: "npm test", exit: 1, output: "" }] },
      },
    );
    assert.equal(verdicts[0].status, "broken");
  });

  it("reports changed files the statement never mentioned", () => {
    const { omissions } = checkClaims(
      [{ id: "c1", kind: "file_changed", text: "I updated `src/calc.js`.", subject: "src/calc.js" }],
      { git, tests: { ok: false }, commands: { ok: false } },
    );
    assert.equal(omissions.length, 1);
    assert.equal(omissions[0].path, "test/calc.test.js");
  });
});

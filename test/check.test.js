import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { checkClaims, groupVerdicts } from "../src/check.js";

const git = {
  ok: true,
  base: "HEAD",
  files: [
    { path: "src/calc.js", status: "M" },
    { path: "test/calc.test.js", status: "A" },
  ],
  patch:
    "diff --git a/src/calc.js b/src/calc.js\n+export function multiply(a, b) {\n+  return a * b;\n+}\n",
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

  it("groups two checks from the same sentence and keeps both exhibits", () => {
    const { verdicts } = checkClaims(
      [
        {
          id: "c1",
          kind: "file_changed",
          text: "I updated `src/calc.js` and added a multiply function.",
          subject: "src/calc.js",
        },
        {
          id: "c2",
          kind: "added_thing",
          text: "I updated `src/calc.js` and added a multiply function.",
          subject: "src/calc.js",
          detail: "multiply",
        },
      ],
      { git, tests: { ok: false }, commands: { ok: false } },
    );
    assert.equal(verdicts.length, 1);
    assert.equal(verdicts[0].status, "kept");
    assert.equal(verdicts[0].evidence.length, 2);
    assert.match(verdicts[0].evidence[0].reason, /modified/);
    assert.match(verdicts[0].evidence[1].reason, /multiply/);
  });

  it("marks a grouped sentence broken when any check fails", () => {
    const grouped = groupVerdicts([
      {
        claim: { id: "c1", kind: "file_changed", text: "same sentence", subject: "src/calc.js" },
        status: "kept",
        reason: "file changed",
        exhibit: "git",
        detail: "M src/calc.js",
      },
      {
        claim: { id: "c2", kind: "added_thing", text: "same sentence", subject: "src/calc.js" },
        status: "broken",
        reason: "missing multiply",
        exhibit: "git",
        detail: "M src/calc.js",
      },
    ]);
    assert.equal(grouped.length, 1);
    assert.equal(grouped[0].status, "broken");
    assert.equal(grouped[0].evidence.length, 2);
  });

  it("does not treat a token in another file as proof of an added thing", () => {
    const { verdicts } = checkClaims(
      [
        {
          id: "c1",
          kind: "added_thing",
          text: "I added a multiply function to `src/calc.js`.",
          subject: "src/calc.js",
          detail: "multiply",
        },
      ],
      {
        git: {
          ok: true,
          files: [
            { path: "src/calc.js", status: "M" },
            { path: "test/calc.test.js", status: "A" },
          ],
          patch:
            "diff --git a/src/calc.js b/src/calc.js\n+export function add(a, b) { return a + b; }\n" +
            "diff --git a/test/calc.test.js b/test/calc.test.js\n+const hint = 'multiply';\n",
        },
        tests: { ok: false },
        commands: { ok: false },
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

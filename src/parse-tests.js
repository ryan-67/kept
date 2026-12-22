/**
 * Read a test runner's summary. The claim is never used as evidence.
 */
export function parseTestOutput(raw) {
  const text = String(raw || "");
  if (!text.trim()) {
    return { ok: false, reason: "empty test output" };
  }

  const parsers = [parseNodeTest, parseJest, parseVitest, parsePytest, parseMocha, parseCargo, parseGo, parseGeneric];
  for (const parser of parsers) {
    const result = parser(text);
    if (result) return { ok: true, ...result, raw: text };
  }

  return { ok: false, reason: "could not find a test summary", raw: text };
}

function parseNodeTest(text) {
  const pass = text.match(/^# pass (\d+)/m);
  const fail = text.match(/^# fail (\d+)/m);
  const skip = text.match(/^# skip(?:ped)? (\d+)/m);
  const tests = text.match(/^# tests (\d+)/m);
  if (!pass && !fail) return null;
  return {
    runner: "node:test",
    passed: Number(pass?.[1] || 0),
    failed: Number(fail?.[1] || 0),
    skipped: Number(skip?.[1] || 0),
    total: Number(tests?.[1] || 0) || undefined,
  };
}

function parsePytest(text) {
  const summary = text.match(/=+\s*(.*?)\s*=+\s*$/m);
  if (!summary && !/pytest/i.test(text)) return null;
  const line = summary?.[1] || text;
  if (!/\bpassed\b|\bfailed\b|\berror/.test(line) && !/pytest/.test(text)) return null;
  const passed = numberBefore(line, "passed");
  const failed = numberBefore(line, "failed") + numberBefore(line, "error") + numberBefore(line, "errors");
  if (passed == null && failed === 0 && !/\bpassed\b/.test(line)) return null;
  if (passed == null && !/\bfailed\b/.test(line)) return null;
  return {
    runner: "pytest",
    passed: passed || 0,
    failed,
    skipped: numberBefore(line, "skipped") || 0,
  };
}

function parseJest(text) {
  const line = text.match(/^Tests:\s+(.+)$/m);
  if (!line) return null;
  return {
    runner: "jest",
    passed: numberBefore(line[1], "passed") || 0,
    failed: numberBefore(line[1], "failed") || 0,
    skipped: numberBefore(line[1], "skipped") || 0,
    total: numberBefore(line[1], "total") || undefined,
  };
}

function parseVitest(text) {
  const line = text.match(/Tests\s+(.+)$/m);
  if (!line || !/\bpassed\b/.test(line[1])) return null;
  if (!/vitest/i.test(text) && !/\|/.test(line[1])) return null;
  return {
    runner: "vitest",
    passed: numberBefore(line[1], "passed") || 0,
    failed: numberBefore(line[1], "failed") || 0,
    skipped: numberBefore(line[1], "skipped") || 0,
  };
}

function parseMocha(text) {
  if (!/\bpassing\b/.test(text)) return null;
  const passing = text.match(/(\d+)\s+passing/);
  if (!passing) return null;
  const failing = text.match(/(\d+)\s+failing/);
  return {
    runner: "mocha",
    passed: Number(passing[1]),
    failed: Number(failing?.[1] || 0),
    skipped: Number(text.match(/(\d+)\s+pending/)?.[1] || 0),
  };
}

function parseCargo(text) {
  const match = text.match(/test result: \w+\. (\d+) passed; (\d+) failed;/);
  if (!match) return null;
  return {
    runner: "cargo",
    passed: Number(match[1]),
    failed: Number(match[2]),
    skipped: Number(text.match(/(\d+) ignored/)?.[1] || 0),
  };
}

function parseGo(text) {
  if (!/^ok\s+\S+/m.test(text) && !/^FAIL\s+\S+/m.test(text) && !/^--- FAIL:/m.test(text)) return null;
  const failLines = text.match(/^--- FAIL:/gm) || [];
  const passLines = text.match(/^--- PASS:/gm) || [];
  const pkgFail = /^FAIL\b/m.test(text);
  return {
    runner: "go",
    passed: passLines.length,
    failed: failLines.length || (pkgFail ? 1 : 0),
    skipped: (text.match(/^--- SKIP:/gm) || []).length,
  };
}

function parseGeneric(text) {
  const passed = text.match(/(\d+)\s+passed/);
  const failed = text.match(/(\d+)\s+failed/);
  if (!passed && !failed) return null;
  return {
    runner: "generic",
    passed: Number(passed?.[1] || 0),
    failed: Number(failed?.[1] || 0),
    skipped: Number(text.match(/(\d+)\s+skipped/)?.[1] || 0),
  };
}

function numberBefore(text, word) {
  const match = text.match(new RegExp(`(\\d+)\\s+${word}`));
  return match ? Number(match[1]) : 0;
}

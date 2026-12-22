import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { extractTestimony } from "./io.js";
import { extractClaims } from "./extract.js";
import { collectGitEvidence } from "./git.js";
import { parseTestOutput } from "./parse-tests.js";
import { parseCommandLog } from "./parse-commands.js";
import { checkClaims, summarize } from "./check.js";
import { formatJson, formatReport } from "./report.js";

export async function runCheck({
  cwd = process.cwd(),
  report,
  tests,
  log,
  base,
  json = false,
  stdinText,
} = {}) {
  const repo = resolve(cwd);
  let testimony;
  let testimonyPath = report || null;

  if (stdinText != null) {
    testimony = extractTestimony(stdinText, report || "stdin.md");
    testimonyPath = report || "(stdin)";
  } else if (report) {
    const raw = await readFile(resolve(repo, report), "utf8");
    testimony = extractTestimony(raw, report);
  } else {
    throw new Error("a closing statement is required (--report <file> or --stdin)");
  }

  const claims = extractClaims(testimony);
  const evidence = {
    git: await collectGitEvidence(repo, { base }),
    tests: tests
      ? parseTestOutput(await readFile(resolve(repo, tests), "utf8"))
      : { ok: false, reason: "no test output was provided" },
    commands: log
      ? parseCommandLog(await readFile(resolve(repo, log), "utf8"))
      : { ok: false, reason: "no command log was provided" },
  };

  const result = checkClaims(claims, evidence);
  const summary = summarize(result);
  const output = json
    ? formatJson({ testimonyPath, evidence, result, cwd: repo })
    : formatReport({ testimonyPath, evidence, result, cwd: repo });

  return { claims, evidence, result, summary, output };
}

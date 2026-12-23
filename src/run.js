import { readFile } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { extractTestimony } from "./io.js";
import { extractClaims } from "./extract.js";
import { collectGitEvidence, findRepoRoot } from "./git.js";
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
  const start = resolve(cwd);
  const repo = (await findRepoRoot(start)) || start;
  let testimony;
  let testimonyPath = report || null;
  const ignorePaths = [];

  if (stdinText != null) {
    testimony = extractTestimony(stdinText, report || "stdin.md");
    testimonyPath = report || "(stdin)";
  } else if (report) {
    const reportFile = await resolveInput(repo, report);
    ignorePaths.push(reportFile);
    const raw = await readFile(reportFile, "utf8");
    testimony = extractTestimony(raw, report);
    testimonyPath = report;
  } else {
    throw new Error("a closing statement is required (--report <file> or --stdin)");
  }

  const claims = extractClaims(testimony);
  let testsRaw = null;
  let logRaw = null;
  if (tests) {
    const testsFile = await resolveInput(repo, tests);
    ignorePaths.push(testsFile);
    testsRaw = await readFile(testsFile, "utf8");
  }
  if (log) {
    const logFile = await resolveInput(repo, log);
    ignorePaths.push(logFile);
    logRaw = await readFile(logFile, "utf8");
  }

  const evidence = {
    git: await collectGitEvidence(repo, { base, ignorePaths }),
    tests: testsRaw != null ? parseTestOutput(testsRaw) : { ok: false, reason: "no test output was provided" },
    commands: logRaw != null ? parseCommandLog(logRaw) : { ok: false, reason: "no command log was provided" },
  };

  const result = checkClaims(claims, evidence);
  const summary = summarize(result);
  const output = json
    ? formatJson({ testimonyPath, evidence, result, cwd: repo })
    : formatReport({ testimonyPath, evidence, result, cwd: repo });

  return { claims, evidence, result, summary, output };
}

async function resolveInput(repo, file) {
  // Relative exhibit paths belong to the repo under audit, never process.cwd().
  const candidate = isAbsolute(file) ? file : resolve(repo, file);
  try {
    await readFile(candidate);
    return candidate;
  } catch {
    throw new Error(`cannot read ${file}`);
  }
}

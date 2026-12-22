import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { extractTestimony, readTestimony } from "./io.js";
import { extractClaims } from "./extract.js";
import { formatClaims } from "./report.js";
import { runCheck } from "./run.js";
import { demoSucceeded, runDemo, FIXTURES } from "./demo.js";
import { setColorEnabled } from "./color.js";

const HELP = `kept — cross-examine the closing statement

A coding agent ends with a story. Kept puts that story on the stand.
The statement is testimony. Git, test output, and the command log are exhibits.
Testimony never proves itself.

Usage:
  kept check --report <file> [options]
  kept extract <file>
  kept demo [honest|false]
  kept help

Check options:
  -r, --report <file>   Agent transcript or final report
  -t, --tests <file>    Test runner output
  -l, --log <file>      Command log
      --base <ref>      Git base (default: auto)
      --cwd <dir>       Repository to inspect (default: current directory)
      --stdin           Read the statement from stdin
      --json            Machine-readable verdicts
      --strict          Exit 1 if any claim is unverifiable
      --no-color        Plain text

Exit codes:
  0  no broken claims
  1  at least one broken claim (or unverifiable claims with --strict)
  2  usage or runtime error

Examples:
  kept demo
  kept check -r report.md -t tests.txt -l commands.log
  kept extract transcript.jsonl
`;

export async function main(argv) {
  try {
    const { command, flags, args } = parseArgv(argv);
    if (flags.color === false || flags["no-color"]) setColorEnabled(false);

    if (!command || command === "help" || flags.help || flags.h) {
      process.stdout.write(HELP);
      return 0;
    }

    if (command === "demo") {
      return await cmdDemo(flags, args);
    }
    if (command === "extract") {
      return await cmdExtract(flags, args);
    }
    if (command === "check") {
      return await cmdCheck(flags, args);
    }

    process.stderr.write(`Unknown command: ${command}\n\n${HELP}`);
    return 2;
  } catch (error) {
    process.stderr.write(`kept: ${error.message}\n`);
    return 2;
  }
}

async function cmdDemo(flags, args) {
  const requested = args[0];
  if (requested && !FIXTURES[requested]) {
    throw new Error(`unknown demo fixture "${requested}" (use honest or false)`);
  }
  const names = requested ? [requested] : ["honest", "false"];
  const reports = await runDemo({
    names,
    json: Boolean(flags.json),
    color: flags.color !== false && !flags["no-color"],
  });

  if (flags.json) {
    const payload = reports.map((item) => ({
      fixture: item.name,
      title: item.fixture.title,
      ...JSON.parse(item.outcome.output),
    }));
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    for (const item of reports) {
      process.stdout.write(`\n${item.fixture.title}\n${item.fixture.blurb}\n`);
      process.stdout.write(item.outcome.output);
    }
  }

  if (!requested && !demoSucceeded(reports)) {
    process.stderr.write("kept demo: fixtures did not produce the expected mix of verdicts\n");
    return 1;
  }
  return 0;
}

async function cmdExtract(flags, args) {
  const file = args[0] || flags.report || flags.r;
  if (!file && !flags.stdin) throw new Error("extract needs a file (or --stdin)");
  const testimony = flags.stdin ? extractTestimony(await readStdin(), "stdin.md") : await readTestimony(file);
  const claims = extractClaims(testimony);
  if (flags.json) {
    process.stdout.write(`${JSON.stringify(claims, null, 2)}\n`);
  } else {
    process.stdout.write(formatClaims(claims));
  }
  return 0;
}

async function cmdCheck(flags) {
  const cwd = resolve(flags.cwd || process.cwd());
  const report = flags.report || flags.r;
  const stdinText = flags.stdin ? await readStdin() : undefined;
  if (!report && stdinText == null) {
    throw new Error("check needs --report <file> or --stdin");
  }

  const outcome = await runCheck({
    cwd,
    report,
    tests: flags.tests || flags.t,
    log: flags.log || flags.l,
    base: flags.base,
    json: Boolean(flags.json),
    stdinText,
  });

  process.stdout.write(outcome.output.endsWith("\n") ? outcome.output : `${outcome.output}\n`);

  if (outcome.summary.broken > 0) return 1;
  if (flags.strict && outcome.summary.unverifiable > 0) return 1;
  return 0;
}

function parseArgv(argv) {
  const flags = {};
  const args = [];
  let command = null;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--") {
      args.push(...argv.slice(i + 1));
      break;
    }
    if (token.startsWith("--")) {
      const [rawKey, inline] = token.slice(2).split("=", 2);
      const key = rawKey;
      if (inline != null) {
        flags[key] = inline;
        continue;
      }
      if (BOOL_FLAGS.has(key)) {
        flags[key] = true;
        continue;
      }
      const next = argv[i + 1];
      if (next && !next.startsWith("-")) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
      continue;
    }
    if (token.startsWith("-") && token.length === 2) {
      const key = SHORT[token] || token.slice(1);
      if (BOOL_FLAGS.has(key)) {
        flags[key] = true;
        continue;
      }
      const next = argv[i + 1];
      if (!next) throw new Error(`missing value for ${token}`);
      flags[key] = next;
      i += 1;
      continue;
    }
    if (!command) command = token;
    else args.push(token);
  }

  return { command, flags, args };
}

const BOOL_FLAGS = new Set(["json", "strict", "stdin", "help", "h", "no-color", "color"]);
const SHORT = {
  "-r": "report",
  "-t": "tests",
  "-l": "log",
  "-h": "help",
};

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

export { HELP };

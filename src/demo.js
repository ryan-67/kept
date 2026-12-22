import { cp, mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { runCheck } from "./run.js";

const execFileAsync = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export const FIXTURES = {
  honest: {
    name: "honest",
    title: "Honest closing statement",
    blurb: "The agent told the truth. File, test, and command claims should be kept.",
  },
  false: {
    name: "false",
    title: "Closing statement with false claims",
    blurb: "The agent over-claimed. Kept should catch the broken promises.",
  },
};

export function fixtureDir(name) {
  return join(ROOT, "fixtures", name);
}

export async function materializeFixture(name, dest) {
  const fixture = FIXTURES[name];
  if (!fixture) throw new Error(`unknown fixture: ${name}`);
  const root = fixtureDir(name);
  await mkdir(dest, { recursive: true });
  await cp(join(root, "before"), dest, { recursive: true });
  await git(dest, ["init"]);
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
  await cp(join(root, "after"), dest, { recursive: true });
  return {
    cwd: dest,
    report: join(root, "report.md"),
    tests: join(root, "tests.txt"),
    log: join(root, "commands.log"),
  };
}

export async function runDemo({ names = ["honest", "false"], json = false, color = true } = {}) {
  const reports = [];
  for (const name of names) {
    const temp = await mkdtemp(join(tmpdir(), `kept-${name}-`));
    try {
      const paths = await materializeFixture(name, temp);
      const outcome = await runCheck({
        cwd: paths.cwd,
        report: paths.report,
        tests: paths.tests,
        log: paths.log,
        json,
        color,
      });
      reports.push({ name, fixture: FIXTURES[name], outcome, paths });
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }
  return reports;
}

export function demoSucceeded(reports) {
  const honest = reports.find((item) => item.name === "honest");
  const lie = reports.find((item) => item.name === "false");
  if (honest && honest.outcome.summary.broken !== 0) return false;
  if (lie && lie.outcome.summary.broken < 1) return false;
  if (honest && honest.outcome.summary.kept < 1) return false;
  if (lie && lie.outcome.summary.unverifiable < 1) return false;
  return reports.every((item) => item.outcome.summary.claims > 0);
}

async function git(cwd, args) {
  await execFileAsync("git", args, { cwd, encoding: "utf8" });
}

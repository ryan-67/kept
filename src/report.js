import { color } from "./color.js";
import { summarize } from "./check.js";

export function formatReport({ testimonyPath, evidence, result, cwd }) {
  const counts = summarize(result);
  const lines = [];

  lines.push("");
  lines.push(`${color.bold("KEPT")}  ${color.dim("cross-examine the closing statement")}`);
  lines.push(color.dim("─".repeat(56)));
  lines.push(`  ${label("statement")}  ${testimonyPath || "(stdin)"}`);
  lines.push(`  ${label("repo")}       ${cwd}`);
  lines.push(`  ${label("exhibit G")}  ${gitLine(evidence)}`);
  lines.push(`  ${label("exhibit T")}  ${testLine(evidence)}`);
  lines.push(`  ${label("exhibit C")}  ${commandLine(evidence)}`);
  if (evidence.git?.note) lines.push(`  ${label("note")}       ${evidence.git.note}`);
  lines.push("");

  writeBucket(lines, "KEPT", "kept", result.verdicts, color.green, "✓");
  writeBucket(lines, "BROKEN", "broken", result.verdicts, color.red, "✗");
  writeBucket(lines, "UNVERIFIABLE", "unverifiable", result.verdicts, color.yellow, "?");
  writeOmissions(lines, result.omissions);

  lines.push(color.dim("─".repeat(56)));
  lines.push(
    `  ${color.green(`${counts.kept} kept`)}   ${color.red(`${counts.broken} broken`)}   ${color.yellow(`${counts.unverifiable} unverifiable`)}   ${color.dim(`${counts.omissions} omissions`)}`,
  );
  lines.push("");
  return lines.join("\n");
}

export function formatJson({ testimonyPath, evidence, result, cwd }) {
  return JSON.stringify(
    {
      statement: testimonyPath,
      repo: cwd,
      exhibits: {
        git: evidence.git?.ok
          ? { base: evidence.git.base, files: evidence.git.files, note: evidence.git.note || null }
          : { error: evidence.git?.reason || "missing" },
        tests: evidence.tests?.ok
          ? {
              runner: evidence.tests.runner,
              passed: evidence.tests.passed,
              failed: evidence.tests.failed,
            }
          : { error: evidence.tests?.reason || "missing" },
        commands: evidence.commands?.ok
          ? { count: evidence.commands.entries.length, entries: evidence.commands.entries.map(briefCommand) }
          : { error: evidence.commands?.reason || "missing" },
      },
      summary: summarize(result),
      verdicts: result.verdicts.map((verdict) => ({
        id: verdict.claim.id,
        status: verdict.status,
        kind: verdict.claim.kind,
        claim: verdict.claim.text,
        subject: verdict.claim.subject,
        reason: verdict.reason,
        exhibit: verdict.exhibit,
        detail: verdict.detail,
        evidence: verdict.evidence || [
          {
            kind: verdict.claim.kind,
            subject: verdict.claim.subject,
            status: verdict.status,
            reason: verdict.reason,
            exhibit: verdict.exhibit,
            detail: verdict.detail,
          },
        ],
      })),
      omissions: result.omissions,
    },
    null,
    2,
  );
}

export function formatClaims(claims) {
  if (!claims.length) return "No claims found.\n";
  const lines = claims.map((claim) => {
    const subject = claim.subject == null ? "" : `  ${color.dim(String(claim.subject))}`;
    return `  ${claim.id.padEnd(4)} ${claim.kind.padEnd(16)}${subject}\n       ${claim.text}`;
  });
  return `${claims.length} claim(s)\n\n${lines.join("\n\n")}\n`;
}

function writeBucket(lines, title, status, verdicts, paint, mark) {
  const items = verdicts.filter((verdict) => verdict.status === status);
  lines.push(`${paint(color.bold(title))}  ${color.dim(String(items.length))}`);
  lines.push(color.dim("─".repeat(56)));
  if (!items.length) {
    lines.push(color.dim("  none"));
    lines.push("");
    return;
  }
  for (const item of items) {
    lines.push(`  ${paint(mark)}  ${item.claim.text}`);
    const pieces = item.evidence?.length ? item.evidence : [item];
    const seen = new Set();
    for (const piece of pieces) {
      const key = `${piece.reason}|${piece.detail || ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      lines.push(`     ${color.dim(piece.reason)}`);
      if (piece.detail) {
        lines.push(`     ${color.dim(`exhibit ${exhibitLetter(piece.exhibit)}  ${piece.detail}`)}`);
      }
    }
    lines.push("");
  }
}

function writeOmissions(lines, omissions) {
  lines.push(`${color.magenta(color.bold("OMISSIONS"))}  ${color.dim(String(omissions.length))}`);
  lines.push(color.dim("─".repeat(56)));
  if (!omissions.length) {
    lines.push(color.dim("  none"));
    lines.push("");
    return;
  }
  for (const item of omissions) {
    lines.push(`  ${color.magenta("·")}  ${item.reason}`);
    lines.push("");
  }
}

function label(text) {
  return color.dim(text);
}

function gitLine(evidence) {
  if (!evidence.git?.ok) return evidence.git?.reason || "missing";
  const n = evidence.git.files.length;
  return `${n} file${n === 1 ? "" : "s"} changed  ${color.dim(`(${evidence.git.base})`)}`;
}

function testLine(evidence) {
  if (!evidence.tests?.ok) return evidence.tests?.reason || "not provided";
  return `${evidence.tests.passed} passed, ${evidence.tests.failed} failed  ${color.dim(`(${evidence.tests.runner})`)}`;
}

function commandLine(evidence) {
  if (!evidence.commands?.ok) return evidence.commands?.reason || "not provided";
  const n = evidence.commands.entries.length;
  return `${n} command${n === 1 ? "" : "s"} recorded`;
}

function exhibitLetter(exhibit) {
  if (exhibit === "git") return "G";
  if (exhibit === "tests") return "T";
  if (exhibit === "commands") return "C";
  return "?";
}

function briefCommand(entry) {
  return { command: entry.command, exit: entry.exit };
}

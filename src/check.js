import { mentionedPaths } from "./extract.js";
import { findCommand } from "./parse-commands.js";
import { addedLinesForFile, matchFile } from "./git.js";

/**
 * Cross-examine claims against independent exhibits.
 * Testimony never proves itself.
 */
export function checkClaims(claims, evidence) {
  const verdicts = groupVerdicts(claims.map((claim) => judge(claim, evidence)));
  const omissions = findOmissions(claims, evidence);
  return { verdicts, omissions };
}

/**
 * One sentence can carry more than one check. Show it once, keep every exhibit.
 * The grouped status is the worst child: broken beats unverifiable beats kept.
 */
export function groupVerdicts(verdicts) {
  const groups = [];
  const index = new Map();

  for (const verdict of verdicts) {
    const key = verdict.claim.text;
    const piece = {
      kind: verdict.claim.kind,
      subject: verdict.claim.subject,
      status: verdict.status,
      reason: verdict.reason,
      exhibit: verdict.exhibit,
      detail: verdict.detail,
    };

    if (!index.has(key)) {
      index.set(key, groups.length);
      groups.push({
        claim: verdict.claim,
        status: verdict.status,
        reason: verdict.reason,
        exhibit: verdict.exhibit,
        detail: verdict.detail,
        evidence: [piece],
      });
      continue;
    }

    const group = groups[index.get(key)];
    group.evidence.push(piece);
    group.status = worseStatus(group.status, verdict.status);
    group.reason = group.evidence.map((item) => item.reason).join("; ");
    group.exhibit = group.evidence.every((item) => item.exhibit === group.evidence[0].exhibit)
      ? group.evidence[0].exhibit
      : "mixed";
    group.detail = group.evidence
      .map((item) => item.detail)
      .filter(Boolean)
      .join(" · ");
  }

  return groups;
}

function worseStatus(left, right) {
  const rank = { kept: 0, unverifiable: 1, broken: 2 };
  return rank[right] > rank[left] ? right : left;
}

function judge(claim, evidence) {
  switch (claim.kind) {
    case "file_changed":
      return judgeFile(claim, evidence, "changed");
    case "file_created":
      return judgeFile(claim, evidence, "created");
    case "file_deleted":
      return judgeFile(claim, evidence, "deleted");
    case "file_untouched":
      return judgeUntouched(claim, evidence);
    case "tree_untouched":
      return judgeTreeUntouched(claim, evidence);
    case "file_count":
      return judgeFileCount(claim, evidence);
    case "tests_passed":
      return judgeTestsPassed(claim, evidence);
    case "test_count":
      return judgeTestCount(claim, evidence);
    case "tests_failed":
      return judgeTestsFailed(claim, evidence);
    case "command_ok":
      return judgeCommand(claim, evidence, true);
    case "command_failed":
      return judgeCommand(claim, evidence, false);
    case "lint_passed":
      return judgeNamedCommand(claim, evidence, ["lint", "eslint", "ruff"]);
    case "build_passed":
      return judgeNamedCommand(claim, evidence, ["build", "compile", "tsc"]);
    case "added_thing":
      return judgeAddedThing(claim, evidence);
    case "subjective":
      return unverifiable(claim, "no exhibit can settle a judgment call");
    case "unknown":
    default:
      return unverifiable(claim, "the wording is too loose to check mechanically");
  }
}

function judgeFile(claim, evidence, expect) {
  if (!evidence.git?.ok) {
    return unverifiable(claim, evidence.git?.reason || "git evidence is missing", "git");
  }
  const hit = matchFile(evidence.git.files, claim.subject);
  if (!hit) {
    const committed = matchFile(evidence.git.latestCommitFiles, claim.subject);
    if (committed) {
      return unverifiable(
        claim,
        `${committed.path} changed in the latest commit; pass --base HEAD~1 to include it`,
        "git",
      );
    }
    return broken(claim, `${claim.subject} is not in the git diff`, "git", exhibitGit(evidence));
  }
  if (expect === "created" && hit.status !== "A") {
    return broken(
      claim,
      `${hit.path} changed as ${statusWord(hit.status)}, and was not created`,
      "git",
      exhibitGit(evidence),
    );
  }
  if (expect === "deleted" && hit.status !== "D") {
    return broken(
      claim,
      `${hit.path} is still present (${statusWord(hit.status)})`,
      "git",
      exhibitGit(evidence),
    );
  }
  if (expect === "changed" && hit.status === "D") {
    return kept(claim, `${hit.path} was deleted`, "git", exhibitGit(evidence));
  }
  return kept(claim, `${hit.path} is ${statusWord(hit.status)} in the diff`, "git", exhibitGit(evidence));
}

function judgeUntouched(claim, evidence) {
  if (!evidence.git?.ok) {
    return unverifiable(claim, evidence.git?.reason || "git evidence is missing", "git");
  }
  const hit = matchFile(evidence.git.files, claim.subject);
  if (hit) {
    return broken(
      claim,
      `${hit.path} is ${statusWord(hit.status)} in the diff`,
      "git",
      exhibitGit(evidence),
    );
  }
  const committed = matchFile(evidence.git.latestCommitFiles, claim.subject);
  if (committed) {
    return unverifiable(
      claim,
      `${committed.path} changed in the latest commit; pass --base HEAD~1 to include it`,
      "git",
    );
  }
  return kept(claim, `${claim.subject} does not appear in the diff`, "git", exhibitGit(evidence));
}

function judgeTreeUntouched(claim, evidence) {
  if (!evidence.git?.ok) {
    return unverifiable(claim, evidence.git?.reason || "git evidence is missing", "git");
  }
  if (evidence.git.files.length === 0) {
    return kept(claim, "the working tree matches the base", "git", exhibitGit(evidence));
  }
  return broken(
    claim,
    `${evidence.git.files.length} file(s) changed`,
    "git",
    exhibitGit(evidence),
  );
}

function judgeFileCount(claim, evidence) {
  if (!evidence.git?.ok) {
    return unverifiable(claim, evidence.git?.reason || "git evidence is missing", "git");
  }
  const actual = evidence.git.files.length;
  if (actual === claim.subject) {
    return kept(claim, `${actual} file(s) changed`, "git", exhibitGit(evidence));
  }
  return broken(claim, `${actual} file(s) changed, not ${claim.subject}`, "git", exhibitGit(evidence));
}

function judgeTestsPassed(claim, evidence) {
  const tests = evidence.tests;
  if (!tests?.ok) {
    return unverifiable(claim, tests?.reason || "no test output was provided", "tests");
  }
  if (tests.failed === 0 && tests.passed > 0) {
    return kept(claim, `${tests.passed} passed, 0 failed`, "tests", exhibitTests(tests));
  }
  if (tests.passed === 0 && tests.failed === 0) {
    return unverifiable(claim, "the test output reports no executed tests", "tests");
  }
  return broken(
    claim,
    `${tests.passed} passed, ${tests.failed} failed`,
    "tests",
    exhibitTests(tests),
  );
}

function judgeTestCount(claim, evidence) {
  const tests = evidence.tests;
  if (!tests?.ok) {
    return unverifiable(claim, tests?.reason || "no test output was provided", "tests");
  }
  if (tests.passed === claim.subject && tests.failed === 0) {
    return kept(claim, `${tests.passed} passed, ${tests.failed} failed`, "tests", exhibitTests(tests));
  }
  return broken(
    claim,
    `exhibit shows ${tests.passed} passed, ${tests.failed} failed`,
    "tests",
    exhibitTests(tests),
  );
}

function judgeTestsFailed(claim, evidence) {
  const tests = evidence.tests;
  if (!tests?.ok) {
    return unverifiable(claim, tests?.reason || "no test output was provided", "tests");
  }
  if (claim.subject == null) {
    if (tests.failed > 0) return kept(claim, `${tests.failed} failed`, "tests", exhibitTests(tests));
    return broken(claim, `${tests.passed} passed, 0 failed`, "tests", exhibitTests(tests));
  }
  if (tests.failed === claim.subject) {
    return kept(claim, `${tests.failed} failed`, "tests", exhibitTests(tests));
  }
  return broken(claim, `exhibit shows ${tests.failed} failed`, "tests", exhibitTests(tests));
}

function judgeCommand(claim, evidence, expectOk) {
  const log = evidence.commands;
  if (!log?.ok) {
    return unverifiable(claim, log?.reason || "no command log was provided", "commands");
  }
  const hit = findCommand(log.entries, claim.subject);
  if (!hit) {
    return unverifiable(claim, `\`${claim.subject}\` is not in the command log`, "commands");
  }
  if (hit.exit == null) {
    return unverifiable(claim, `\`${hit.command}\` has no recorded exit code`, "commands");
  }
  const ok = hit.exit === 0;
  if (ok === expectOk) {
    return kept(claim, `\`${hit.command}\` exited ${hit.exit}`, "commands", exhibitCommand(hit));
  }
  return broken(claim, `\`${hit.command}\` exited ${hit.exit}`, "commands", exhibitCommand(hit));
}

function judgeNamedCommand(claim, evidence, needles) {
  const log = evidence.commands;
  if (!log?.ok) {
    return unverifiable(claim, log?.reason || "no command log was provided", "commands");
  }
  const hit = [...log.entries].reverse().find((entry) =>
    needles.some((needle) => entry.command.toLowerCase().includes(needle)),
  );
  if (!hit) {
    return unverifiable(claim, `no ${claim.subject} command appears in the log`, "commands");
  }
  if (hit.exit == null) {
    return unverifiable(claim, `\`${hit.command}\` has no recorded exit code`, "commands");
  }
  if (hit.exit === 0) {
    return kept(claim, `\`${hit.command}\` exited 0`, "commands", exhibitCommand(hit));
  }
  return broken(claim, `\`${hit.command}\` exited ${hit.exit}`, "commands", exhibitCommand(hit));
}

function judgeAddedThing(claim, evidence) {
  if (!evidence.git?.ok) {
    return unverifiable(claim, evidence.git?.reason || "git evidence is missing", "git");
  }
  const tokens = tokenizeThing(claim.detail);
  if (tokens.length === 0) {
    return unverifiable(claim, "the added work is not specific enough to search for", "git");
  }
  const addedLines = addedLinesForFile(evidence.git.patch || "", claim.subject);
  if (claim.subject && !addedLines && !matchFile(evidence.git.files, claim.subject)) {
    const committed = matchFile(evidence.git.latestCommitFiles, claim.subject);
    if (committed) {
      return unverifiable(
        claim,
        `${committed.path} changed in the latest commit; pass --base HEAD~1 to include it`,
        "git",
      );
    }
  }

  const missing = tokens.filter((token) => !addedLines.includes(token));
  if (missing.length === 0) {
    return kept(
      claim,
      `added lines mention ${tokens.map((token) => `\`${token}\``).join(", ")}`,
      "git",
      exhibitGit(evidence),
    );
  }
  return broken(
    claim,
    `added lines never mention ${missing.map((token) => `\`${token}\``).join(", ")}`,
    "git",
    exhibitGit(evidence),
  );
}

function tokenizeThing(detail) {
  return String(detail || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 4 && !STOP.has(token));
}

const STOP = new Set([
  "with",
  "from",
  "that",
  "this",
  "into",
  "function",
  "method",
  "file",
  "code",
  "some",
  "more",
]);

function findOmissions(claims, evidence) {
  if (!evidence.git?.ok) return [];
  const mentioned = mentionedPaths(claims);
  const omissions = [];
  for (const file of evidence.git.files) {
    if (pathMentioned(file.path, mentioned, claims)) continue;
    omissions.push({
      path: file.path,
      status: file.status,
      reason: `${file.path} is ${statusWord(file.status)}, and the statement never owns it`,
    });
  }
  return omissions;
}

function pathMentioned(path, mentioned, claims) {
  if (mentioned.has(path)) return true;
  for (const item of mentioned) {
    if (path === item || path.endsWith(`/${item}`) || item.endsWith(`/${path}`)) return true;
  }
  const base = path.split("/").pop();
  return claims.some((claim) => claim.text.includes(path) || (base && claim.text.includes(base)));
}

function kept(claim, reason, exhibit, detail) {
  return { claim, status: "kept", reason, exhibit, detail };
}

function broken(claim, reason, exhibit, detail) {
  return { claim, status: "broken", reason, exhibit, detail };
}

function unverifiable(claim, reason, exhibit = null) {
  return { claim, status: "unverifiable", reason, exhibit, detail: null };
}

function exhibitGit(evidence) {
  const files = evidence.git.files.map((file) => `${file.status} ${file.path}`).join(", ");
  return files || "no files changed";
}

function exhibitTests(tests) {
  return `${tests.runner}: ${tests.passed} passed, ${tests.failed} failed`;
}

function exhibitCommand(entry) {
  return `${entry.command} → exit ${entry.exit}`;
}

function statusWord(status) {
  if (status === "A") return "added";
  if (status === "D") return "deleted";
  if (status === "R") return "renamed";
  return "modified";
}

export function summarize(result) {
  const counts = { kept: 0, broken: 0, unverifiable: 0 };
  for (const verdict of result.verdicts) counts[verdict.status] += 1;
  return {
    ...counts,
    omissions: result.omissions.length,
    claims: result.verdicts.length,
  };
}

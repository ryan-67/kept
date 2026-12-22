const FILE_RE = /(?:^|[\s`"'(])((?:[\w.-]+\/)*[\w.-]+\.[A-Za-z][A-Za-z0-9]{0,7})(?=$|[\s`"',).:;!?])/;
const BACKTICK_RE = /`([^`]+)`/g;

const FUTURE_RE =
  /\b(i will|i'll|i am going to|i'm going to|going to|plan to|let me|i should|we will|we'll)\b/i;
const QUESTION_RE = /\?\s*$/;

const SUBJECTIVE_RE =
  /\b(production[- ]ready|cleaner|more readable|easier to use|feel nicer|looks good|should work|better ux|nice(?:r)? to use|robust|elegant|maintainable|obviously correct)\b/i;

/**
 * Extract checkable promises from an agent's closing statement or transcript.
 * Future-tense plans are ignored; only testimony about work already done is kept.
 */
export function extractClaims(testimony) {
  const units = splitUnits(testimony);
  const claims = [];
  const seen = new Set();

  for (const unit of units) {
    if (!unit.text) continue;
    if (QUESTION_RE.test(unit.text)) continue;
    if (FUTURE_RE.test(unit.text) && !/\b(did not|didn't|never)\b/i.test(unit.text)) continue;

    for (const claim of claimsFromUnit(unit)) {
      const key = `${claim.kind}|${claim.subject || ""}|${claim.detail || ""}|${claim.text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      claims.push({ ...claim, id: `c${claims.length + 1}` });
    }
  }

  return claims;
}

function splitUnits(text) {
  const units = [];
  const lines = String(text).replace(/\r\n/g, "\n").split("\n");

  for (const rawLine of lines) {
    const line = rawLine.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "").replace(/^\s*\[[ xX]\]\s+/, "").trim();
    if (!line || /^#{1,6}\s/.test(line) || /^```/.test(line) || /^---+$/.test(line)) continue;

    const sentences = line.split(/(?<=[.!])\s+(?=[A-Z`"])/);
    for (const sentence of sentences) {
      const cleaned = sentence.trim();
      if (cleaned) units.push({ text: cleaned, raw: rawLine });
    }
  }

  return units;
}

function claimsFromUnit(unit) {
  const text = unit.text;
  const claims = [];
  const files = filesIn(text);
  const lower = text.toLowerCase();

  if (SUBJECTIVE_RE.test(text)) {
    claims.push({
      kind: "subjective",
      text,
      subject: null,
      detail: "judgment",
    });
  }

  const countMatch = text.match(/\b(\d+)\s+tests?\s+passed\b/i);
  const failedCount = text.match(/\b(\d+)\s+tests?\s+failed\b/i);
  if (countMatch) {
    claims.push({
      kind: "test_count",
      text,
      subject: Number(countMatch[1]),
      detail: "passed",
    });
  } else if (/\b(all\s+)?tests?\s+(have\s+)?passed\b/i.test(text) || /\btest suite (is |was )?(green|passing|passed)\b/i.test(text) || /\ball tests? (are |were )?green\b/i.test(text)) {
    claims.push({
      kind: "tests_passed",
      text,
      subject: "all",
      detail: "passed",
    });
  }

  if (failedCount && !/\b0\s+tests?\s+failed\b/i.test(text) && !/\bno tests? failed\b/i.test(text)) {
    claims.push({
      kind: "tests_failed",
      text,
      subject: Number(failedCount[1]),
      detail: "failed",
    });
  } else if (/\btests?\s+failed\b/i.test(text) && !/\bno tests? failed\b/i.test(text) && !/\b0 failed\b/i.test(text)) {
    claims.push({
      kind: "tests_failed",
      text,
      subject: null,
      detail: "failed",
    });
  }

  if (/\b(lint|linter|eslint|ruff)\b.{0,40}\b(passed|clean|succeeded|green)\b/i.test(text) || /\b(passed|clean)\b.{0,20}\b(lint|eslint)\b/i.test(text)) {
    claims.push({ kind: "lint_passed", text, subject: "lint", detail: "passed" });
  }

  if (/\b(build|compile|compilation)\b.{0,40}\b(passed|succeeded|clean|green)\b/i.test(text) || /\bbuild succeeded\b/i.test(text)) {
    claims.push({ kind: "build_passed", text, subject: "build", detail: "passed" });
  }

  const ran = extractCommand(text);
  if (ran) {
    claims.push({
      kind: ran.ok ? "command_ok" : "command_failed",
      text,
      subject: ran.command,
      detail: ran.ok ? "exit 0" : "nonzero",
    });
  }

  const untouched = untouchedFiles(text, files);
  for (const file of untouched) {
    claims.push({ kind: "file_untouched", text, subject: file, detail: "unchanged" });
  }

  if (untouched.length === 0) {
    if (/\b(did not|didn't|never)\s+(change|modify|touch|edit)\s+(any|a single)\s+files?\b/i.test(text) || /\bno files? (were |was )?(changed|modified|touched)\b/i.test(text)) {
      claims.push({ kind: "tree_untouched", text, subject: "*", detail: "unchanged" });
    }

    for (const file of files) {
      if (createdVerb(lower, file)) {
        claims.push({ kind: "file_created", text, subject: file, detail: "created" });
      } else if (deletedVerb(lower, file)) {
        claims.push({ kind: "file_deleted", text, subject: file, detail: "deleted" });
      } else if (changedVerb(lower, file)) {
        claims.push({ kind: "file_changed", text, subject: file, detail: "changed" });
      }
    }
  }

  const added = addedThing(text);
  if (added) {
    claims.push({
      kind: "added_thing",
      text,
      subject: added.file || files[0] || null,
      detail: added.thing,
    });
  }

  const fileCount = text.match(/\b(?:changed|modified|updated|edited)\s+(\d+)\s+files?\b/i);
  if (fileCount) {
    claims.push({
      kind: "file_count",
      text,
      subject: Number(fileCount[1]),
      detail: "changed",
    });
  }

  if (claims.length === 0 && looksLikePromise(text)) {
    claims.push({ kind: "unknown", text, subject: null, detail: "unparsed" });
  }

  return claims;
}

function looksLikePromise(text) {
  return /\b(i |we )?(updated|changed|added|created|fixed|removed|deleted|ran|passed|tested|implemented|refactored)\b/i.test(
    text,
  );
}

function filesIn(text) {
  const found = new Set();
  for (const match of text.matchAll(BACKTICK_RE)) {
    const value = match[1].trim();
    if (isPath(value)) found.add(normalizePath(value));
  }
  const loose = text.match(new RegExp(FILE_RE, "g")) || [];
  for (const item of loose) {
    const value = item.trim().replace(/^[`"'(]/, "");
    if (isPath(value)) found.add(normalizePath(value));
  }
  return [...found];
}

function isPath(value) {
  if (!value || value.includes(" ")) return false;
  if (/^https?:/i.test(value)) return false;
  return /(?:^|\/)[\w.-]+\.[A-Za-z][A-Za-z0-9]{0,7}$/.test(value);
}

function normalizePath(value) {
  return value.replace(/^\.\//, "").replace(/\\/g, "/");
}

function createdVerb(lower, file) {
  const name = escapeRegExp(file.toLowerCase());
  return new RegExp(
    `\\b(created|wrote)\\b.{0,40}${name}|\\badded\\s+(?:the\\s+)?(?:new\\s+)?(?:file\\s+)?\`?${name}|${name}.{0,20}\\b(was |were )?created\\b`,
  ).test(lower);
}

function deletedVerb(lower, file) {
  const name = escapeRegExp(file.toLowerCase());
  return new RegExp(
    `\\b(deleted|removed)\\b.{0,40}${name}|${name}.{0,20}\\b(was |were )?(deleted|removed)\\b`,
  ).test(lower);
}

function changedVerb(lower, file) {
  const name = escapeRegExp(file.toLowerCase());
  return new RegExp(
    `\\b(updated|changed|modified|edited|patched|touched|fixed)\\b.{0,48}${name}|${name}.{0,24}\\b(was |were )?(updated|changed|modified|edited)\\b`,
  ).test(lower);
}

function untouchedFiles(text, files) {
  const lower = text.toLowerCase();
  const denied =
    /\b(did not|didn't|never|without)\s+(touch|modify|change|edit|update|alter)\b/i.test(text) ||
    /\b(left|leaving)\b.{0,40}\b(unchanged|untouched|alone)\b/i.test(text) ||
    /\b(was |were )?(not|never)\s+(modified|changed|touched|updated|edited)\b/i.test(text) ||
    /\bunchanged\b/i.test(text) ||
    /\buntouched\b/i.test(text);

  if (!denied) return [];
  if (files.length) return files;
  const match = lower.match(/\b(?:touch|modify|change|edit|update)\s+([a-z0-9_./-]+)/i);
  if (match && isPath(match[1])) return [normalizePath(match[1])];
  return [];
}

function extractCommand(text) {
  const ran = text.match(
    /\bran\s+`([^`]+)`(?:[^.]{0,40}\b(succeeded|successfully|passed|failed|errored))|\bran\s+`([^`]+)`/i,
  );
  if (ran) {
    const command = (ran[1] || ran[3] || "").trim();
    const outcome = (ran[2] || "").toLowerCase();
    const failed = outcome === "failed" || outcome === "errored" || /\bfailed\b/i.test(text);
    const ok =
      !failed &&
      (outcome === "succeeded" ||
        outcome === "successfully" ||
        outcome === "passed" ||
        /\b(succeeded|successfully|exit(?:ed)? 0)\b/i.test(text));
    if (command && (ok || failed || /\bit succeeded\b/i.test(text))) {
      return { command, ok: ok || (!failed && /\bsucceeded\b/i.test(text)) };
    }
    if (command && /\bsucceeded\b/i.test(text)) return { command, ok: true };
  }

  const backtickOutcome = text.match(/`([^`]+)`\s+(succeeded|passed|failed|exited 0|completed successfully)/i);
  if (backtickOutcome) {
    const command = backtickOutcome[1].trim();
    const word = backtickOutcome[2].toLowerCase();
    return { command, ok: word !== "failed" };
  }

  return null;
}

function addedThing(text) {
  const match = text.match(
    /\b(?:added|introduced|implemented)\s+(?:a |an |the )?([a-z][\w\s-]{1,40}?)(?:\s+(?:function|method|check|guard|to|in|into)\b|[.]|$)/i,
  );
  if (!match) return null;
  const thing = match[1].trim().replace(/\s+/g, " ");
  if (!thing || /^(file|tests?|unit tests?)$/i.test(thing)) return null;
  if (isPath(thing)) return null;
  const files = filesIn(text);
  return { thing, file: files[0] || null };
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function mentionedPaths(claims) {
  const paths = new Set();
  for (const claim of claims) {
    if (typeof claim.subject === "string" && isPath(claim.subject)) {
      paths.add(claim.subject);
    }
  }
  return paths;
}

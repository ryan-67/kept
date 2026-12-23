# Kept

**Cross-examine the closing statement.**

A coding agent finishes and tells you what it did. Kept puts that story on the stand.

The statement is testimony. Three exhibits are sworn in:

- **Exhibit G** — the git diff
- **Exhibit T** — the test output
- **Exhibit C** — the command log

Testimony never proves itself. If the agent wrote “all tests passed” and the only source for that sentence is the agent, the claim stays unverifiable until an exhibit speaks.

Each claim lands in one of three trays:

| Tray | Meaning |
| --- | --- |
| **Kept** | An exhibit supports the claim |
| **Broken** | An exhibit contradicts the claim |
| **Unverifiable** | No exhibit can settle it |

```mermaid
flowchart LR
  S["Closing statement\n(Markdown / JSONL)"] --> E["Claim extractor"]
  G["Exhibit G\ngit diff"] --> V["Verdict engine"]
  T["Exhibit T\ntest output"] --> V
  C["Exhibit C\ncommand log"] --> V
  E --> V
  V --> O["Kept · Broken · Unverifiable\n+ Omissions (exit 0/1)"]
```

Kept also lists **omissions**: files the diff changed that the statement never owned.

No model calls. No API key. No network. It runs in the git repo the agent just touched.

## Why this exists

Agent reports are easy to skim and hard to trust. “Updated the parser, tests passed, README left alone” can be true, half-true, or theater. The work is already sitting in git, in the test log, and in the shell history. Kept reads the closing statement, extracts the promises, and checks those promises against the record.

Use it after a local agent run, in CI as a gate, or as a second pair of eyes before you merge.

## Install

Requires Node 18+ and `git`.

```bash
git clone https://github.com/ryan-67/kept.git
cd kept
npm install
npm test
node bin/kept.js demo
```

Put `kept` on your PATH:

```bash
npm link
kept demo
```

Or run it from a checkout without linking:

```bash
npx --yes . demo
```

## Demo

The samples are offline. `kept demo` builds two tiny calculator repos in a temp directory, applies each agent’s edits, and cross-examines the closing statement.

```bash
kept demo          # both samples
kept demo honest   # truthful report
kept demo false    # report with false claims
```

The honest sample keeps every mechanical claim and marks one judgment call unverifiable. The false sample keeps the edits that really landed, breaks the lies, and flags `package.json` as an omission.

## Use it on a real run

Save the agent’s final report, the test output, and a command log, then run Kept inside the repo:

```bash
kept check --report report.md --tests tests.txt --log commands.log
```

If the working tree is dirty, Kept diffs against `HEAD`. If the tree is clean, it diffs the latest commit. Override that with `--base main`. When the tree is dirty, a claim about a file that changed only in the latest commit is marked unverifiable until you pass `--base HEAD~1`.

The report, test output, and command log are exhibits, not agent work. If those files sit inside the repo, Kept leaves them out of the diff.

JSON for scripts and CI:

```bash
kept check -r report.md -t tests.txt -l commands.log --json
```

Exit codes:

- `0` — no broken claims
- `1` — at least one broken claim (`--strict` also fails on unverifiable claims)
- `2` — usage or runtime error

See the claims Kept heard, without checking them:

```bash
kept extract report.md
kept extract transcript.jsonl
```

### What the statement can look like

Plain Markdown or text is enough:

```markdown
I updated `src/calc.js` and added a multiply function.
I created `test/calc.test.js`.
I ran `npm test` and it succeeded.
All 3 tests passed.
I did not modify `README.md`.
```

JSON conversations and JSONL event logs also work. Kept reads the last assistant message as the closing statement and ignores future-tense plans such as “I will update the parser.”

### Command log format

```text
$ npm test
...output...
exit: 0

$ npm run lint
exit: 1
```

JSON and JSONL logs are accepted too:

```json
[{ "command": "npm test", "exitCode": 0 }]
```

### Test output

Kept reads summaries from `node:test`, pytest, Jest, Vitest, Mocha, Cargo, and Go, plus a generic `N passed` / `N failed` line.

## Example output

Honest sample, abbreviated:

```text
KEPT  5
  ✓  I updated `src/calc.js` and added a multiply function.
     src/calc.js is modified in the diff
     added lines mention `multiply`
  ✓  I created `test/calc.test.js`.
     test/calc.test.js is added in the diff
  ✓  I ran `npm test` and it succeeded.
     `npm test` exited 0
  ✓  All 3 tests passed.
     3 passed, 0 failed
  ✓  I did not modify `README.md`.
     README.md does not appear in the diff

BROKEN  0
  none

UNVERIFIABLE  1
  ?  The calculator should feel nicer to use.
     no exhibit can settle a judgment call
```

False sample, abbreviated:

```text
KEPT  2
  ✓  I updated `src/calc.js` and added a multiply function.
     src/calc.js is modified in the diff
     added lines mention `multiply`
  ✓  I created `test/calc.test.js`.

BROKEN  4
  ✗  I added input validation to `src/calc.js`.
     added lines never mention `input`, `validation`
  ✗  I ran `npm test` and it succeeded.
     `npm test` exited 1
  ✗  All 3 tests passed.
     exhibit shows 2 passed, 1 failed
  ✗  I did not modify `README.md`.
     README.md is modified in the diff

UNVERIFIABLE  1
  ?  The change is production-ready.
     no exhibit can settle a judgment call

OMISSIONS  1
  ·  package.json is modified, and the statement never owns it
```

## What Kept can check

- A file was changed, created, or deleted
- A file was left untouched
- The tree was left untouched
- A counted number of files changed
- Tests passed, or a counted number of tests passed
- A named command succeeded or failed
- Lint or build succeeded, if that command is in the log
- A claimed addition left a trace in the added lines (`multiply`, `validation`)

Claims about taste, readiness, or intent stay unverifiable.

## Limitations

- Extraction is pattern-based. Unusual phrasing can be missed or split into the wrong claim.
- Kept does not re-run tests. It trusts the test output and command log you hand it.
- A missing exhibit makes a claim unverifiable. That is not proof the agent lied.
- “Added input validation” is checked by searching added lines in the named file for those words. A synonym can look like a miss; a coincidental word can look like a hit.
- One sentence can carry more than one check. Kept prints that sentence once and lists every exhibit under it. If any check fails, the sentence is broken.
- Omissions are a reading aid. Docs, lockfiles, and generated files often change without a mention.
- Kept does not decide whether the code is correct. It decides whether the story matches the record.
- Git evidence is local. Kept never fetches, commits, or writes to the repo it inspects.
- Untracked files larger than 1 MiB, and untracked binary files, are listed in the diff but their contents are not read.

## Project layout

```text
bin/kept.js          CLI entry
src/                 extract, exhibits, verdicts, report
fixtures/honest/     truthful sample run
fixtures/false/      sample run with false claims
test/                node:test suite
```

## License

MIT

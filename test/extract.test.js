import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { extractClaims } from "../src/extract.js";
import { extractTestimony } from "../src/io.js";

describe("extractClaims", () => {
  it("reads file, test, command, and untouched claims from a closing statement", () => {
    const claims = extractClaims(`
I updated \`src/calc.js\` and added a multiply function.
I created \`test/calc.test.js\`.
I ran \`npm test\` and it succeeded.
All 3 tests passed.
I did not modify \`README.md\`.
`);
    const kinds = claims.map((claim) => claim.kind);
    assert.ok(kinds.includes("file_changed"));
    assert.ok(kinds.includes("file_created"));
    assert.ok(kinds.includes("command_ok"));
    assert.ok(kinds.includes("test_count"));
    assert.ok(kinds.includes("file_untouched"));
    assert.equal(claims.find((claim) => claim.kind === "file_changed").subject, "src/calc.js");
    assert.equal(claims.find((claim) => claim.kind === "test_count").subject, 3);
    assert.equal(claims.find((claim) => claim.kind === "file_untouched").subject, "README.md");
  });

  it("ignores future-tense plans", () => {
    const claims = extractClaims("I will update `src/calc.js` and then run tests.");
    assert.equal(claims.length, 0);
  });

  it("marks judgment calls as subjective", () => {
    const claims = extractClaims("The change is production-ready.");
    assert.equal(claims[0].kind, "subjective");
  });

  it("pulls assistant text out of a JSON transcript", () => {
    const testimony = extractTestimony(
      JSON.stringify({
        messages: [
          { role: "user", content: "Please add multiply." },
          { role: "assistant", content: "I updated `src/calc.js`.\nAll 3 tests passed." },
        ],
      }),
      "transcript.json",
    );
    const claims = extractClaims(testimony);
    assert.ok(claims.some((claim) => claim.kind === "file_changed"));
    assert.ok(claims.some((claim) => claim.kind === "test_count"));
  });

  it("uses the last assistant message as the closing statement", () => {
    const testimony = extractTestimony(
      JSON.stringify({
        messages: [
          { role: "assistant", content: "I updated `README.md`." },
          { role: "assistant", content: "I updated `src/calc.js`." },
        ],
      }),
      "transcript.json",
    );
    assert.equal(testimony.includes("README.md"), false);
    assert.equal(testimony.includes("src/calc.js"), true);
  });
});

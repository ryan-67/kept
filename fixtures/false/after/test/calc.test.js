import test from "node:test";
import assert from "node:assert/strict";
import { add, subtract, multiply } from "../src/calc.js";

test("add", () => {
  assert.equal(add(2, 3), 5);
});

test("subtract", () => {
  assert.equal(subtract(5, 3), 2);
});

test("multiply", () => {
  assert.equal(multiply(3, 4), 12);
});

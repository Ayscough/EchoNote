// node --test tests/todo-calendar.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { monthDays, moveDay, moveMonth, tasksByDay } from "../frontend/src/lib/calendar.ts";

test("a civil day stays local through leap days, DST and year boundaries", () => {
  assert.equal(moveDay("2024-02-28", 1), "2024-02-29");
  assert.equal(moveDay("2026-03-08", 1), "2026-03-09");
  assert.equal(moveDay("2026-12-31", 1), "2027-01-01");
  assert.equal(moveMonth("2024-01-31", 1), "2024-02-29");
  assert.equal(moveMonth("2027-01-31", -1), "2026-12-31");
  assert.equal(moveMonth("2026-03-31", -1), "2026-02-28");
});

test("month sheets run Monday to Sunday without dropping the sixth week", () => {
  const days = monthDays("2026-03-07");
  assert.equal(days.length, 42);
  assert.equal(days[0], "2026-02-23");
  assert.equal(days.at(-1), "2026-04-05");
  assert.equal(monthDays("2027-02-10").length, 28);
});

test("the agenda deduplicates equal dates but preserves separate plans and deadlines", () => {
  const a = "2026-12-17", b = "2027-01-01";
  const scheduled = { due: b, planned_for: a, done: false };
  const due = { due: a, planned_for: a, done: false };
  const done = { due: a, planned_for: "", done: true };
  const days = tasksByDay([done, scheduled, due, { due: "", planned_for: "", done: false }]);
  assert.equal(days.size, 2);
  assert.deepEqual(days.get(a), [due, scheduled, done]);
  assert.deepEqual(days.get(b), [scheduled]);
});

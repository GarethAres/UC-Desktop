import test from "node:test";
import assert from "node:assert/strict";
import { parseResult } from "../src/renderer/results";
import { appendPage } from "../src/renderer/events";

const view = {
  status: "FAIL",
  title: "Checks",
  run: "test",
  report: "summary.md",
  metrics: { total: 1, selftest: 0 },
  percentages: { missing: null, line: 91.5, branch: 0 },
  sections: [
    {
      title: "failed case",
      detail: "actual result",
      links: ["cases/result.md"],
    },
  ],
};
test("generic results preserve missing and zero coverage, outcome and evidence", () => {
  const result = parseResult(view);
  assert.equal(result.status, "FAIL");
  assert.deepEqual(result.percentages, {
    missing: null,
    line: 91.5,
    branch: 0,
  });
  assert.deepEqual(result.sections[0].links, ["cases/result.md"]);
  assert.equal(result.metrics.selftest, 0);
});
test("generic presentation rejects malformed fields and inconsistent percentages", () => {
  for (const v of [
    null,
    {},
    { ...view, extra: 1 },
    { ...view, status: "other" },
    { ...view, metrics: { total: false } },
    { ...view, percentages: { branch: -1 } },
    { ...view, percentages: { line: 101 } },
    { ...view, sections: [{}] },
    { ...view, sections: [{ ...view.sections[0], links: [1] }] },
  ])
    assert.throws(() => parseResult(v));
});
test("the first real event page clears temporary unavailability and retains gap diagnostics", () => {
  const result = appendPage(
    { rows: [], notice: "gap", unavailable: "No transcript" },
    {
      generation: "a",
      cursor: 1,
      has_more: false,
      data: [],
      gap: false,
      reset: false,
    },
  );
  assert.equal(result.unavailable, undefined);
  assert.equal(result.notice, "gap");
});

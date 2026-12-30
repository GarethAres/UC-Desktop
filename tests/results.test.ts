import test from "node:test";
import assert from "node:assert/strict";
import { parseDelivery } from "../src/renderer/results";
import { appendPage } from "../src/renderer/events";

function report() {
  const node = "tests/test_units.py::test_output";
  const failed = { total: 1, outcomes: { FAIL: 1 } };
  return {
    status: "FAIL",
    run: "results/test",
    failing_nodes: [node],
    issues: [{ nodeids: [node], path: "docs/bugs/open/CASE-1.md" }],
    case_details: {
      [node]: {
        status: "FAIL",
        selftest: false,
        phases: { call: { outcome: "failed" } },
      },
    },
    case_counts: {
      all: failed,
      functional: failed,
      selftest: { total: 0, outcomes: {} },
    },
    functional_coverage: { state: "missing_report" },
    native_coverage: {
      line: { coverage: 91.5 },
      branch: { coverage: 0 },
      toggle: { coverage: null },
    },
  };
}
test("ToffeeUT keeps failing evidence, absent coverage and zero coverage distinct", () => {
  const result = parseDelivery(JSON.stringify(report()));
  assert.equal(result.status, "FAIL");
  assert.deepEqual(result.coverage, {
    功能覆盖率: null,
    行覆盖率: 91.5,
    分支覆盖率: 0,
    翻转覆盖率: null,
  });
  assert.deepEqual(result.failures[0].issues, ["docs/bugs/open/CASE-1.md"]);
  assert.equal(result.counts.设施自检.total, 0);
});
test("ToffeeUT rejects inconsistent receipts before rendering", () => {
  const d = report();
  for (const v of [
    { ...d, case_details: {} },
    { ...d, case_counts: {} },
    { ...d, issues: null },
    { ...d, functional_coverage: { state: "complete", coverage: 101 } },
    { ...d, status: "unexpected" },
    {
      ...d,
      case_counts: {
        ...d.case_counts,
        all: { total: 3, outcomes: { FAIL: 1 } },
      },
    },
  ])
    assert.throws(() => parseDelivery(JSON.stringify(v)));
  assert.throws(() => parseDelivery("{"));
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

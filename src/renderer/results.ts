/** Project only directly recorded ToffeeUT delivery facts. Never derive outcomes from chat or logs. */
type Counts = { total: number; outcomes: Record<string, number> };
export type Delivery = {
  status: string;
  run: string;
  counts: Record<string, Counts>;
  coverage: Record<string, number | null>;
  failures: {
    id: string;
    status: string;
    selftest: boolean;
    phases: unknown;
    issues: string[];
  }[];
};
function check(condition: unknown): asserts condition {
  if (!condition) throw new Error("ToffeeUT 交付摘要字段缺失或无效");
}
export function parseDelivery(text: string): Delivery {
  const d = JSON.parse(text);
  check(
    ["PASS", "FAIL", "INCOMPLETE"].includes(d?.status) &&
      typeof d.run === "string" &&
      Array.isArray(d.failing_nodes) &&
      Array.isArray(d.issues) &&
      d.case_details &&
      d.case_counts,
  );
  const counts = {
    全部用例: d.case_counts.all,
    功能用例: d.case_counts.functional,
    设施自检: d.case_counts.selftest,
  };
  for (const c of Object.values(counts)) {
    check(
      c &&
        Number.isSafeInteger(c.total) &&
        c.total >= 0 &&
        c.outcomes &&
        typeof c.outcomes === "object" &&
        !Array.isArray(c.outcomes),
    );
    const nums = Object.values(c.outcomes) as number[];
    check(
      nums.every((v) => Number.isSafeInteger(v) && v >= 0) &&
        nums.reduce((a, b) => a + b, 0) === c.total,
    );
  }
  check(
    d.functional_coverage && typeof d.functional_coverage.state === "string",
  );
  const coverage = {
    功能覆盖率: d.functional_coverage.coverage ?? null,
    行覆盖率: d.native_coverage?.line?.coverage,
    分支覆盖率: d.native_coverage?.branch?.coverage,
    翻转覆盖率: d.native_coverage?.toggle?.coverage,
  };
  check(
    Object.values(coverage).every(
      (n) => n === null || (Number.isFinite(n) && n >= 0 && n <= 100),
    ),
  );
  const all = counts.全部用例;
  const failing = new Set(["FAIL", "ERROR", "XPASS", "INCOMPLETE"]);
  check(
    Object.keys(d.case_details).length === all.total &&
      new Set(d.failing_nodes).size === d.failing_nodes.length &&
      [...failing].reduce((sum, key) => sum + (all.outcomes[key] ?? 0), 0) ===
        d.failing_nodes.length,
  );
  for (const issue of d.issues)
    check(typeof issue?.path === "string" && Array.isArray(issue.nodeids));
  const failures = d.failing_nodes.map((id: string) => {
    const c = d.case_details[id];
    check(
      typeof id === "string" &&
        failing.has(c?.status) &&
        typeof c.selftest === "boolean" &&
        c.phases,
    );
    const issues = d.issues
      .filter(
        (i: { nodeids: string[] }) =>
          Array.isArray(i.nodeids) && i.nodeids.includes(id),
      )
      .map((i: { path: string }) => i.path);
    check(issues.every((x: unknown) => typeof x === "string"));
    return {
      id,
      status: c.status,
      selftest: c.selftest,
      phases: c.phases,
      issues,
    };
  });
  return { status: d.status, run: d.run, counts, coverage, failures };
}

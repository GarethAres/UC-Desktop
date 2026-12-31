/** Validate the Session result presentation before displaying it. */
export interface ResultView {
  title: string;
  status: "PASS" | "FAIL" | "INCOMPLETE" | "INFO";
  run: string;
  report: string | null;
  metrics: Record<string, string | number>;
  percentages: Record<string, number | null>;
  sections: { title: string; detail: string; links: string[] }[];
}
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
const string = (v: unknown) => typeof v === "string";
export function parseResult(value: unknown): ResultView {
  if (
    !object(value) ||
    Object.keys(value).length !== 7 ||
    !string(value.title) ||
    !string(value.run) ||
    !(value.report === null || string(value.report)) ||
    !string(value.status) ||
    !["PASS", "FAIL", "INCOMPLETE", "INFO"].includes(value.status) ||
    !object(value.metrics) ||
    !Object.values(value.metrics).every(
      (v) => string(v) || Number.isSafeInteger(v),
    ) ||
    !object(value.percentages) ||
    !Object.values(value.percentages).every(
      (v) => v === null || (typeof v === "number" && v >= 0 && v <= 100),
    ) ||
    !Array.isArray(value.sections) ||
    !value.sections.every(
      (s) =>
        object(s) &&
        Object.keys(s).length === 3 &&
        string(s.title) &&
        string(s.detail) &&
        Array.isArray(s.links) &&
        s.links.every(string),
    )
  )
    throw new Error("服务端结果摘要格式无效");
  return value as unknown as ResultView;
}

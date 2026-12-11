import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { COVERAGE_INCOMPLETE_DIR } from "./desktop-e2e-coverage-reduce";

export type CoverageGap = {
  testId: string | null;
  retry: number | null;
  spec: string | null;
  reason: string;
};

const SETUP_ERROR = "setup:";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function uninstrumentedLaunches(coverageDir: string): CoverageGap[] {
  const dir = path.join(coverageDir, COVERAGE_INCOMPLETE_DIR);
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((name) => name.endsWith(".json"));
  } catch {
    return [];
  }
  return names.sort().map((name) => {
    try {
      const data: unknown = JSON.parse(
        fs.readFileSync(path.join(dir, name), "utf8")
      );
      if (!isRecord(data)) {
        throw new Error("not an object");
      }
      return {
        testId: stringOrNull(data.testId),
        retry: typeof data.retry === "number" ? data.retry : null,
        spec: stringOrNull(data.file),
        reason: stringOrNull(data.reason) ?? "not instrumented",
      };
    } catch {
      return {
        testId: null,
        retry: null,
        spec: null,
        reason: `uninstrumented launch record ${name} unreadable`,
      };
    }
  });
}

export function setupFailures(recordFiles: readonly string[]): CoverageGap[] {
  const out: CoverageGap[] = [];
  for (const file of recordFiles) {
    let status: unknown;
    try {
      const record: unknown = JSON.parse(
        gunzipSync(fs.readFileSync(file)).toString("utf8")
      );
      status = isRecord(record) ? record.status : null;
    } catch {
      out.push({
        testId: null,
        retry: null,
        spec: null,
        reason: `record ${path.basename(file)} unreadable`,
      });
      continue;
    }
    if (!isRecord(status)) {
      continue;
    }
    const errors = Array.isArray(status.errors) ? status.errors : [];
    const setup = errors.find(
      (error) => typeof error === "string" && error.startsWith(SETUP_ERROR)
    );
    if (typeof setup === "string") {
      const test = isRecord(status.test) ? status.test : {};
      out.push({
        testId: stringOrNull(test.testId),
        retry: typeof test.retry === "number" ? test.retry : null,
        spec: stringOrNull(test.file),
        reason: setup,
      });
    }
  }
  return out;
}

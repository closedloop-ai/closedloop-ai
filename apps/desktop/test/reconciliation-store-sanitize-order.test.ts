import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type ReconciliationRow,
  ReconciliationStore,
} from "../src/main/cost/reconciliation-store.js";

const NAME = "recon-sanitize";
const FIXED_NOW = () => new Date("2026-05-25T00:00:00.000Z");
const tempDirs: string[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "recon-sanitize-"));
  tempDirs.push(dir);
  return dir;
}

function seed(dir: string, rows: unknown): void {
  fs.writeFileSync(path.join(dir, `${NAME}.json`), JSON.stringify({ rows }));
}

function readPersisted(dir: string): unknown {
  return JSON.parse(fs.readFileSync(path.join(dir, `${NAME}.json`), "utf8"));
}

function row(overrides: Partial<ReconciliationRow>): ReconciliationRow {
  return {
    day: "2026-05-20",
    vendor: "anthropic",
    model: "claude-sonnet-4",
    localEstimateMicroCents: 1_000_000,
    vendorBilledMicroCents: 1_050_000,
    driftMicroCents: -50_000,
    driftPct: -4.76,
    computedAt: "2026-05-21T00:00:00.000Z",
    ...overrides,
  };
}

function keys(rows: ReconciliationRow[]): string[] {
  return rows.map((r) => `${r.day}/${r.vendor}/${r.model}`);
}

function open(
  dir: string,
  options: { maxEntries?: number } = {}
): ReconciliationStore {
  return new ReconciliationStore({
    cwd: dir,
    name: NAME,
    now: FIXED_NOW,
    ...options,
  });
}

describe("ReconciliationStore load sanitization", () => {
  it("drops persisted rows with an empty vendor, empty model, or empty computedAt and rewrites the file", () => {
    const dir = tempDir();
    const good = row({ model: "good" });
    seed(dir, [
      good,
      row({ vendor: "" }),
      row({ model: "" }),
      row({ computedAt: "" }),
      { ...row({}), vendor: 7 },
    ]);

    const store = open(dir);

    expect(store.list()).toEqual([good]);
    expect(readPersisted(dir)).toEqual({ rows: [good] });
  });

  it("keeps a null driftPct and drops a non-finite one", () => {
    const dir = tempDir();
    const nullPct = row({ model: "null-pct", driftPct: null });
    seed(dir, [nullPct, { ...row({ model: "string-pct" }), driftPct: "4" }]);

    expect(open(dir).list()).toEqual([nullPct]);
  });

  it("treats a non-array rows value as empty and rewrites nothing", () => {
    const dir = tempDir();
    seed(dir, { not: "an array" });

    const store = open(dir);

    expect(store.list()).toEqual([]);
    expect(readPersisted(dir)).toEqual({ rows: { not: "an array" } });
  });
});

describe("ReconciliationStore ordering and caps", () => {
  it("orders the same day by vendor, then model, ascending", () => {
    const store = open(tempDir());
    store.upsert([
      row({ vendor: "openai", model: "b" }),
      row({ vendor: "anthropic", model: "z" }),
      row({ vendor: "openai", model: "a" }),
      row({ vendor: "anthropic", model: "c" }),
    ]);

    expect(keys(store.list())).toEqual([
      "2026-05-20/anthropic/c",
      "2026-05-20/anthropic/z",
      "2026-05-20/openai/a",
      "2026-05-20/openai/b",
    ]);
  });

  it("keeps the first rows in display order when over the entry cap", () => {
    const store = open(tempDir(), { maxEntries: 2 });
    store.upsert([
      row({ vendor: "openai", model: "a" }),
      row({ vendor: "anthropic", model: "b" }),
      row({ vendor: "anthropic", model: "a" }),
    ]);

    expect(keys(store.list())).toEqual([
      "2026-05-20/anthropic/a",
      "2026-05-20/anthropic/b",
    ]);
  });

  it("skips invalid incoming rows and counts only the rows written", () => {
    const dir = tempDir();
    const store = open(dir);
    const valid = row({ model: "valid" });

    const written = store.upsert([valid, row({ model: "", vendor: "x" })]);

    expect(written).toBe(1);
    expect(store.list()).toEqual([valid]);
    expect(readPersisted(dir)).toEqual({ rows: [valid] });
  });

  it("prunes against the system clock when no clock is injected", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-06-10T12:00:00.000Z"));
    const dir = tempDir();
    const today = "2026-06-10";
    const store = new ReconciliationStore({ cwd: dir, name: NAME });

    store.upsert([row({ day: today }), row({ day: "2000-01-01" })]);

    expect(store.list().map((r) => r.day)).toEqual([today]);
  });
});

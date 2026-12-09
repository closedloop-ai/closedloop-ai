import { describe, expect, it } from "vitest";
import {
  LOC_SOURCE_BRANCH_FALLBACK,
  LOC_SOURCE_GIT,
  type SessionLocEntry,
  sumSessionLocDedupedByBranch,
} from "./session-loc.js";

const REPO = "closedloop-ai/closedloop-ai";

function fallback(loc: number, branch: string): SessionLocEntry {
  return {
    loc,
    locSource: LOC_SOURCE_BRANCH_FALLBACK,
    repositoryFullName: REPO,
    branch,
  };
}

function committed(loc: number, branch = "feat/x"): SessionLocEntry {
  return {
    loc,
    locSource: LOC_SOURCE_GIT,
    repositoryFullName: REPO,
    branch,
  };
}

describe("sumSessionLocDedupedByBranch", () => {
  it("(a) N fallback sessions on ONE branch → branch total counted ONCE", () => {
    const entries = [
      fallback(500, "feat/shared"),
      fallback(500, "feat/shared"),
      fallback(500, "feat/shared"),
    ];
    expect(sumSessionLocDedupedByBranch(entries)).toBe(500);
  });

  it("(b) authored-commit (git) LOC sums per-session, unchanged", () => {
    const entries = [committed(100), committed(250), committed(30)];
    expect(sumSessionLocDedupedByBranch(entries)).toBe(380);
  });

  it("(c) single fallback session on a branch is unchanged", () => {
    expect(sumSessionLocDedupedByBranch([fallback(420, "feat/solo")])).toBe(
      420
    );
  });

  it("(d) mixed: some commit-enriched, some fallback → correct total", () => {
    const entries = [
      fallback(800, "feat/a"),
      fallback(800, "feat/a"),
      fallback(200, "feat/b"),
      fallback(200, "feat/b"),
      fallback(200, "feat/b"),
      committed(150),
      committed(50),
    ];
    expect(sumSessionLocDedupedByBranch(entries)).toBe(1200);
  });

  it("dedups fallback per DISTINCT branch (two branches each count once)", () => {
    const entries = [
      fallback(300, "feat/a"),
      fallback(300, "feat/a"),
      fallback(700, "feat/b"),
    ];
    expect(sumSessionLocDedupedByBranch(entries)).toBe(1000);
  });

  it("keeps the MAX when a shared branch's fallback total grew between syncs", () => {
    const entries = [fallback(500, "feat/grow"), fallback(650, "feat/grow")];
    expect(sumSessionLocDedupedByBranch(entries)).toBe(650);
  });

  it("scopes the dedup by repository (same branch name, different repos)", () => {
    const entries: SessionLocEntry[] = [
      {
        loc: 400,
        locSource: LOC_SOURCE_BRANCH_FALLBACK,
        repositoryFullName: "org/one",
        branch: "main",
      },
      {
        loc: 400,
        locSource: LOC_SOURCE_BRANCH_FALLBACK,
        repositoryFullName: "org/two",
        branch: "main",
      },
    ];
    expect(sumSessionLocDedupedByBranch(entries)).toBe(800);
  });

  it("does NOT collapse fallback rows that cannot be branch-keyed (no over-drop)", () => {
    const entries: SessionLocEntry[] = [
      { loc: 100, locSource: LOC_SOURCE_BRANCH_FALLBACK, branch: null },
      {
        loc: 100,
        locSource: LOC_SOURCE_BRANCH_FALLBACK,
        repositoryFullName: REPO,
        branch: null,
      },
    ];
    expect(sumSessionLocDedupedByBranch(entries)).toBe(200);
  });

  it("does not dedup a git row and a fallback row that share a branch", () => {
    const entries = [
      committed(120, "feat/shared"),
      fallback(500, "feat/shared"),
    ];
    expect(sumSessionLocDedupedByBranch(entries)).toBe(620);
  });

  it("ignores zero / negative / non-finite loc", () => {
    const entries: SessionLocEntry[] = [
      fallback(0, "feat/z"),
      committed(-5),
      { loc: Number.NaN, locSource: LOC_SOURCE_GIT },
      committed(10),
    ];
    expect(sumSessionLocDedupedByBranch(entries)).toBe(10);
  });

  it("empty input → 0", () => {
    expect(sumSessionLocDedupedByBranch([])).toBe(0);
  });
});

import assert from "node:assert/strict";
import { test } from "vitest";
import { nullableNum } from "./golden/golden-layer3-facts.js";

type PrRowLike = {
  repo_full_name: string | null;
  pr_number?: number | bigint | null;
};

type BranchPrLike = { repoFullName: string | null; prNumber: number | null };

function prRowMatches(rows: PrRowLike[], p: BranchPrLike): boolean {
  return rows.some(
    (row) =>
      (row.repo_full_name ?? null) === (p.repoFullName ?? null) &&
      nullableNum(row.pr_number) === p.prNumber
  );
}

test("nullableNum: an absent column yields null, never NaN", () => {
  const absent = nullableNum(undefined);
  assert.equal(
    absent,
    null,
    "an absent column must read as null (unknown), not a number"
  );
  assert.equal(
    absent !== null && Number.isNaN(absent),
    false,
    "nullableNum must never return NaN"
  );
});

test("nullableNum: null stays null and real values still convert", () => {
  assert.equal(nullableNum(null), null);
  assert.equal(nullableNum(42), 42);
  assert.equal(nullableNum(42n), 42, "bigint columns narrow to number");
  assert.equal(
    nullableNum(0),
    0,
    "a literal PR 0 stays distinct from an absent PR number"
  );
});

test("nullableNum: an absent column still matches an absent PR number", () => {
  const rows: PrRowLike[] = [{ repo_full_name: "acme/web" }];
  assert.equal(
    prRowMatches(rows, { repoFullName: "acme/web", prNumber: null }),
    true,
    "null matches only null — and an absent column is a null, not a NaN"
  );
  assert.equal(
    prRowMatches(rows, { repoFullName: "acme/web", prNumber: 0 }),
    false,
    "an unknown PR number must NOT match a literal PR 0"
  );
});

test("nullableNum: a present column matches on identity, not on 0-folding", () => {
  const rows: PrRowLike[] = [{ repo_full_name: "acme/web", pr_number: 42 }];
  assert.equal(
    prRowMatches(rows, { repoFullName: "acme/web", prNumber: 42 }),
    true
  );
  assert.equal(
    prRowMatches(rows, { repoFullName: "acme/web", prNumber: null }),
    false,
    "a known PR number must NOT match an unknown one"
  );
});

import { describe, expect, it } from "vitest";
import {
  CODE_REVIEW_FINDINGS_FOLD_BUDGET,
  collectCodeReviewFindings,
} from "./findings-funnel-ingest.ts";
import { CodeReviewResultEnvelopeRejection } from "./review-result-envelope.ts";

function envelopeWithEntryCount(entries: number) {
  return {
    verified: [{ reviewer: "auditor", verifier_verdict: "CONFIRMED" }],
    rejected: [{ reviewer: "auditor", verifier_verdict: "REJECTED" }],
    pending_verification: Array.from(
      { length: Math.max(0, entries - 2) },
      () => 0
    ),
  };
}

describe("collectCodeReviewFindings", () => {
  it("writes no count at all for a session with no review run", () => {
    expect(collectCodeReviewFindings([])).toEqual({
      runs: [],
      unreadableRuns: [],
      countCappedRuns: [],
      budgetSpend: [],
      unmatchedReviewerCount: 0,
      unattributedFindingCount: 0,
      fullyAdjudicated: true,
    });
  });

  it("counts a run it could not read instead of treating it as empty", () => {
    const ingest = collectCodeReviewFindings([
      { runId: "cr-1", envelope: null },
      { runId: "cr-2", envelope: { verified: 7 } },
    ]);
    expect(ingest.runs).toEqual([]);
    expect(ingest.unreadableRuns).toEqual([
      { runId: "cr-1", rejection: null },
      {
        runId: "cr-2",
        rejection: CodeReviewResultEnvelopeRejection.BucketNotAnArray,
      },
    ]);
    expect(ingest.fullyAdjudicated).toBe(false);
  });

  it("is idempotent across a reparse that lists a run twice", () => {
    const sources = [
      {
        runId: "cr-2",
        envelope: {
          verified: [{ reviewer: "bhb", verifier_verdict: "CONFIRMED" }],
        },
      },
      {
        runId: "cr-1",
        envelope: {
          rejected: [{ reviewer: "auditor", verifier_verdict: "REJECTED" }],
        },
      },
      {
        runId: "cr-2",
        envelope: {
          verified: [
            { reviewer: "bhb", verifier_verdict: "CONFIRMED" },
            { reviewer: "bhb", verifier_verdict: "CONFIRMED" },
            { reviewer: "bhb", verifier_verdict: "CONFIRMED" },
          ],
        },
      },
    ];
    const first = collectCodeReviewFindings(sources);
    expect(first.runs.map((run) => run.runId)).toEqual(["cr-1", "cr-2"]);
    expect(
      first.runs.flatMap((run) =>
        run.matched.map((entry) => [
          run.runId,
          entry.reviewerId,
          entry.funnel?.findingsEmitted ?? null,
          entry.funnel?.findingsInvalidated ?? null,
        ])
      )
    ).toEqual([
      ["cr-1", "auditor", 1, 1],
      ["cr-2", "bhb", 1, 0],
    ]);
    expect(collectCodeReviewFindings(sources)).toEqual(first);
  });

  it("carries the join failures and the pending caveat up to the pass", () => {
    const ingest = collectCodeReviewFindings([
      {
        runId: "cr-1",
        envelope: {
          verified: [
            { reviewer: "who-is-this", verifier_verdict: "CONFIRMED" },
          ],
          pending_verification: [{ reviewer: "bhb" }],
        },
      },
      { runId: "cr-2", envelope: { rejected: [{}] } },
    ]);
    expect(ingest.unmatchedReviewerCount).toBe(1);
    expect(ingest.unattributedFindingCount).toBe(1);
    expect(ingest.fullyAdjudicated).toBe(false);
  });
});

describe("collectCodeReviewFindings findings-count bound (ISS-11310)", () => {
  it("folds a run that sits inside the budget, funnel and all", () => {
    const ingest = collectCodeReviewFindings([
      {
        runId: "cr-under",
        envelope: envelopeWithEntryCount(CODE_REVIEW_FINDINGS_FOLD_BUDGET),
      },
    ]);
    expect(ingest.countCappedRuns).toEqual([]);
    expect(
      ingest.runs.flatMap((run) =>
        run.matched.map((entry) => [
          entry.reviewerId,
          entry.funnel?.findingsEmitted ?? null,
          entry.funnel?.findingsInvalidated ?? null,
        ])
      )
    ).toEqual([["auditor", 2, 1]]);
  });

  it("withholds the funnel of a run past the budget and reports its exact size", () => {
    const entries = CODE_REVIEW_FINDINGS_FOLD_BUDGET + 1;
    const ingest = collectCodeReviewFindings([
      { runId: "cr-over", envelope: envelopeWithEntryCount(entries) },
    ]);
    expect(ingest.countCappedRuns).toEqual([
      { runId: "cr-over", findingsPresent: entries, exceedsWholeBudget: true },
    ]);
    expect(ingest.runs).toEqual([]);
    expect(ingest.unreadableRuns).toEqual([]);
    expect(ingest.fullyAdjudicated).toBe(false);
  });

  it("keeps a capped run distinguishable from an unreadable one in one pass", () => {
    const ingest = collectCodeReviewFindings([
      { runId: "cr-gone", envelope: null },
      {
        runId: "cr-huge",
        envelope: envelopeWithEntryCount(CODE_REVIEW_FINDINGS_FOLD_BUDGET + 5),
      },
    ]);
    expect(ingest.unreadableRuns).toEqual([
      { runId: "cr-gone", rejection: null },
    ]);
    expect(ingest.countCappedRuns.map((run) => run.runId)).toEqual(["cr-huge"]);
  });

  it("spends one budget across the pass rather than one per run", () => {
    const half = Math.floor(CODE_REVIEW_FINDINGS_FOLD_BUDGET / 2) + 2;
    const sources = [
      { runId: "cr-1", envelope: envelopeWithEntryCount(half) },
      { runId: "cr-2", envelope: envelopeWithEntryCount(half) },
    ];
    const ingest = collectCodeReviewFindings(sources);
    expect(ingest.runs.map((run) => run.runId)).toEqual(["cr-1"]);
    expect(ingest.countCappedRuns).toEqual([
      { runId: "cr-2", findingsPresent: half, exceedsWholeBudget: false },
    ]);
    expect(collectCodeReviewFindings([...sources].reverse())).toEqual(ingest);
  });

  it("names the runs that spent the budget a later run was starved by", () => {
    const spender = Math.floor(CODE_REVIEW_FINDINGS_FOLD_BUDGET * 0.9);
    const starved = CODE_REVIEW_FINDINGS_FOLD_BUDGET - spender + 1;
    const ingest = collectCodeReviewFindings([
      { runId: "cr-1", envelope: envelopeWithEntryCount(spender) },
      { runId: "cr-2", envelope: envelopeWithEntryCount(starved) },
    ]);
    expect(ingest.countCappedRuns).toEqual([
      { runId: "cr-2", findingsPresent: starved, exceedsWholeBudget: false },
    ]);
    expect(ingest.budgetSpend).toEqual([
      { runId: "cr-1", findingsCharged: spender },
    ]);
    expect(ingest.budgetSpend.map((run) => run.runId)).not.toContain("cr-2");
  });

  it("orders the spend largest first so the biggest spender reads first", () => {
    const small = 10;
    const large = CODE_REVIEW_FINDINGS_FOLD_BUDGET - 2 * small;
    const ingest = collectCodeReviewFindings([
      { runId: "cr-1", envelope: envelopeWithEntryCount(small) },
      { runId: "cr-2", envelope: envelopeWithEntryCount(large) },
      { runId: "cr-3", envelope: envelopeWithEntryCount(small) },
    ]);
    expect(ingest.budgetSpend).toEqual([
      { runId: "cr-2", findingsCharged: large },
      { runId: "cr-1", findingsCharged: small },
      { runId: "cr-3", findingsCharged: small },
    ]);
    expect(ingest.countCappedRuns).toEqual([]);
  });

  it("refuses a corrupt bucket by shape rather than sizing it as a capped run", () => {
    const entries = CODE_REVIEW_FINDINGS_FOLD_BUDGET + 1;
    const ingest = collectCodeReviewFindings([
      {
        runId: "cr-corrupt-huge",
        envelope: {
          verified: Array.from({ length: entries }, () => 0),
          rejected: 7,
        },
      },
    ]);
    expect(ingest.unreadableRuns).toEqual([
      {
        runId: "cr-corrupt-huge",
        rejection: CodeReviewResultEnvelopeRejection.BucketNotAnArray,
      },
    ]);
    expect(ingest.countCappedRuns).toEqual([]);
    expect(ingest.runs).toEqual([]);
    expect(ingest.budgetSpend).toEqual([]);
  });
});

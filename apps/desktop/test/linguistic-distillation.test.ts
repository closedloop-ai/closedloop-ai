import assert from "node:assert/strict";
import { ACTIVITY_PHASE } from "@repo/api/src/types/activity-phase";
import { AutonomyBand } from "@repo/api/src/types/session-activity-metrics";
import { test } from "vitest";
import {
  buildDistillationReport,
  type DistillSessionInput,
} from "../src/main/collectors/parsing/linguistic/distill-report.js";
import {
  detectLinguisticSignal,
  LINGUISTIC_RULES,
} from "../src/main/collectors/parsing/linguistic/linguistic-features.js";
import {
  isResidualSegment,
  selectResidualSegments,
} from "../src/main/collectors/parsing/linguistic/residual-selector.js";
import {
  createNormalizedSession,
  Harness,
  type NormalizedSession,
  type NormalizedToolUse,
} from "../src/main/collectors/types.js";
import {
  LengthBand,
  type SessionCohort,
} from "../src/main/telemetry/attribution-metrics.js";
import { hasClosedloopSignal } from "./golden/derive-linguistic-distillation.js";

const APPROX = 1e-9;
function approx(actual: number, expected: number): boolean {
  return Math.abs(actual - expected) < APPROX;
}

function cohort(): SessionCohort {
  return {
    harness: Harness.Claude,
    autonomyBand: AutonomyBand.Mixed,
    closedloopUser: false,
    lengthBand: LengthBand.Medium,
  };
}

function sessionWithTools(tools: NormalizedToolUse[]): NormalizedSession {
  return createNormalizedSession({ sessionId: "cohort-test", toolUses: tools });
}

test("hasClosedloopSignal detects both the mcp__ prefix and Codex's mcpServer field", () => {
  assert.equal(
    hasClosedloopSignal(
      sessionWithTools([
        { name: "mcp__closedloop__create-loop", timestamp: null },
      ])
    ),
    true
  );
  assert.equal(
    hasClosedloopSignal(
      sessionWithTools([
        { name: "create-loop", timestamp: null, mcpServer: "closedloop" },
      ])
    ),
    true
  );
  assert.equal(
    hasClosedloopSignal(
      sessionWithTools([{ name: "team_closedloop_sync", timestamp: null }])
    ),
    false
  );
});

test("isResidualSegment: `other` is always residual, `idle` never is", () => {
  assert.equal(
    isResidualSegment({ phase: ACTIVITY_PHASE.Other, confidence: 0.99 }),
    true
  );
  assert.equal(
    isResidualSegment({ phase: ACTIVITY_PHASE.Idle, confidence: 0 }),
    false
  );
});

test("isResidualSegment: an active phase is residual only below the confident floor", () => {
  assert.equal(
    isResidualSegment({ phase: ACTIVITY_PHASE.Implement, confidence: 0.9 }),
    false
  );
  assert.equal(
    isResidualSegment({ phase: ACTIVITY_PHASE.Implement, confidence: 0.5 }),
    false
  );
  assert.equal(
    isResidualSegment({ phase: ACTIVITY_PHASE.Implement, confidence: 0.49 }),
    true
  );
});

test("selectResidualSegments preserves order and keeps caller fields", () => {
  const segs = [
    { phase: ACTIVITY_PHASE.Implement, confidence: 0.9, tag: "a" },
    { phase: ACTIVITY_PHASE.Other, confidence: 0.9, tag: "b" },
    { phase: ACTIVITY_PHASE.Plan, confidence: 0.2, tag: "c" },
  ];
  const residual = selectResidualSegments(segs);
  assert.deepEqual(
    residual.map((s) => s.tag),
    ["b", "c"]
  );
});

test("detectLinguisticSignal maps representative prose to the expected phase", () => {
  const cases: [string, string][] = [
    ["Let's plan the approach before we touch code", ACTIVITY_PHASE.Plan],
    [
      "First I want to understand how the importer works",
      ACTIVITY_PHASE.Explore,
    ],
    [
      "Now implement the new endpoint and wire up the route",
      ACTIVITY_PHASE.Implement,
    ],
    ["lgtm, just a nitpick on naming", ACTIVITY_PHASE.Review],
    ["run the tests and make sure everything passes", ACTIVITY_PHASE.Validate],
    ["fix the failing test, it's still broken", ACTIVITY_PHASE.Rework],
  ];
  for (const [text, phase] of cases) {
    assert.equal(detectLinguisticSignal(text)?.phase, phase, text);
  }
});

test("detectLinguisticSignal returns null for prose with no activity cue", () => {
  assert.equal(detectLinguisticSignal("the weather is nice today"), null);
  assert.equal(detectLinguisticSignal(""), null);
  assert.equal(detectLinguisticSignal(null), null);
});

test("detectLinguisticSignal is order-deterministic (first rule wins)", () => {
  assert.equal(
    detectLinguisticSignal("run the tests, then fix the bug")?.phase,
    ACTIVITY_PHASE.Validate
  );
  const ids = LINGUISTIC_RULES.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
});

function corpus(): DistillSessionInput[] {
  return [
    {
      sessionId: "s1",
      cohort: cohort(),
      gapSpendUsd: 0,
      segments: [
        {
          state: ACTIVITY_PHASE.Implement,
          confidence: 0.9,
          spendUsd: 10,
          prose: "",
        },
        {
          state: ACTIVITY_PHASE.Other,
          confidence: 0,
          spendUsd: 10,
          prose: "let's plan the approach here",
        },
      ],
    },
    {
      sessionId: "s2",
      cohort: cohort(),
      gapSpendUsd: 0,
      segments: [
        {
          state: ACTIVITY_PHASE.Review,
          confidence: 0.3,
          spendUsd: 5,
          prose: "the weather is nice today",
        },
        {
          state: ACTIVITY_PHASE.Implement,
          confidence: 0.9,
          spendUsd: 5,
          prose: "let's plan the approach here",
        },
      ],
    },
  ];
}

test("buildDistillationReport: matched residual prose raises coverage (upper bound)", () => {
  const report = buildDistillationReport(corpus());

  assert.ok(approx(report.before.overall.coverage, 15 / 30), "before coverage");
  assert.ok(approx(report.after.overall.coverage, 25 / 30), "after coverage");
  assert.ok(approx(report.overallCoverageUplift, 10 / 30), "uplift");

  assert.equal(report.totalSpendUsd, 30);
  assert.equal(report.residualSpendUsd, 15);
  assert.equal(report.residualSegmentCount, 2);
});

test("buildDistillationReport: the non-residual matching segment is not relabeled", () => {
  const report = buildDistillationReport(corpus());
  assert.equal(report.proposedRules.length, 1);
  const rule = report.proposedRules[0];
  assert.equal(rule.ruleId, "plan.cue");
  assert.equal(rule.phase, ACTIVITY_PHASE.Plan);
  assert.equal(rule.sessions, 1);
  assert.equal(rule.segments, 1);
  assert.equal(rule.residualSpendUsd, 10);
  assert.equal(report.matchedResidualSpendUsd, 10);
});

test("buildDistillationReport is deterministic (deep-equal across runs)", () => {
  assert.deepStrictEqual(
    buildDistillationReport(corpus()),
    buildDistillationReport(corpus())
  );
});

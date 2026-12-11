import assert from "node:assert/strict";
import { ACTIVITY_PHASE } from "@repo/api/src/types/activity-phase";
import { test } from "vitest";
import {
  EvidenceLayer,
  emptyCategoryMix,
  ToolCategory,
} from "../src/main/collectors/evidence/evidence-model.js";
import {
  ACTIVITY_CONFIDENCE_FLOOR,
  scoreWindow,
} from "../src/main/collectors/parsing/activity-scoring.js";

function counts(
  mix: Partial<Record<ToolCategory, number>>
): Record<ToolCategory, number> {
  const record = emptyCategoryMix();
  for (const category of Object.values(ToolCategory)) {
    const value = mix[category];
    if (value !== undefined) {
      record[category] = value;
    }
  }
  return record;
}

test("mutate-dominant window → implement, high confidence, structural layer", () => {
  const score = scoreWindow(counts({ [ToolCategory.MutateCode]: 4 }));
  assert.equal(score.phase, ACTIVITY_PHASE.Implement);
  assert.ok(score.confidence >= ACTIVITY_CONFIDENCE_FLOOR);
  assert.deepEqual(score.layers, [EvidenceLayer.Structural]);
});

test("read-dominant window → explore", () => {
  assert.equal(
    scoreWindow(counts({ [ToolCategory.ReadSearch]: 3 })).phase,
    ACTIVITY_PHASE.Explore
  );
});

test("test-run window → validate", () => {
  assert.equal(
    scoreWindow(counts({ [ToolCategory.TestRun]: 2 })).phase,
    ACTIVITY_PHASE.Validate
  );
});

test("git-lifecycle window → other (git is ambient under the state-aware model)", () => {
  const score = scoreWindow(counts({ [ToolCategory.GitLifecycle]: 2 }));
  assert.equal(score.phase, ACTIVITY_PHASE.Other);
  assert.deepEqual(score.layers, [EvidenceLayer.Structural]);
});

test("human steering + declared PLAN with no mutation → plan", () => {
  const score = scoreWindow(
    counts({ [ToolCategory.HumanTurn]: 2, [ToolCategory.DeclaredPlan]: 1 })
  );
  assert.equal(score.phase, ACTIVITY_PHASE.Plan);
  assert.ok(score.layers.includes(EvidenceLayer.Declared));
});

test("FEA-4184: a GENERIC declared signal (not plan-specific) never scores plan", () => {
  const genericOnly = scoreWindow(
    counts({ [ToolCategory.HumanTurn]: 2, [ToolCategory.DeclaredIntent]: 1 })
  );
  assert.notEqual(genericOnly.phase, ACTIVITY_PHASE.Plan);
  assert.equal(genericOnly.phase, ACTIVITY_PHASE.Other);
  assert.ok(genericOnly.layers.includes(EvidenceLayer.Declared));
});

test("FEA-4184: a bare human turn (a plain prompt, no declared intent) never scores plan", () => {
  const bareTurn = scoreWindow(counts({ [ToolCategory.HumanTurn]: 1 }));
  assert.notEqual(bareTurn.phase, ACTIVITY_PHASE.Plan);
  assert.equal(bareTurn.phase, ACTIVITY_PHASE.Other);

  const manyTurns = scoreWindow(counts({ [ToolCategory.HumanTurn]: 5 }));
  assert.notEqual(manyTurns.phase, ACTIVITY_PHASE.Plan);

  const turnPlusRead = scoreWindow(
    counts({ [ToolCategory.HumanTurn]: 1, [ToolCategory.ReadSearch]: 3 })
  );
  assert.equal(turnPlusRead.phase, ACTIVITY_PHASE.Explore);
});

test("FEA-4184: a declared PLAN signal (even alone) still scores plan", () => {
  const declaredOnly = scoreWindow(counts({ [ToolCategory.DeclaredPlan]: 1 }));
  assert.equal(declaredOnly.phase, ACTIVITY_PHASE.Plan);
  assert.ok(declaredOnly.layers.includes(EvidenceLayer.Declared));
});

test("plan forbids mutation: human turns alongside a mutation never score plan", () => {
  const score = scoreWindow(
    counts({ [ToolCategory.HumanTurn]: 5, [ToolCategory.MutateCode]: 1 })
  );
  assert.notEqual(score.phase, ACTIVITY_PHASE.Plan);
});

test("run-command alone does not fabricate an implement label", () => {
  const score = scoreWindow(counts({ [ToolCategory.RunCommand]: 3 }));
  assert.equal(score.phase, ACTIVITY_PHASE.Other);
});

test("empty window → other with zero confidence and no layers", () => {
  const score = scoreWindow(emptyCategoryMix());
  assert.equal(score.phase, ACTIVITY_PHASE.Other);
  assert.equal(score.confidence, 0);
  assert.deepEqual(score.layers, []);
});

test("near-tie below the floor → explicit other (AC-005)", () => {
  const score = scoreWindow(
    counts({ [ToolCategory.ReadSearch]: 1, [ToolCategory.MutateCode]: 1 })
  );
  assert.equal(score.phase, ACTIVITY_PHASE.Other);
  assert.ok(score.confidence < ACTIVITY_CONFIDENCE_FLOOR);
});

test("declared-intent boost lifts a borderline window over the floor", () => {
  const borderline = {
    [ToolCategory.ReadSearch]: 5,
    [ToolCategory.TestRun]: 2,
  };
  const withoutDeclared = scoreWindow(counts(borderline));
  assert.equal(
    withoutDeclared.phase,
    ACTIVITY_PHASE.Other,
    "explore beats validate but not by enough to clear the floor unaided"
  );
  const withDeclared = scoreWindow(
    counts({ ...borderline, [ToolCategory.DeclaredIntent]: 1 })
  );
  assert.equal(withDeclared.phase, ACTIVITY_PHASE.Explore);
  assert.ok(withDeclared.layers.includes(EvidenceLayer.Declared));
});

test("scoreWindow is pure: identical counts → identical result", () => {
  const input = counts({
    [ToolCategory.MutateCode]: 2,
    [ToolCategory.ReadSearch]: 1,
  });
  assert.deepEqual(scoreWindow(input), scoreWindow(input));
});

test("AA-11: a single-LAYER window can never report maximal confidence", () => {
  const thin = scoreWindow(counts({ [ToolCategory.ReadSearch]: 10 }));
  assert.equal(thin.phase, ACTIVITY_PHASE.Explore, "label unchanged by AA-11");
  assert.ok(
    thin.confidence < 0.8,
    `single-layer window capped well below 1.0, got ${thin.confidence}`
  );
  const onePlan = scoreWindow(counts({ [ToolCategory.DeclaredPlan]: 1 }));
  assert.equal(onePlan.phase, ACTIVITY_PHASE.Plan);
  assert.ok(onePlan.confidence < 0.8);
});

test("AA-11: ~1.0 is reserved for multi-LAYER (declared+structural) corroboration", () => {
  const corroborated = scoreWindow(
    counts({ [ToolCategory.MutateCode]: 5, [ToolCategory.DeclaredIntent]: 2 })
  );
  assert.equal(corroborated.phase, ACTIVITY_PHASE.Implement);
  assert.deepEqual(corroborated.layers, [
    EvidenceLayer.Declared,
    EvidenceLayer.Structural,
  ]);
  assert.ok(
    corroborated.confidence >= 0.9,
    `multi-layer corroboration approaches 1.0, got ${corroborated.confidence}`
  );
});

test("AA-11: confidence scales with evidence mass (more corroborating units → higher)", () => {
  const lighter = scoreWindow(
    counts({ [ToolCategory.MutateCode]: 1, [ToolCategory.DeclaredIntent]: 1 })
  );
  const heavier = scoreWindow(
    counts({ [ToolCategory.MutateCode]: 3, [ToolCategory.DeclaredIntent]: 1 })
  );
  assert.equal(lighter.phase, ACTIVITY_PHASE.Implement);
  assert.equal(heavier.phase, ACTIVITY_PHASE.Implement);
  assert.ok(
    heavier.confidence > lighter.confidence,
    `more mass → more confidence: ${heavier.confidence} !> ${lighter.confidence}`
  );
});

test("AA-11: the LABEL gate is unchanged — a below-floor margin still falls to other", () => {
  const nearTie = scoreWindow(
    counts({ [ToolCategory.ReadSearch]: 1, [ToolCategory.MutateCode]: 1 })
  );
  assert.equal(nearTie.phase, ACTIVITY_PHASE.Other);
});

test("AA-03: a utility-only window claims NO declared provenance", () => {
  const utilityOnly = scoreWindow(
    counts({ [ToolCategory.DeclaredUtility]: 2, [ToolCategory.HumanTurn]: 2 })
  );
  assert.ok(
    !utilityOnly.layers.includes(EvidenceLayer.Declared),
    `an inert declaration must not claim declared provenance, got ${JSON.stringify(utilityOnly.layers)}`
  );
  assert.deepEqual(utilityOnly.layers, [EvidenceLayer.Structural]);
  assert.equal(
    utilityOnly.phase,
    ACTIVITY_PHASE.Other,
    "no phase is reachable from utility declarations plus bare human turns"
  );
});

test("AA-03: an inert declaration grants NO confidence boost and adds no evidence mass", () => {
  const bare = scoreWindow(counts({ [ToolCategory.MutateCode]: 3 }));
  const withUtility = scoreWindow(
    counts({ [ToolCategory.MutateCode]: 3, [ToolCategory.DeclaredUtility]: 4 })
  );
  assert.equal(withUtility.phase, ACTIVITY_PHASE.Implement);
  assert.equal(
    withUtility.confidence,
    bare.confidence,
    "a utility declaration changes neither the boost nor the evidence mass"
  );
});

test("AA-03: a GENUINE declaration still earns provenance + boost (no over-correction)", () => {
  const declared = scoreWindow(
    counts({ [ToolCategory.MutateCode]: 3, [ToolCategory.DeclaredIntent]: 2 })
  );
  const bare = scoreWindow(counts({ [ToolCategory.MutateCode]: 3 }));
  assert.ok(declared.layers.includes(EvidenceLayer.Declared));
  assert.ok(
    declared.confidence > bare.confidence,
    "a real declaration still boosts confidence"
  );
});

test("AA-03: `plan` stays unreachable from utility declarations", () => {
  const utilitySteering = scoreWindow(
    counts({ [ToolCategory.DeclaredUtility]: 6, [ToolCategory.HumanTurn]: 4 })
  );
  assert.notEqual(utilitySteering.phase, ACTIVITY_PHASE.Plan);
  assert.equal(utilitySteering.phase, ACTIVITY_PHASE.Other);
});

test("AA-09 (C2): unclassifiable commands can never reach a phase on their own", () => {
  for (const n of [1, 5, 50]) {
    const commandsOnly = scoreWindow(counts({ [ToolCategory.RunCommand]: n }));
    assert.equal(
      commandsOnly.phase,
      ACTIVITY_PHASE.Other,
      `${n} unreadable commands must stay honest \`other\``
    );
    assert.equal(commandsOnly.confidence, 0);
  }
});

test("AA-09 (C2): command support is bounded by the mutation it corroborates", () => {
  const scoreWith = (runCommand: number) =>
    scoreWindow(
      counts({
        [ToolCategory.MutateCode]: 2,
        [ToolCategory.RunCommand]: runCommand,
        [ToolCategory.ReadSearch]: 1,
      })
    );
  assert.equal(
    scoreWith(20).confidence,
    scoreWith(2).confidence,
    "beyond the cap, extra unreadable commands must not raise the implement claim"
  );
  assert.ok(
    scoreWith(20).confidence > 0,
    "sanity: the capped window still scores implement"
  );
  const analysisShape = scoreWindow(
    counts({
      [ToolCategory.ReadSearch]: 20,
      [ToolCategory.MutateCode]: 3,
      [ToolCategory.RunCommand]: 30,
    })
  );
  assert.equal(
    analysisShape.phase,
    ACTIVITY_PHASE.Explore,
    "read-dominant investigation with incidental writes is exploration, not implementation"
  );
});

test("AA-09 (C2): genuine implementation is NOT downgraded (over-correction guard)", () => {
  for (const mix of [
    {
      [ToolCategory.MutateCode]: 15,
      [ToolCategory.RunCommand]: 10,
      [ToolCategory.ReadSearch]: 2,
    },
    { [ToolCategory.MutateCode]: 8, [ToolCategory.RunCommand]: 8 },
    { [ToolCategory.MutateCode]: 5 },
  ]) {
    assert.equal(
      scoreWindow(counts(mix)).phase,
      ACTIVITY_PHASE.Implement,
      `genuine implementation must survive: ${JSON.stringify(mix)}`
    );
  }
});

test("AA-09 (C2): an unreadable command cannot corroborate a declared window", () => {
  const declaredOnly = scoreWindow(counts({ [ToolCategory.DeclaredPlan]: 1 }));
  const declaredPlusResidue = scoreWindow(
    counts({ [ToolCategory.DeclaredPlan]: 1, [ToolCategory.RunCommand]: 1 })
  );
  assert.equal(
    declaredPlusResidue.confidence,
    declaredOnly.confidence,
    "an unreadable command must not raise confidence"
  );
  assert.deepEqual(
    declaredPlusResidue.layers,
    declaredOnly.layers,
    "an unreadable command must not add an evidence layer"
  );
  assert.ok(
    !declaredPlusResidue.layers.includes(EvidenceLayer.Structural),
    "unreadable residue is not a structural layer"
  );
  const declaredPlusRead = scoreWindow(
    counts({ [ToolCategory.DeclaredPlan]: 1, [ToolCategory.ReadSearch]: 1 })
  );
  assert.ok(
    declaredPlusRead.layers.includes(EvidenceLayer.Structural),
    "readable structural evidence must still register its layer"
  );
});

test("AA-04: explore is reachable from shell-derived reads alone", () => {
  const shellReads = scoreWindow(counts({ [ToolCategory.ReadSearch]: 5 }));
  assert.equal(shellReads.phase, ACTIVITY_PHASE.Explore);
  assert.ok(shellReads.confidence > 0);
});

test("AA-09 C1: a scratch write scores no phase, no layer, and no confidence", () => {
  const scratchOnly = scoreWindow(counts({ [ToolCategory.MutateScratch]: 3 }));
  assert.equal(scratchOnly.phase, ACTIVITY_PHASE.Other);
  assert.equal(scratchOnly.confidence, 0);
  assert.deepEqual(
    scratchOnly.layers,
    [],
    "bookkeeping is observed activity but corroborates nothing"
  );
  const withReads = scoreWindow(
    counts({ [ToolCategory.MutateScratch]: 3, [ToolCategory.ReadSearch]: 2 })
  );
  assert.equal(withReads.phase, ACTIVITY_PHASE.Explore);
});

test("AA-09 C1: scratch adds no evidence mass, so it cannot inflate confidence", () => {
  const bare = scoreWindow(counts({ [ToolCategory.ReadSearch]: 2 }));
  const padded = scoreWindow(
    counts({ [ToolCategory.ReadSearch]: 2, [ToolCategory.MutateScratch]: 8 })
  );
  assert.equal(padded.phase, bare.phase);
  assert.equal(
    padded.confidence,
    bare.confidence,
    "eight bookkeeping writes must not make the same explore claim more certain"
  );
});

test("AA-09 C1: a documentation edit scores implement, but never outvotes real code", () => {
  const docsOnly = scoreWindow(counts({ [ToolCategory.MutateDocument]: 3 }));
  assert.equal(
    docsOnly.phase,
    ACTIVITY_PHASE.Implement,
    "writing documentation is producing a deliverable, not a blank"
  );
  assert.ok(docsOnly.confidence > 0);
  const mixed = scoreWindow(
    counts({ [ToolCategory.MutateCode]: 1, [ToolCategory.MutateDocument]: 3 })
  );
  assert.equal(mixed.phase, ACTIVITY_PHASE.Implement);
  const codeOnly = scoreWindow(counts({ [ToolCategory.MutateCode]: 1 }));
  assert.ok(
    mixed.confidence >= codeOnly.confidence,
    "documentation beside code corroborates rather than dilutes"
  );
});

test("AA-09 C1: only a SOURCE mutation vetoes plan", () => {
  const declaredPlanWithDocs = scoreWindow(
    counts({
      [ToolCategory.DeclaredPlan]: 2,
      [ToolCategory.MutateDocument]: 1,
      [ToolCategory.HumanTurn]: 2,
    })
  );
  assert.equal(declaredPlanWithDocs.phase, ACTIVITY_PHASE.Plan);
  const declaredPlanWithScratch = scoreWindow(
    counts({
      [ToolCategory.DeclaredPlan]: 2,
      [ToolCategory.MutateScratch]: 1,
      [ToolCategory.HumanTurn]: 2,
    })
  );
  assert.equal(declaredPlanWithScratch.phase, ACTIVITY_PHASE.Plan);
  const declaredPlanWithCode = scoreWindow(
    counts({
      [ToolCategory.DeclaredPlan]: 2,
      [ToolCategory.MutateCode]: 1,
      [ToolCategory.HumanTurn]: 2,
    })
  );
  assert.notEqual(declaredPlanWithCode.phase, ACTIVITY_PHASE.Plan);
});

test("AA-09 C1: an unreadable command is not corroborated into implement by prose", () => {
  const docsPlusResidue = scoreWindow(
    counts({ [ToolCategory.MutateDocument]: 1, [ToolCategory.RunCommand]: 20 })
  );
  const docsAlone = scoreWindow(counts({ [ToolCategory.MutateDocument]: 1 }));
  assert.equal(docsPlusResidue.confidence, docsAlone.confidence);
});

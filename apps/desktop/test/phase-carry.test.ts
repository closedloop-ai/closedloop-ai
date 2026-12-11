import assert from "node:assert/strict";
import { ACTIVITY_PHASE } from "@repo/api/src/types/activity-phase";
import { test } from "vitest";
import { EvidenceLayer } from "../src/main/collectors/evidence/evidence-model.js";
import type { RelabelableSegment } from "../src/main/collectors/parsing/activity-segment-relabel.js";
import {
  applyStatefulPhaseCarry,
  CARRIED_CONFIDENCE,
  REVIEW_REQUEST_CONFIDENCE,
} from "../src/main/collectors/parsing/phase-carry.js";

type Seg = RelabelableSegment;
function seg(
  phase: string,
  startMs: number,
  endMs: number,
  confidence = 0.8,
  evidenceLayers: string[] = [EvidenceLayer.Structural]
): Seg {
  return { phase, startMs, endMs, confidence, evidenceLayers } as Seg;
}
const shape = (s: Seg): [string, number, number] => [
  s.phase,
  s.startMs,
  s.endMs,
];

test("a read window AFTER a strong phase inherits it as a CARRIED window (AA-05)", () => {
  const out = applyStatefulPhaseCarry(
    [
      seg(ACTIVITY_PHASE.Explore, 0, 10),
      seg(ACTIVITY_PHASE.Implement, 10, 20),
      seg(ACTIVITY_PHASE.Explore, 20, 30),
    ],
    []
  );
  assert.deepEqual(out.map(shape), [
    [ACTIVITY_PHASE.Explore, 0, 10],
    [ACTIVITY_PHASE.Implement, 10, 20],
    [ACTIVITY_PHASE.Implement, 20, 30],
  ]);
  const carried = out[2];
  assert.equal(carried.confidence, CARRIED_CONFIDENCE);
  assert.deepEqual(carried.evidenceLayers, []);
  assert.deepEqual(out[1].evidenceLayers, [EvidenceLayer.Structural]);
});

test("a pure-read session with no strong phase stays leading explore", () => {
  const out = applyStatefulPhaseCarry(
    [seg(ACTIVITY_PHASE.Explore, 0, 10), seg(ACTIVITY_PHASE.Other, 10, 20)],
    []
  );
  assert.deepEqual(out.map(shape), [
    [ACTIVITY_PHASE.Explore, 0, 10],
    [ACTIVITY_PHASE.Other, 10, 20],
  ]);
});

test("a review request at session start establishes review; later reads carry it (AA-05)", () => {
  const out = applyStatefulPhaseCarry(
    [seg(ACTIVITY_PHASE.Explore, 0, 20), seg(ACTIVITY_PHASE.Explore, 20, 40)],
    [0]
  );
  assert.deepEqual(out.map(shape), [
    [ACTIVITY_PHASE.Review, 0, 20],
    [ACTIVITY_PHASE.Review, 20, 40],
  ]);
  assert.equal(out[0].confidence, REVIEW_REQUEST_CONFIDENCE);
  assert.deepEqual(out[0].evidenceLayers, [
    EvidenceLayer.Declared,
    EvidenceLayer.Structural,
  ]);
  assert.equal(out[1].confidence, CARRIED_CONFIDENCE);
  assert.deepEqual(out[1].evidenceLayers, []);
});

test("a review request mid-segment splits it: pre stays leading, post becomes review", () => {
  const out = applyStatefulPhaseCarry(
    [seg(ACTIVITY_PHASE.Explore, 0, 30)],
    [10]
  );
  assert.deepEqual(out.map(shape), [
    [ACTIVITY_PHASE.Explore, 0, 10],
    [ACTIVITY_PHASE.Review, 10, 30],
  ]);
});

test("an idle gap RESETS the carried phase — resumed work re-establishes from its own evidence (AA-05)", () => {
  const out = applyStatefulPhaseCarry(
    [
      seg(ACTIVITY_PHASE.Implement, 0, 10),
      seg(ACTIVITY_PHASE.Idle, 10, 20, 1, []),
      seg(ACTIVITY_PHASE.Explore, 20, 30),
    ],
    []
  );
  assert.deepEqual(out.map(shape), [
    [ACTIVITY_PHASE.Implement, 0, 10],
    [ACTIVITY_PHASE.Idle, 10, 20],
    [ACTIVITY_PHASE.Explore, 20, 30],
  ]);
  assert.deepEqual(out[2].evidenceLayers, [EvidenceLayer.Structural]);
});

test("a review request inside an idle gap snaps forward to the post-break active segment", () => {
  const out = applyStatefulPhaseCarry(
    [
      seg(ACTIVITY_PHASE.Implement, 0, 10),
      seg(ACTIVITY_PHASE.Idle, 10, 20, 1, []),
      seg(ACTIVITY_PHASE.Explore, 20, 30),
    ],
    [15]
  );
  assert.deepEqual(out.map(shape), [
    [ACTIVITY_PHASE.Implement, 0, 10],
    [ACTIVITY_PHASE.Idle, 10, 20],
    [ACTIVITY_PHASE.Review, 20, 30],
  ]);
  assert.equal(
    out.find((s) => s.phase === ACTIVITY_PHASE.Review)?.confidence,
    REVIEW_REQUEST_CONFIDENCE
  );
});

test("a prior rework relabel is a strong phase that carries forward (AA-05: as a carried window)", () => {
  const out = applyStatefulPhaseCarry(
    [
      seg(ACTIVITY_PHASE.Rework, 0, 10, 0.9, [
        EvidenceLayer.Declared,
        EvidenceLayer.Structural,
      ]),
      seg(ACTIVITY_PHASE.Explore, 10, 20),
    ],
    []
  );
  assert.deepEqual(out.map(shape), [
    [ACTIVITY_PHASE.Rework, 0, 10],
    [ACTIVITY_PHASE.Rework, 10, 20],
  ]);
  assert.equal(out[0].confidence, 0.9);
  assert.equal(out[1].confidence, CARRIED_CONFIDENCE);
  assert.deepEqual(out[1].evidenceLayers, []);
});

test("AA-05: a carried window is never MORE confident than the window that set the phase", () => {
  const out = applyStatefulPhaseCarry(
    [
      seg(ACTIVITY_PHASE.Implement, 0, 10, 0.3, [EvidenceLayer.Structural]),
      seg(ACTIVITY_PHASE.Explore, 10, 20),
    ],
    []
  );
  assert.equal(out[1].phase, ACTIVITY_PHASE.Implement);
  assert.equal(out[1].confidence, 0.3);
  assert.deepEqual(out[1].evidenceLayers, []);
});

test("AA-05: after an idle reset a NEW strong phase re-establishes (not the pre-idle one)", () => {
  const out = applyStatefulPhaseCarry(
    [
      seg(ACTIVITY_PHASE.Implement, 0, 10),
      seg(ACTIVITY_PHASE.Idle, 10, 20, 1, []),
      seg(ACTIVITY_PHASE.Plan, 20, 30, 0.8, [EvidenceLayer.Declared]),
      seg(ACTIVITY_PHASE.Explore, 30, 40),
    ],
    []
  );
  assert.deepEqual(out.map(shape), [
    [ACTIVITY_PHASE.Implement, 0, 10],
    [ACTIVITY_PHASE.Idle, 10, 20],
    [ACTIVITY_PHASE.Plan, 20, 30],
    [ACTIVITY_PHASE.Plan, 30, 40],
  ]);
  assert.deepEqual(out[3].evidenceLayers, []);
});

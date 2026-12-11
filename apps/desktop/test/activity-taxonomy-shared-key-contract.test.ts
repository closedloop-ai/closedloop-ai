import assert from "node:assert/strict";
import { ACTIVITY_PHASE } from "@repo/api/src/types/activity-phase";
import { UNATTRIBUTED_KEY } from "@repo/lib/branches/activity-rollup";
import { describe, test } from "vitest";

describe("the desktop phase taxonomy is the read side's phase taxonomy", () => {
  test("never emits the read side's untiled residual as a classified phase", () => {
    assert.ok(
      !Object.values(ACTIVITY_PHASE).includes(
        UNATTRIBUTED_KEY as (typeof ACTIVITY_PHASE)[keyof typeof ACTIVITY_PHASE]
      ),
      `${UNATTRIBUTED_KEY} is the read side's residual for wall-time the classifier never tiled, so the classifier must never name a phase with it.`
    );
  });
});

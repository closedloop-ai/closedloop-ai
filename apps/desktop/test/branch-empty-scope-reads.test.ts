import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  readBranchCanonicalActivityRowsForScope,
  readBranchMetricEventEvidenceForScope,
} from "../src/main/branch/branch-empty-scope-reads.js";
import type { BranchCanonicalActivityReadRequest } from "../src/main/database/branch-activity-read.js";
import type { BranchMetricEventEvidenceRequest } from "../src/main/database/branch-metric-event-provenance.js";
import {
  BOUNDED_READ_OP_LIMIT,
  createDbHostOpLanes,
} from "../src/main/database/db-host/db-host-op-lanes.js";

const SATURATING_OP = "syncSource.aggregateUsage";
const PENDING = "pending" as const;

type SaturatedLane = {
  lanes: ReturnType<typeof createDbHostOpLanes>;
  release: () => Promise<void>;
};

async function saturateBoundedLane(): Promise<SaturatedLane> {
  const lanes = createDbHostOpLanes();
  let unpark = (): void => {};
  const parked = new Promise<void>((resolve) => {
    unpark = resolve;
  });
  const admitted: Promise<void>[] = [];
  const held: Promise<void>[] = [];
  for (let i = 0; i < BOUNDED_READ_OP_LIMIT; i++) {
    let markAdmitted = (): void => {};
    admitted.push(
      new Promise<void>((resolve) => {
        markAdmitted = resolve;
      })
    );
    held.push(
      lanes.runInvokeOp(SATURATING_OP, async () => {
        markAdmitted();
        await parked;
      })
    );
  }
  await Promise.all(admitted);
  return {
    lanes,
    release: async () => {
      unpark();
      await Promise.all(held);
    },
  };
}

function settledOrPending<T>(promise: Promise<T>): Promise<T | typeof PENDING> {
  return Promise.race([promise, Promise.resolve(PENDING)]);
}

describe("Branch empty-scope reads", () => {
  it("returns an empty activity read WITHOUT taking a permit on a saturated lane", async () => {
    const { lanes, release } = await saturateBoundedLane();
    const requests: BranchCanonicalActivityReadRequest[] = [];
    const source = {
      readBranchCanonicalActivityRows: (
        request: BranchCanonicalActivityReadRequest
      ) =>
        lanes.runInvokeOp("readBranchCanonicalActivityRows", () => {
          requests.push(request);
          return Promise.resolve([]);
        }),
    };

    const rows = await settledOrPending(
      readBranchCanonicalActivityRowsForScope(source, { branchKeys: [] })
    );

    assert.notEqual(
      rows,
      PENDING,
      "an empty cohort must not wait for a permit"
    );
    assert.deepEqual(rows, []);
    assert.deepEqual(requests, []);
    await release();
  });

  it("returns empty evidence WITHOUT taking a permit on a saturated lane", async () => {
    const { lanes, release } = await saturateBoundedLane();
    const requests: BranchMetricEventEvidenceRequest[] = [];
    const source = {
      readBranchMetricEventEvidence: (
        request: BranchMetricEventEvidenceRequest
      ) =>
        lanes.runInvokeOp("readBranchMetricEventEvidence", () => {
          requests.push(request);
          return Promise.resolve({
            activitySegments: [],
            outsideProvenance: [],
            inWindow: { sums: [], passthrough: [] },
          });
        }),
    };

    const read = await settledOrPending(
      readBranchMetricEventEvidenceForScope(source, {
        bounds: { endIso: "2026-01-01T00:00:00.000Z" },
        branchKeys: [],
      })
    );

    assert.notEqual(
      read,
      PENDING,
      "an empty cohort must not wait for a permit"
    );
    assert.deepEqual(read, {
      activitySegments: [],
      outsideProvenance: [],
      inWindow: { sums: [], passthrough: [] },
    });
    assert.deepEqual(requests, []);
    await release();
  });

  it("still admits a NON-empty cohort through the lane, so it waits when saturated", async () => {
    const { lanes, release } = await saturateBoundedLane();
    const requests: BranchCanonicalActivityReadRequest[] = [];
    const source = {
      readBranchCanonicalActivityRows: (
        request: BranchCanonicalActivityReadRequest
      ) =>
        lanes.runInvokeOp("readBranchCanonicalActivityRows", () => {
          requests.push(request);
          return Promise.resolve([]);
        }),
    };
    const branchKeys = [{ repoFullName: "acme/app", branchName: "main" }];

    const inFlight = readBranchCanonicalActivityRowsForScope(source, {
      branchKeys,
    });

    assert.equal(await settledOrPending(inFlight), PENDING);
    assert.deepEqual(requests, [], "it must not run before a permit frees up");
    await release();
    assert.deepEqual(await inFlight, []);
    assert.deepEqual(requests, [{ branchKeys }]);
  });

  it("treats an ABSENT branchKeys as the whole corpus, not as empty", async () => {
    const requests: BranchMetricEventEvidenceRequest[] = [];
    const source = {
      readBranchMetricEventEvidence: (
        request: BranchMetricEventEvidenceRequest
      ) => {
        requests.push(request);
        return Promise.resolve({
          activitySegments: [],
          outsideProvenance: [],
          inWindow: { sums: [], passthrough: [] },
        });
      },
    };
    const bounds = { endIso: "2026-01-01T00:00:00.000Z" };

    await readBranchMetricEventEvidenceForScope(source, { bounds });

    assert.deepEqual(requests, [{ bounds }]);
  });
});

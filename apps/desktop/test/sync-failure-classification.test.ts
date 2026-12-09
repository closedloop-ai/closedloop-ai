import assert from "node:assert/strict";
import { test } from "vitest";
import {
  SYNC_LANE_IDS,
  SyncLaneId,
} from "../src/shared/sync-burndown-contract.js";
import {
  appendixADefaultFor,
  appendixAStatuses,
  COMPONENT_INVENTORY_ROUTE_PROFILE,
  chargesItemBudget,
  classifySyncFailure,
  INVOCATION_PARTS_ROUTE_PROFILE,
  type RouteProfile,
  SESSION_METADATA_ROUTE_PROFILE,
  STATUS_DEVIATION_BUDGET,
  SYNC_ROUTE_PROFILES,
  SyncFailureClass,
} from "../src/shared/sync-failure-classification.js";
import { StandardClass } from "./helpers/sync-classification-standard.js";

const TICKET_SLUG = /^ISS-\d+$/;

const APPENDIX_A: readonly (readonly [number, SyncFailureClass])[] = [
  [400, SyncFailureClass.Item],
  [401, SyncFailureClass.Environmental],
  [403, SyncFailureClass.Environmental],
  [404, SyncFailureClass.Environmental],
  [408, SyncFailureClass.Environmental],
  [409, SyncFailureClass.Environmental],
  [410, SyncFailureClass.Environmental],
  [413, SyncFailureClass.Item],
  [422, SyncFailureClass.Item],
  [429, SyncFailureClass.Environmental],
  [500, SyncFailureClass.Environmental],
  [501, SyncFailureClass.ProtocolAbsent],
  [502, SyncFailureClass.Environmental],
  [503, SyncFailureClass.Environmental],
  [504, SyncFailureClass.Environmental],
];

const BARE_PROFILE: RouteProfile = {
  lane: SyncLaneId.SessionMetadata,
  statusDeviations: new Map(),
};

test("every status Appendix A assigns is answered from its table, not the hardwired tail", () => {
  for (const [status, expected] of APPENDIX_A) {
    assert.equal(
      classifySyncFailure(BARE_PROFILE, status),
      expected,
      `HTTP ${status}: Appendix A assigns ${expected}`
    );
  }
  assert.deepEqual(
    [...appendixAStatuses()].sort((a, b) => a - b),
    APPENDIX_A.map(([status]) => status).sort((a, b) => a - b)
  );
});

test("a status the standard never assigned is deferred, not guessed as the item's fault", () => {
  for (const status of [418, 425, 451, 599, 0, 999]) {
    assert.equal(
      classifySyncFailure(BARE_PROFILE, status),
      SyncFailureClass.Environmental,
      `HTTP ${status} is unmapped and must defer`
    );
  }
});

test("resolution order: a coded reason beats a status deviation, which beats the default", () => {
  const profile: RouteProfile = {
    lane: SyncLaneId.TranscriptArchive,
    codes: new Map([["stale_upload", SyncFailureClass.Item]]),
    statusDeviations: new Map([
      [
        409,
        {
          class: SyncFailureClass.ProtocolAbsent,
          because: "synthetic",
          resolvedBy: "ISS-1",
        },
      ],
    ]),
  };
  assert.equal(appendixADefaultFor(409), SyncFailureClass.Environmental);
  assert.equal(
    classifySyncFailure(profile, 409, "stale_upload"),
    SyncFailureClass.Item
  );
  assert.equal(
    classifySyncFailure(profile, 409),
    SyncFailureClass.ProtocolAbsent
  );
  assert.equal(
    classifySyncFailure(BARE_PROFILE, 409),
    SyncFailureClass.Environmental
  );
});

test("a code this build cannot map falls through to the status it arrived with", () => {
  const profile: RouteProfile = {
    lane: SyncLaneId.SessionMetadata,
    codes: new Map([["validation_failed", SyncFailureClass.Item]]),
    statusDeviations: new Map(),
  };
  assert.equal(
    classifySyncFailure(profile, 413, "quota_exhausted_v3"),
    SyncFailureClass.Item
  );
  assert.equal(
    classifySyncFailure(profile, 503, "quota_exhausted_v3"),
    SyncFailureClass.Environmental
  );
});

test("component profile: PRD-699 C1 drops 409 to the default and KEEPS 422 an item", () => {
  assert.equal(
    classifySyncFailure(COMPONENT_INVENTORY_ROUTE_PROFILE, 409),
    SyncFailureClass.Environmental
  );
  assert.equal(
    classifySyncFailure(COMPONENT_INVENTORY_ROUTE_PROFILE, 422),
    SyncFailureClass.Item
  );
  assert.equal(
    classifySyncFailure(COMPONENT_INVENTORY_ROUTE_PROFILE, 413),
    SyncFailureClass.Item
  );
  assert.equal(
    classifySyncFailure(COMPONENT_INVENTORY_ROUTE_PROFILE, 400),
    SyncFailureClass.Environmental
  );
});

test("ISS-8609: the components route's CODES decide its 400, and a bare one keeps the old fold", () => {
  assert.equal(
    classifySyncFailure(
      COMPONENT_INVENTORY_ROUTE_PROFILE,
      400,
      "schema_version_unsupported"
    ),
    SyncFailureClass.Environmental
  );
  assert.equal(
    classifySyncFailure(
      COMPONENT_INVENTORY_ROUTE_PROFILE,
      422,
      "schema_version_unsupported"
    ),
    SyncFailureClass.Environmental,
    "the skew code outranks 422's ITEM default: an API deploy clears it, the batch is fine"
  );
  assert.equal(
    classifySyncFailure(
      COMPONENT_INVENTORY_ROUTE_PROFILE,
      400,
      "validation_failed"
    ),
    SyncFailureClass.Item,
    "a content-attributable 400 must reach the ITEM ladder, not the environmental defer"
  );

  assert.equal(
    classifySyncFailure(COMPONENT_INVENTORY_ROUTE_PROFILE, 400),
    SyncFailureClass.Environmental,
    "a bare 400 from a server predating ISS-8609 keeps deferring"
  );
  assert.equal(
    classifySyncFailure(
      COMPONENT_INVENTORY_ROUTE_PROFILE,
      400,
      "component_quota_exhausted_v9"
    ),
    SyncFailureClass.Environmental,
    "a code this build cannot map is no signal; the status still answers"
  );

  assert.equal(
    classifySyncFailure(
      COMPONENT_INVENTORY_ROUTE_PROFILE,
      503,
      "validation_failed"
    ),
    SyncFailureClass.Item,
    "codes beat statuses in both directions — see the invariant on the base const"
  );
});

test("invocation profile: a bare 404 is environmental and 501 protocol-absent, with no ledger entry", () => {
  assert.equal(
    classifySyncFailure(INVOCATION_PARTS_ROUTE_PROFILE, 404),
    SyncFailureClass.Environmental
  );
  assert.equal(
    classifySyncFailure(INVOCATION_PARTS_ROUTE_PROFILE, 501),
    SyncFailureClass.ProtocolAbsent
  );
  assert.equal(
    INVOCATION_PARTS_ROUTE_PROFILE.statusDeviations.size,
    0,
    "every status on this route takes Appendix A's default; an entry here is new debt"
  );
});

test("session metadata profile: pending-fragment 409 stays on the row ladder", () => {
  assert.equal(appendixADefaultFor(409), SyncFailureClass.Environmental);
  assert.equal(
    classifySyncFailure(SESSION_METADATA_ROUTE_PROFILE, 409),
    SyncFailureClass.Item
  );
});

test("session metadata profile: coded 403s keep recovery failures on the right gate", () => {
  assert.equal(
    classifySyncFailure(
      SESSION_METADATA_ROUTE_PROFILE,
      403,
      "feature_disabled"
    ),
    SyncFailureClass.Environmental,
    "capability-off is lane-wide: no parent-session recovery POST can pass"
  );
  assert.equal(
    classifySyncFailure(
      SESSION_METADATA_ROUTE_PROFILE,
      403,
      "target_not_owned"
    ),
    SyncFailureClass.Item,
    "ownership misses stay scoped to the stale target/comment instead of parking unrelated trace comments"
  );
  assert.equal(
    classifySyncFailure(SESSION_METADATA_ROUTE_PROFILE, 403),
    SyncFailureClass.Environmental,
    "an uncoded 403 has no wire reason and falls back to Appendix A"
  );
});

test("session metadata profile: bare 404 stays a lane-wide deploy-skew default", () => {
  assert.equal(appendixADefaultFor(404), SyncFailureClass.Environmental);
  assert.equal(
    classifySyncFailure(SESSION_METADATA_ROUTE_PROFILE, 404),
    SyncFailureClass.Environmental
  );
  assert.equal(
    SESSION_METADATA_ROUTE_PROFILE.statusDeviations.has(404),
    false,
    "the session route's bare 404 follows Appendix A"
  );
});

test("every ledger entry is live debt and names the ticket that codes it away", () => {
  for (const profile of SYNC_ROUTE_PROFILES) {
    assert.deepEqual(
      noOpDeviationStatuses(profile),
      [],
      `${profile.lane}: an entry recording the class the module already answers is not a deviation`
    );
    for (const [status, deviation] of profile.statusDeviations) {
      assert.match(
        deviation.resolvedBy,
        TICKET_SLUG,
        `${profile.lane} / ${status}: every status-keyed entry is DEBT and owes a resolving ticket`
      );
      assert.ok(
        deviation.because.length > 20,
        `${profile.lane} / ${status}: an entry must say why the route cannot answer the default`
      );
    }
  }
});

test("the liveness guard rejects a no-op entry the standard assigns no default", () => {
  assert.equal(appendixADefaultFor(451), null);
  assert.deepEqual(
    noOpDeviationStatuses(oneEntryLedger(451, SyncFailureClass.Environmental)),
    [451],
    "an entry answering the hardwired tail changes nothing and is not debt"
  );
  assert.deepEqual(
    noOpDeviationStatuses(oneEntryLedger(451, SyncFailureClass.Item)),
    [],
    "an entry that moves an unassigned status off the tail IS live debt"
  );
});

test("the conformance oracle's independent vocabulary still agrees with this module's", () => {
  assert.deepEqual(
    { ...StandardClass },
    { ...SyncFailureClass },
    "the oracle's transcribed vocabulary drifted from the module's"
  );
});

test("chargesItemBudget answers ITEM and only ITEM", () => {
  assert.equal(chargesItemBudget(SyncFailureClass.Item), true);
  assert.equal(chargesItemBudget(SyncFailureClass.Environmental), false);
  assert.equal(chargesItemBudget(SyncFailureClass.ProtocolAbsent), false);
});

const LANE_HAS_ROUTE_PROFILE: Record<SyncLaneId, boolean> = {
  [SyncLaneId.SessionMetadata]: true,
  [SyncLaneId.InvocationParts]: true,
  [SyncLaneId.TranscriptArchive]: true,
  [SyncLaneId.ComponentInventory]: true,
};

test("every profile-backed lane in the burn-down contract ships exactly one route profile", () => {
  assert.deepEqual(
    [...SYNC_ROUTE_PROFILES.map((profile) => profile.lane)].sort(),
    SYNC_LANE_IDS.filter((lane) => LANE_HAS_ROUTE_PROFILE[lane]).sort(),
    "a lane with no profile answers from its own table, which is the defect ISS-8614 closes"
  );
});

test("the status-deviation ledger matches its shrink-only budget", () => {
  const total = SYNC_ROUTE_PROFILES.reduce(
    (count, profile) => count + profile.statusDeviations.size,
    0
  );
  assert.equal(
    total,
    STATUS_DEVIATION_BUDGET,
    "the ledger changed size — raise the budget only for an entry that could not be coded, and LOWER it whenever one is deleted"
  );
});

function classWithoutDeviation(status: number): SyncFailureClass {
  return appendixADefaultFor(status) ?? SyncFailureClass.Environmental;
}

function noOpDeviationStatuses(profile: RouteProfile): number[] {
  return [...profile.statusDeviations]
    .filter(
      ([status, deviation]) => deviation.class === classWithoutDeviation(status)
    )
    .map(([status]) => status);
}

function oneEntryLedger(
  status: number,
  failureClass: SyncFailureClass
): RouteProfile {
  return {
    lane: SyncLaneId.SessionMetadata,
    statusDeviations: new Map([
      [
        status,
        {
          class: failureClass,
          because: "synthetic",
          resolvedBy: "ISS-1",
        },
      ],
    ]),
  };
}

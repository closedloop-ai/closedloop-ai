import {
  LEGACY_WAITING_WIRE_STATUS,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";
import { WEB_SEARCH_COST_PER_REQUEST_USD } from "@repo/cost/harness-cost-parity";
import { describe, expect, it } from "vitest";
import {
  didDropContradictorySessionEnd,
  MAX_SESSION_UPDATED_AT_FUTURE_SKEW_MS,
  resolveGuardedStatus,
  resolveGuardedTimestampPatch,
  resolveNameOverridePatch,
  resolveSessionEndForStatus,
  resolveSessionFreshnessGates,
  resolveTokenRollupColumns,
} from "./field-regression-guards";

const OLDER = new Date("2026-06-10T10:00:00.000Z");
const NEWER = new Date("2026-06-10T12:00:00.000Z");

const identityRound = (value: number): number => value;

const ZERO_TOTALS = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  estimatedCost: 0,
};

describe("resolveGuardedTimestampPatch (FEA-3477 D4)", () => {
  it("keeps the newer persisted timestamps when an older batch resyncs", () => {
    const patch = resolveGuardedTimestampPatch(
      {
        sessionStartedAt: NEWER,
        sessionUpdatedAt: NEWER,
        sessionEndedAt: NEWER,
      },
      {
        sessionStartedAt: OLDER,
        sessionUpdatedAt: OLDER,
        sessionEndedAt: OLDER,
      }
    );
    expect(patch.sessionStartedAt).toEqual(NEWER);
    expect(patch.sessionUpdatedAt).toEqual(NEWER);
    expect(patch.sessionEndedAt).toEqual(NEWER);
  });

  it("advances to the incoming timestamps when they are newer", () => {
    const patch = resolveGuardedTimestampPatch(
      {
        sessionStartedAt: OLDER,
        sessionUpdatedAt: OLDER,
        sessionEndedAt: OLDER,
      },
      {
        sessionStartedAt: NEWER,
        sessionUpdatedAt: NEWER,
        sessionEndedAt: NEWER,
      }
    );
    expect(patch.sessionStartedAt).toEqual(NEWER);
    expect(patch.sessionUpdatedAt).toEqual(NEWER);
    expect(patch.sessionEndedAt).toEqual(NEWER);
  });

  it("preserves a persisted sessionEndedAt when an older batch omits it (null)", () => {
    const patch = resolveGuardedTimestampPatch(
      {
        sessionStartedAt: NEWER,
        sessionUpdatedAt: NEWER,
        sessionEndedAt: NEWER,
      },
      {
        sessionStartedAt: OLDER,
        sessionUpdatedAt: OLDER,
        sessionEndedAt: null,
      }
    );
    expect(patch.sessionEndedAt).toEqual(NEWER);
  });

  it("adopts the incoming sessionEndedAt when there was no persisted end", () => {
    const patch = resolveGuardedTimestampPatch(
      {
        sessionStartedAt: OLDER,
        sessionUpdatedAt: OLDER,
        sessionEndedAt: null,
      },
      {
        sessionStartedAt: NEWER,
        sessionUpdatedAt: NEWER,
        sessionEndedAt: NEWER,
      }
    );
    expect(patch.sessionEndedAt).toEqual(NEWER);
  });

  it("returns null end only when both persisted and incoming ends are null", () => {
    const patch = resolveGuardedTimestampPatch(
      {
        sessionStartedAt: OLDER,
        sessionUpdatedAt: OLDER,
        sessionEndedAt: null,
      },
      {
        sessionStartedAt: OLDER,
        sessionUpdatedAt: OLDER,
        sessionEndedAt: null,
      }
    );
    expect(patch.sessionEndedAt).toBeNull();
  });
});

describe("resolveGuardedStatus (FEA-3477 D4)", () => {
  it("never regresses a terminal status to a non-terminal one", () => {
    expect(
      resolveGuardedStatus(SESSION_STATUS.INACTIVE, SESSION_STATUS.ACTIVE)
    ).toBe(SESSION_STATUS.INACTIVE);
    expect(
      resolveGuardedStatus(SESSION_STATUS.ERROR, LEGACY_WAITING_WIRE_STATUS)
    ).toBe(SESSION_STATUS.ERROR);
  });

  it("allows terminal-to-terminal corrections", () => {
    expect(
      resolveGuardedStatus(SESSION_STATUS.ERROR, SESSION_STATUS.INACTIVE)
    ).toBe(SESSION_STATUS.INACTIVE);
  });

  it("advances a non-terminal status to any incoming status", () => {
    expect(
      resolveGuardedStatus(SESSION_STATUS.ACTIVE, SESSION_STATUS.INACTIVE)
    ).toBe(SESSION_STATUS.INACTIVE);
    expect(
      resolveGuardedStatus(SESSION_STATUS.ACTIVE, LEGACY_WAITING_WIRE_STATUS)
    ).toBe(LEGACY_WAITING_WIRE_STATUS);
  });

  it("writes the incoming status when there is no persisted status", () => {
    expect(resolveGuardedStatus(null, SESSION_STATUS.ACTIVE)).toBe(
      SESSION_STATUS.ACTIVE
    );
    expect(resolveGuardedStatus(undefined, SESSION_STATUS.INACTIVE)).toBe(
      SESSION_STATUS.INACTIVE
    );
  });
});

describe("resolveTokenRollupColumns (FEA-3477 D5)", () => {
  it("omits the rollup columns when there is no token usage", () => {
    const columns = resolveTokenRollupColumns({
      hasTokenUsage: false,
      totals: ZERO_TOTALS,
      roundCost: identityRound,
      anyRowPriced: false,
    });
    expect(columns).toEqual({});
  });

  it("writes the rollup columns when token usage is present", () => {
    const columns = resolveTokenRollupColumns({
      hasTokenUsage: true,
      totals: {
        inputTokens: 10,
        outputTokens: 20,
        cacheReadTokens: 30,
        cacheWriteTokens: 40,
        estimatedCost: 1.234_567_89,
      },
      roundCost: (value) => Number(value.toFixed(6)),
      anyRowPriced: true,
    });
    expect(columns).toEqual({
      inputTokens: 10,
      outputTokens: 20,
      cacheReadTokens: 30,
      cacheWriteTokens: 40,
      estimatedCost: 1.234_568,
    });
  });
});

describe("resolveTokenRollupColumns — the web-search-only session (ISS-7821)", () => {
  const WEB_SEARCH_METADATA = { usageExtras: { web_search_requests: 3 } };
  const THREE_REQUESTS_USD = 3 * WEB_SEARCH_COST_PER_REQUEST_USD;
  const NO_STORED_TOKENS = {
    inputTokens: 0n,
    outputTokens: 0n,
    cacheReadTokens: 0n,
    cacheWriteTokens: 0n,
  };

  it("prices a session whose only cost is web search, with no token rows", () => {
    const columns = resolveTokenRollupColumns({
      hasTokenUsage: false,
      totals: ZERO_TOTALS,
      roundCost: identityRound,
      metadata: WEB_SEARCH_METADATA,
      existingTokenRollup: null,
      anyRowPriced: false,
    });
    expect(columns).toEqual({ estimatedCost: THREE_REQUESTS_USD });
  });

  it("writes ONLY the cost column, never zeroed token columns", () => {
    const columns = resolveTokenRollupColumns({
      hasTokenUsage: false,
      totals: ZERO_TOTALS,
      roundCost: identityRound,
      metadata: WEB_SEARCH_METADATA,
      existingTokenRollup: null,
      anyRowPriced: false,
    });
    expect(columns).not.toHaveProperty("inputTokens");
    expect(columns).not.toHaveProperty("outputTokens");
    expect(columns).not.toHaveProperty("cacheReadTokens");
    expect(columns).not.toHaveProperty("cacheWriteTokens");
  });

  it("keeps updating a stored web-search-only session as its count grows", () => {
    const columns = resolveTokenRollupColumns({
      hasTokenUsage: false,
      totals: ZERO_TOTALS,
      roundCost: identityRound,
      metadata: { usageExtras: { web_search_requests: 9 } },
      existingTokenRollup: NO_STORED_TOKENS,
      anyRowPriced: false,
    });
    expect(columns).toEqual({
      estimatedCost: 9 * WEB_SEARCH_COST_PER_REQUEST_USD,
    });
  });

  it("never overwrites a stored cost that already carries token spend", () => {
    const columns = resolveTokenRollupColumns({
      hasTokenUsage: false,
      totals: ZERO_TOTALS,
      roundCost: identityRound,
      metadata: WEB_SEARCH_METADATA,
      existingTokenRollup: { ...NO_STORED_TOKENS, inputTokens: 1000n },
      anyRowPriced: false,
    });
    expect(columns).toEqual({});
  });

  it.each([
    ["outputTokens", { ...NO_STORED_TOKENS, outputTokens: 1000n }],
    ["cacheReadTokens", { ...NO_STORED_TOKENS, cacheReadTokens: 1000n }],
    ["cacheWriteTokens", { ...NO_STORED_TOKENS, cacheWriteTokens: 1000n }],
  ])(
    "suppresses the web-search patch when only %s is stored",
    (_column, storedRollup) => {
      expect(
        resolveTokenRollupColumns({
          hasTokenUsage: false,
          totals: ZERO_TOTALS,
          roundCost: identityRound,
          metadata: WEB_SEARCH_METADATA,
          existingTokenRollup: storedRollup,
          anyRowPriced: false,
        })
      ).toEqual({});
    }
  );

  it("stays out of the way of a session that never used web search", () => {
    expect(
      resolveTokenRollupColumns({
        hasTokenUsage: false,
        totals: ZERO_TOTALS,
        roundCost: identityRound,
        metadata: {},
        existingTokenRollup: null,
        anyRowPriced: false,
      })
    ).toEqual({});
    expect(
      resolveTokenRollupColumns({
        hasTokenUsage: false,
        totals: ZERO_TOTALS,
        roundCost: identityRound,
        metadata: { usageExtras: { web_search_requests: 0 } },
        existingTokenRollup: null,
        anyRowPriced: false,
      })
    ).toEqual({});
  });
});

describe("resolveGuardedTimestampPatch — poisoned-watermark repair (ISS-4946)", () => {
  const POISONED = new Date("2031-06-10T12:00:00.000Z");
  const INCOMING = {
    sessionStartedAt: OLDER,
    sessionUpdatedAt: NEWER,
    sessionEndedAt: null,
  };

  it("keeps max-wins on sessionUpdatedAt when the repair option is absent", () => {
    const patch = resolveGuardedTimestampPatch(
      {
        sessionStartedAt: OLDER,
        sessionUpdatedAt: POISONED,
        sessionEndedAt: null,
      },
      INCOMING
    );
    expect(patch.sessionUpdatedAt).toBe(POISONED);
  });

  it("replaces a poisoned sessionUpdatedAt outright when repairing", () => {
    const patch = resolveGuardedTimestampPatch(
      {
        sessionStartedAt: OLDER,
        sessionUpdatedAt: POISONED,
        sessionEndedAt: null,
      },
      INCOMING,
      { repairImplausibleUpdatedAt: true }
    );
    expect(patch.sessionUpdatedAt).toBe(NEWER);
  });

  it("leaves sessionStartedAt and sessionEndedAt max-wins while repairing", () => {
    const storedEnd = new Date("2031-06-10T13:00:00.000Z");
    const patch = resolveGuardedTimestampPatch(
      {
        sessionStartedAt: POISONED,
        sessionUpdatedAt: POISONED,
        sessionEndedAt: storedEnd,
      },
      INCOMING,
      { repairImplausibleUpdatedAt: true }
    );
    expect(patch.sessionStartedAt).toBe(POISONED);
    expect(patch.sessionEndedAt).toBe(storedEnd);
  });
});

const RECEIVED_AT = new Date("2026-06-10T12:00:00.000Z");
const POISONED_WATERMARK = new Date("2031-06-10T12:00:00.000Z");

function gates(
  overrides: Partial<Parameters<typeof resolveSessionFreshnessGates>[0]> = {}
) {
  return resolveSessionFreshnessGates({
    existingSessionUpdatedAt: OLDER,
    incomingSessionUpdatedAt: NEWER,
    receivedAt: RECEIVED_AT,
    hasPullRequestBlobEvidence: false,
    hasPullRequestLinkEvidence: false,
    hasPullRequestBlobWrite: true,
    hasPullRequestLinkWrite: true,
    ...overrides,
  });
}

describe("resolveSessionFreshnessGates — shared watermark (ISS-4946)", () => {
  it("admits a create", () => {
    const result = gates({ existingSessionUpdatedAt: null });
    expect(result.shouldUpdateGuardedColumns).toBe(true);
    expect(result.shouldUpdatePullRequestsBlob).toBe(true);
    expect(result.didRepairPoisonedWatermark).toBe(false);
  });

  it("admits a strictly fresher batch", () => {
    expect(gates().shouldUpdateGuardedColumns).toBe(true);
  });

  it("admits an equal watermark (the FEA-3419 `>=` contract)", () => {
    expect(
      gates({ incomingSessionUpdatedAt: new Date(OLDER) })
        .shouldUpdateGuardedColumns
    ).toBe(true);
  });

  it("rejects a stale redelivery", () => {
    expect(
      gates({
        existingSessionUpdatedAt: NEWER,
        incomingSessionUpdatedAt: OLDER,
      }).shouldUpdateGuardedColumns
    ).toBe(false);
  });
});

describe("resolveSessionFreshnessGates — PR tie-breaker (ISS-4946)", () => {
  it("admits a strictly fresher batch with no PR evidence (a genuine retraction still clears)", () => {
    expect(gates().shouldUpdatePullRequestsBlob).toBe(true);
  });

  it("rejects a stale redelivery even when it carries PR evidence", () => {
    expect(
      gates({
        existingSessionUpdatedAt: NEWER,
        incomingSessionUpdatedAt: OLDER,
        hasPullRequestBlobEvidence: true,
        hasPullRequestLinkEvidence: true,
      }).shouldUpdatePullRequestsBlob
    ).toBe(false);
  });

  it("rejects an equal-watermark snapshot carrying no PR evidence", () => {
    const result = gates({ incomingSessionUpdatedAt: new Date(OLDER) });
    expect(result.shouldUpdateGuardedColumns).toBe(true);
    expect(result.shouldUpdatePullRequestsBlob).toBe(false);
    expect(result.didPreservePullRequestsOnTie).toBe(true);
  });

  it("admits an equal-watermark snapshot carrying PR evidence", () => {
    const result = gates({
      incomingSessionUpdatedAt: new Date(OLDER),
      hasPullRequestBlobEvidence: true,
      hasPullRequestLinkEvidence: true,
    });
    expect(result.shouldUpdatePullRequestsBlob).toBe(true);
    expect(result.didPreservePullRequestsOnTie).toBe(false);
  });

  it("does not report a tie-preserve for an ordinary stale redelivery", () => {
    expect(
      gates({
        existingSessionUpdatedAt: NEWER,
        incomingSessionUpdatedAt: OLDER,
      }).didPreservePullRequestsOnTie
    ).toBe(false);
  });

  it("does not report a tie-preserve for a strictly fresher batch", () => {
    expect(gates().didPreservePullRequestsOnTie).toBe(false);
  });

  it("resolves each lane from its own evidence at an equal watermark", () => {
    const blobOnly = gates({
      incomingSessionUpdatedAt: new Date(OLDER),
      hasPullRequestBlobEvidence: true,
      hasPullRequestLinkEvidence: false,
    });
    expect(blobOnly.shouldUpdatePullRequestsBlob).toBe(true);
    expect(blobOnly.shouldUpdatePullRequestLinks).toBe(false);

    const linksOnly = gates({
      incomingSessionUpdatedAt: new Date(OLDER),
      hasPullRequestBlobEvidence: false,
      hasPullRequestLinkEvidence: true,
    });
    expect(linksOnly.shouldUpdatePullRequestsBlob).toBe(false);
    expect(linksOnly.shouldUpdatePullRequestLinks).toBe(true);

    expect(blobOnly.didPreservePullRequestsOnTie).toBe(true);
    expect(linksOnly.didPreservePullRequestsOnTie).toBe(true);
  });

  it("does not report a tie-preserve when neither lane had a write to lose", () => {
    const result = gates({
      incomingSessionUpdatedAt: new Date(OLDER),
      hasPullRequestBlobWrite: false,
      hasPullRequestLinkWrite: false,
    });
    expect(result.shouldUpdatePullRequestsBlob).toBe(false);
    expect(result.shouldUpdatePullRequestLinks).toBe(false);
    expect(result.didPreservePullRequestsOnTie).toBe(false);
  });

  it("still reports a tie-preserve when only one lane had a write to lose", () => {
    expect(
      gates({
        incomingSessionUpdatedAt: new Date(OLDER),
        hasPullRequestBlobWrite: false,
      }).didPreservePullRequestsOnTie
    ).toBe(true);
  });

  it("does not let a pending write authorize the skipped lane", () => {
    const result = gates({
      incomingSessionUpdatedAt: new Date(OLDER),
      hasPullRequestBlobWrite: true,
      hasPullRequestLinkWrite: true,
    });
    expect(result.shouldUpdatePullRequestsBlob).toBe(false);
    expect(result.shouldUpdatePullRequestLinks).toBe(false);
  });

  it("keeps both lanes together away from the tie regardless of evidence", () => {
    const fresher = gates({ hasPullRequestBlobEvidence: true });
    expect(fresher.shouldUpdatePullRequestsBlob).toBe(true);
    expect(fresher.shouldUpdatePullRequestLinks).toBe(true);

    const stale = gates({
      existingSessionUpdatedAt: NEWER,
      incomingSessionUpdatedAt: OLDER,
      hasPullRequestBlobEvidence: true,
    });
    expect(stale.shouldUpdatePullRequestsBlob).toBe(false);
    expect(stale.shouldUpdatePullRequestLinks).toBe(false);
  });
});

describe("resolveSessionFreshnessGates — poisoned-clock repair (ISS-4946)", () => {
  it("leaves a modestly fast stored watermark alone", () => {
    const slightlyAhead = new Date(RECEIVED_AT.getTime() + 60_000);
    const result = gates({
      existingSessionUpdatedAt: slightlyAhead,
      incomingSessionUpdatedAt: OLDER,
    });
    expect(result.didRepairPoisonedWatermark).toBe(false);
    expect(result.shouldUpdateGuardedColumns).toBe(false);
  });

  it("leaves a stored watermark exactly at the skew bound alone", () => {
    const atBound = new Date(
      RECEIVED_AT.getTime() + MAX_SESSION_UPDATED_AT_FUTURE_SKEW_MS
    );
    expect(
      gates({
        existingSessionUpdatedAt: atBound,
        incomingSessionUpdatedAt: OLDER,
      }).didRepairPoisonedWatermark
    ).toBe(false);
  });

  it("admits and repairs a plausible batch against a poisoned watermark", () => {
    const result = gates({
      existingSessionUpdatedAt: POISONED_WATERMARK,
      incomingSessionUpdatedAt: OLDER,
    });
    expect(result.didRepairPoisonedWatermark).toBe(true);
    expect(result.shouldUpdateGuardedColumns).toBe(true);
    expect(result.shouldUpdatePullRequestsBlob).toBe(true);
  });

  it("does not repair while the incoming batch is also implausible", () => {
    const laterBadClock = new Date("2031-06-11T12:00:00.000Z");
    const result = gates({
      existingSessionUpdatedAt: laterBadClock,
      incomingSessionUpdatedAt: POISONED_WATERMARK,
    });
    expect(result.didRepairPoisonedWatermark).toBe(false);
    expect(result.shouldUpdateGuardedColumns).toBe(false);
  });
});

describe("resolveSessionEndForStatus (ISS-8552)", () => {
  const END = new Date("2026-06-10T12:00:00.000Z");

  it("drops an end when the resolved status is active", () => {
    expect(resolveSessionEndForStatus(END, SESSION_STATUS.ACTIVE)).toBeNull();
  });

  it("preserves the end for each terminal status", () => {
    expect(resolveSessionEndForStatus(END, SESSION_STATUS.INACTIVE)).toBe(END);
    expect(resolveSessionEndForStatus(END, SESSION_STATUS.ERROR)).toBe(END);
  });

  it("leaves an absent end absent on either side of the gate", () => {
    expect(resolveSessionEndForStatus(null, SESSION_STATUS.ACTIVE)).toBeNull();
    expect(
      resolveSessionEndForStatus(null, SESSION_STATUS.INACTIVE)
    ).toBeNull();
  });
});

describe("didDropContradictorySessionEnd (ISS-8552, PR #6284 review)", () => {
  const END = new Date("2026-06-10T12:00:00.000Z");

  it("reports a drop when the payload's end did not survive the write", () => {
    expect(didDropContradictorySessionEnd(END, null)).toBe(true);
  });

  it("stays silent when the payload carried no end at all", () => {
    expect(didDropContradictorySessionEnd(null, null)).toBe(false);
  });

  it("stays silent when the committed row kept the end", () => {
    expect(didDropContradictorySessionEnd(END, END)).toBe(false);
  });
});

describe("resolveNameOverridePatch (ISS-8733, review: davetho)", () => {
  const OWNER_RENAME = "Q3 billing spike";
  const COLLECTED_OVERRIDE = "auth refactor";

  it("refuses a replayed override on a row the owner has renamed", () => {
    expect(resolveNameOverridePatch(COLLECTED_OVERRIDE, OWNER_RENAME)).toEqual(
      {}
    );
  });

  it("seeds an override onto a row that holds none", () => {
    expect(resolveNameOverridePatch(COLLECTED_OVERRIDE, null)).toEqual({
      nameOverride: COLLECTED_OVERRIDE,
    });
  });

  it("seeds on create, where there is no stored row to read", () => {
    expect(resolveNameOverridePatch(COLLECTED_OVERRIDE, undefined)).toEqual({
      nameOverride: COLLECTED_OVERRIDE,
    });
  });

  it("omits the key entirely when the payload claims no override", () => {
    const patch = resolveNameOverridePatch(undefined, OWNER_RENAME);
    expect(patch).toEqual({});
    expect("nameOverride" in patch).toBe(false);
    expect("nameOverride" in resolveNameOverridePatch(undefined, null)).toBe(
      false
    );
  });

  it("treats an empty override as no claim, not as a clear", () => {
    expect(resolveNameOverridePatch("", OWNER_RENAME)).toEqual({});
    expect(resolveNameOverridePatch("", null)).toEqual({});
  });

  it("reads an explicit wire null as no claim, on a renamed row and a bare one", () => {
    expect("nameOverride" in resolveNameOverridePatch(null, OWNER_RENAME)).toBe(
      false
    );
    expect("nameOverride" in resolveNameOverridePatch(null, null)).toBe(false);
  });
});

// ISS-14597
describe("resolveSessionFreshnessGates — a page of paged artifactRefs at a tie", () => {
  it("admits the link lane with no PR evidence, and leaves the blob lane to its own evidence", () => {
    const result = gates({
      existingSessionUpdatedAt: NEWER,
      incomingSessionUpdatedAt: NEWER,
      isArtifactRefPage: true,
    });

    expect(result.shouldUpdatePullRequestLinks).toBe(true);
    expect(result.shouldUpdatePullRequestsBlob).toBe(false);
  });

  it("still skips a STALE page", () => {
    const result = gates({
      existingSessionUpdatedAt: NEWER,
      incomingSessionUpdatedAt: OLDER,
      isArtifactRefPage: true,
    });

    expect(result.shouldUpdatePullRequestLinks).toBe(false);
  });
});

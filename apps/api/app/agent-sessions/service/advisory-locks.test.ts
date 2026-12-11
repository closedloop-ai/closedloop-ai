import { describe, expect, it, vi } from "vitest";
import { IndexKeyOrigin } from "@/lib/index-key-lookup";
import {
  INDEX_KEY_MAX_BYTES,
  projectIndexKey,
} from "@/lib/index-key-projection";
import {
  acquireSessionAdvisoryLocks,
  acquireSessionArtifactLinksAdvisoryLock,
} from "./advisory-locks";

const ORGANIZATION_ID = "019ff900-1000-7000-8000-000000000001";
const SESSION_ARTIFACT_ID = "019ff900-1000-7000-8000-000000000002";
const OTHER_SESSION_ARTIFACT_ID = "019ff900-1000-7000-8000-000000000004";

function lockTx() {
  return { $executeRaw: vi.fn().mockResolvedValue(1) };
}

function lockedIdentities(tx: ReturnType<typeof lockTx>): string[] {
  return tx.$executeRaw.mock.calls.map((call) => call[1] as string);
}

describe("acquireSessionArtifactLinksAdvisoryLock", () => {
  it("issues one statement for the first call in a transaction", async () => {
    const tx = lockTx();

    await acquireSessionArtifactLinksAdvisoryLock(tx, {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
    });

    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    const [identity] = lockedIdentities(tx);
    expect(identity).toContain(ORGANIZATION_ID);
    expect(identity).toContain(SESSION_ARTIFACT_ID);
  });

  it("issues no statement for a repeat call on the same transaction", async () => {
    const tx = lockTx();
    const input = {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
    };

    await acquireSessionArtifactLinksAdvisoryLock(tx, input);
    await acquireSessionArtifactLinksAdvisoryLock(tx, input);
    await acquireSessionArtifactLinksAdvisoryLock(tx, { ...input });

    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
  });

  it("issues the statement again on a different transaction", async () => {
    const first = lockTx();
    const second = lockTx();
    const input = {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
    };

    await acquireSessionArtifactLinksAdvisoryLock(first, input);
    await acquireSessionArtifactLinksAdvisoryLock(second, input);

    expect(first.$executeRaw).toHaveBeenCalledTimes(1);
    expect(second.$executeRaw).toHaveBeenCalledTimes(1);
    expect(lockedIdentities(second)).toEqual(lockedIdentities(first));
  });

  it("takes each Session's own key when two share one transaction", async () => {
    const tx = lockTx();

    await acquireSessionArtifactLinksAdvisoryLock(tx, {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
    });
    await acquireSessionArtifactLinksAdvisoryLock(tx, {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: OTHER_SESSION_ARTIFACT_ID,
    });

    const identities = lockedIdentities(tx);
    expect(identities).toHaveLength(2);
    expect(identities[0]).toContain(SESSION_ARTIFACT_ID);
    expect(identities[1]).toContain(OTHER_SESSION_ARTIFACT_ID);
  });

  it("scopes the Session identity to the organization", async () => {
    const tx = lockTx();

    await acquireSessionArtifactLinksAdvisoryLock(tx, {
      organizationId: ORGANIZATION_ID,
      sessionArtifactId: SESSION_ARTIFACT_ID,
    });
    await acquireSessionArtifactLinksAdvisoryLock(tx, {
      organizationId: "019ff900-1000-7000-8000-0000000000ff",
      sessionArtifactId: SESSION_ARTIFACT_ID,
    });

    const [first, second] = lockedIdentities(tx);
    expect(second).toBeDefined();
    expect(second).not.toBe(first);
  });
});

const OVER_BUDGET_SESSION_ID = "s".repeat(INDEX_KEY_MAX_BYTES + 1);
const PROJECTED_SESSION_ID = projectIndexKey(OVER_BUDGET_SESSION_ID).value;
const IN_BUDGET_SESSION_ID = "019ff900-1000-7000-8000-000000000003";

describe("acquireSessionAdvisoryLocks", () => {
  it("locks both candidate keys for an over-budget id, sorted, old-then-new within each", async () => {
    const tx = lockTx();

    await acquireSessionAdvisoryLocks(
      tx as never,
      OVER_BUDGET_SESSION_ID,
      IndexKeyOrigin.Wire
    );

    expect(tx.$executeRaw).toHaveBeenCalledTimes(4);
    const identities = lockedIdentities(tx);
    const expectedOrder = [PROJECTED_SESSION_ID, OVER_BUDGET_SESSION_ID].sort();
    expect(identities).toEqual([
      expectedOrder[0],
      expectedOrder[0],
      expectedOrder[1],
      expectedOrder[1],
    ]);
    const [legacyFirst, currentFirst] = tx.$executeRaw.mock.calls;
    expect(legacyFirst[0].join("")).toContain("hashtext(");
    expect(currentFirst[0].join("")).toContain("hashtextextended(");
  });

  it("gives the ingest and the reaper OVERLAPPING lock sets for one identity", async () => {
    const ingest = lockTx();
    const reaper = lockTx();

    await acquireSessionAdvisoryLocks(
      ingest as never,
      OVER_BUDGET_SESSION_ID,
      IndexKeyOrigin.Wire
    );
    await acquireSessionAdvisoryLocks(
      reaper as never,
      PROJECTED_SESSION_ID,
      IndexKeyOrigin.Stored
    );

    const ingestKeys = new Set(lockedIdentities(ingest));
    const reaperKeys = lockedIdentities(reaper);
    expect(reaperKeys.length).toBeGreaterThan(0);
    expect(reaperKeys.some((key) => ingestKeys.has(key))).toBe(true);
  });

  it("still takes exactly the two locks for an id inside the byte budget", async () => {
    const tx = lockTx();

    await acquireSessionAdvisoryLocks(
      tx as never,
      IN_BUDGET_SESSION_ID,
      IndexKeyOrigin.Wire
    );

    expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
    expect(lockedIdentities(tx)).toEqual([
      IN_BUDGET_SESSION_ID,
      IN_BUDGET_SESSION_ID,
    ]);
  });
});

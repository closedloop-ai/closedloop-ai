import { beforeEach, describe, expect, it, vi } from "vitest";
import { resolveDetailIdentityScope } from "../content-hash-identity";
import {
  DETAIL_IDENTITY_AMBIGUOUS_USAGE_FINGERPRINT_EVENT,
  detailIdentityAmbiguityThrottle,
} from "../detail-identity-telemetry";

const { logError } = vi.hoisted(() => ({ logError: vi.fn() }));
vi.mock("@repo/observability/log", () => ({
  log: { error: logError, warn: vi.fn(), info: vi.fn() },
}));

const ORG = "org-iss-10815";
const KIND = "skill";
const USAGE_ONLY_FINGERPRINT = "b".repeat(64);
const OTHER_FAMILY_FINGERPRINT = "c".repeat(64);
const AMBIGUOUS_FINGERPRINT = "d".repeat(64);
const UNKNOWN_FINGERPRINT = "e".repeat(64);
const NAMELESS_FINGERPRINT = "f".repeat(64);
const MIXED_NAMELESS_FINGERPRINT = "a".repeat(64);

const SUBAGENT_KIND = "subagent";
const SUBAGENT_ALIAS_FINGERPRINT = "1".repeat(64);
const SUBAGENT_SOLO_FINGERPRINT = "2".repeat(64);
const LINKED_ONLY_FINGERPRINT = "3".repeat(64);
const COMPOUND_LEGACY_NAME = `notify@${"9".repeat(64)}`;

const USAGE_ROWS: {
  fingerprint: string;
  componentKeyNormalized: string;
  kind?: string;
  linkedOnly?: boolean;
}[] = [
  {
    fingerprint: SUBAGENT_ALIAS_FINGERPRINT,
    componentKeyNormalized: "claude subagent a1b2c3d4",
    kind: SUBAGENT_KIND,
  },
  {
    fingerprint: SUBAGENT_ALIAS_FINGERPRINT,
    componentKeyNormalized: "claude subagent deadbeef",
    kind: SUBAGENT_KIND,
  },
  {
    fingerprint: SUBAGENT_SOLO_FINGERPRINT,
    componentKeyNormalized: "claude subagent feedface",
    kind: SUBAGENT_KIND,
  },
  {
    fingerprint: LINKED_ONLY_FINGERPRINT,
    componentKeyNormalized: "linked-family",
    linkedOnly: true,
  },
  {
    fingerprint: USAGE_ONLY_FINGERPRINT,
    componentKeyNormalized: "portfolio-rebalance",
  },
  {
    fingerprint: OTHER_FAMILY_FINGERPRINT,
    componentKeyNormalized: "cl-produce",
  },
  { fingerprint: AMBIGUOUS_FINGERPRINT, componentKeyNormalized: "deploy" },
  { fingerprint: AMBIGUOUS_FINGERPRINT, componentKeyNormalized: "release" },
  { fingerprint: NAMELESS_FINGERPRINT, componentKeyNormalized: "" },
  { fingerprint: MIXED_NAMELESS_FINGERPRINT, componentKeyNormalized: "" },
  {
    fingerprint: MIXED_NAMELESS_FINGERPRINT,
    componentKeyNormalized: "cl-ci-babysit",
  },
];

function makeDb(kind: string = KIND) {
  const probedArms: ("carried" | "linked")[] = [];
  const usageGroupBy = vi.fn(
    (args: {
      by: string[];
      where: {
        componentKind: string;
        session: { artifact: { organizationId: string } };
        componentVersionHash?: string;
        definitionVersion?: { organizationId: string; definitionHash: string };
      };
    }) => {
      const { where } = args;
      if (
        where.componentKind !== kind ||
        where.session.artifact.organizationId !== ORG
      ) {
        return Promise.resolve([]);
      }
      const carried = where.componentVersionHash;
      const linked =
        where.definitionVersion?.organizationId === ORG
          ? where.definitionVersion.definitionHash
          : undefined;
      probedArms.push(carried === undefined ? "linked" : "carried");
      const wanted = carried ?? linked;
      const distinct = new Set(
        USAGE_ROWS.filter(
          (r) =>
            r.fingerprint === wanted &&
            (r.kind ?? KIND) === kind &&
            Boolean(r.linkedOnly) === (linked !== undefined)
        ).map((r) => r.componentKeyNormalized)
      );
      return Promise.resolve(
        [...distinct].map((componentKeyNormalized) => ({
          componentKeyNormalized,
        }))
      );
    }
  );
  const componentFindFirst = vi.fn(
    (args: {
      where: {
        organizationId: string;
        componentKind: string;
        OR: { componentKey?: { equals: string } }[];
      };
    }) => {
      const probed = args.where.OR.map((arm) => arm.componentKey?.equals).find(
        (v): v is string => typeof v === "string"
      );
      return Promise.resolve(
        probed === COMPOUND_LEGACY_NAME ? { id: "component-legacy" } : null
      );
    }
  );
  return {
    db: {
      agentComponentVersion: { findMany: () => Promise.resolve([]) },
      agentComponent: {
        findMany: () => Promise.resolve([]),
        findFirst: componentFindFirst,
      },
      agentComponentSessionUsage: { groupBy: usageGroupBy },
    } as never,
    usageGroupBy,
    componentFindFirst,
    probedArms,
  };
}

const scopeFor = (
  fingerprint: string,
  legacyKey: string | null = null,
  kind: string = KIND
) =>
  resolveDetailIdentityScope(
    makeDb(kind).db,
    ORG,
    kind,
    fingerprint,
    legacyKey
  );

describe("detail identity for a usage-only fingerprint (ISS-10815)", () => {
  beforeEach(() => {
    logError.mockClear();
    detailIdentityAmbiguityThrottle.clear();
  });

  it("resolves the bare-hash route to the family its usage rows name", async () => {
    const scope = await scopeFor(USAGE_ONLY_FINGERPRINT);

    expect(scope.key).toBe("portfolio-rebalance");
    expect(scope.keys).toEqual(["portfolio-rebalance"]);
    expect(scope.orphanOnly).toBe(false);
    expect(scope.usageContentScope).toBeNull();
  });

  it("resolves a DIFFERENT fingerprint to its own family, not the first one", async () => {
    const scope = await scopeFor(OTHER_FAMILY_FINGERPRINT);

    expect(scope.key).toBe("cl-produce");
    expect(scope.orphanOnly).toBe(false);
  });

  it("refuses to pick an arm when one fingerprint names two families, and counts it", async () => {
    const scope = await scopeFor(AMBIGUOUS_FINGERPRINT);

    expect(scope.key).toBe("");
    expect(scope.orphanOnly).toBe(true);
    expect(logError).toHaveBeenCalledWith(
      DETAIL_IDENTITY_AMBIGUOUS_USAGE_FINGERPRINT_EVENT,
      expect.objectContaining({
        organizationId: ORG,
        kind: KIND,
        fingerprint: AMBIGUOUS_FINGERPRINT,
        matchedKeyCount: 2,
      })
    );
  });

  it("counts nothing when the fingerprint resolves cleanly", async () => {
    await scopeFor(USAGE_ONLY_FINGERPRINT);

    expect(logError).not.toHaveBeenCalled();
  });

  it("keeps the used-only fallback for a fingerprint nothing names", async () => {
    const scope = await scopeFor(UNKNOWN_FINGERPRINT);

    expect(scope.key).toBe("");
    expect(scope.keys).toEqual([]);
    expect(scope.orphanOnly).toBe(true);
    expect(scope.usageContentScope).toEqual({
      fingerprint: UNKNOWN_FINGERPRINT,
      contentHashes: [UNKNOWN_FINGERPRINT],
    });
    expect(logError).not.toHaveBeenCalled();
  });

  it("does not resolve a route from the normalized-key column default", async () => {
    const scope = await scopeFor(NAMELESS_FINGERPRINT);

    expect(scope.key).toBe("");
    expect(scope.orphanOnly).toBe(true);
  });

  it("does not let a nameless row make its own family look ambiguous", async () => {
    const scope = await scopeFor(MIXED_NAMELESS_FINGERPRINT);

    expect(scope.key).toBe("cl-ci-babysit");
    expect(scope.orphanOnly).toBe(false);
    expect(logError).not.toHaveBeenCalled();
  });

  it("refuses a name-qualified id whose name is NOT one of the ambiguous families", async () => {
    const scope = await scopeFor(AMBIGUOUS_FINGERPRINT, "portfolio-rebalance");

    expect(scope.key).toBe("");
    expect(scope.orphanOnly).toBe(true);
    expect(logError).toHaveBeenCalledWith(
      DETAIL_IDENTITY_AMBIGUOUS_USAGE_FINGERPRINT_EVENT,
      expect.objectContaining({ fingerprint: AMBIGUOUS_FINGERPRINT })
    );
  });

  it("resolves a name-qualified id whose name IS one of the ambiguous families", async () => {
    const scope = await scopeFor(AMBIGUOUS_FINGERPRINT, "  ReLeAsE  ");

    expect(scope.key).toBe("release");
    expect(scope.orphanOnly).toBe(false);
  });

  it("falls back to a name-qualified id's own name when the fingerprint proves nothing", async () => {
    const scope = await scopeFor(UNKNOWN_FINGERPRINT, "portfolio-rebalance");

    expect(scope.key).toBe("portfolio-rebalance");
    expect(scope.orphanOnly).toBe(false);
    expect(scope.usageContentScope).toBeNull();
  });

  it("lets the fingerprint outrank a name-qualified id's name when they disagree", async () => {
    const scope = await scopeFor(
      OTHER_FAMILY_FINGERPRINT,
      "portfolio-rebalance"
    );

    expect(scope.key).toBe("cl-produce");
  });

  it("stays silent when a name-qualified id resolves an ambiguous fingerprint", async () => {
    const scope = await scopeFor(AMBIGUOUS_FINGERPRINT, "deploy");

    expect(scope.key).toBe("deploy");
    expect(scope.orphanOnly).toBe(false);
    expect(logError).not.toHaveBeenCalled();
  });

  it("never probes usage for a fingerprint that resolved version rows", async () => {
    const { usageGroupBy, db } = makeDb();
    const versioned = {
      ...(db as object),
      agentComponentVersion: {
        findMany: () =>
          Promise.resolve([
            {
              componentKey: "portfolio-rebalance",
              contentHash: "a".repeat(64),
            },
          ]),
      },
    } as never;

    const scope = await resolveDetailIdentityScope(
      versioned,
      ORG,
      KIND,
      USAGE_ONLY_FINGERPRINT,
      null
    );

    expect(scope.inventoryWhere).toEqual({
      contentHash: { in: ["a".repeat(64)] },
    });
    expect(usageGroupBy).not.toHaveBeenCalled();
  });

  it("probes BOTH hash arms, so a linked-version-only fingerprint still resolves", async () => {
    const { db, usageGroupBy, probedArms } = makeDb();
    const scope = await resolveDetailIdentityScope(
      db,
      ORG,
      KIND,
      LINKED_ONLY_FINGERPRINT,
      null
    );

    expect(scope.key).toBe("linked-family");
    expect(scope.orphanOnly).toBe(false);
    expect(usageGroupBy).toHaveBeenCalledTimes(2);
    expect([...probedArms].sort()).toEqual(["carried", "linked"]);
  });

  it("folds instance-unique subagent aliases into the one identity the list publishes", async () => {
    const scope = await scopeFor(
      SUBAGENT_ALIAS_FINGERPRINT,
      null,
      SUBAGENT_KIND
    );

    expect(scope.key).toBe("general-purpose");
    expect(scope.keys).toEqual(["general-purpose"]);
    expect(scope.orphanOnly).toBe(false);
    expect(logError).not.toHaveBeenCalled();
  });

  it("resolves a lone subagent alias to the rolled-up name, not the raw instance", async () => {
    const scope = await scopeFor(
      SUBAGENT_SOLO_FINGERPRINT,
      null,
      SUBAGENT_KIND
    );

    expect(scope.key).toBe("general-purpose");
  });

  it("resolves a legacy component NAMED `<name>@<64 hex>` as itself, not as a split", async () => {
    const { db, componentFindFirst, usageGroupBy } = makeDb();
    const scope = await resolveDetailIdentityScope(
      db,
      ORG,
      KIND,
      "9".repeat(64),
      "notify"
    );

    expect(scope.key).toBe(COMPOUND_LEGACY_NAME);
    expect(scope.keys).toEqual([COMPOUND_LEGACY_NAME]);
    expect(scope.orphanOnly).toBe(false);
    expect(scope.usageContentScope).toBeNull();
    expect(componentFindFirst).toHaveBeenCalled();
    expect(usageGroupBy).not.toHaveBeenCalled();
  });

  it("falls through to the fingerprint ladder when no such compound name is installed", async () => {
    const scope = await scopeFor(USAGE_ONLY_FINGERPRINT, "portfolio-rebalance");

    expect(scope.key).toBe("portfolio-rebalance");
    expect(scope.orphanOnly).toBe(false);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@repo/database")>();
  return { ...actual, withDb: Object.assign(vi.fn(), { tx: vi.fn() }) };
});

vi.mock("@/app/settings/pensero/pensero-rollout-feature", () => ({
  isPenseroIntegrationRolloutEnabled: vi.fn(),
}));

import {
  DeliveryContributorRole,
  DeliveryPointProvider,
  Prisma,
  withDb,
} from "@repo/database";
import { isPenseroIntegrationRolloutEnabled } from "@/app/settings/pensero/pensero-rollout-feature";
// biome-ignore lint/performance/noNamespaceImport: the module's export set IS the contract under test — the gate is only as good as the absence of a second, ungated door, and a named-import list would restate the thing being verified.
import * as readModule from "../delivery-point-read";
import { readPenseroBranchDeliveryPoints } from "../delivery-point-read";

const ORG = "org-1";
const FOREIGN_ORG = "org-2";

const IDENTITY = { userId: "user-1", clerkUserId: "clerk-1" };

const BRANCH_4228 = "art-branch-4228";
const BRANCH_ROLES = "art-branch-roles";
const BRANCH_ZERO = "art-branch-9001";
const BRANCH_CONTRADICTED = "art-branch-5150";
const BRANCH_NO_ROWS = "art-branch-empty";

const INTERACTION_4228 = "pensero:interaction:4228";
const INTERACTION_ROLES = "pensero:interaction:roles";
const CONTRADICTED_INTERACTION = "pensero:interaction:5150";

type StoredRow = {
  id: string;
  organizationId: string;
  provider: string;
  role: DeliveryContributorRole;
  points: Prisma.Decimal;
  branchArtifactId: string | null;
  providerInteractionId: string | null;
  deliveredOn: Date;
};

function row(
  id: string,
  role: DeliveryContributorRole,
  points: string,
  branchArtifactId: string | null,
  providerInteractionId: string | null,
  deliveredOn: Date = DELIVERED_ON
): StoredRow {
  return {
    id,
    organizationId: ORG,
    provider: DeliveryPointProvider.PENSERO,
    role,
    points: new Prisma.Decimal(points),
    branchArtifactId,
    providerInteractionId,
    deliveredOn,
  };
}

const DELIVERED_ON = new Date("2026-03-15T00:00:00.000Z");
const CREATOR_DELIVERED_ON = new Date("2026-01-20T00:00:00.000Z");
const MARCH = {
  start: new Date("2026-03-01T00:00:00.000Z"),
  end: new Date("2026-03-31T23:59:59.999Z"),
};

const STORED_ROWS: StoredRow[] = [
  row(
    "dp-creator-4228",
    DeliveryContributorRole.CREATOR,
    "12.5",
    null,
    INTERACTION_4228,
    CREATOR_DELIVERED_ON
  ),
  row(
    "dp-reviewer-a-4228",
    DeliveryContributorRole.REVIEWER,
    "4.2",
    BRANCH_4228,
    INTERACTION_4228
  ),
  row(
    "dp-reviewer-b-4228",
    DeliveryContributorRole.REVIEWER,
    "2.3",
    BRANCH_4228,
    INTERACTION_4228
  ),
  row(
    "dp-assignee-4228",
    DeliveryContributorRole.ASSIGNEE,
    "0.7",
    BRANCH_4228,
    INTERACTION_4228
  ),
  row(
    "dp-other-4228",
    DeliveryContributorRole.OTHER,
    "0.3",
    BRANCH_4228,
    INTERACTION_4228
  ),

  row(
    "dp-role-creator",
    DeliveryContributorRole.CREATOR,
    "5.5",
    BRANCH_ROLES,
    INTERACTION_ROLES
  ),
  row(
    "dp-role-reviewer",
    DeliveryContributorRole.REVIEWER,
    "3.25",
    BRANCH_ROLES,
    INTERACTION_ROLES
  ),
  row(
    "dp-role-assignee",
    DeliveryContributorRole.ASSIGNEE,
    "1.5",
    BRANCH_ROLES,
    INTERACTION_ROLES
  ),
  row(
    "dp-role-other",
    DeliveryContributorRole.OTHER,
    "0.75",
    BRANCH_ROLES,
    INTERACTION_ROLES
  ),

  row(
    "dp-zero-9001",
    DeliveryContributorRole.CREATOR,
    "0",
    BRANCH_ZERO,
    "pensero:interaction:9001"
  ),

  row(
    "dp-a-5150",
    DeliveryContributorRole.REVIEWER,
    "3",
    BRANCH_CONTRADICTED,
    CONTRADICTED_INTERACTION
  ),
  row(
    "dp-b-5150",
    DeliveryContributorRole.REVIEWER,
    "2",
    "art-branch-elsewhere",
    CONTRADICTED_INTERACTION
  ),
  row(
    "dp-creator-5150",
    DeliveryContributorRole.CREATOR,
    "9",
    null,
    CONTRADICTED_INTERACTION
  ),

  {
    ...row(
      "dp-foreign-4228",
      DeliveryContributorRole.CREATOR,
      "999",
      BRANCH_4228,
      INTERACTION_4228
    ),
    organizationId: FOREIGN_ORG,
  },
];

type DeliveryPointWhere = {
  organizationId?: string;
  provider?: string;
  branchArtifactId?: { in: string[] };
  providerInteractionId?: { in: string[] };
};

let whereClauses: DeliveryPointWhere[] = [];

const MODELLED_PREDICATES = new Set([
  "organizationId",
  "provider",
  "branchArtifactId",
  "providerInteractionId",
]);

function inList(value: string | null, clause?: { in: string[] }): boolean {
  if (clause === undefined) {
    return true;
  }
  return value !== null && clause.in.includes(value);
}

function matches(candidate: StoredRow, where: DeliveryPointWhere): boolean {
  const orgOk =
    where.organizationId === undefined ||
    candidate.organizationId === where.organizationId;
  const providerOk =
    where.provider === undefined || candidate.provider === where.provider;
  return (
    orgOk &&
    providerOk &&
    inList(candidate.branchArtifactId, where.branchArtifactId) &&
    inList(candidate.providerInteractionId, where.providerInteractionId)
  );
}

function makeFakeDb(rows: StoredRow[]) {
  return {
    deliveryPoint: {
      findMany: ({ where }: { where: DeliveryPointWhere }) => {
        whereClauses.push(where);
        for (const key of Object.keys(where)) {
          if (!MODELLED_PREDICATES.has(key)) {
            throw new Error(`fake db does not model predicate "${key}"`);
          }
        }
        const selected = rows
          .filter((candidate) => matches(candidate, where))
          .map((match) => ({
            id: match.id,
            points: match.points,
            branchArtifactId: match.branchArtifactId,
            providerInteractionId: match.providerInteractionId,
            deliveredOn: match.deliveredOn,
          }));
        return Promise.resolve(selected);
      },
    },
  };
}

let txOptions: { isolationLevel?: string; timeout?: number }[] = [];

function installDb(rows: StoredRow[] = STORED_ROWS): void {
  const db = makeFakeDb(rows);
  vi.mocked(withDb).mockImplementation((callback) =>
    Promise.resolve(callback(db as never))
  );
  vi.mocked(withDb.tx).mockImplementation((callback, options) => {
    txOptions.push(options ?? {});
    return Promise.resolve(callback(db as never));
  });
}

describe("readPenseroBranchDeliveryPoints", () => {
  beforeEach(() => {
    whereClauses = [];
    txOptions = [];
    vi.clearAllMocks();
    vi.mocked(isPenseroIntegrationRolloutEnabled).mockResolvedValue(true);
    installDb();
  });

  it("sums an interaction whose shares span two delivery windows exactly once", async () => {
    const read = await readPenseroBranchDeliveryPoints(IDENTITY, ORG, [
      BRANCH_4228,
    ]);

    const branch = read?.byBranchArtifactId.get(BRANCH_4228);
    expect(branch?.points.toString()).toBe("20");
    expect(branch?.interactionCount).toBe(1);
    expect(branch?.rowCount).toBe(5);
    expect(read?.attributedPoints?.toString()).toBe("20");
  });

  it("resolves from the earlier window and sums only the requested one", async () => {
    const march = await readPenseroBranchDeliveryPoints(
      IDENTITY,
      ORG,
      [BRANCH_4228],
      MARCH
    );

    expect(march?.byBranchArtifactId.get(BRANCH_4228)?.points.toString()).toBe(
      "7.5"
    );
    expect(march?.byBranchArtifactId.get(BRANCH_4228)?.rowCount).toBe(4);
    expect(march?.byBranchArtifactId.get(BRANCH_4228)?.interactionCount).toBe(
      1
    );
    expect(whereClauses.some((clause) => "deliveredOn" in clause)).toBe(false);
  });

  it("sums all four roles' shares, and dedups when every row is already anchored", async () => {
    const read = await readPenseroBranchDeliveryPoints(IDENTITY, ORG, [
      BRANCH_ROLES,
    ]);

    expect(read?.byBranchArtifactId.get(BRANCH_ROLES)?.points.toString()).toBe(
      "11"
    );
    expect(read?.byBranchArtifactId.get(BRANCH_ROLES)?.rowCount).toBe(4);
    expect(read?.byBranchArtifactId.get(BRANCH_ROLES)?.interactionCount).toBe(
      1
    );
  });

  it("reads both passes inside ONE repeatable-read snapshot", async () => {
    await readPenseroBranchDeliveryPoints(IDENTITY, ORG, [BRANCH_4228]);

    expect(withDb.tx).toHaveBeenCalledTimes(1);
    expect(withDb).not.toHaveBeenCalled();
    expect(txOptions).toEqual([
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: 30_000,
      },
    ]);
  });

  it("reports a measured zero as zero, and an unpopulated branch as no data", async () => {
    const measured = await readPenseroBranchDeliveryPoints(IDENTITY, ORG, [
      BRANCH_ZERO,
    ]);
    const absent = await readPenseroBranchDeliveryPoints(IDENTITY, ORG, [
      BRANCH_NO_ROWS,
    ]);

    expect(measured?.attributedPoints?.toString()).toBe("0");
    expect(
      measured?.byBranchArtifactId.get(BRANCH_ZERO)?.points.toString()
    ).toBe("0");
    expect(absent?.attributedPoints).toBeNull();
    expect(absent?.byBranchArtifactId.size).toBe(0);
    expect(absent?.unattributed.rowCount).toBe(0);
  });

  it("reads an empty table as no data rather than as zero points", async () => {
    installDb([]);

    const read = await readPenseroBranchDeliveryPoints(IDENTITY, ORG, [
      BRANCH_4228,
      BRANCH_ZERO,
    ]);

    expect(read).not.toBeNull();
    expect(read?.attributedPoints).toBeNull();
    expect(read?.byBranchArtifactId.size).toBe(0);
    expect(read?.unattributed.rowCount).toBe(0);
  });

  it("neither sums nor discards an interaction whose rows name two branches", async () => {
    const read = await readPenseroBranchDeliveryPoints(IDENTITY, ORG, [
      BRANCH_CONTRADICTED,
    ]);

    expect(read?.byBranchArtifactId.has(BRANCH_CONTRADICTED)).toBe(false);
    expect(read?.attributedPoints).toBeNull();
    expect(read?.unattributed.rowCount).toBe(3);
    expect(read?.unattributed.interactionIds).toEqual([
      CONTRADICTED_INTERACTION,
    ]);
  });

  it("excludes another tenant's rows from this organization's numerator", async () => {
    const read = await readPenseroBranchDeliveryPoints(IDENTITY, ORG, [
      BRANCH_4228,
    ]);

    expect(read?.attributedPoints?.toString()).toBe("20");
  });

  it("scopes every query to the organization and to the Pensero provider", async () => {
    await readPenseroBranchDeliveryPoints(IDENTITY, ORG, [BRANCH_4228]);

    expect(whereClauses.length).toBeGreaterThan(0);
    for (const where of whereClauses) {
      expect(where.organizationId).toBe(ORG);
      expect(where.provider).toBe(DeliveryPointProvider.PENSERO);
    }
  });

  it("refuses to read for a principal outside the pensero-integration rollout", async () => {
    vi.mocked(isPenseroIntegrationRolloutEnabled).mockResolvedValue(false);

    const read = await readPenseroBranchDeliveryPoints(IDENTITY, ORG, [
      BRANCH_4228,
    ]);

    expect(read).toBeNull();
    expect(withDb).not.toHaveBeenCalled();
    expect(withDb.tx).not.toHaveBeenCalled();
  });

  it("evaluates the rollout gate against the requesting principal", async () => {
    await readPenseroBranchDeliveryPoints(IDENTITY, ORG, [BRANCH_4228]);

    expect(isPenseroIntegrationRolloutEnabled).toHaveBeenCalledWith(IDENTITY);
  });

  it("exposes no ungated read a caller could use to bypass the rollout gate", () => {
    expect(Object.keys(readModule).sort()).toEqual([
      "readPenseroBranchDeliveryPoints",
    ]);
  });

  it("issues no query at all when no branches are requested", async () => {
    const read = await readPenseroBranchDeliveryPoints(IDENTITY, ORG, []);

    expect(read?.attributedPoints).toBeNull();
    expect(withDb).not.toHaveBeenCalled();
    expect(withDb.tx).not.toHaveBeenCalled();
  });
});

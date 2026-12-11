import { describe, expect, it, vi } from "vitest";
import type { AgentSessionUpsertTx } from "../records";
import { bindParameterChunkSize } from "../write-chunking";
import { ensureInternalBranchActivityTargets } from "./internal-branch-target";
import type { SessionBranchRepositoryAuthority } from "./repository-authority";

const ORGANIZATION_ID = "11111111-1111-4111-8111-111111111111";
const REPO_FULL_NAME = "acme/web";
const UPPER_BRANCH = "Zeta";
const LOWER_BRANCH = "alpha";

const RESOLVED_AUTHORITY: SessionBranchRepositoryAuthority = {
  repositoryId: null,
  authorities: [],
  identitySources: new Set(),
};
const LOOKUP_CHUNK = bindParameterChunkSize(2, 1);
const ARTIFACT_INSERT_CHUNK = bindParameterChunkSize(17, 0);
const BRANCH_DETAIL_INSERT_CHUNK = bindParameterChunkSize(50, 0);

describe("internal branch activity target lock acquisition (ISS-8780)", () => {
  it("takes one lock per key, in lock-key order, ahead of the writes", async () => {
    expect(
      [UPPER_BRANCH, LOWER_BRANCH].sort()[0] ===
        [UPPER_BRANCH, LOWER_BRANCH].sort((left, right) =>
          left.localeCompare(right)
        )[0]
    ).toBe(false);

    const { tx, executeRaw, order } = buildTxDouble();

    await ensureInternalBranchActivityTargets(tx, {
      organizationId: ORGANIZATION_ID,
      targets: [
        branchTarget(REPO_FULL_NAME, LOWER_BRANCH),
        branchTarget(REPO_FULL_NAME, UPPER_BRANCH),
      ],
    });

    const lockKeys = executeRaw.mock.calls.map((call) => call[1] as string);
    expect(lockKeys).toHaveLength(2);
    expect(lockKeys[0].endsWith(`:${UPPER_BRANCH}`)).toBe(true);
    expect(lockKeys[1].endsWith(`:${LOWER_BRANCH}`)).toBe(true);
    for (const call of executeRaw.mock.calls) {
      expect((call[0] as readonly string[]).join("")).toContain(
        "pg_advisory_xact_lock"
      );
    }
    expect(order.indexOf("branchDetail.findMany")).toBeGreaterThan(
      order.lastIndexOf("$executeRaw")
    );
  });
});

describe("internal branch activity target materialization width (ISS-9860)", () => {
  it("splits the recheck, both inserts, and the re-read at the bind budget for more targets than one statement holds", async () => {
    const targetCount = LOOKUP_CHUNK + 1;
    const { tx, findMany, artifactCreateMany, branchDetailCreateMany } =
      buildWideTxDouble();

    const resolved = await ensureInternalBranchActivityTargets(tx, {
      organizationId: ORGANIZATION_ID,
      targets: Array.from({ length: targetCount }, (_, index) =>
        branchTarget(REPO_FULL_NAME, `feat/wide-${index}`)
      ),
    });

    const readChunks = Math.ceil(targetCount / LOOKUP_CHUNK);
    expect(findMany).toHaveBeenCalledTimes(2 * readChunks);
    for (const [args] of findMany.mock.calls) {
      expect(args.where.OR.length).toBeLessThanOrEqual(LOOKUP_CHUNK);
    }
    expect(artifactCreateMany).toHaveBeenCalledTimes(
      Math.ceil(targetCount / ARTIFACT_INSERT_CHUNK)
    );
    for (const [args] of artifactCreateMany.mock.calls) {
      expect(args.data.length).toBeLessThanOrEqual(ARTIFACT_INSERT_CHUNK);
    }
    expect(branchDetailCreateMany).toHaveBeenCalledTimes(
      Math.ceil(targetCount / BRANCH_DETAIL_INSERT_CHUNK)
    );
    for (const [args] of branchDetailCreateMany.mock.calls) {
      expect(args.data.length).toBeLessThanOrEqual(BRANCH_DETAIL_INSERT_CHUNK);
    }
    expect(resolved.size).toBe(targetCount);
    const minted = new Set(
      branchDetailCreateMany.mock.calls.flatMap(([args]) =>
        args.data.map((row) => row.artifactId)
      )
    );
    expect(minted.size).toBe(targetCount);
    for (const artifactId of resolved.values()) {
      expect(minted.has(artifactId)).toBe(true);
    }
  });
});

describe("internal branch activity target filing (ISS-13749)", () => {
  it("creates every target Branch artifact unfiled", async () => {
    const { tx, artifactCreateMany } = buildWideTxDouble();

    await ensureInternalBranchActivityTargets(tx, {
      organizationId: ORGANIZATION_ID,
      targets: [branchTarget(REPO_FULL_NAME, "feat/unfiled")],
    });

    const rows = artifactCreateMany.mock.calls.flatMap(([args]) => args.data);
    expect(rows).toHaveLength(1);
    for (const row of rows) {
      expect(row).not.toHaveProperty("projectId");
      expect(row).not.toHaveProperty("project");
    }
  });
});

function branchTarget(repositoryFullName: string, branchName: string) {
  return {
    repositoryAuthority: RESOLVED_AUTHORITY,
    repositoryFullName,
    branchName,
  };
}

function buildTxDouble() {
  const order: string[] = [];
  let created: {
    artifactId: string;
    repositoryFullName: string;
    branchName: string;
  }[] = [];
  const executeRaw = vi.fn((..._args: unknown[]) => {
    order.push("$executeRaw");
    return Promise.resolve(0);
  });
  const findMany = vi.fn(() => {
    order.push("branchDetail.findMany");
    return Promise.resolve(
      order.includes("branchDetail.createMany") ? created : []
    );
  });
  const tx = {
    $executeRaw: executeRaw,
    artifact: {
      createMany: vi.fn(() => Promise.resolve({ count: created.length })),
      deleteMany: vi.fn(() => Promise.resolve({ count: 0 })),
    },
    branchDetail: {
      findMany,
      createMany: vi.fn((args: { data: typeof created }) => {
        order.push("branchDetail.createMany");
        created = args.data.map((row) => ({
          artifactId: row.artifactId,
          repositoryFullName: row.repositoryFullName,
          branchName: row.branchName,
        }));
        return Promise.resolve({ count: created.length });
      }),
    },
  } as unknown as AgentSessionUpsertTx;
  return { tx, executeRaw, order };
}

type CreatedBranchDetailRow = {
  artifactId: string;
  repositoryFullName: string;
  branchName: string;
};

function buildWideTxDouble() {
  const createdByIdentity = new Map<string, CreatedBranchDetailRow>();
  const findMany = vi.fn(
    (args: {
      where: { OR: { repositoryFullName: string; branchName: string }[] };
    }) =>
      Promise.resolve(
        args.where.OR.flatMap((arm) => {
          const row = createdByIdentity.get(
            `${arm.repositoryFullName}\u0000${arm.branchName}`
          );
          return row ? [row] : [];
        })
      )
  );
  const artifactCreateMany = vi.fn((args: { data: { id: string }[] }) =>
    Promise.resolve({ count: args.data.length })
  );
  const branchDetailCreateMany = vi.fn(
    (args: { data: CreatedBranchDetailRow[] }) => {
      for (const row of args.data) {
        createdByIdentity.set(
          `${row.repositoryFullName}\u0000${row.branchName}`,
          {
            artifactId: row.artifactId,
            repositoryFullName: row.repositoryFullName,
            branchName: row.branchName,
          }
        );
      }
      return Promise.resolve({ count: args.data.length });
    }
  );
  const tx = {
    $executeRaw: vi.fn((..._args: unknown[]) => Promise.resolve(0)),
    artifact: {
      createMany: artifactCreateMany,
      deleteMany: vi.fn(() => Promise.resolve({ count: 0 })),
    },
    branchDetail: { findMany, createMany: branchDetailCreateMany },
  } as unknown as AgentSessionUpsertTx;
  return { tx, findMany, artifactCreateMany, branchDetailCreateMany };
}

import { GitHubInstallationStatus } from "@repo/api/src/types/github";
import {
  GITHUB_SOURCE_ACCESS_BATCH_MAX,
  githubSourceAccessRequestSchema,
} from "@repo/api/src/types/github-source-access";
import type * as database from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { statusIds } from "@/__tests__/support/integrations/github/status-mapping.test-fixtures";

const state = vi.hoisted(() => ({ rows: [] as AccessRow[], query: vi.fn() }));
vi.mock("@repo/database", async (original) => {
  const actual = await original<typeof database>();
  const db = {
    gitHubIssueMirror: {
      findMany: (query: { where: AccessWhere }) => {
        state.query(query);
        return Promise.resolve(
          state.rows
            .filter((row) => matches(row, query.where))
            .map((row) => ({ artifactId: row.artifactId }))
        );
      },
    },
  };
  return { ...actual, withDb: (fn: (db: unknown) => unknown) => fn(db) };
});

import { githubSourceAccessService as service } from "./service";

beforeEach(() => {
  state.rows = [row(statusIds.artifact)];
});
describe("explicit GitHub source access decisions", () => {
  it("does not confuse a short listing, missing ID or ordinary native document with a source denial", async () => {
    expect(
      await service.read(statusIds.organization, {
        artifactIds: [statusIds.project, statusIds.artifact],
      })
    ).toEqual({ restrictedArtifactIds: [] });
  });
  it("returns only known restricted mirrors in the authenticated organization", async () => {
    state.rows = [
      row(statusIds.artifact, { lost: true }),
      row(statusIds.project, {
        lost: true,
        organizationId: statusIds.foreignOrganization,
      }),
    ];
    expect(
      await service.read(statusIds.organization, {
        artifactIds: [statusIds.artifact, statusIds.project],
      })
    ).toEqual({ restrictedArtifactIds: [statusIds.artifact] });
  });
  it("treats repository removal and installation suspension as access restrictions", async () => {
    state.rows = [
      row(statusIds.artifact, { removed: true }),
      row(statusIds.project, { active: false }),
    ];
    expect(
      (
        await service.read(statusIds.organization, {
          artifactIds: [statusIds.artifact, statusIds.project],
        })
      ).restrictedArtifactIds
    ).toEqual([statusIds.artifact, statusIds.project]);
  });
  it("explicitly denies an unclaimed ACTIVE installation", async () => {
    const unclaimed = row(statusIds.artifact);
    unclaimed.repository.installation.organizationId = null;
    state.rows = [unclaimed];
    expect(
      await service.read(statusIds.organization, {
        artifactIds: [statusIds.artifact],
      })
    ).toEqual({ restrictedArtifactIds: [statusIds.artifact] });
  });
  it("does not turn admin disable-retain into access revocation", async () => {
    expect(
      await service.read(statusIds.organization, {
        artifactIds: [statusIds.artifact],
      })
    ).toEqual({ restrictedArtifactIds: [] });
    expect(JSON.stringify(state.query.mock.calls[0])).not.toContain(
      '"enabled"'
    );
  });
  it("keeps 500 candidate IDs to one bounded ID-only query", async () => {
    const ids = Array.from(
      { length: GITHUB_SOURCE_ACCESS_BATCH_MAX },
      (_, index) =>
        `00000000-0000-4000-8000-${String(index + 100).padStart(12, "0")}`
    );
    await service.read(statusIds.organization, { artifactIds: ids });
    expect(state.query).toHaveBeenCalledOnce();
    expect(state.query.mock.calls[0]![0]).toMatchObject({
      select: { artifactId: true },
    });
    expect(
      githubSourceAccessRequestSchema.safeParse({ artifactIds: ids }).success
    ).toBe(true);
    expect(
      githubSourceAccessRequestSchema.safeParse({
        artifactIds: [...ids, statusIds.artifact],
      }).success
    ).toBe(false);
  });
  it("rejects malformed or empty candidate lists at the API boundary", () => {
    expect(
      githubSourceAccessRequestSchema.safeParse({ artifactIds: [] }).success
    ).toBe(false);
    expect(
      githubSourceAccessRequestSchema.safeParse({ artifactIds: ["not-an-id"] })
        .success
    ).toBe(false);
  });
});

type AccessRow = {
  artifactId: string;
  organizationId: string;
  sourceAccessLostAt: Date | null;
  repository: {
    removedAt: Date | null;
    installation: { organizationId: string | null; status: string };
  };
};
type AccessWhere = {
  OR?: AccessWhere[];
  repository?: { installation?: { organizationId?: string | null } };
  organizationId?: string;
  artifactId?: { in: string[] };
  artifact?: { organizationId?: string };
  NOT?: {
    organizationId?: string;
    sourceAccessLostAt?: null;
    repository?: {
      removedAt?: null;
      installation?: { organizationId?: string; status?: string };
    };
  };
};
function row(
  artifactId: string,
  options: {
    organizationId?: string;
    lost?: boolean;
    removed?: boolean;
    active?: boolean;
  } = {}
): AccessRow {
  const organizationId = options.organizationId ?? statusIds.organization;
  return {
    artifactId,
    organizationId,
    sourceAccessLostAt: options.lost ? new Date() : null,
    repository: {
      removedAt: options.removed ? new Date() : null,
      installation: {
        organizationId,
        status:
          options.active === false
            ? GitHubInstallationStatus.Suspended
            : GitHubInstallationStatus.Active,
      },
    },
  };
}
function matches(row: AccessRow, where: AccessWhere) {
  if (
    where.organizationId !== undefined &&
    row.organizationId !== where.organizationId
  ) {
    return false;
  }
  if (
    where.artifact?.organizationId !== undefined &&
    row.organizationId !== where.artifact.organizationId
  ) {
    return false;
  }
  if (where.artifactId && !where.artifactId.in.includes(row.artifactId)) {
    return false;
  }
  if (where.OR && !where.OR.some((clause) => matches(row, clause))) {
    return false;
  }
  if (
    where.repository?.installation?.organizationId !== undefined &&
    where.repository.installation.organizationId !==
      row.repository.installation.organizationId
  ) {
    return false;
  }
  const denied = where.NOT;
  if (!denied) {
    return true;
  }
  const visible =
    (denied.organizationId === undefined ||
      denied.organizationId === row.organizationId) &&
    (denied.sourceAccessLostAt === undefined ||
      row.sourceAccessLostAt === denied.sourceAccessLostAt) &&
    (denied.repository?.removedAt === undefined ||
      row.repository.removedAt === denied.repository.removedAt) &&
    (denied.repository?.installation?.organizationId === undefined ||
      row.repository.installation.organizationId ===
        denied.repository.installation.organizationId) &&
    (denied.repository?.installation?.status === undefined ||
      row.repository.installation.status ===
        denied.repository.installation.status);
  return !visible;
}

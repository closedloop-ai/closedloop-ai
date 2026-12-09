import { describe, expect, it, vi } from "vitest";
import { LINK_BRANCH_QUERY_CHUNK_SIZE } from "@/lib/session-pr-links-chunking";
import {
  ForeignOrganizationSession,
  ForeignOrganizationSessionError,
  logicalSessionCopies,
} from "./session-allocation-copies";

type Row = {
  artifactId: string;
  harness: string;
  externalSessionId: string;
  artifact: { createdById: string | null };
  canonicalCopyId?: string | null;
  organizationId?: string;
};
type FindManyArgs = {
  where: {
    artifactId?: { in: string[] };
    externalSessionId?: { in: string[] };
    OR?: unknown;
    canonicalCopyId?: { in: string[] };
    organizationId?: { not: string };
    artifact?: { organizationId: string };
  };
};

const rows: Row[] = [];
const findMany = vi.fn(async ({ where }: FindManyArgs) =>
  rows.filter((row) => {
    const foreignOnly = where.organizationId?.not;
    if (foreignOnly !== undefined) {
      return (
        (row.organizationId ?? "org") !== foreignOnly &&
        (where.artifactId?.in.includes(row.artifactId) ||
          (row.canonicalCopyId !== undefined &&
            row.canonicalCopyId !== null &&
            where.canonicalCopyId?.in.includes(row.canonicalCopyId)))
      );
    }
    if (
      where.artifact &&
      (row.organizationId ?? "org") !== where.artifact.organizationId
    ) {
      return false;
    }
    return (
      where.artifactId?.in.includes(row.artifactId) ??
      where.externalSessionId?.in.includes(row.externalSessionId) ??
      false
    );
  })
);
vi.mock("@repo/database", () => ({
  withDb: (fn: (db: unknown) => unknown) => fn({ sessionDetail: { findMany } }),
}));

describe("logicalSessionCopies", () => {
  it("chunks every read on the shared bind bound and matches copies on the full identity", async () => {
    const sessionIds = Array.from(
      { length: LINK_BRANCH_QUERY_CHUNK_SIZE + 1 },
      (_, index) => `session-${index}`
    );
    rows.push(
      ...sessionIds.map((artifactId, index) => ({
        artifactId,
        harness: "claude",
        externalSessionId: `external-${index}`,
        artifact: { createdById: "owner" },
      })),
      {
        artifactId: "copy-of-0",
        harness: "claude",
        externalSessionId: "external-0",
        artifact: { createdById: "owner" },
      },
      {
        artifactId: "other-owner-0",
        harness: "claude",
        externalSessionId: "external-0",
        artifact: { createdById: "someone-else" },
      },
      {
        artifactId: "other-harness-0",
        harness: "codex",
        externalSessionId: "external-0",
        artifact: { createdById: "owner" },
      }
    );

    const copies = await logicalSessionCopies("org", sessionIds);

    expect(copies.get("session-0")).toEqual(["session-0", "copy-of-0"]);
    expect(copies.get("session-1")).toEqual(["session-1"]);
    expect(copies.size).toBe(sessionIds.length);
    expect(findMany).toHaveBeenCalledTimes(6);
    for (const [{ where }] of findMany.mock.calls) {
      expect(where.OR).toBeUndefined();
      const ids =
        where.artifactId?.in ??
        where.externalSessionId?.in ??
        where.canonicalCopyId?.in ??
        [];
      expect(ids.length).toBeGreaterThan(0);
      expect(ids.length).toBeLessThanOrEqual(LINK_BRANCH_QUERY_CHUNK_SIZE);
    }
  });

  describe("across organizations", () => {
    const own = {
      harness: "claude",
      externalSessionId: "external-own",
      artifact: { createdById: "owner" },
    };

    it("raises when a requested session's record is in another organization", async () => {
      rows.length = 0;
      rows.push({
        ...own,
        artifactId: "foreign-writer",
        organizationId: "other",
      });

      const failure = await logicalSessionCopies("org", [
        "foreign-writer",
      ]).catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(ForeignOrganizationSessionError);
      expect(failure).toMatchObject({
        reason: ForeignOrganizationSession.Record,
      });
    });

    it("raises when a record in another organization points at a requested session", async () => {
      rows.length = 0;
      rows.push(
        { ...own, artifactId: "mine" },
        {
          ...own,
          artifactId: "foreign-copy",
          canonicalCopyId: "mine",
          organizationId: "other",
        }
      );

      await expect(logicalSessionCopies("org", ["mine"])).rejects.toMatchObject(
        {
          reason: ForeignOrganizationSession.CopyPointer,
        }
      );
    });

    it("raises when a requested session points at a record in another organization", async () => {
      rows.length = 0;
      rows.push(
        { ...own, artifactId: "mine", canonicalCopyId: "foreign-canonical" },
        { ...own, artifactId: "foreign-canonical", organizationId: "other" }
      );

      await expect(logicalSessionCopies("org", ["mine"])).rejects.toMatchObject(
        {
          reason: ForeignOrganizationSession.CopyPointer,
        }
      );
    });

    it("reads a same-organization copy pointer", async () => {
      rows.length = 0;
      rows.push(
        { ...own, artifactId: "mine" },
        { ...own, artifactId: "sibling", canonicalCopyId: "mine" }
      );

      const copies = await logicalSessionCopies("org", ["mine"]);

      expect(copies.get("mine")).toEqual(["mine", "sibling"]);
    });
  });
});

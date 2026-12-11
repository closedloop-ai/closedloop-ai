import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import { BranchStatus } from "@repo/api/src/types/branch";
import {
  ArtifactRefMethod,
  SessionArtifactLinkKind,
} from "@repo/api/src/types/session-artifact-link";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import {
  SessionPrLinkAudience,
  sessionLinkedPopulationArms,
  sessionPrLinkWhere,
} from "./session-pr-links";
import {
  metricSessionPrLinkSql,
  sessionLinkedPopulationLinkSql,
} from "./session-pr-links-sql";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;
const TIMEOUT_MS = 20_000;

const LINK_FIXTURES: Record<
  string,
  { linkType: LinkType; metadata: Prisma.InputJsonValue | null }
> = {
  scalarSessionPr: {
    linkType: LinkType.RelatesTo,
    metadata: { linkKind: SessionArtifactLinkKind.SessionPr },
  },
  sessionPrOnProduces: {
    linkType: LinkType.Produces,
    metadata: { linkKind: SessionArtifactLinkKind.SessionPr },
  },
  prSetInArray: {
    linkType: LinkType.RelatesTo,
    metadata: {
      linkKind: SessionArtifactLinkKind.SessionBranch,
      linkKinds: [
        SessionArtifactLinkKind.SessionBranch,
        SessionArtifactLinkKind.SessionPrSet,
      ],
    },
  },
  prSetAsScalarKinds: {
    linkType: LinkType.RelatesTo,
    metadata: { linkKinds: SessionArtifactLinkKind.SessionPrSet },
  },
  proseSessionPr: {
    linkType: LinkType.RelatesTo,
    metadata: { linkKind: SessionArtifactLinkKind.SessionPrProse },
  },
  branchNoMethod: {
    linkType: LinkType.RelatesTo,
    metadata: { linkKind: SessionArtifactLinkKind.SessionBranch },
  },
  branchInKindsArray: {
    linkType: LinkType.RelatesTo,
    metadata: { linkKinds: [SessionArtifactLinkKind.SessionBranch] },
  },
  branchNullMethod: {
    linkType: LinkType.RelatesTo,
    metadata: { linkKind: SessionArtifactLinkKind.SessionBranch, method: null },
  },
  branchCommandMethod: {
    linkType: LinkType.RelatesTo,
    metadata: {
      linkKind: SessionArtifactLinkKind.SessionBranch,
      method: ArtifactRefMethod.GitCommand,
    },
  },
  branchPrProseMethod: {
    linkType: LinkType.RelatesTo,
    metadata: {
      linkKind: SessionArtifactLinkKind.SessionBranch,
      method: ArtifactRefMethod.PrMentionInProse,
    },
  },
  branchBranchProseMethod: {
    linkType: LinkType.RelatesTo,
    metadata: {
      linkKind: SessionArtifactLinkKind.SessionBranch,
      method: ArtifactRefMethod.BranchMentionInProse,
    },
  },
  branchOnProduces: {
    linkType: LinkType.Produces,
    metadata: { linkKind: SessionArtifactLinkKind.SessionBranch },
  },
  emptyObject: { linkType: LinkType.RelatesTo, metadata: {} },
  noMetadata: { linkType: LinkType.RelatesTo, metadata: null },
};

describeIfDb("session-link SQL twins (ISS-13034)", () => {
  async function seedLinks(): Promise<{
    organizationId: string;
    nameById: Map<string, string>;
  }> {
    const organizationId = await createTestOrganization();
    const user = await createTestUser(organizationId);
    const nameById = new Map<string, string>();
    await withDb(async (db) => {
      const session = await db.artifact.create({
        data: {
          organizationId,
          type: ArtifactType.Session,
          name: "twin-source",
          status: SESSION_STATUS.INACTIVE,
          createdById: user.id,
        },
        select: { id: true },
      });
      for (const [name, fixture] of Object.entries(LINK_FIXTURES)) {
        const target = await db.artifact.create({
          data: {
            organizationId,
            type: ArtifactType.Branch,
            name: `twin-${name}`,
            status: BranchStatus.Open,
            createdById: user.id,
          },
          select: { id: true },
        });
        const link = await db.artifactLink.create({
          data: {
            organizationId,
            sourceId: session.id,
            targetId: target.id,
            linkType: fixture.linkType,
            metadata: fixture.metadata ?? Prisma.DbNull,
          },
          select: { id: true },
        });
        nameById.set(link.id, name);
      }
    });
    return { organizationId, nameById };
  }

  async function namesSelected(
    seeded: { organizationId: string; nameById: Map<string, string> },
    prismaWhere: Prisma.ArtifactLinkWhereInput,
    sqlPredicate: Prisma.Sql
  ): Promise<{ prisma: string[]; sql: string[] }> {
    const toNames = (rows: { id: string }[]) =>
      rows.map((row) => seeded.nameById.get(row.id) ?? row.id).sort();
    const [prismaRows, sqlRows] = await withDb((db) =>
      Promise.all([
        db.artifactLink.findMany({
          where: { organizationId: seeded.organizationId, ...prismaWhere },
          select: { id: true },
        }),
        db.$queryRaw<{ id: string }[]>(Prisma.sql`
          SELECT al.id FROM artifact_links al
          WHERE al.organization_id = ${seeded.organizationId}::uuid
            AND ${sqlPredicate}
        `),
      ])
    );
    return { prisma: toNames(prismaRows), sql: toNames(sqlRows) };
  }

  it(
    "selects the Metric session→PR links sessionPrLinkWhere(Metric) selects",
    async () => {
      const seeded = await seedLinks();

      const selected = await namesSelected(
        seeded,
        sessionPrLinkWhere(SessionPrLinkAudience.Metric),
        metricSessionPrLinkSql(Prisma.sql`al`)
      );

      expect(selected.sql).toEqual(selected.prisma);
      expect(selected.sql).toEqual(["prSetInArray", "scalarSessionPr"]);
    },
    TIMEOUT_MS
  );

  it(
    "selects the session-linked delivery links sessionLinkedPopulationArms selects",
    async () => {
      const seeded = await seedLinks();

      const selected = await namesSelected(
        seeded,
        { linkType: LinkType.RelatesTo, OR: sessionLinkedPopulationArms() },
        sessionLinkedPopulationLinkSql(Prisma.sql`al`)
      );

      expect(selected.sql).toEqual(selected.prisma);
      expect(selected.sql).toEqual([
        "branchCommandMethod",
        "branchInKindsArray",
        "branchNoMethod",
        "branchNullMethod",
        "prSetInArray",
        "scalarSessionPr",
      ]);
    },
    TIMEOUT_MS
  );
});

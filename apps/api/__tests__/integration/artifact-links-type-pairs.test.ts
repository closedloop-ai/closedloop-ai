import { LinkType } from "@repo/api/src/types/artifact";
import { ArtifactSubtype, ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { artifactLinksService } from "@/app/artifact-links/service";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";

const hasDatabase = !!keys().DATABASE_URL;
const ROLLBACK_OPTIONS = { timeout: 20_000 };

type EndpointShape = {
  label: string;
  type: ArtifactType;
  subtype: ArtifactSubtype | null;
};

const ENDPOINT_SHAPES: EndpointShape[] = [
  { label: "PRD", type: ArtifactType.DOCUMENT, subtype: ArtifactSubtype.PRD },
  {
    label: "FEATURE",
    type: ArtifactType.DOCUMENT,
    subtype: ArtifactSubtype.FEATURE,
  },
  { label: "SESSION", type: ArtifactType.SESSION, subtype: null },
  { label: "BRANCH", type: ArtifactType.BRANCH, subtype: null },
  { label: "DEPLOYMENT", type: ArtifactType.DEPLOYMENT, subtype: null },
];

type Scope = { organizationId: string; projectId: string };

async function seedScope(): Promise<Scope> {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const projectId = await createTestProject(organizationId, user.id);
  return { organizationId, projectId };
}

async function seedEndpoint(
  scope: Scope,
  shape: EndpointShape,
  name: string
): Promise<string> {
  const artifact = await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId: scope.organizationId,
        projectId: scope.projectId,
        type: shape.type,
        subtype: shape.subtype,
        name,
        status: "DRAFT",
      },
      select: { id: true },
    })
  );
  return artifact.id;
}

describe.skipIf(!hasDatabase)("artifact link type pairs (ISS-12860)", () => {
  it.each(
    ENDPOINT_SHAPES.flatMap((source) =>
      ENDPOINT_SHAPES.map(
        (target) => [source.label, target.label, source, target] as const
      )
    )
  )("accepts %s -> %s with every link type", async (_s, _t, source, target) => {
    await autoRollbackTransaction(async () => {
      const scope = await seedScope();
      const refused: string[] = [];
      for (const linkType of Object.values(LinkType)) {
        const result = await artifactLinksService.createLink(
          scope.organizationId,
          {
            sourceId: await seedEndpoint(scope, source, `${linkType} source`),
            targetId: await seedEndpoint(scope, target, `${linkType} target`),
            linkType,
          }
        );
        if (!result.ok) {
          refused.push(`${linkType}: ${String(result.error)}`);
        }
      }
      expect(refused).toEqual([]);
    }, ROLLBACK_OPTIONS);
  });
});

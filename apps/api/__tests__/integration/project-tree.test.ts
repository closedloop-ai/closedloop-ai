import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import { DocumentType } from "@repo/api/src/types/document";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { createLegacyProducesLinks } from "@/__tests__/support/artifact-links/legacy-produces-cycle.test-helpers";
import { projectTreeService } from "@/app/artifacts/project-tree-service";
import { documentService } from "@/app/documents/document-service";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

function createArtifactLink(
  organizationId: string,
  sourceId: string,
  targetId: string,
  linkType: LinkType = LinkType.Produces
) {
  return withDb((db) =>
    db.artifactLink.create({
      data: {
        organizationId,
        sourceId,
        targetId,
        linkType,
      },
    })
  );
}

function createExternalLinkArtifact(
  organizationId: string,
  projectId: string,
  title: string
) {
  return withDb((db) =>
    db.artifact.create({
      data: {
        organizationId,
        projectId,
        type: ArtifactType.Deployment,
        name: title,
        status: "ACTIVE",
        externalUrl: `https://example.com/deployments/${Date.now()}`,
      },
    })
  );
}

describe.skipIf(!hasDatabase)("Project Tree Service Integration", () => {
  it("returns empty nodes for an empty project", async () => {
    await autoRollbackTransaction(async () => {
      const orgId = await createTestOrganization();
      const user = await createTestUser(orgId);
      const projectId = await createTestProject(orgId, user.id);

      const result = await projectTreeService.getManuallyOrderedProjectTree(
        projectId,
        orgId
      );

      expect(result.nodes).toEqual([]);
      expect(result.externalParents).toEqual([]);
    });
  });

  it("returns orphan roots ordered by stack rank (sortOrder ASC) per PRD-421", async () => {
    await autoRollbackTransaction(async () => {
      const orgId = await createTestOrganization();
      const user = await createTestUser(orgId);
      const projectId = await createTestProject(orgId, user.id);

      const zebra = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Prd,
        title: "Zebra PRD",
        content: "content",
      });
      const alpha = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.ImplementationPlan,
        title: "Alpha Plan",
        content: "content",
      });
      const middle = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Feature,
        title: "Middle Feature",
        content: "",
      });

      await withDb((db) =>
        db.artifact.update({
          where: { id: zebra!.id },
          data: { sortOrder: 1000 },
        })
      );
      await withDb((db) =>
        db.artifact.update({
          where: { id: middle!.id },
          data: { sortOrder: 2000 },
        })
      );
      await withDb((db) =>
        db.artifact.update({
          where: { id: alpha!.id },
          data: { sortOrder: 3000 },
        })
      );

      const result = await projectTreeService.getManuallyOrderedProjectTree(
        projectId,
        orgId
      );

      expect(result.nodes).toHaveLength(3);
      expect(result.nodes[0]!.root.name).toBe("Zebra PRD");
      expect(result.nodes[1]!.root.name).toBe("Middle Feature");
      expect(result.nodes[2]!.root.name).toBe("Alpha Plan");
      for (const node of result.nodes) {
        expect(node.children).toEqual([]);
      }
    });
  });

  it("places roots with null sortOrder last and tiebreaks by createdAt DESC", async () => {
    await autoRollbackTransaction(async () => {
      const orgId = await createTestOrganization();
      const user = await createTestUser(orgId);
      const projectId = await createTestProject(orgId, user.id);

      const ranked = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Prd,
        title: "Ranked PRD",
        content: "content",
      });
      const olderUnranked = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Feature,
        title: "Older Unranked",
        content: "",
      });
      const newerUnranked = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Feature,
        title: "Newer Unranked",
        content: "",
      });

      await withDb((db) =>
        db.artifact.update({
          where: { id: ranked!.id },
          data: { sortOrder: 500 },
        })
      );
      await withDb((db) =>
        db.artifact.updateMany({
          where: { id: { in: [olderUnranked!.id, newerUnranked!.id] } },
          data: { sortOrder: null },
        })
      );

      const result = await projectTreeService.getManuallyOrderedProjectTree(
        projectId,
        orgId
      );

      expect(result.nodes).toHaveLength(3);
      expect(result.nodes[0]!.root.name).toBe("Ranked PRD");
      expect(result.nodes[1]!.root.name).toBe("Newer Unranked");
      expect(result.nodes[2]!.root.name).toBe("Older Unranked");
    });
  });

  it("builds a simple chain with correct root and DFS children", async () => {
    await autoRollbackTransaction(async () => {
      const orgId = await createTestOrganization();
      const user = await createTestUser(orgId);
      const projectId = await createTestProject(orgId, user.id);

      const a = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Prd,
        title: "A - Root PRD",
        content: "content",
      });
      const b = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.ImplementationPlan,
        title: "B - Plan",
        content: "content",
      });
      const c = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Prd,
        title: "C - Sub PRD",
        content: "content",
      });

      await createArtifactLink(orgId, a!.id, b!.id);
      await createArtifactLink(orgId, b!.id, c!.id);

      const result = await projectTreeService.getManuallyOrderedProjectTree(
        projectId,
        orgId
      );

      expect(result.nodes).toHaveLength(1);
      const node = result.nodes[0]!;
      expect(node.root.id).toBe(a!.id);
      expect(node.children).toHaveLength(2);
      expect(node.children[0]!.id).toBe(b!.id);
      expect(node.children[0]!.depth).toBe(1);
      expect(node.children[1]!.id).toBe(c!.id);
      expect(node.children[1]!.depth).toBe(2);
    });
  });

  it("handles mixed entity types in a chain", async () => {
    await autoRollbackTransaction(async () => {
      const orgId = await createTestOrganization();
      const user = await createTestUser(orgId);
      const projectId = await createTestProject(orgId, user.id);

      const feature = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Feature,
        title: "Root Feature",
        content: "",
      });
      if (!feature) {
        throw new Error("Failed to create feature document in test");
      }
      const artifact = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Prd,
        title: "Child Artifact",
        content: "content",
      });
      if (!artifact) {
        throw new Error("Failed to create artifact document in test");
      }
      const extLink = await createExternalLinkArtifact(
        orgId,
        projectId,
        "Child PR"
      );

      await createArtifactLink(orgId, feature.id, artifact.id);
      await createArtifactLink(orgId, artifact.id, extLink.id);

      const result = await projectTreeService.getManuallyOrderedProjectTree(
        projectId,
        orgId
      );

      expect(result.nodes).toHaveLength(1);
      const node = result.nodes[0]!;
      expect(node.root.type).toBe(ArtifactType.Document);
      expect(node.children[0]!.type).toBe(ArtifactType.Document);
      expect(node.children[1]!.type).toBe(ArtifactType.Deployment);
    });
  });

  it("produces separate nodes for independent chains, ordered by root sortOrder (PRD-421)", async () => {
    await autoRollbackTransaction(async () => {
      const orgId = await createTestOrganization();
      const user = await createTestUser(orgId);
      const projectId = await createTestProject(orgId, user.id);

      const z1 = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Prd,
        title: "Z-Root",
        content: "content",
      });
      const z2 = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Prd,
        title: "Z-Child",
        content: "content",
      });
      await createArtifactLink(orgId, z1!.id, z2!.id);

      const a1 = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Prd,
        title: "A-Root",
        content: "content",
      });
      const a2 = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Prd,
        title: "A-Child",
        content: "content",
      });
      await createArtifactLink(orgId, a1!.id, a2!.id);

      const result = await projectTreeService.getManuallyOrderedProjectTree(
        projectId,
        orgId
      );

      expect(result.nodes).toHaveLength(2);
      expect(result.nodes[0]!.root.name).toBe("Z-Root");
      expect(result.nodes[1]!.root.name).toBe("A-Root");
    });
  });

  it("flattens branching tree with DFS order", async () => {
    await autoRollbackTransaction(async () => {
      const orgId = await createTestOrganization();
      const user = await createTestUser(orgId);
      const projectId = await createTestProject(orgId, user.id);

      const root = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Prd,
        title: "Root",
        content: "content",
      });
      const child1 = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Prd,
        title: "Child1",
        content: "content",
      });
      const child2 = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Prd,
        title: "Child2",
        content: "content",
      });
      const grandchild = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Prd,
        title: "Grandchild",
        content: "content",
      });

      await createArtifactLink(orgId, root!.id, child1!.id);
      await createArtifactLink(orgId, root!.id, child2!.id);
      await createArtifactLink(orgId, child1!.id, grandchild!.id);

      const result = await projectTreeService.getManuallyOrderedProjectTree(
        projectId,
        orgId
      );

      expect(result.nodes).toHaveLength(1);
      const node = result.nodes[0]!;
      expect(node.root.id).toBe(root!.id);
      expect(node.children).toHaveLength(3);

      expect(node.children[0]!.id).toBe(child1!.id);
      expect(node.children[0]!.depth).toBe(1);
      expect(node.children[1]!.id).toBe(grandchild!.id);
      expect(node.children[1]!.depth).toBe(2);
      expect(node.children[2]!.id).toBe(child2!.id);
      expect(node.children[2]!.depth).toBe(1);
    });
  });

  it("handles cycles without infinite loops", async () => {
    await autoRollbackTransaction(async () => {
      const orgId = await createTestOrganization();
      const user = await createTestUser(orgId);
      const projectId = await createTestProject(orgId, user.id);

      const a = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Prd,
        title: "A",
        content: "content",
      });
      const b = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Prd,
        title: "B",
        content: "content",
      });
      const c = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Prd,
        title: "C",
        content: "content",
      });

      await createArtifactLink(orgId, a!.id, b!.id);
      await createArtifactLink(orgId, b!.id, c!.id);
      await createLegacyProducesLinks([
        {
          organizationId: orgId,
          sourceId: c!.id,
          targetId: a!.id,
          linkType: LinkType.Produces,
        },
      ]);

      const result = await projectTreeService.getManuallyOrderedProjectTree(
        projectId,
        orgId
      );

      expect(result.nodes).toHaveLength(1);
      const node = result.nodes[0]!;
      expect(node.children).toHaveLength(2);
      const allIds = [node.root.id, ...node.children.map((c) => c.id)];
      expect(allIds).toHaveLength(3);
      expect(new Set(allIds).size).toBe(3);
    });
  });

  it("ignores cross-project entity links", async () => {
    await autoRollbackTransaction(async () => {
      const orgId = await createTestOrganization();
      const user = await createTestUser(orgId);
      const project1 = await createTestProject(orgId, user.id, {
        name: "Project 1",
      });
      const project2 = await createTestProject(orgId, user.id, {
        name: "Project 2",
      });

      const inProject = await documentService.create(orgId, user.id, {
        projectId: project1,
        type: DocumentType.Prd,
        title: "In Project 1",
        content: "content",
      });
      const otherProject = await documentService.create(orgId, user.id, {
        projectId: project2,
        type: DocumentType.Prd,
        title: "In Project 2",
        content: "content",
      });

      await createArtifactLink(orgId, inProject!.id, otherProject!.id);

      const result = await projectTreeService.getManuallyOrderedProjectTree(
        project1,
        orgId
      );

      expect(result.nodes).toHaveLength(1);
      expect(result.nodes[0]!.root.id).toBe(inProject!.id);
      expect(result.nodes[0]!.children).toEqual([]);
      expect(result.externalParents).toEqual([]);
    });
  });

  it("returns out-of-project parents in externalParents", async () => {
    await autoRollbackTransaction(async () => {
      const orgId = await createTestOrganization();
      const user = await createTestUser(orgId);
      const projectA = await createTestProject(orgId, user.id, {
        name: "Project A",
      });
      const projectB = await createTestProject(orgId, user.id, {
        name: "Project B",
      });

      const externalParent = await documentService.create(orgId, user.id, {
        projectId: projectB,
        type: DocumentType.Prd,
        title: "External Parent PRD",
        content: "content",
      });
      const inProjectChild = await documentService.create(orgId, user.id, {
        projectId: projectA,
        type: DocumentType.ImplementationPlan,
        title: "In-project Child Plan",
        content: "content",
      });

      await createArtifactLink(
        orgId,
        externalParent!.id,
        inProjectChild!.id,
        LinkType.Produces
      );

      const result = await projectTreeService.getManuallyOrderedProjectTree(
        projectA,
        orgId
      );

      expect(result.nodes).toHaveLength(1);
      expect(result.nodes[0]!.root.id).toBe(inProjectChild!.id);

      const nodeIds = result.nodes.flatMap((n) => [
        n.root.id,
        ...n.children.map((c) => c.id),
      ]);
      expect(nodeIds).not.toContain(externalParent!.id);

      expect(result.externalParents).toHaveLength(1);
      const entry = result.externalParents[0]!;
      expect(entry.childId).toBe(inProjectChild!.id);
      expect(entry.parent.id).toBe(externalParent!.id);
      expect(entry.parent.name).toBe("External Parent PRD");
      expect(entry.linkType).toBe(LinkType.Produces);
    });
  });

  it("collapses duplicate external parents per child link", async () => {
    await autoRollbackTransaction(async () => {
      const orgId = await createTestOrganization();
      const user = await createTestUser(orgId);
      const projectA = await createTestProject(orgId, user.id, {
        name: "Project A",
      });
      const projectB = await createTestProject(orgId, user.id, {
        name: "Project B",
      });

      const externalParent = await documentService.create(orgId, user.id, {
        projectId: projectB,
        type: DocumentType.Prd,
        title: "Shared External Parent",
        content: "content",
      });
      const child1 = await documentService.create(orgId, user.id, {
        projectId: projectA,
        type: DocumentType.ImplementationPlan,
        title: "Child 1",
        content: "content",
      });
      const child2 = await documentService.create(orgId, user.id, {
        projectId: projectA,
        type: DocumentType.ImplementationPlan,
        title: "Child 2",
        content: "content",
      });

      await createArtifactLink(orgId, externalParent!.id, child1!.id);
      await createArtifactLink(orgId, externalParent!.id, child2!.id);

      const result = await projectTreeService.getManuallyOrderedProjectTree(
        projectA,
        orgId
      );

      expect(result.externalParents).toHaveLength(2);
      const childIds = result.externalParents.map((e) => e.childId).sort();
      expect(childIds).toEqual([child1!.id, child2!.id].sort());
      for (const entry of result.externalParents) {
        expect(entry.parent.id).toBe(externalParent!.id);
      }
    });
  });

  it("does not nest artifacts joined only by BLOCKS/RELATES_TO links", async () => {
    await autoRollbackTransaction(async () => {
      const orgId = await createTestOrganization();
      const user = await createTestUser(orgId);
      const projectId = await createTestProject(orgId, user.id);

      const a = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Prd,
        title: "A",
        content: "content",
      });
      const b = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.ImplementationPlan,
        title: "B",
        content: "content",
      });

      await createArtifactLink(orgId, a!.id, b!.id, LinkType.Blocks);

      const result = await projectTreeService.getManuallyOrderedProjectTree(
        projectId,
        orgId
      );

      expect(result.nodes).toHaveLength(2);
      for (const node of result.nodes) {
        expect(node.children).toEqual([]);
      }
      const rootIds = result.nodes.map((n) => n.root.id).sort();
      expect(rootIds).toEqual([a!.id, b!.id].sort());
    });
  });

  it("nests only along PRODUCES when mixed link types share a chain", async () => {
    await autoRollbackTransaction(async () => {
      const orgId = await createTestOrganization();
      const user = await createTestUser(orgId);
      const projectId = await createTestProject(orgId, user.id);

      const root = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Prd,
        title: "Root PRD",
        content: "content",
      });
      const child = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.ImplementationPlan,
        title: "Produced Plan",
        content: "content",
      });
      const related = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Prd,
        title: "Related PRD",
        content: "content",
      });

      await createArtifactLink(orgId, root!.id, child!.id, LinkType.Produces);
      await createArtifactLink(
        orgId,
        root!.id,
        related!.id,
        LinkType.RelatesTo
      );

      const result = await projectTreeService.getManuallyOrderedProjectTree(
        projectId,
        orgId
      );

      expect(result.nodes).toHaveLength(2);

      const rootNode = result.nodes.find((n) => n.root.id === root!.id);
      expect(rootNode).toBeDefined();
      expect(rootNode!.children).toHaveLength(1);
      expect(rootNode!.children[0]!.id).toBe(child!.id);
      expect(rootNode!.children[0]!.linkType).toBe(LinkType.Produces);

      const relatedNode = result.nodes.find((n) => n.root.id === related!.id);
      expect(relatedNode).toBeDefined();
      expect(relatedNode!.children).toEqual([]);
    });
  });

  it("does not surface non-PRODUCES cross-project links as external parents", async () => {
    await autoRollbackTransaction(async () => {
      const orgId = await createTestOrganization();
      const user = await createTestUser(orgId);
      const projectA = await createTestProject(orgId, user.id, {
        name: "Project A",
      });
      const projectB = await createTestProject(orgId, user.id, {
        name: "Project B",
      });

      const externalPeer = await documentService.create(orgId, user.id, {
        projectId: projectB,
        type: DocumentType.Prd,
        title: "External Peer PRD",
        content: "content",
      });
      const inProjectChild = await documentService.create(orgId, user.id, {
        projectId: projectA,
        type: DocumentType.ImplementationPlan,
        title: "In-project Plan",
        content: "content",
      });

      await createArtifactLink(
        orgId,
        externalPeer!.id,
        inProjectChild!.id,
        LinkType.Blocks
      );

      const result = await projectTreeService.getManuallyOrderedProjectTree(
        projectA,
        orgId
      );

      expect(result.nodes).toHaveLength(1);
      expect(result.nodes[0]!.root.id).toBe(inProjectChild!.id);
      expect(result.externalParents).toEqual([]);
    });
  });

  it("keeps both parentless entities as roots and nests the shared target under one real edge", async () => {
    await autoRollbackTransaction(async () => {
      const orgId = await createTestOrganization();
      const user = await createTestUser(orgId);
      const projectId = await createTestProject(orgId, user.id);

      const source1 = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Prd,
        title: "Source 1 (earliest)",
        content: "content",
      });
      const source2 = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Prd,
        title: "Source 2 (later)",
        content: "content",
      });
      const target = await documentService.create(orgId, user.id, {
        projectId,
        type: DocumentType.Prd,
        title: "Shared Target",
        content: "content",
      });

      await createArtifactLink(orgId, source1!.id, target!.id);
      await createArtifactLink(orgId, source2!.id, target!.id);

      const result = await projectTreeService.getManuallyOrderedProjectTree(
        projectId,
        orgId
      );

      expect(result.nodes).toHaveLength(2);
      expect(result.nodes.map((node) => node.root.id).sort()).toEqual(
        [source1!.id, source2!.id].sort()
      );

      const childrenOf = (rootId: string) =>
        result.nodes
          .find((node) => node.root.id === rootId)!
          .children.map((child) => child.id);

      expect(childrenOf(source1!.id)).toEqual([target!.id]);
      expect(childrenOf(source2!.id)).toEqual([]);
    });
  });
});

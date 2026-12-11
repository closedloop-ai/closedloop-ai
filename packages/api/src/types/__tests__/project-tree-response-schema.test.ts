import { describe, expect, it } from "vitest";
import { ArtifactType } from "../artifact";
import { ProjectArtifactBoardSortDirection } from "../project-artifact-board-page";
import {
  ProjectTreeCategory,
  projectTreeResponseSchema,
} from "../project-tree";
import { ProjectTreeRootSort } from "../project-tree-root-order";

const PREVIEW_URL = "https://preview.example.com/acme-web/feat/branch";

const deploymentRoot = {
  assignee: null,
  assigneeId: null,
  createdAt: "2026-10-30T12:00:00.000Z",
  createdById: null,
  dueDate: null,
  externalUrl: PREVIEW_URL,
  id: "deployment-1",
  name: "Preview: feat/branch",
  organizationId: "org-1",
  priority: null,
  projectId: "project-1",
  slug: null,
  sortOrder: null,
  status: "ACTIVE",
  subtype: null,
  type: ArtifactType.Deployment,
  updatedAt: "2026-10-30T12:00:00.000Z",
};

const tree = {
  externalParents: [],
  nodes: [{ children: [], root: deploymentRoot }],
};

describe("projectTreeResponseSchema", () => {
  it("keeps the fields a reader of a Deployment row needs", () => {
    const [node] = projectTreeResponseSchema.parse(tree).nodes;

    expect(node?.root).toMatchObject({
      externalUrl: PREVIEW_URL,
      id: "deployment-1",
      name: "Preview: feat/branch",
      slug: null,
      type: ArtifactType.Deployment,
    });
  });

  it("parses a child row once its dates are revived, as the API client does", () => {
    const revived = {
      ...deploymentRoot,
      createdAt: new Date(deploymentRoot.createdAt),
      updatedAt: new Date(deploymentRoot.updatedAt),
    };
    const child = {
      ...revived,
      depth: 1,
      id: "deployment-2",
      linkType: "PRODUCES",
      parentId: "deployment-1",
    };

    const [node] = projectTreeResponseSchema.parse({
      ...tree,
      nodes: [{ children: [child], root: revived }],
    }).nodes;

    expect(node?.children).toEqual([
      expect.objectContaining({ id: "deployment-2", parentId: "deployment-1" }),
    ]);
  });

  it("parses a child row with wire string dates and coerces them like a root's", () => {
    const child = {
      ...deploymentRoot,
      depth: 1,
      dueDate: "2026-11-01T00:00:00.000Z",
      id: "deployment-2",
      linkType: "PRODUCES",
      parentId: "deployment-1",
    };

    const [node] = projectTreeResponseSchema.parse({
      ...tree,
      nodes: [{ children: [child], root: deploymentRoot }],
    }).nodes;

    expect(node?.children).toEqual([
      expect.objectContaining({
        createdAt: new Date(deploymentRoot.createdAt),
        depth: 1,
        dueDate: new Date(child.dueDate),
        id: "deployment-2",
        linkType: "PRODUCES",
        parentId: "deployment-1",
        updatedAt: new Date(deploymentRoot.updatedAt),
      }),
    ]);
  });

  it("preserves additive fields from a newer server", () => {
    const parsed = projectTreeResponseSchema.parse({
      ...tree,
      nodes: [{ children: [], root: { ...deploymentRoot, futureField: 7 } }],
    });

    expect(parsed.nodes[0]?.root).toHaveProperty("futureField", 7);
  });

  it("keeps the page and cursor when optional sort metadata changes", () => {
    const hierarchy = {
      capabilities: {
        childPaging: true,
        exactPlacement: true,
        maxVisibleLevels: 5,
        mutationVersion: "version",
      },
      contractVersion: 1,
      diagnostics: [],
      diagnosticsComplete: true,
      rootNextCursor: "opaque",
    };
    const rootOrder = {
      by: ProjectTreeRootSort.Title,
      direction: ProjectArtifactBoardSortDirection.Asc,
    };
    const additive = projectTreeResponseSchema.parse({
      ...tree,
      hierarchy: { ...hierarchy, rootOrder: { ...rootOrder, future: true } },
    });
    const unknown = projectTreeResponseSchema.parse({
      ...tree,
      hierarchy: { ...hierarchy, rootOrder: { ...rootOrder, by: "future" } },
    });

    expect(additive.hierarchy?.rootOrder).toEqual(rootOrder);
    expect(unknown.hierarchy?.rootOrder).toBeUndefined();
    expect(unknown.hierarchy?.rootNextCursor).toBe(hierarchy.rootNextCursor);
    expect(unknown.nodes[0]?.root.id).toBe(deploymentRoot.id);
  });

  it("rejects a row missing a required artifact field", () => {
    const { createdAt: _omitted, ...withoutCreatedAt } = deploymentRoot;

    expect(
      projectTreeResponseSchema.safeParse({
        ...tree,
        nodes: [{ children: [], root: withoutCreatedAt }],
      }).success
    ).toBe(false);
  });

  it("keeps exact artifact totals and drops malformed ones without losing the tree (ISS-14609)", () => {
    const totals = {
      all: 3,
      [ProjectTreeCategory.Branches]: 1,
      [ProjectTreeCategory.Features]: 1,
      [ProjectTreeCategory.Plans]: 0,
      [ProjectTreeCategory.Prds]: 1,
    };
    expect(
      projectTreeResponseSchema.parse({ ...tree, artifactTotals: totals })
        .artifactTotals
    ).toEqual(totals);

    const malformed = projectTreeResponseSchema.parse({
      ...tree,
      artifactTotals: { ...totals, all: -1 },
    });
    expect(malformed.artifactTotals).toBeUndefined();
    expect(malformed.nodes).toHaveLength(1);
    expect(
      projectTreeResponseSchema.parse(tree).artifactTotals
    ).toBeUndefined();
  });
});

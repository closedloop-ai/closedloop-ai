import { type Artifact, ArtifactType } from "@repo/api/src/types/artifact";
import type {
  ProjectTreeResponse,
  TreeNode,
} from "@repo/api/src/types/project-tree";

export const PROJECT_ID = "11111111-1111-7111-8111-111111111111";

export function makeNode(
  id: string,
  name: string,
  sortOrder: number
): TreeNode {
  const artifact: Artifact = {
    assignee: null,
    assigneeId: null,
    createdAt: new Date("2026-10-19T00:00:00.000Z"),
    createdById: null,
    dueDate: null,
    externalUrl: null,
    id,
    name,
    organizationId: "22222222-2222-7222-8222-222222222222",
    priority: null,
    projectId: PROJECT_ID,
    slug: null,
    sortOrder,
    status: "BACKLOG",
    subtype: null,
    type: ArtifactType.Document,
    updatedAt: new Date("2026-10-19T00:00:00.000Z"),
  };
  return { root: artifact, children: [] };
}

export function makeTree(...nodes: TreeNode[]): ProjectTreeResponse {
  return { nodes, externalParents: [] };
}

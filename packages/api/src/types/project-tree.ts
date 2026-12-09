import { z } from "zod";
import type { Artifact, LinkType } from "./artifact";
import type { ArtifactSectionOrdering } from "./artifact-group-by-mode.ts";
import type { BranchStatus } from "./branch";
import type { CustomFieldValueDetail } from "./custom-field";
import {
  type ProjectTreeRootOrder,
  projectTreeRootOrderResponseSchema,
} from "./project-tree-root-order.ts";
import type { TagSummary } from "./tag";

export type TreeChild = Artifact & {
  linkType: LinkType;

  depth: number;

  parentId: string;

  hierarchy?: ArtifactHierarchyState;
};

export type TreeNode = {
  root: Artifact;
  children: TreeChild[];

  hierarchy?: ArtifactHierarchyState;
};

export type ExternalParentLink = {
  childId: string;
  parent: Artifact;
  linkType: LinkType;
};

export type ProjectTreeResponse = {
  nodes: TreeNode[];
  externalParents: ExternalParentLink[];

  projectVersion?: string;

  hierarchyRevision?: string;

  flatParents?: ExternalParentLink[];

  truncation?: TreeTruncation;

  hierarchy?: ProjectTreeHierarchyMetadata;

  page?: TreeRootPage;

  artifactTotals?: ProjectArtifactTotals;
};

export type TreeRootPage = {
  offset?: number;

  pageIndex?: number;

  limit: number;

  total: number;

  rowsBefore?: number;

  totalPages?: number;

  ordering?: ArtifactSectionOrdering;

  sections?: TreeRootSection[];
};

export type TreeRootSection = {
  rootIds: string[];

  total: number;

  continued: boolean;
};

export type ArtifactViewDetails = {
  tags?: TagSummary[];

  currentVersion?: number;

  customFieldValues?: CustomFieldValueDetail[];

  commentCount?: number;

  branchStatus?: BranchStatus;
};

export type DetailedArtifact = Artifact & ArtifactViewDetails;

export type DetailedTreeChild = TreeChild & ArtifactViewDetails;

export type DetailedTreeNode = {
  root: DetailedArtifact;
  children: DetailedTreeChild[];
  hierarchy?: ArtifactHierarchyState;
};

export type ProjectTreeDetailsResponse = {
  nodes: DetailedTreeNode[];
  externalParents: ExternalParentLink[];

  projectVersion?: string;

  hierarchyRevision?: string;

  flatParents?: ExternalParentLink[];

  truncation?: TreeTruncation;

  hierarchy?: ProjectTreeHierarchyMetadata;

  artifactTotals?: ProjectArtifactTotals;
};

export type AssignedArtifactTreeResponse = Omit<
  ProjectTreeResponse,
  "nodes"
> & {
  nodes: DetailedTreeNode[];
};

export const PROJECT_TREE_INCLUDE_PARAM = "include";
export const PROJECT_TREE_CONTRIBUTOR_USER_ID_PARAM = "contributorUserId";
export const PROJECT_TREE_CATEGORY_PARAM = "category";
export const PROJECT_TREE_HIERARCHY_PARAM = "hierarchy";
export const PROJECT_TREE_PARENT_ARTIFACT_ID_PARAM = "parentArtifactId";
export const PROJECT_TREE_CHILD_CURSOR_PARAM = "childCursor";
export const PROJECT_TREE_CHILD_LIMIT_PARAM = "childLimit";
export const PROJECT_TREE_ROOT_CURSOR_PARAM = "rootCursor";
export const PROJECT_TREE_HIERARCHY_REVISION_PARAM = "includeHierarchyRevision";

export const ProjectTreeInclude = {
  Details: "details",
} as const;
export type ProjectTreeInclude =
  (typeof ProjectTreeInclude)[keyof typeof ProjectTreeInclude];

export const ProjectTreeCategory = {
  Prds: "prds",
  Features: "features",
  Plans: "plans",
  Branches: "branches",
} as const;
export type ProjectTreeCategory =
  (typeof ProjectTreeCategory)[keyof typeof ProjectTreeCategory];

export type ProjectArtifactTotals = { all: number } & Record<
  ProjectTreeCategory,
  number
>;

export type ProjectTreeQueryFilters = {
  includeHierarchyRevision?: boolean;
  contributorUserId?: string;

  limit?: number;

  category?: ProjectTreeCategory;

  hierarchy?: boolean;

  parentArtifactId?: string;

  childCursor?: string;

  childLimit?: number;
  /** The view’s sort, applied before the bounded root window is read. */
  rootOrder?: ProjectTreeRootOrder;

  rootCursor?: string;
};

export const PROJECT_TREE_MAX_VISIBLE_LEVELS = 4;
export const PROJECT_TREE_DEFAULT_CHILD_LIMIT = 100;
export const PROJECT_TREE_MAX_CHILD_LIMIT = 500;
export const PROJECT_TREE_CONTRACT_VERSION = 1;

export type ArtifactHierarchyState = {
  childCount: number;
  availability: WireHierarchyAvailability;

  hierarchyPath?: string[];

  canMove?: boolean;
  nextCursor?: string;
};

export const HierarchyAvailability = {
  Complete: "complete",
  Partial: "partial",
  Unavailable: "unavailable",
  PermissionHidden: "permission_hidden",
  Error: "error",
} as const;
export type HierarchyAvailability =
  (typeof HierarchyAvailability)[keyof typeof HierarchyAvailability];
export type WireHierarchyAvailability = HierarchyAvailability | (string & {});

export type ProjectTreeHierarchyCapabilities = {
  childPaging: boolean;
  rootPaging?: boolean;
  exactPlacement: boolean;
  maxVisibleLevels: number;

  mutationVersion: string;
};

export type ProjectTreeIntegrityDiagnostic = {
  artifactId: string;
  relatedArtifactId?: string;
  kind: WireProjectTreeIntegrityDiagnosticKind;
};

export const ProjectTreeIntegrityDiagnosticKind = {
  CycleRejected: "cycle_rejected",
  DuplicateParent: "duplicate_parent",
  DepthCapped: "depth_capped",
  InvalidMetadata: "invalid_metadata",
} as const;
export type ProjectTreeIntegrityDiagnosticKind =
  (typeof ProjectTreeIntegrityDiagnosticKind)[keyof typeof ProjectTreeIntegrityDiagnosticKind];
export type WireProjectTreeIntegrityDiagnosticKind =
  | ProjectTreeIntegrityDiagnosticKind
  | (string & {});

export type ProjectTreeHierarchyMetadata = {
  contractVersion: number;
  capabilities: ProjectTreeHierarchyCapabilities;
  diagnostics: ProjectTreeIntegrityDiagnostic[];

  diagnosticsComplete: boolean;
  parentArtifactId?: string;
  childCount?: number;
  nextCursor?: string;

  rootNextCursor?: string;
  /** The explicit order applied across the full root result set. */
  rootOrder?: ProjectTreeRootOrder;
};

export const ASSIGNED_ARTIFACT_TREE_PATH = "/artifacts/assigned-tree" as const;
export const ASSIGNED_ARTIFACT_TREE_ASSIGNEE_ID_PARAM = "assigneeId" as const;

export const AssignedArtifactTreeParam = {
  DateField: "dateField",
  DateFrom: "dateFrom",
  DateTo: "dateTo",
  FavoritesOnly: "favoritesOnly",
  GroupBy: "groupBy",
  HideCompletedItems: "hideCompletedItems",
  Limit: "limit",
  Offset: "offset",
  PageIndex: "pageIndex",
  Priority: "priority",
  ProjectId: "projectId",
  Search: "search",
  SortBy: "sortBy",
  SortDir: "sortDir",
  Status: "status",
  TagId: "tagId",
  Type: "type",
} as const;
export type AssignedArtifactTreeParam =
  (typeof AssignedArtifactTreeParam)[keyof typeof AssignedArtifactTreeParam];

export const ASSIGNED_ARTIFACT_TREE_MAX_TAG_IDS = 100;

export const TreeTruncationReason = {
  AnchorCap: "anchor_cap",

  DepthCap: "depth_cap",

  NodeBudget: "node_budget",
} as const;
export type TreeTruncationReason =
  (typeof TreeTruncationReason)[keyof typeof TreeTruncationReason];

export type WireTreeTruncationReason = TreeTruncationReason | (string & {});

const TREE_TRUNCATION_REASON_RANK: Record<TreeTruncationReason, number> = {
  [TreeTruncationReason.AnchorCap]: 0,
  [TreeTruncationReason.DepthCap]: 1,
  [TreeTruncationReason.NodeBudget]: 2,
};

const TREE_TRUNCATION_REASON_ORDER: readonly TreeTruncationReason[] =
  Object.values(TreeTruncationReason).sort(
    (left, right) =>
      TREE_TRUNCATION_REASON_RANK[left] - TREE_TRUNCATION_REASON_RANK[right]
  );

const KNOWN_TREE_TRUNCATION_REASONS: ReadonlySet<string> = new Set(
  TREE_TRUNCATION_REASON_ORDER
);

export function orderTreeTruncationReasons(
  reasons: Iterable<WireTreeTruncationReason>
): WireTreeTruncationReason[] {
  const unique = new Set<WireTreeTruncationReason>(reasons);
  const known = TREE_TRUNCATION_REASON_ORDER.filter((reason) =>
    unique.has(reason)
  );

  const unknown = Array.from(unique)
    .filter((reason) => !KNOWN_TREE_TRUNCATION_REASONS.has(reason))
    .sort();
  return [...known, ...unknown];
}

export type TreeTruncation = {
  anchorsIncluded: number;

  anchorsMatchedAtLeast: number;

  reasons: WireTreeTruncationReason[];
};

export const PROJECT_TREE_LIMIT_PARAM = "limit";

export const PROJECT_TREE_MAX_ROOT_LIMIT = 500;

export function isProjectTreeTruncated(
  response: Pick<ProjectTreeResponse, "truncation"> | null | undefined
): boolean {
  return (response?.truncation?.reasons.length ?? 0) > 0;
}

export function parseProjectTreeResponse(value: unknown): ProjectTreeResponse {
  return projectTreeResponseSchema.parse(value);
}

export function parseProjectTreeDetailsResponse(
  value: unknown
): ProjectTreeDetailsResponse {
  return projectTreeResponseSchema.parse(value) as ProjectTreeDetailsResponse;
}

const artifactWireShape = {
  assignee: z.unknown().optional().nullable(),
  assigneeId: z.string().nullable(),
  createdAt: z.coerce.date(),
  createdById: z.string().nullable(),
  dueDate: z.coerce.date().nullable(),
  externalUrl: z.string().nullable(),
  id: z.string().min(1),
  name: z.string(),
  organizationId: z.string().min(1),
  priority: z.unknown().optional().nullable(),
  projectId: z.string().nullable(),
  slug: z.string().nullable(),
  sortOrder: z.number().finite().nullable(),
  status: z.string(),

  subtype: z.string().min(1).nullable(),
  type: z.string().min(1),
  updatedAt: z.coerce.date(),
};

const artifactWireSchema = z
  .looseObject(artifactWireShape)
  .transform((value) => value as Artifact);

const artifactHierarchyStateSchema = z.looseObject({
  availability: z.string().min(1),
  canMove: z.boolean().optional(),
  childCount: z.number().int().nonnegative(),
  hierarchyPath: z.array(z.string().min(1)).min(1).optional(),
  nextCursor: z.string().min(1).optional(),
});

const treeChildWireSchema = z.looseObject({
  ...artifactWireShape,
  depth: z.number().int().positive(),
  hierarchy: artifactHierarchyStateSchema.optional(),
  linkType: z.string().min(1),
  parentId: z.string().min(1),
});

const treeNodeWireSchema = z.looseObject({
  children: z.array(treeChildWireSchema),
  hierarchy: artifactHierarchyStateSchema.optional(),
  root: artifactWireSchema,
});

const externalParentLinkWireSchema = z.looseObject({
  childId: z.string().min(1),
  linkType: z.string().min(1),
  parent: artifactWireSchema,
});

const projectTreeHierarchyMetadataSchema = z.looseObject({
  capabilities: z.looseObject({
    childPaging: z.boolean(),
    exactPlacement: z.boolean(),
    maxVisibleLevels: z.number().int().positive(),
    mutationVersion: z.string().min(1).max(128),
    rootPaging: z.boolean().optional(),
  }),
  contractVersion: z.number().int().positive(),
  childCount: z.number().int().nonnegative().optional(),
  diagnostics: z.array(
    z.looseObject({
      artifactId: z.string().min(1),
      kind: z.string().min(1),
      relatedArtifactId: z.string().min(1).optional(),
    })
  ),
  diagnosticsComplete: z.boolean(),
  parentArtifactId: z.string().min(1).optional(),
  nextCursor: z.string().min(1).optional(),
  rootNextCursor: z.string().min(1).optional(),
  rootOrder: projectTreeRootOrderResponseSchema.optional().catch(undefined),
});

const projectArtifactCountWireSchema = z.number().int().nonnegative();

const projectArtifactTotalsWireSchema = z.object({
  all: projectArtifactCountWireSchema,
  [ProjectTreeCategory.Prds]: projectArtifactCountWireSchema,
  [ProjectTreeCategory.Features]: projectArtifactCountWireSchema,
  [ProjectTreeCategory.Plans]: projectArtifactCountWireSchema,
  [ProjectTreeCategory.Branches]: projectArtifactCountWireSchema,
} satisfies Record<keyof ProjectArtifactTotals, z.ZodTypeAny>);

const treeTruncationWireSchema = z.object({
  anchorsIncluded: z.number().int().nonnegative(),
  anchorsMatchedAtLeast: z.number().int().nonnegative(),
  reasons: z.array(z.string().min(1)).min(1),
});

export const projectTreeResponseSchema = z
  .looseObject({
    externalParents: z.array(externalParentLinkWireSchema),
    flatParents: z.array(externalParentLinkWireSchema).optional(),
    hierarchy: projectTreeHierarchyMetadataSchema.optional(),
    nodes: z.array(treeNodeWireSchema),
    truncation: treeTruncationWireSchema.optional(),

    artifactTotals: projectArtifactTotalsWireSchema.optional().catch(undefined),
  })
  .transform((value) => value as ProjectTreeResponse);

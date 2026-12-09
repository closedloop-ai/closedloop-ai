import {
  DOCUMENT_STATUS_OPTIONS as SHARED_DOCUMENT_STATUS_OPTIONS,
  DOCUMENT_TYPE_INPUT_OPTIONS as SHARED_DOCUMENT_TYPE_INPUT_OPTIONS,
  DOCUMENT_TYPE_OPTIONS as SHARED_DOCUMENT_TYPE_OPTIONS,
  ISSUE_STATUS_OPTIONS as SHARED_ISSUE_STATUS_OPTIONS,
  TERMINAL_DOCUMENT_STATUSES as SHARED_TERMINAL_DOCUMENT_STATUSES,
  TERMINAL_ISSUE_STATUSES as SHARED_TERMINAL_ISSUE_STATUSES,
  ChecksStatus as SharedChecksStatus,
  DocumentStatus as SharedDocumentStatus,
  DocumentType as SharedDocumentType,
  DocumentTypeAlias as SharedDocumentTypeAlias,
  DocumentTypeInput as SharedDocumentTypeInput,
  IssueStatus as SharedIssueStatus,
  PullRequestState as SharedPullRequestState,
  RepositoryRole as SharedRepositoryRole,
  ReviewDecision as SharedReviewDecision,
  SnapshotSource as SharedSnapshotSource,
  artifactRepositoryEntrySchema as sharedArtifactRepositoryEntrySchema,
  artifactRepositorySnapshotSchema as sharedArtifactRepositorySnapshotSchema,
  fallbackStatusForSubtype as sharedFallbackStatusForSubtype,
  isPrimaryRepoObserved as sharedIsPrimaryRepoObserved,
  isSnapshotCorrectable as sharedIsSnapshotCorrectable,
  isTerminalStatusForSubtype as sharedIsTerminalStatusForSubtype,
  normalizeDocumentType as sharedNormalizeDocumentType,
  snapshotSourceSchema as sharedSnapshotSourceSchema,
  statusOptionsForSubtype as sharedStatusOptionsForSubtype,
} from "@closedloop-ai/loops-api/document";
import { z } from "zod";
import type { ArtifactDateWindow } from "./artifact-date-filter.ts";
import {
  type ArtifactGroupByMode,
  ArtifactSectionOrdering,
} from "./artifact-group-by-mode.ts";
import type { ArtifactStatusEditSurface } from "./artifact-status-contract.js";
import type { AssignedTreeSort } from "./assigned-tree-sort.ts";
import type { Priority } from "./common.js";
import {
  CreateDocumentErrorCode as sharedCreateDocumentErrorCode,
  MAX_CREATE_DOCUMENT_INLINE_EXPANDED_CONTENT_CHARS as sharedMaxCreateDocumentInlineExpandedContentChars,
  MAX_CREATE_DOCUMENT_INLINE_IMAGE_ALT_TEXT_CHARS as sharedMaxCreateDocumentInlineImageAltTextChars,
  MAX_CREATE_DOCUMENT_INLINE_IMAGE_FILENAME_CHARS as sharedMaxCreateDocumentInlineImageFilenameChars,
  MAX_CREATE_DOCUMENT_INLINE_IMAGE_PLACEHOLDER_CHARS as sharedMaxCreateDocumentInlineImagePlaceholderChars,
  MAX_CREATE_DOCUMENT_INLINE_IMAGE_REQUEST_BODY_BYTES as sharedMaxCreateDocumentInlineImageRequestBodyBytes,
  MAX_CREATE_DOCUMENT_INLINE_IMAGES as sharedMaxCreateDocumentInlineImages,
  SourceLinkedPlanCreateErrorCode as sharedSourceLinkedPlanCreateErrorCode,
  SourceLinkedPlanOutcome as sharedSourceLinkedPlanOutcome,
  SourceLinkedPlanPolicy as sharedSourceLinkedPlanPolicy,
  sourceLinkedPlanPolicySchema as sharedSourceLinkedPlanPolicySchema,
} from "./create-document.ts";
import type { CustomFieldValueDetail } from "./custom-field.js";
import type { DocumentStatusMutationCapability } from "./document-status-mutation.ts";
import type { DocumentVersion } from "./document-version.js";
import type { GitHubIssueSource } from "./github-issue-sync";
import type { PriorityFilterValue } from "./priority-filter.ts";
import { TABLE_PAGE_SIZE_MAX } from "./table-page-size-limits.ts";
import type { TagSummary } from "./tag.js";
import type { ProjectTeamOption } from "./teams.js";
import type { BasicUser } from "./user.js";

export const artifactRepositoryEntrySchema =
  sharedArtifactRepositoryEntrySchema;
export const artifactRepositorySnapshotSchema =
  sharedArtifactRepositorySnapshotSchema;
export const ChecksStatus = SharedChecksStatus;
export const DocumentStatus = SharedDocumentStatus;
export const DOCUMENT_STATUS_OPTIONS = SHARED_DOCUMENT_STATUS_OPTIONS;
export const IssueStatus = SharedIssueStatus;
export const ISSUE_STATUS_OPTIONS = SHARED_ISSUE_STATUS_OPTIONS;
export const DocumentType = SharedDocumentType;
export const DOCUMENT_TYPE_OPTIONS = SHARED_DOCUMENT_TYPE_OPTIONS;
export const DocumentTypeAlias = SharedDocumentTypeAlias;
export const DocumentTypeInput = SharedDocumentTypeInput;
export const DOCUMENT_TYPE_INPUT_OPTIONS = SHARED_DOCUMENT_TYPE_INPUT_OPTIONS;
export const normalizeDocumentType = sharedNormalizeDocumentType;
export const statusOptionsForSubtype = sharedStatusOptionsForSubtype;
export const fallbackStatusForSubtype = sharedFallbackStatusForSubtype;
export const isTerminalStatusForSubtype = sharedIsTerminalStatusForSubtype;
export const PullRequestState = SharedPullRequestState;
export const RepositoryRole = SharedRepositoryRole;
export const ReviewDecision = SharedReviewDecision;
export const SnapshotSource = SharedSnapshotSource;
export const snapshotSourceSchema = sharedSnapshotSourceSchema;
export const isPrimaryRepoObserved = sharedIsPrimaryRepoObserved;
export const isSnapshotCorrectable = sharedIsSnapshotCorrectable;

export type ArtifactRepositoryEntry = z.infer<
  typeof artifactRepositoryEntrySchema
>;
export type ArtifactRepositorySnapshot = z.infer<
  typeof artifactRepositorySnapshotSchema
>;
export type ChecksStatus = (typeof ChecksStatus)[keyof typeof ChecksStatus];
export type DocumentStatus =
  (typeof DocumentStatus)[keyof typeof DocumentStatus];
export type IssueStatus = (typeof IssueStatus)[keyof typeof IssueStatus];

export type ArtifactStatus = DocumentStatus | IssueStatus;

export const TERMINAL_DOCUMENT_STATUSES = SHARED_TERMINAL_DOCUMENT_STATUSES;

export const TERMINAL_ISSUE_STATUSES = SHARED_TERMINAL_ISSUE_STATUSES;

export type DocumentType = (typeof DocumentType)[keyof typeof DocumentType];
export type DocumentTypeAlias =
  (typeof DocumentTypeAlias)[keyof typeof DocumentTypeAlias];
export type DocumentTypeInput =
  (typeof DocumentTypeInput)[keyof typeof DocumentTypeInput];
export type PullRequestState =
  (typeof PullRequestState)[keyof typeof PullRequestState];
export type RepositoryRole =
  (typeof RepositoryRole)[keyof typeof RepositoryRole];
export type ReviewDecision =
  (typeof ReviewDecision)[keyof typeof ReviewDecision];
export type SnapshotSource =
  (typeof SnapshotSource)[keyof typeof SnapshotSource];

export type {
  CreateDocumentInlineImageInput,
  CreateDocumentInput,
  CreateDocumentRequestBody,
  CreateDocumentResponse,
  CreatedDocumentInlineImage,
  RepositorySelectionInput,
  SourceLinkedPlanAmbiguousPlan,
  SourceLinkedPlanAmbiguousResponse,
  SourceLinkedPlanResult,
} from "./create-document.ts";

export const CreateDocumentErrorCode = sharedCreateDocumentErrorCode;
export const MAX_CREATE_DOCUMENT_INLINE_EXPANDED_CONTENT_CHARS =
  sharedMaxCreateDocumentInlineExpandedContentChars;
export const MAX_CREATE_DOCUMENT_INLINE_IMAGE_ALT_TEXT_CHARS =
  sharedMaxCreateDocumentInlineImageAltTextChars;
export const MAX_CREATE_DOCUMENT_INLINE_IMAGE_FILENAME_CHARS =
  sharedMaxCreateDocumentInlineImageFilenameChars;
export const MAX_CREATE_DOCUMENT_INLINE_IMAGE_PLACEHOLDER_CHARS =
  sharedMaxCreateDocumentInlineImagePlaceholderChars;
export const MAX_CREATE_DOCUMENT_INLINE_IMAGE_REQUEST_BODY_BYTES =
  sharedMaxCreateDocumentInlineImageRequestBodyBytes;
export const MAX_CREATE_DOCUMENT_INLINE_IMAGES =
  sharedMaxCreateDocumentInlineImages;
export const SourceLinkedPlanCreateErrorCode =
  sharedSourceLinkedPlanCreateErrorCode;
export const SourceLinkedPlanOutcome = sharedSourceLinkedPlanOutcome;
export const SourceLinkedPlanPolicy = sharedSourceLinkedPlanPolicy;
export const sourceLinkedPlanPolicySchema = sharedSourceLinkedPlanPolicySchema;

export type CreateDocumentErrorCode =
  (typeof CreateDocumentErrorCode)[keyof typeof CreateDocumentErrorCode];
export type SourceLinkedPlanCreateErrorCode =
  (typeof SourceLinkedPlanCreateErrorCode)[keyof typeof SourceLinkedPlanCreateErrorCode];
export type SourceLinkedPlanOutcome =
  (typeof SourceLinkedPlanOutcome)[keyof typeof SourceLinkedPlanOutcome];
export type SourceLinkedPlanPolicy =
  (typeof SourceLinkedPlanPolicy)[keyof typeof SourceLinkedPlanPolicy];

export const DOCUMENT_ROUTE_PREFIX = "documents";
export const ISSUES_LIST_ROUTE_SEGMENT = "issues";
export const RETIRED_ISSUES_ROUTE_SEGMENT = "features";

export const TYPE_ROUTE_PREFIX: Partial<Record<DocumentType, string>> = {
  [DocumentType.Prd]: DOCUMENT_ROUTE_PREFIX,
  [DocumentType.ImplementationPlan]: DOCUMENT_ROUTE_PREFIX,
  [DocumentType.Feature]: DOCUMENT_ROUTE_PREFIX,
  [DocumentType.Doc]: DOCUMENT_ROUTE_PREFIX,
};

export const LEGACY_TYPE_ROUTE_PREFIXES: Partial<
  Record<DocumentType, readonly string[]>
> = {
  [DocumentType.Prd]: ["prds"],
  [DocumentType.ImplementationPlan]: ["implementation-plans"],
  [DocumentType.Feature]: [
    ISSUES_LIST_ROUTE_SEGMENT,
    RETIRED_ISSUES_ROUTE_SEGMENT,
  ],
};

export function getRoutePrefixForType(type: string): string | null {
  if (type in TYPE_ROUTE_PREFIX) {
    return TYPE_ROUTE_PREFIX[type as DocumentType] ?? null;
  }
  return null;
}

export type Document = {
  githubSource?: GitHubIssueSource;
  id: string;
  organizationId: string;
  projectId: string | null;
  type: DocumentType;
  title: string;
  slug: string;
  fileName: string | null;
  status: ArtifactStatus;
  priority: Priority | null;
  latestVersion: number;
  createdById: string;
  createdBy?: BasicUser | null;
  assigneeId: string | null;
  assignee: BasicUser | null;
  dueDate?: Date | null;
  approverId: string | null;
  approver: BasicUser | null;
  repositorySnapshot: ArtifactRepositorySnapshot;
  templateForType: DocumentType | null;
  sortOrder: number | null;
  createdAt: Date;
  updatedAt: Date;
};

export type DocumentWithProject = Document & {
  project?: {
    id: string;
    name: string;
    teams?: ProjectTeamOption[];
  } | null;
  statusMutation?: DocumentStatusMutationCapability;
  customFields?: CustomFieldValueDetail[];
  tags?: TagSummary[];
  viewerCanPlace?: boolean;
  dependencyCount?: number;
  parentArtifactId?: string;
};

export type DocumentDetail = DocumentWithProject & {
  version: DocumentVersion;
  latestVersionContent: string | null;
};

export type FindDocumentsOptions = {
  artifactIds?: string[];
  type?: DocumentTypeInput;
  types?: readonly DocumentTypeInput[];
  projectId?: string;
  assigneeId?: string;
  createdById?: string;
  unassignedProject?: boolean;
  limit?: number;
  offset?: number;
  recencyDays?: DocumentListRecencyDays;
  includeArchivedProjects?: boolean;
  search?: string;
  status?: readonly ArtifactStatus[];
  priority?: readonly PriorityFilterValue[];
  tagIds?: readonly string[];
  favoritesOnly?: boolean;
  hideCompletedItems?: boolean;
  dateWindow?: ArtifactDateWindow;
  sort?: AssignedTreeSort;
  groupBy?: Exclude<ArtifactGroupByMode, typeof ArtifactGroupByMode.None>;
  pageIndex?: number;
};

export type DocumentListPageParams = FindDocumentsOptions & {
  includeTotal: true;
};

export const DOCUMENT_LIST_DEFAULT_LIMIT = 200;
export const DOCUMENT_LIST_MAX_LIMIT = TABLE_PAGE_SIZE_MAX;
export const DOCUMENT_LIST_MAX_SEARCH_LENGTH = 200;
export const DOCUMENT_LIST_MAX_OFFSET = 10_000;
export const DOCUMENT_LIST_DEFAULT_RECENCY_DAYS = 90;
export const DOCUMENT_LIST_MIN_RECENCY_DAYS = 1;
export const DOCUMENT_LIST_MAX_RECENCY_DAYS = 3650;
export const DocumentListRecency = { All: "all" } as const;
export type DocumentListRecency =
  (typeof DocumentListRecency)[keyof typeof DocumentListRecency];
export type DocumentListRecencyDays = number | DocumentListRecency;

export type UpdateDocumentInput = {
  id: string;
  title?: string;
  fileName?: string;
  projectId?: string | null;
  approverId?: string | null;
  status?: ArtifactStatus;
  surface?: ArtifactStatusEditSurface;
  expectedStatus?: string;
  expectedPriority?: Priority | null;
  expectedTitle?: string;
  expectedAssigneeId?: string | null;
  priority?: Priority | null;
  dueDate?: Date | null;
  assigneeId?: string | null;
  sortOrder?: number | null;
};

export type MergeDocumentsInput = {
  primaryDocumentId: string;
  secondaryDocumentId: string;
};

export type DocumentMeta = {
  title: string;
  type?: DocumentType;
};

export type DocumentMetaMap = Record<string, DocumentMeta>;

export const BATCH_META_MAX_SLUGS = 50;

export function buildScopedDocumentPath(
  routePrefix: string,
  slug: string,
  orgSlug?: string | null
): string {
  return orgSlug
    ? `/${orgSlug}/${routePrefix}/${slug}`
    : `/${routePrefix}/${slug}`;
}

export const PROJECT_OPTIONAL_DOCUMENT_TYPES: ReadonlySet<DocumentType> =
  new Set<DocumentType>([DocumentType.Doc, DocumentType.Template]);

export function isProjectOptionalDocumentType(type: DocumentType): boolean {
  return PROJECT_OPTIONAL_DOCUMENT_TYPES.has(type);
}

export const documentTypeInputSchema = z
  .enum(DocumentTypeInput)
  .transform(normalizeDocumentType);

export type DocumentListPage = {
  appliedTypes?: DocumentType[];
  items: DocumentWithProject[];
  total: number;
  limit: number | null;
  offset: number;
  hasMore: boolean;
  pageIndex?: number;
  rowsBefore?: number;
  totalPages?: number;
  ordering?: ArtifactSectionOrdering;
  sections?: DocumentListSection[];
};

export type DocumentListSection = {
  documentIds: string[];
  total: number;
  continued: boolean;
};

export const documentListPageSchema = z.object({
  appliedTypes: z.array(documentTypeInputSchema).optional(),
  items: z.array(z.unknown()),
  total: z.number(),
  limit: z.number().nullable(),
  offset: z.number(),
  hasMore: z.boolean(),
  pageIndex: z.number().optional(),
  rowsBefore: z.number().optional(),
  totalPages: z.number().optional(),
  ordering: z.string().optional(),
  sections: z
    .array(
      z.object({
        documentIds: z.array(z.string()),
        total: z.number(),
        continued: z.boolean(),
      })
    )
    .optional(),
});

export function normalizeDocumentListResponse(
  response: unknown
): DocumentListPage {
  if (Array.isArray(response)) {
    const items = response as DocumentWithProject[];
    return {
      items,
      total: items.length,
      limit: null,
      offset: 0,
      hasMore: false,
    };
  }
  const parsed = documentListPageSchema.safeParse(response);
  if (parsed.success) {
    return {
      ...(parsed.data.appliedTypes
        ? { appliedTypes: parsed.data.appliedTypes }
        : {}),
      ...sectionPageFields(parsed.data),
      items: parsed.data.items as DocumentWithProject[],
      total: parsed.data.total,
      limit: parsed.data.limit,
      offset: parsed.data.offset,
      hasMore: parsed.data.hasMore,
    };
  }
  return { items: [], total: 0, limit: null, offset: 0, hasMore: false };
}

export const DOCUMENT_LIST_CONTINUATION_HEADERS = {
  Total: "x-document-list-total",
  HasMore: "x-document-list-has-more",
  NextOffset: "x-document-list-next-offset",
} as const;

export type DocumentListContinuation = {
  total: number;
  offset: number;
  pageCount: number;
  hasMore: boolean;
};

export function buildDocumentListContinuationHeaders(
  continuation: DocumentListContinuation
): Record<string, string> {
  const headers: Record<string, string> = {
    [DOCUMENT_LIST_CONTINUATION_HEADERS.Total]: String(continuation.total),
    [DOCUMENT_LIST_CONTINUATION_HEADERS.HasMore]: String(continuation.hasMore),
  };
  if (continuation.hasMore) {
    headers[DOCUMENT_LIST_CONTINUATION_HEADERS.NextOffset] = String(
      continuation.offset + continuation.pageCount
    );
  }
  return headers;
}

function sectionPageFields(
  parsed: z.infer<typeof documentListPageSchema>
): Partial<
  Pick<
    DocumentListPage,
    "pageIndex" | "rowsBefore" | "totalPages" | "ordering" | "sections"
  >
> {
  return {
    ...(parsed.pageIndex === undefined ? {} : { pageIndex: parsed.pageIndex }),
    ...(parsed.rowsBefore === undefined
      ? {}
      : { rowsBefore: parsed.rowsBefore }),
    ...(parsed.totalPages === undefined
      ? {}
      : { totalPages: parsed.totalPages }),
    ...namedOrdering(parsed.ordering),
    ...(parsed.sections === undefined ? {} : { sections: parsed.sections }),
  };
}

function namedOrdering(named: string | undefined): {
  ordering?: ArtifactSectionOrdering;
} {
  const match = Object.values(ArtifactSectionOrdering).find(
    (value) => value === named
  );
  return match === undefined ? {} : { ordering: match };
}

import {
  POSTGRES_INT4_MAX,
  POSTGRES_INT4_MIN,
} from "@closedloop-ai/loops-api/column-limits";
import { MAX_ADDITIONAL_REPOS } from "@closedloop-ai/loops-api/context-pack";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import {
  IMAGE_MIME_TYPES,
  MAX_INLINE_IMAGE_ATTACHMENT_BASE64_CHARS,
} from "@repo/api/src/types/attachment";
import { BATCH_MUTATION_ENTITY_LIMIT } from "@repo/api/src/types/batch-mutation-limits";
import { BatchPriorityArtifactKind } from "@repo/api/src/types/batch-priority-kind";
import { Priority } from "@repo/api/src/types/common";
import {
  DocumentType,
  documentTypeInputSchema,
  isProjectOptionalDocumentType,
  MAX_CREATE_DOCUMENT_INLINE_IMAGE_ALT_TEXT_CHARS,
  MAX_CREATE_DOCUMENT_INLINE_IMAGE_FILENAME_CHARS,
  MAX_CREATE_DOCUMENT_INLINE_IMAGE_PLACEHOLDER_CHARS,
  MAX_CREATE_DOCUMENT_INLINE_IMAGES,
  sourceLinkedPlanPolicySchema,
  statusOptionsForSubtype,
} from "@repo/api/src/types/document";
import { customFieldFilterSetSchema } from "@repo/api/src/types/document-metric-scope";
import {
  MAX_DOCUMENT_VERSION_INLINE_IMAGE_ALT_TEXT_CHARS,
  MAX_DOCUMENT_VERSION_INLINE_IMAGE_FILENAME_CHARS,
  MAX_DOCUMENT_VERSION_INLINE_IMAGE_PLACEHOLDER_CHARS,
  MAX_DOCUMENT_VERSION_INLINE_IMAGES,
} from "@repo/api/src/types/document-version";
import { unguardedGuardMessage } from "@repo/api/src/types/optimistic-write-guard";
import {
  containsNulCharacter,
  PostgresTextRejection,
} from "@repo/api/src/types/postgres-text";
import { isArtifactPriorityEditSurface } from "@repo/api/src/types/priority-contract";
import {
  MOVE_ARTIFACT_EXPECTED_ORDER_LIMIT,
  MovePosition,
} from "@repo/api/src/types/project-artifact-move";
import { z } from "zod";
import { uuidOrSlug } from "@/lib/identifier-utils";
import {
  repoBranchSchema,
  repoFullNameSchema,
} from "@/lib/repo-validator-helpers";
import {
  sanitizedTextFields,
  sanitizeTextFields,
  sanitizeTextValue,
} from "@/lib/sanitize-text-fields";
import {
  ARTIFACT_PRIORITY_EDIT_SURFACE_ERROR,
  optionalArtifactEditSurface,
  optionalSingleArtifactEditSurface,
} from "@/lib/single-artifact-edit-surface";
import { isRecord } from "@/lib/type-guards";
import { addArtifactDateWindowIssues } from "@/lib/validators/artifact-date-window";
import { anyArtifactStatusEnum } from "@/lib/validators/artifact-status";
import { transformIsoDateTime } from "@/lib/validators/date-time";
import { documentListFilterShape } from "./document-list-validators";

const optionalBulkDocumentStatusEditSurface =
  optionalArtifactEditSurface.refine(
    (value) => value === undefined || value === ArtifactStatusEditSurface.Bulk,
    { message: "surface cannot have originated a bulk status write" }
  );
const optionalArtifactPriorityEditSurface = optionalArtifactEditSurface.refine(
  (value) => value === undefined || isArtifactPriorityEditSurface(value),
  { message: ARTIFACT_PRIORITY_EDIT_SURFACE_ERROR }
);
export const optionalSingleArtifactPriorityEditSurface =
  optionalSingleArtifactEditSurface.refine(
    (value) => value === undefined || isArtifactPriorityEditSurface(value),
    { message: ARTIFACT_PRIORITY_EDIT_SURFACE_ERROR }
  );
const dueDateInput = z
  .union([z.iso.date(), z.iso.datetime({ offset: true })])
  .transform(transformDueDateInput);
const nullableDueDateInput = dueDateInput.nullable();
const priorityEnum = z.enum(Priority);

export const ARTIFACT_SORT_ORDER_MAX = Math.floor(POSTGRES_INT4_MAX / 2);

const artifactSortOrderSchema = z
  .number()
  .int()
  .min(POSTGRES_INT4_MIN)
  .max(ARTIFACT_SORT_ORDER_MAX);

const documentRepoEntrySchema = z.object({
  fullName: repoFullNameSchema,
  branch: repoBranchSchema.nullable().optional(),
});

const repositorySelectionInputSchema = z.object({
  primary: documentRepoEntrySchema,
  additional: z
    .array(documentRepoEntrySchema)
    .max(MAX_ADDITIONAL_REPOS)
    .optional(),
});

const createDocumentBodyValidator = z
  .object({
    projectId: uuidOrSlug().optional(),
    sourceId: uuidOrSlug().optional(),
    type: documentTypeInputSchema.pipe(
      z.enum(DocumentType).exclude(["Template"])
    ),
    title: z.string().min(1, "Title is required"),
    fileName: z.string().optional(),
    approverId: z.uuid().nullable().optional(),
    status: anyArtifactStatusEnum.optional(),
    priority: priorityEnum.optional(),
    dueDate: nullableDueDateInput.optional(),
    content: z.string(),
    inlineImages: z
      .array(
        z.object({
          placeholder: sanitizeTextValue(
            z
              .string()
              .min(1)
              .max(MAX_CREATE_DOCUMENT_INLINE_IMAGE_PLACEHOLDER_CHARS)
          ),
          filename: sanitizeTextValue(
            z
              .string()
              .min(1)
              .max(MAX_CREATE_DOCUMENT_INLINE_IMAGE_FILENAME_CHARS)
          ),
          mimeType: z.enum(IMAGE_MIME_TYPES),
          dataBase64: z
            .string()
            .min(1)
            .max(MAX_INLINE_IMAGE_ATTACHMENT_BASE64_CHARS),
          altText: sanitizeTextValue(
            z.string().max(MAX_CREATE_DOCUMENT_INLINE_IMAGE_ALT_TEXT_CHARS)
          ).optional(),
        })
      )
      .max(MAX_CREATE_DOCUMENT_INLINE_IMAGES)
      .optional(),
    assigneeId: z.uuid().nullable().optional(),
    repositorySelection: repositorySelectionInputSchema.optional(),
    sourceLinkedPlanPolicy: sourceLinkedPlanPolicySchema.optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.status === undefined ||
      statusOptionsForSubtype(data.type).includes(data.status),
    {
      message: "status is not a valid value for the document type",
      path: ["status"],
    }
  )
  .refine(
    (data) =>
      isProjectOptionalDocumentType(data.type) || Boolean(data.projectId),
    {
      message: "projectId is required for this document type",
      path: ["projectId"],
    }
  )
  .refine(
    (data) =>
      data.sourceLinkedPlanPolicy === undefined ||
      data.type === DocumentType.ImplementationPlan,
    {
      message:
        "sourceLinkedPlanPolicy is valid only for implementation plan creates",
      path: ["sourceLinkedPlanPolicy"],
    }
  )
  .refine(
    (data) =>
      data.sourceLinkedPlanPolicy === undefined || Boolean(data.sourceId),
    {
      message: "sourceId is required when sourceLinkedPlanPolicy is set",
      path: ["sourceId"],
    }
  )
  .refine(
    (data) =>
      data.sourceLinkedPlanPolicy === undefined ||
      data.inlineImages === undefined ||
      data.inlineImages.length === 0,
    {
      message: "inlineImages are not supported with sourceLinkedPlanPolicy",
      path: ["inlineImages"],
    }
  );

const updateDocumentBodyValidator = z
  .object({
    title: z.string().min(1).optional(),
    fileName: z.string().optional(),
    approverId: z.uuid().nullable().optional(),
    status: anyArtifactStatusEnum.optional(),
    surface: optionalSingleArtifactEditSurface,
    priority: priorityEnum.nullable().optional(),
    dueDate: nullableDueDateInput.optional(),
    projectId: uuidOrSlug().nullable().optional(),
    assigneeId: z.uuid().nullable().optional(),
    expectedStatus: nulFreeString(z.string().min(1)).optional(),
    expectedPriority: priorityEnum.nullable().optional(),
    expectedTitle: nulFreeString(z.string()).optional(),
    expectedAssigneeId: z.uuid().nullable().optional(),
    sortOrder: artifactSortOrderSchema.nullable().optional(),
    customFields: z
      .record(
        z.uuid(),
        sanitizeTextValue(
          z.union([
            z.string().max(10_000),
            z.number(),
            z.array(z.uuid()).max(100),
            z.null(),
          ])
        )
      )
      .optional(),
  })
  .strict()
  .refine(
    (body) => body.expectedTitle === undefined || body.title !== undefined,
    { message: unguardedGuardMessage("title"), path: ["expectedTitle"] }
  )
  .refine(
    (body) =>
      body.expectedAssigneeId === undefined || body.assigneeId !== undefined,
    {
      message: unguardedGuardMessage("assigneeId"),
      path: ["expectedAssigneeId"],
    }
  );

const newVersionBodyValidator = z.object({
  content: z.string(),
  inlineImages: z
    .array(
      z.object({
        placeholder: sanitizeTextValue(
          z
            .string()
            .min(1)
            .max(MAX_DOCUMENT_VERSION_INLINE_IMAGE_PLACEHOLDER_CHARS)
        ),
        filename: sanitizeTextValue(
          z
            .string()
            .min(1)
            .max(MAX_DOCUMENT_VERSION_INLINE_IMAGE_FILENAME_CHARS)
        ),
        mimeType: z.enum(IMAGE_MIME_TYPES),
        dataBase64: z
          .string()
          .min(1)
          .max(MAX_INLINE_IMAGE_ATTACHMENT_BASE64_CHARS),
        altText: sanitizeTextValue(
          z.string().max(MAX_DOCUMENT_VERSION_INLINE_IMAGE_ALT_TEXT_CHARS)
        ).optional(),
      })
    )
    .max(MAX_DOCUMENT_VERSION_INLINE_IMAGES)
    .optional(),
});

export const createDocumentValidator = sanitizeTextFields(
  createDocumentBodyValidator,
  sanitizedTextFields({
    projectId: false,
    sourceId: false,
    type: false,
    title: true,
    fileName: true,
    approverId: false,
    status: false,
    priority: false,
    dueDate: false,
    content: true,
    inlineImages: false,
    assigneeId: false,
    repositorySelection: false,
    sourceLinkedPlanPolicy: false,
  } satisfies Record<keyof typeof createDocumentBodyValidator.shape, boolean>)
);

export const updateDocumentValidator = sanitizeTextFields(
  updateDocumentBodyValidator,
  sanitizedTextFields({
    title: true,
    fileName: true,
    approverId: false,
    status: false,
    surface: false,
    priority: false,
    dueDate: false,
    projectId: false,
    assigneeId: false,
    expectedStatus: false,
    expectedPriority: false,
    expectedTitle: false,
    expectedAssigneeId: false,
    sortOrder: false,
    customFields: false,
  } satisfies Record<keyof typeof updateDocumentBodyValidator.shape, boolean>)
);

export const newVersionValidator = sanitizeTextFields(
  newVersionBodyValidator,
  sanitizedTextFields({
    content: true,
    inlineImages: false,
  } satisfies Record<keyof typeof newVersionBodyValidator.shape, boolean>)
);

export const batchDocumentIdsSchema = z
  .array(z.uuid())
  .min(1, "At least one document ID required")
  .max(BATCH_MUTATION_ENTITY_LIMIT);
const expectedByIdKeySchema = z.uuid();
const expectedStatusValueSchema = nulFreeString(z.string().min(1));

const batchSelectionQuerySchema = documentListFilterShape
  .omit({
    limit: true,
    offset: true,
    includeTotal: true,
    customFieldSortId: true,
    customFieldSortDir: true,
    sortBy: true,
    sortDir: true,
    groupBy: true,
    pageIndex: true,
  })
  .extend({
    unassignedProject: z
      .union([z.boolean(), documentListFilterShape.shape.unassignedProject])
      .optional(),
    includeArchivedProjects: z
      .union([
        z.boolean(),
        documentListFilterShape.shape.includeArchivedProjects,
      ])
      .optional(),
    favoritesOnly: z
      .union([z.boolean(), documentListFilterShape.shape.favoritesOnly])
      .optional(),
    customFieldFilters: z
      .union([
        customFieldFilterSetSchema,
        documentListFilterShape.shape.customFieldFilters,
      ])
      .optional(),
  })
  .superRefine(addArtifactDateWindowIssues);

export const batchDocumentSelectionSchema = z
  .object({
    query: batchSelectionQuerySchema,
    excludedIds: z.array(z.uuid()).max(BATCH_MUTATION_ENTITY_LIMIT).optional(),
  })
  .strict();

export type BatchDocumentSelection = z.infer<
  typeof batchDocumentSelectionSchema
>;

export function refineBatchSelectionArms(
  body: { documentIds?: string[]; selection?: BatchDocumentSelection },
  context: z.RefinementCtx
): void {
  const named = [body.documentIds, body.selection].filter(
    (arm) => arm !== undefined
  ).length;
  if (named === 1) {
    return;
  }
  context.addIssue({
    code: "custom",
    message: "Provide exactly one of documentIds or selection",
    path: ["selection"],
  });
}

export const batchMoveDocumentsValidator = z
  .object({
    documentIds: batchDocumentIdsSchema.optional(),
    selection: batchDocumentSelectionSchema.optional(),
    targetProjectId: z.uuid().nullable(),
  })
  .superRefine(refineBatchSelectionArms);

export const mergeDocumentsValidator = z
  .object({
    primaryDocumentId: z.uuid(),
    secondaryDocumentId: z.uuid(),
  })
  .refine((data) => data.primaryDocumentId !== data.secondaryDocumentId, {
    message: "Primary and secondary document IDs must be different",
    path: ["secondaryDocumentId"],
  });

const expectedStatusByIdGuard = expectedByIdGuard(
  "expectedStatusById",
  expectedStatusValueSchema
);
const expectedPriorityByIdGuard = expectedByIdGuard(
  "expectedPriorityById",
  priorityEnum.nullable()
);

function refineExpectedByIdRequiresIds(
  field: string,
  body: { selection?: BatchDocumentSelection; expectedById?: unknown },
  context: z.RefinementCtx
): boolean {
  if (body.selection === undefined || body.expectedById === undefined) {
    return false;
  }
  context.addIssue({
    code: "custom",
    message: `${field} cannot be combined with selection`,
    path: [field],
  });
  return true;
}

export const batchUpdateStatusValidator = z
  .object({
    documentIds: batchDocumentIdsSchema.optional(),
    selection: batchDocumentSelectionSchema.optional(),
    expectedStatusById: expectedStatusByIdGuard.schema.optional(),
    status: anyArtifactStatusEnum,
    surface: optionalBulkDocumentStatusEditSurface,
    undoOfTransactionId: z.uuid().optional(),
  })
  .strict()
  .superRefine((body, context) => {
    refineBatchSelectionArms(body, context);
    const statusGuardRejected = refineExpectedByIdRequiresIds(
      "expectedStatusById",
      { selection: body.selection, expectedById: body.expectedStatusById },
      context
    );
    if (!statusGuardRejected) {
      expectedStatusByIdGuard.refineEntries(
        body.documentIds ?? [],
        body.expectedStatusById,
        context
      );
    }
  });

export const batchUpdatePriorityValidator = z
  .object({
    kind: z.enum(BatchPriorityArtifactKind).optional(),
    documentIds: batchDocumentIdsSchema.optional(),
    selection: batchDocumentSelectionSchema.optional(),
    expectedPriorityById: expectedPriorityByIdGuard.schema.optional(),
    priority: priorityEnum.nullable(),
    surface: optionalArtifactPriorityEditSurface,
  })
  .strict()
  .superRefine((body, context) => {
    refineBatchSelectionArms(body, context);
    refineSelectionIsDocumentOnly(body, context);
    const priorityGuardRejected = refineExpectedByIdRequiresIds(
      "expectedPriorityById",
      { selection: body.selection, expectedById: body.expectedPriorityById },
      context
    );
    if (!priorityGuardRejected) {
      expectedPriorityByIdGuard.refineEntries(
        body.documentIds ?? [],
        body.expectedPriorityById,
        context
      );
    }
  });

export const batchDeleteValidator = z
  .object({
    documentIds: batchDocumentIdsSchema.optional(),
    selection: batchDocumentSelectionSchema.optional(),
  })
  .superRefine(refineBatchSelectionArms);

const expectedOrderSchema = z
  .array(z.uuid())
  .max(
    MOVE_ARTIFACT_EXPECTED_ORDER_LIMIT,
    `expectedOrder supports at most ${MOVE_ARTIFACT_EXPECTED_ORDER_LIMIT} artifacts`
  )
  .optional();

export const moveArtifactValidator = z.discriminatedUnion("position", [
  z
    .object({
      artifactId: uuidOrSlug(),
      position: z.literal(MovePosition.Top),
      expectedOrder: expectedOrderSchema,
    })
    .strict(),
  z
    .object({
      artifactId: uuidOrSlug(),
      position: z.literal(MovePosition.Bottom),
      expectedOrder: expectedOrderSchema,
    })
    .strict(),
  z
    .object({
      artifactId: uuidOrSlug(),
      position: z.literal(MovePosition.Before),
      referenceArtifactId: uuidOrSlug(),
      expectedOrder: expectedOrderSchema,
    })
    .strict(),
  z
    .object({
      artifactId: uuidOrSlug(),
      position: z.literal(MovePosition.After),
      referenceArtifactId: uuidOrSlug(),
      expectedOrder: expectedOrderSchema,
    })
    .strict(),
]);

function transformDueDateInput(value: string): Date {
  const isoDateTime = value.includes("T") ? value : `${value}T00:00:00.000Z`;
  return transformIsoDateTime(isoDateTime) ?? new Date(isoDateTime);
}

function expectedByIdGuard<TValue>(
  field: string,
  valueSchema: z.ZodType<TValue>
) {
  const schema = z
    .custom<Record<string, TValue>>((value) => isRecord(value), {
      message: `${field} must be an object`,
    })
    .superRefine((expectedById, context) => {
      if (Object.keys(expectedById).length > BATCH_MUTATION_ENTITY_LIMIT) {
        context.addIssue({
          code: z.ZodIssueCode.too_big,
          maximum: BATCH_MUTATION_ENTITY_LIMIT,
          origin: "object",
          inclusive: true,
          message: `${field} supports at most ${BATCH_MUTATION_ENTITY_LIMIT} documents`,
        });
      }
    });

  return {
    schema,
    refineEntries(
      documentIds: string[],
      expectedById: Record<string, TValue> | undefined,
      context: z.RefinementCtx
    ): void {
      if (!expectedById) {
        return;
      }
      if (Object.keys(expectedById).length > BATCH_MUTATION_ENTITY_LIMIT) {
        return;
      }
      const selectedIds = new Set(documentIds);
      for (const [documentId, expectedValue] of Object.entries(expectedById)) {
        refineExpectedByIdEntry(
          { context, field, selectedIds, valueSchema },
          documentId,
          expectedValue
        );
      }
    },
  };
}

function refineExpectedByIdEntry<TValue>(
  scope: {
    context: z.RefinementCtx;
    field: string;
    selectedIds: Set<string>;
    valueSchema: z.ZodType<TValue>;
  },
  documentId: string,
  expectedValue: TValue
): void {
  const { context, field, selectedIds, valueSchema } = scope;
  const keyResult = expectedByIdKeySchema.safeParse(documentId);
  if (!keyResult.success) {
    addIssuesUnderKey(context, field, documentId, keyResult.error.issues);
    return;
  }

  if (!selectedIds.has(documentId)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: `${field} keys must be selected documentIds`,
      path: [field, documentId],
    });
    return;
  }

  const valueResult = valueSchema.safeParse(expectedValue);
  if (!valueResult.success) {
    addIssuesUnderKey(context, field, documentId, valueResult.error.issues);
  }
}

function addIssuesUnderKey(
  context: z.RefinementCtx,
  field: string,
  documentId: string,
  issues: z.core.$ZodIssue[]
): void {
  for (const issue of issues) {
    context.addIssue({ ...issue, path: [field, documentId, ...issue.path] });
  }
}

function nulFreeString<Schema extends z.ZodType<string>>(schema: Schema) {
  return schema.refine(
    (value) => !containsNulCharacter(value),
    PostgresTextRejection.ContainsNul
  );
}

function refineSelectionIsDocumentOnly(
  body: {
    kind?: BatchPriorityArtifactKind;
    selection?: BatchDocumentSelection;
  },
  context: z.RefinementCtx
): void {
  if (
    body.selection === undefined ||
    body.kind === undefined ||
    body.kind === BatchPriorityArtifactKind.Document
  ) {
    return;
  }
  context.addIssue({
    code: "custom",
    message: `selection cannot be combined with kind ${body.kind}`,
    path: ["selection"],
  });
}

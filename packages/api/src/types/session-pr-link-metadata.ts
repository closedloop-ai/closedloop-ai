import { z } from "zod";
import { normalizeRepoFullName } from "./branch.ts";

export const SessionPrRelationType = {
  Created: "CREATED",
  Referenced: "REFERENCED",
  Reviewed: "REVIEWED",
} as const;
export type SessionPrRelationType =
  (typeof SessionPrRelationType)[keyof typeof SessionPrRelationType];

export const SessionArtifactLinkKind = {
  SessionPr: "session_pr",
  SessionPrSet: "session_pr_set",
  SessionPrProse: "session_pr_prose",
  SessionBranch: "session_branch",
  SessionEvidence: "session_evidence",
  /**
   * ISS-14805: a session-to-STORYBOOK_STORY link written by the story-ref
   * ingest lane, which owns its replacement.
   */
  SessionStorybookStory: "session_storybook_story",
} as const;
export type SessionArtifactLinkKind =
  (typeof SessionArtifactLinkKind)[keyof typeof SessionArtifactLinkKind];

export const SessionPrPurpose = {
  Authored: "authored",
  Reviewed: "reviewed",
  Referenced: "referenced",
  Unknown: "unknown",
} as const;
export type SessionPrPurpose =
  (typeof SessionPrPurpose)[keyof typeof SessionPrPurpose];

export const SESSION_PR_PURPOSE_LABELS: Record<SessionPrPurpose, string> = {
  [SessionPrPurpose.Authored]: "Authored PR",
  [SessionPrPurpose.Reviewed]: "Reviewed PR",
  [SessionPrPurpose.Referenced]: "Referenced PR",
  [SessionPrPurpose.Unknown]: "Unknown PR purpose",
};

export const sessionPrRelationTypeSchema = z.enum([
  SessionPrRelationType.Created,
  SessionPrRelationType.Referenced,
  SessionPrRelationType.Reviewed,
]);

export const persistedSessionPrRelationTypesSchema = z
  .array(z.unknown())
  .transform((values) =>
    values.flatMap((value) => {
      const parsed = sessionPrRelationTypeSchema.safeParse(value);
      return parsed.success ? [parsed.data] : [];
    })
  );

export const persistedSessionPrRefSchema = z.object({
  repositoryFullName: z.string().min(1),
  prNumber: z.number().int().positive(),
  relationTypes: persistedSessionPrRelationTypesSchema,
  method: z.string().min(1).optional(),
});

export type PersistedSessionPrRef = z.infer<typeof persistedSessionPrRefSchema>;

const persistedSessionArtifactLinkKinds: ReadonlySet<unknown> = new Set(
  Object.values(SessionArtifactLinkKind)
);

const persistedSessionArtifactLinkKindsSchema = z
  .array(z.unknown())
  .transform((values) =>
    values.filter((value): value is SessionArtifactLinkKind =>
      persistedSessionArtifactLinkKinds.has(value)
    )
  );

export const sessionPrIdentityMetadataSchema = z
  .object({
    linkKind: z
      .enum([
        SessionArtifactLinkKind.SessionPr,
        SessionArtifactLinkKind.SessionPrProse,
        SessionArtifactLinkKind.SessionBranch,
      ])
      .optional(),
    linkKinds: persistedSessionArtifactLinkKindsSchema.optional(),
    repositoryFullName: z.string().min(1).optional(),
    prNumber: z.number().int().positive().optional(),
    prRefs: z.array(persistedSessionPrRefSchema).optional(),
    relationTypes: persistedSessionPrRelationTypesSchema.optional(),
  })
  .passthrough();

export const SessionPrMetadataClassificationKind = {
  Canonical: "canonical",
  Legacy: "legacy",
  None: "none",
  Invalid: "invalid",
} as const;
export type SessionPrMetadataClassificationKind =
  (typeof SessionPrMetadataClassificationKind)[keyof typeof SessionPrMetadataClassificationKind];

export type SessionPrMetadataClassification = {
  kind: SessionPrMetadataClassificationKind;
  refs: PersistedSessionPrRef[];
};

export function classifySessionPrMetadata(
  metadata: unknown
): SessionPrMetadataClassification {
  const hasPrRefs = hasOwn(metadata, "prRefs");
  const parsed = sessionPrIdentityMetadataSchema.safeParse(metadata);
  if (!parsed.success) {
    return invalidClassification();
  }
  if (hasPrRefs) {
    return {
      kind: SessionPrMetadataClassificationKind.Canonical,
      refs: parsed.data.prRefs ?? [],
    };
  }
  if (parsed.data.linkKinds?.includes(SessionArtifactLinkKind.SessionPrSet)) {
    return invalidClassification();
  }
  if (parsed.data.linkKind !== SessionArtifactLinkKind.SessionPr) {
    return {
      kind: SessionPrMetadataClassificationKind.None,
      refs: [],
    };
  }
  const hasRepository = parsed.data.repositoryFullName !== undefined;
  const hasNumber = parsed.data.prNumber !== undefined;
  if (hasRepository !== hasNumber) {
    return invalidClassification();
  }
  return {
    kind: SessionPrMetadataClassificationKind.Legacy,
    refs:
      hasRepository && hasNumber
        ? [
            {
              repositoryFullName: parsed.data.repositoryFullName ?? "",
              prNumber: parsed.data.prNumber ?? 0,
              relationTypes: parsed.data.relationTypes ?? [],
            },
          ]
        : [],
  };
}

export function sessionPrRefsFromMetadata(
  metadata: unknown
): PersistedSessionPrRef[] {
  return classifySessionPrMetadata(metadata).refs;
}

export function allowsUniqueBranchPrFallback(metadata: unknown): boolean {
  const classification = classifySessionPrMetadata(metadata);
  return (
    classification.kind === SessionPrMetadataClassificationKind.Legacy &&
    classification.refs.length === 0
  );
}

export function hasSessionPrLinkKind(metadata: unknown): boolean {
  const classification = classifySessionPrMetadata(metadata);
  return (
    classification.kind === SessionPrMetadataClassificationKind.Legacy ||
    classification.kind === SessionPrMetadataClassificationKind.Canonical
  );
}

export function deriveSessionPrPurposeFromRelationTypes(
  relationTypes: readonly SessionPrRelationType[],
  confidence?: number
): SessionPrPurpose {
  if (confidence !== undefined && confidence < 0.5) {
    return SessionPrPurpose.Unknown;
  }
  if (relationTypes.includes(SessionPrRelationType.Created)) {
    return SessionPrPurpose.Authored;
  }
  if (relationTypes.includes(SessionPrRelationType.Reviewed)) {
    return SessionPrPurpose.Reviewed;
  }
  if (relationTypes.includes(SessionPrRelationType.Referenced)) {
    return SessionPrPurpose.Referenced;
  }
  return SessionPrPurpose.Unknown;
}

export function sessionPrIdentityKey(
  repositoryFullName: string | null | undefined,
  prNumber: number | string
): string {
  const trimmedRepository = repositoryFullName?.trim();
  const normalizedRepository = trimmedRepository
    ? normalizeRepoFullName(trimmedRepository)
    : null;
  const normalizedNumber = String(prNumber).trim();
  return normalizedRepository
    ? `${normalizedRepository}#${normalizedNumber}`
    : `legacy#${normalizedNumber}`;
}

export function declaresSessionBranchLinkKind(
  metadata: {
    linkKind?: SessionArtifactLinkKind | null;
    linkKinds?: readonly SessionArtifactLinkKind[] | null;
  } | null
): boolean {
  if (!metadata) {
    return false;
  }
  return (
    metadata.linkKind === SessionArtifactLinkKind.SessionBranch ||
    metadata.linkKinds?.includes(SessionArtifactLinkKind.SessionBranch) === true
  );
}

function hasOwn(value: unknown, key: string): boolean {
  return (
    value !== null && typeof value === "object" && Object.hasOwn(value, key)
  );
}

function invalidClassification(): SessionPrMetadataClassification {
  return {
    kind: SessionPrMetadataClassificationKind.Invalid,
    refs: [],
  };
}

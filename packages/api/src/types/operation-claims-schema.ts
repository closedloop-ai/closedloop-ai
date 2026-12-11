import { z } from "zod";
import {
  MAX_SYNCED_OPERATION_CLAIMS,
  OperationKind,
} from "./attribution-evidence.ts";
import {
  MAX_CANDIDATE_REQUEST_KEYS,
  MAX_UNSUPPORTED_TOOL_NAMES,
  type OperationClaim,
  type OperationClaimResultEntity,
  OperationClaimSource,
  type OperationClaimTarget,
  type OperationEvidenceCoverage,
  type OperationEvidencePage,
  type SessionOperationEvidence,
  ToolResultState,
} from "./operation-claims.ts";

const SHORT_TEXT = 256;
const MAX_LIST_ITEMS = 200;
const DIGEST_RE = /^[0-9a-f]{64}$/;

const shortText = z.string().min(1).max(SHORT_TEXT);
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

const claimTargetShape = {
  key: shortText,
  slug: shortText.optional(),
  uuid: shortText.optional(),
} satisfies Record<keyof OperationClaimTarget, z.ZodType>;
const claimTargetSchema = z.object(claimTargetShape);

const resultEntityShape = {
  id: shortText.optional(),
  slug: shortText.optional(),
  version: count.optional(),
} satisfies Record<keyof OperationClaimResultEntity, z.ZodType>;

const operationClaimShape = {
  claimKey: shortText,
  ambiguous: z.boolean().optional(),
  source: z.enum(OperationClaimSource),
  toolName: shortText.optional(),
  operationKind: z.enum(OperationKind).optional(),
  providerCallId: shortText.optional(),
  inputTargets: z.array(claimTargetSchema).max(MAX_LIST_ITEMS).optional(),
  relatedTargets: z.array(claimTargetSchema).max(MAX_LIST_ITEMS).optional(),
  resultState: z.enum(ToolResultState).optional(),
  operationIds: z.array(shortText).optional(),
  primaryResultEntity: z.object(resultEntityShape).optional(),
  nestedReferenceSlugs: z.array(shortText).optional(),
  referenceSlug: shortText.optional(),
  branch: shortText.optional(),
  requestKeys: z.array(shortText).max(MAX_LIST_ITEMS).optional(),
  agentId: shortText.optional(),
  requestKey: shortText.optional(),
  candidateRequestKeys: z
    .array(shortText)
    .max(MAX_CANDIDATE_REQUEST_KEYS)
    .optional(),
  requestUnresolved: z.literal(true).optional(),
  invokedAt: shortText.optional(),
  resultAt: shortText.optional(),
  requestFingerprint: shortText.optional(),
} satisfies Record<keyof OperationClaim, z.ZodType>;

export const operationClaimSchema = z.object(operationClaimShape);

const coverageShape = {
  harness: shortText,
  harnessVersion: shortText.optional(),
  evidencePathSupported: z.boolean(),
  closedloopMcpCalls: count,
  shellCallsWithOperationIds: count,
  directApiShellCommands: count,
  unsupportedToolNames: z
    .record(shortText, count)
    .refine(
      (names) => Object.keys(names).length <= MAX_UNSUPPORTED_TOOL_NAMES,
      "too many unsupported tool names"
    ),
  claimsDroppedByCap: count,
} satisfies Record<keyof OperationEvidenceCoverage, z.ZodType>;

export const operationEvidenceCoverageSchema = z.object(coverageShape);

const pageShape = {
  index: count,
  total: z.number().int().min(2).max(Number.MAX_SAFE_INTEGER),
} satisfies Record<keyof OperationEvidencePage, z.ZodType>;

const pageSchema = z
  .object(pageShape)
  .refine((page) => page.index < page.total)
  .optional()
  .catch(undefined);

export type ParsedSessionOperationEvidence = SessionOperationEvidence & {
  unparsedClaims: number;
};

const evidenceShape = {
  extractorVersion: z.number().int().positive(),
  digest: z.string().regex(DIGEST_RE),
  coverage: operationEvidenceCoverageSchema,

  claims: z.array(z.unknown()),
  page: pageSchema,
} satisfies Record<keyof SessionOperationEvidence, z.ZodType>;

export const sessionOperationEvidenceSchema = evidenceSchemaCappedAt(
  MAX_SYNCED_OPERATION_CLAIMS
);

export const storedSessionOperationEvidenceSchema = evidenceSchemaCappedAt(
  Number.POSITIVE_INFINITY
);

function evidenceSchemaCappedAt(maxClaims: number) {
  return z
    .object(evidenceShape)
    .transform((evidence): ParsedSessionOperationEvidence => {
      const claims: OperationClaim[] = [];
      const keys = new Set<string>();
      for (const claim of evidence.claims) {
        if (claims.length >= maxClaims) {
          break;
        }
        const parsed = operationClaimSchema.safeParse(claim);
        if (parsed.success && !keys.has(parsed.data.claimKey)) {
          keys.add(parsed.data.claimKey);
          claims.push(parsed.data);
        }
      }
      const { page, ...snapshot } = evidence;
      return {
        ...snapshot,
        claims,
        unparsedClaims: evidence.claims.length - claims.length,
        ...(page ? { page } : {}),
      };
    });
}

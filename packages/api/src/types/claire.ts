import { z } from "zod";
import {
  sessionMeshBoundedRecordValidator,
  sessionMeshLineageValidator,
} from "./session-mesh.ts";

export const CLAIRE_SCHEMA_VERSION = 1;

export const ClaireAccessScope = {
  Organization: "organization",
  Author: "author",
} as const;
export type ClaireAccessScope =
  (typeof ClaireAccessScope)[keyof typeof ClaireAccessScope];

export const ClaireLookupOutcome = {
  Hit: "hit",
  Miss: "miss",
  Refused: "refused",
} as const;
export type ClaireLookupOutcome =
  (typeof ClaireLookupOutcome)[keyof typeof ClaireLookupOutcome];

export const ClaireMissReason = {
  NotFound: "not_found",
  Expired: "expired",
  UnverifiableWorkspace: "unverifiable_workspace",
  UnsupportedVersion: "unsupported_version",
  Corrupt: "corrupt",
  AccessRevoked: "access_revoked",
} as const;
export type ClaireMissReason =
  (typeof ClaireMissReason)[keyof typeof ClaireMissReason];

const ANALYSIS_TYPE = /^[a-z][a-z0-9_]{0,63}$/;
const MAX_WIRE_BYTES = 256 * 1024;
const hash = z.string().trim().min(1).max(256);
const path = z.string().trim().min(1).max(1000);
// Refused at ingest so one bad row cannot overflow claire-insights' SUM(...)
// count cap or authoring_cost_usd's DECIMAL(14,6) once priced.
const MAX_AUTHORING_TOKENS = 1_000_000_000;
const tokenCount = z.number().int().min(0).max(MAX_AUTHORING_TOKENS);

export const claireWorkspaceValidator = z.object({
  repository: z.string().trim().min(1).max(500),
  revision: hash,
  dirty: z.boolean(),
  dirtyStateHash: hash.optional(),
  configurationHash: hash,
  directories: z.array(path).max(200).default([]),
});
export type ClaireWorkspace = z.infer<typeof claireWorkspaceValidator>;

export const claireSourceIdentityValidator = z.object({
  path,
  contentHash: hash,
});
export type ClaireSourceIdentity = z.infer<
  typeof claireSourceIdentityValidator
>;

export const claireDependencyValidator = z.object({
  name: z.string().trim().min(1).max(500),
  version: z.string().trim().min(1).max(200),
});
export type ClaireDependency = z.infer<typeof claireDependencyValidator>;

export const claireAnalysisValidator = z.object({
  type: z.string().regex(ANALYSIS_TYPE),
  version: z.number().int().min(1).max(1_000_000),
});

export const claireEvidenceValidator = z.object({
  path,
  startLine: z.number().int().min(1).max(10_000_000).optional(),
  endLine: z.number().int().min(1).max(10_000_000).optional(),
  symbol: z.string().trim().min(1).max(500).optional(),
  note: z.string().trim().min(1).max(1000).optional(),
});

export const claireResultValidator = sessionMeshBoundedRecordValidator;
export const claireEvidenceListValidator = z
  .array(claireEvidenceValidator)
  .max(200);

const claireIdentityShape = {
  schemaVersion: z.number().int().min(1).max(1_000_000),
  analysis: claireAnalysisValidator,
  workspace: claireWorkspaceValidator,
  sources: z.array(claireSourceIdentityValidator).min(1).max(500),
  dependencies: z.array(claireDependencyValidator).max(2000).default([]),
};

function fitsWireBudget(value: unknown): boolean {
  return (
    new TextEncoder().encode(JSON.stringify(value)).byteLength <= MAX_WIRE_BYTES
  );
}

export const claireAuthoringCostValidator = z.object({
  model: z.string().trim().min(1).max(200),
  modelCalls: z.number().int().min(0).max(1_000_000),
  inputTokens: tokenCount,
  outputTokens: tokenCount,
  cacheReadTokens: tokenCount.default(0),
  cacheWriteTokens: tokenCount.default(0),
  durationMs: z.number().int().min(0).max(86_400_000),
});

export const clairePublishValidator = z
  .object({
    ...claireIdentityShape,
    authorAgentId: z.string().trim().min(1).max(500),
    authoringSessionId: z.string().trim().min(1).max(500).optional(),
    accessScope: z
      .enum(ClaireAccessScope)
      .default(ClaireAccessScope.Organization),
    result: claireResultValidator,
    evidence: claireEvidenceListValidator.default([]),
    summary: z.string().trim().min(1).max(4000),
    lineage: sessionMeshLineageValidator,
    authoringCost: claireAuthoringCostValidator.optional(),
  })
  .refine(fitsWireBudget, "Claire artifact must fit the 256 KiB wire budget");
export type ClairePublishInput = z.infer<typeof clairePublishValidator>;

export const claireLookupValidator = z
  .object({
    ...claireIdentityShape,
    agentId: z.string().trim().min(1).max(500),
  })
  .refine(fitsWireBudget, "Claire lookup must fit the 256 KiB wire budget");
export type ClaireLookupInput = z.infer<typeof claireLookupValidator>;

export const clairePublishResponseValidator = z.object({
  artifactId: z.string().uuid(),
  created: z.boolean(),
  expiresAt: z.string(),
  announcement: z
    .object({
      messageId: z.string().uuid(),
      deliveries: z.number().int().nonnegative(),
    })
    .nullable(),
});
export type ClairePublishResponse = z.infer<
  typeof clairePublishResponseValidator
>;

export const claireLookupResponseValidator = z.discriminatedUnion("outcome", [
  z.object({
    outcome: z.literal(ClaireLookupOutcome.Hit),
    advisory: z.literal(true),
    artifact: z.object({
      id: z.string().uuid(),
      accessScope: z.enum(ClaireAccessScope),
      analysis: claireAnalysisValidator,
      result: z.record(z.string(), z.unknown()),
      evidence: claireEvidenceListValidator,
      summary: z.string(),
      authoringSessionId: z.string().optional(),
      authoredAt: z.string(),
      expiresAt: z.string(),
    }),
  }),
  z.object({
    outcome: z.enum([ClaireLookupOutcome.Miss, ClaireLookupOutcome.Refused]),
    reason: z.enum(ClaireMissReason),
  }),
]);
export type ClaireLookupResponse = z.infer<
  typeof claireLookupResponseValidator
>;

export const ClairePublishRejectedCode = {
  UnverifiableWorkspace: "claire_unverifiable_workspace",
  UnsupportedVersion: "claire_unsupported_version",
} as const;
export type ClairePublishRejectedCode =
  (typeof ClairePublishRejectedCode)[keyof typeof ClairePublishRejectedCode];

import {
  CLAIRE_SCHEMA_VERSION,
  ClaireAccessScope,
  type ClaireLookupInput,
  ClaireLookupOutcome,
  type ClaireLookupResponse,
  ClaireMissReason,
  type ClairePublishInput,
  ClairePublishRejectedCode,
  type ClairePublishResponse,
  claireEvidenceListValidator,
  claireResultValidator,
} from "@repo/api/src/types/claire";
import { Result } from "@repo/api/src/types/result";
import { computeTokenCost } from "@repo/cost/genai-cost";
import { Prisma, withDb } from "@repo/database";
import { v7 as uuidv7 } from "uuid";
import { z } from "zod";
import { sanitizeMeshContext, sanitizeMeshText } from "../content-safety";
import { announceClaireArtifact } from "./announce";
import {
  claireLookupKeys,
  clairePayloadHash,
  deriveClaireCacheKey,
  isClaireWorkspaceVerifiable,
} from "./cache-key";
import {
  reportCorruptClaireArtifact,
  reportRejectedClairePublish,
} from "./claire-telemetry";
import { CLAIRE_ARTIFACT_TTL_SECONDS, ClaireEventType } from "./policy";

type Principal = { organizationId: string; userId: string };

type StoredArtifact = Prisma.ClaireArtifactGetPayload<{
  include: { author: { select: { active: true } } };
}>;

type Refusal = {
  outcome: typeof ClaireLookupOutcome.Miss | typeof ClaireLookupOutcome.Refused;
  reason: ClaireMissReason;
};

export const claireService = {
  async publish(
    input: Principal & { artifact: ClairePublishInput; now?: Date }
  ): Promise<Result<ClairePublishResponse, ClairePublishRejectedCode>> {
    const artifact = redactArtifact(input.artifact);
    const rejection = publishRejection(artifact);
    if (rejection) {
      reportRejectedClairePublish({
        organizationId: input.organizationId,
        code: rejection,
        analysisType: artifact.analysis.type,
      });
      return Result.err(rejection);
    }
    const now = input.now ?? new Date();
    const expiresAt = new Date(
      now.getTime() + CLAIRE_ARTIFACT_TTL_SECONDS * 1000
    );
    const written = await insertUnlessLive({
      ...input,
      artifact,
      now,
      expiresAt,
      cacheKey: deriveClaireCacheKey({ ...input, ...artifact }),
      costUsd: authoringCostUsd(artifact, now),
    });
    const announcement =
      written.unannounced &&
      artifact.accessScope === ClaireAccessScope.Organization
        ? await announceClaireArtifact({
            organizationId: input.organizationId,
            userId: input.userId,
            artifactId: written.id,
            expiresAt: written.expiresAt,
            artifact,
          })
        : null;
    return Result.ok({
      artifactId: written.id,
      created: written.created,
      expiresAt: written.expiresAt.toISOString(),
      announcement,
    });
  },

  async lookup(
    input: Principal & { query: ClaireLookupInput; now?: Date }
  ): Promise<ClaireLookupResponse> {
    const { query } = input;
    const now = input.now ?? new Date();
    const early = lookupPrecondition(query);
    if (early) {
      await recordLookup(input, early, null);
      return early;
    }
    const rows = await withDb((db) =>
      db.claireArtifact.findMany({
        where: {
          organizationId: input.organizationId,
          cacheKey: { in: claireLookupKeys({ ...input, ...query }) },
        },
        include: { author: { select: { active: true } } },
        orderBy: { createdAt: "desc" },
      })
    );
    const [newest, ...older] = rows.filter((row) => row.expiresAt > now);
    if (!newest) {
      const miss: Refusal = {
        outcome: ClaireLookupOutcome.Miss,
        reason:
          rows.length > 0
            ? ClaireMissReason.Expired
            : ClaireMissReason.NotFound,
      };
      await recordLookup(input, miss, null);
      return miss;
    }
    const { row, served } = await serveFirstUsable(
      input.organizationId,
      newest,
      older
    );
    await recordLookup(
      input,
      served,
      served.outcome === ClaireLookupOutcome.Hit ? row : null,
      row.id
    );
    return served;
  },
};

function publishRejection(
  artifact: ClairePublishInput
): ClairePublishRejectedCode | null {
  if (artifact.schemaVersion !== CLAIRE_SCHEMA_VERSION) {
    return ClairePublishRejectedCode.UnsupportedVersion;
  }
  if (!isClaireWorkspaceVerifiable(artifact.workspace)) {
    return ClairePublishRejectedCode.UnverifiableWorkspace;
  }
  return null;
}

function lookupPrecondition(query: ClaireLookupInput): Refusal | null {
  if (query.schemaVersion !== CLAIRE_SCHEMA_VERSION) {
    return {
      outcome: ClaireLookupOutcome.Miss,
      reason: ClaireMissReason.UnsupportedVersion,
    };
  }
  if (!isClaireWorkspaceVerifiable(query.workspace)) {
    return {
      outcome: ClaireLookupOutcome.Miss,
      reason: ClaireMissReason.UnverifiableWorkspace,
    };
  }
  return null;
}

async function serveArtifact(
  organizationId: string,
  row: StoredArtifact
): Promise<ClaireLookupResponse> {
  if (!row.author.active) {
    return {
      outcome: ClaireLookupOutcome.Refused,
      reason: ClaireMissReason.AccessRevoked,
    };
  }
  if (row.schemaVersion !== CLAIRE_SCHEMA_VERSION) {
    return {
      outcome: ClaireLookupOutcome.Refused,
      reason: ClaireMissReason.UnsupportedVersion,
    };
  }
  const payload = parseStoredPayload(row);
  if (!payload) {
    reportCorruptClaireArtifact({
      organizationId,
      artifactId: row.id,
      analysisType: row.analysisType,
    });
    await withDb((db) =>
      db.claireArtifact.deleteMany({ where: { organizationId, id: row.id } })
    );
    return {
      outcome: ClaireLookupOutcome.Refused,
      reason: ClaireMissReason.Corrupt,
    };
  }
  return {
    outcome: ClaireLookupOutcome.Hit,
    advisory: true,
    artifact: {
      id: row.id,
      accessScope: payload.accessScope,
      analysis: { type: row.analysisType, version: row.analysisVersion },
      result: payload.result,
      evidence: payload.evidence,
      summary: row.summary,
      ...(row.authoringSessionId
        ? { authoringSessionId: row.authoringSessionId }
        : {}),
      authoredAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
    },
  };
}

function parseStoredPayload(row: StoredArtifact) {
  const result = claireResultValidator.safeParse(row.result);
  const evidence = claireEvidenceListValidator.safeParse(row.evidence);
  const accessScope = z.enum(ClaireAccessScope).safeParse(row.accessScope);
  if (!(result.success && evidence.success && accessScope.success)) {
    return null;
  }
  const payloadHash = clairePayloadHash({
    result: result.data,
    evidence: evidence.data,
    summary: row.summary,
  });
  if (payloadHash !== row.payloadHash) {
    return null;
  }
  return {
    result: result.data,
    evidence: evidence.data,
    accessScope: accessScope.data,
  };
}

function authoringCostUsd(artifact: ClairePublishInput, now: Date) {
  const cost = artifact.authoringCost;
  if (!cost) {
    return null;
  }
  const priced = computeTokenCost({
    model: cost.model,
    inputTokens: cost.inputTokens,
    outputTokens: cost.outputTokens,
    cacheReadTokens: cost.cacheReadTokens,
    cacheWriteTokens: cost.cacheWriteTokens,
    timestamp: now,
  });
  return priced.priced ? priced.costUsd : null;
}

function insertUnlessLive(
  input: Principal & {
    artifact: ClairePublishInput;
    now: Date;
    expiresAt: Date;
    cacheKey: string;
    costUsd: number | null;
  }
): Promise<{
  id: string;
  expiresAt: Date;
  created: boolean;
  unannounced: boolean;
}> {
  const { artifact } = input;
  const cost = artifact.authoringCost;
  const payloadHash = clairePayloadHash({
    result: artifact.result,
    evidence: artifact.evidence,
    summary: artifact.summary,
  });
  return withDb.tx(async (db) => {
    const inserted = await db.$queryRaw<{ id: string; expires_at: Date }[]>(
      Prisma.sql`
      INSERT INTO claire_artifacts (
        id, organization_id, access_scope, cache_key, schema_version, analysis_type,
        analysis_version, repository, revision, dirty_state_hash, configuration_hash,
        directories, sources, dependency_manifest, result, evidence, payload_hash, summary,
        author_user_id, author_agent_id, authoring_session_id, authoring_model,
        authoring_model_calls, authoring_input_tokens, authoring_output_tokens,
        authoring_cost_usd, authoring_duration_ms, announcement_message_id, expires_at, created_at
      ) VALUES (
        ${uuidv7()}::uuid, ${input.organizationId}::uuid, ${artifact.accessScope},
        ${input.cacheKey}, ${artifact.schemaVersion}, ${artifact.analysis.type},
        ${artifact.analysis.version}, ${artifact.workspace.repository},
        ${artifact.workspace.revision}, ${artifact.workspace.dirtyStateHash ?? null},
        ${artifact.workspace.configurationHash},
        ${JSON.stringify(artifact.workspace.directories)}::jsonb,
        ${JSON.stringify(artifact.sources)}::jsonb,
        ${JSON.stringify(artifact.dependencies)}::jsonb,
        ${JSON.stringify(artifact.result)}::jsonb,
        ${JSON.stringify(artifact.evidence)}::jsonb, ${payloadHash}, ${artifact.summary},
        ${input.userId}::uuid, ${artifact.authorAgentId},
        ${artifact.authoringSessionId ?? null}, ${cost?.model ?? null},
        ${cost?.modelCalls ?? null}::integer, ${cost?.inputTokens ?? null}::bigint,
        ${cost?.outputTokens ?? null}::bigint, ${input.costUsd}::numeric,
        ${cost?.durationMs ?? null}::integer, NULL, ${input.expiresAt}, ${input.now}
      )
      ON CONFLICT (organization_id, cache_key) DO UPDATE SET
        id = EXCLUDED.id, access_scope = EXCLUDED.access_scope,
        schema_version = EXCLUDED.schema_version, analysis_type = EXCLUDED.analysis_type,
        analysis_version = EXCLUDED.analysis_version, repository = EXCLUDED.repository,
        revision = EXCLUDED.revision, dirty_state_hash = EXCLUDED.dirty_state_hash,
        configuration_hash = EXCLUDED.configuration_hash, directories = EXCLUDED.directories,
        sources = EXCLUDED.sources, dependency_manifest = EXCLUDED.dependency_manifest,
        result = EXCLUDED.result, evidence = EXCLUDED.evidence,
        payload_hash = EXCLUDED.payload_hash, summary = EXCLUDED.summary,
        author_user_id = EXCLUDED.author_user_id, author_agent_id = EXCLUDED.author_agent_id,
        authoring_session_id = EXCLUDED.authoring_session_id,
        authoring_model = EXCLUDED.authoring_model,
        authoring_model_calls = EXCLUDED.authoring_model_calls,
        authoring_input_tokens = EXCLUDED.authoring_input_tokens,
        authoring_output_tokens = EXCLUDED.authoring_output_tokens,
        authoring_cost_usd = EXCLUDED.authoring_cost_usd,
        authoring_duration_ms = EXCLUDED.authoring_duration_ms,
        announcement_message_id = NULL, expires_at = EXCLUDED.expires_at,
        created_at = EXCLUDED.created_at
      WHERE claire_artifacts.expires_at <= ${input.now}
      RETURNING id, expires_at
    `
    );
    const [row] = inserted;
    if (row) {
      await db.claireEvent.create({
        data: claireEventData({
          organizationId: input.organizationId,
          userId: input.userId,
          agentId: artifact.authorAgentId,
          eventType: ClaireEventType.Publish,
          artifactId: row.id,
          analysisType: artifact.analysis.type,
          modelCalls: cost?.modelCalls ?? null,
          inputTokens: cost?.inputTokens ?? null,
          outputTokens: cost?.outputTokens ?? null,
          costUsd: input.costUsd,
          durationMs: cost?.durationMs ?? null,
        }),
        select: { id: true },
      });
      return {
        id: row.id,
        expiresAt: row.expires_at,
        created: true,
        unannounced: true,
      };
    }
    const existing = await db.claireArtifact.findFirstOrThrow({
      where: { organizationId: input.organizationId, cacheKey: input.cacheKey },
      select: {
        id: true,
        expiresAt: true,
        announcementMessageId: true,
        payloadHash: true,
        authorUserId: true,
      },
    });
    return {
      id: existing.id,
      expiresAt: existing.expiresAt,
      created: false,
      // A retry of the same publish by the same author resumes an announcement
      // a transient error interrupted after the insert committed.
      unannounced:
        existing.announcementMessageId === null &&
        existing.payloadHash === payloadHash &&
        existing.authorUserId === input.userId,
    };
  });
}

async function recordLookup(
  input: Principal & { query: ClaireLookupInput },
  response: ClaireLookupResponse,
  hit: StoredArtifact | null,
  artifactId?: string
) {
  await recordEvent({
    organizationId: input.organizationId,
    userId: input.userId,
    agentId: input.query.agentId,
    eventType: ClaireEventType.Lookup,
    outcome: response.outcome,
    reason:
      response.outcome === ClaireLookupOutcome.Hit ? null : response.reason,
    artifactId: artifactId ?? null,
    analysisType: input.query.analysis.type,
    modelCalls: hit?.authoringModelCalls ?? null,
    inputTokens: hit?.authoringInputTokens ?? null,
    outputTokens: hit?.authoringOutputTokens ?? null,
    costUsd: hit?.authoringCostUsd ?? null,
    durationMs: hit?.authoringDurationMs ?? null,
  });
}

type ClaireEventInput = {
  organizationId: string;
  userId: string;
  agentId: string;
  eventType: ClaireEventType;
  outcome?: ClaireLookupOutcome;
  reason?: ClaireMissReason | null;
  artifactId: string | null;
  analysisType: string;
  modelCalls: number | null;
  inputTokens: number | bigint | null;
  outputTokens: number | bigint | null;
  costUsd: number | Prisma.Decimal | null;
  durationMs: number | null;
};

function recordEvent(event: ClaireEventInput) {
  return withDb((db) =>
    db.claireEvent.create({
      data: claireEventData(event),
      select: { id: true },
    })
  );
}

function claireEventData(event: ClaireEventInput) {
  return {
    organizationId: event.organizationId,
    userId: event.userId,
    agentId: event.agentId,
    eventType: event.eventType,
    outcome: event.outcome ?? null,
    reason: event.reason ?? null,
    artifactId: event.artifactId,
    analysisType: event.analysisType,
    modelCalls: event.modelCalls,
    inputTokens: event.inputTokens === null ? null : BigInt(event.inputTokens),
    outputTokens:
      event.outputTokens === null ? null : BigInt(event.outputTokens),
    costUsd: event.costUsd,
    durationMs: event.durationMs,
  };
}

/**
 * Applies the Session Mesh content-safety redaction before the payload is
 * hashed, stored, or announced, so a lookup never serves what the mesh would
 * have redacted.
 */
function redactArtifact(artifact: ClairePublishInput): ClairePublishInput {
  return {
    ...artifact,
    result: claireResultValidator.parse(sanitizeMeshContext(artifact.result)),
    evidence: claireEvidenceListValidator.parse(
      artifact.evidence.map((item) => sanitizeMeshContext(item))
    ),
    summary: sanitizeMeshText(artifact.summary),
  };
}

/**
 * Serves the newest live row that is usable, so a refused newer row in one
 * scope does not hide a valid row in the other. When none is usable, reports
 * the newest row's refusal.
 */
async function serveFirstUsable(
  organizationId: string,
  newest: StoredArtifact,
  older: readonly StoredArtifact[]
): Promise<{ row: StoredArtifact; served: ClaireLookupResponse }> {
  const newestServed = await serveArtifact(organizationId, newest);
  if (newestServed.outcome === ClaireLookupOutcome.Hit) {
    return { row: newest, served: newestServed };
  }
  for (const row of older) {
    const served = await serveArtifact(organizationId, row);
    if (served.outcome === ClaireLookupOutcome.Hit) {
      return { row, served };
    }
  }
  return { row: newest, served: newestServed };
}

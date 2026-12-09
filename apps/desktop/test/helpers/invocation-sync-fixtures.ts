import { createHash } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { computeDefinitionHash } from "@repo/api/src/definition-fingerprint";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION,
  AgentComponentInvocationSyncRejectReason,
} from "@repo/api/src/types/agent-component-invocation";
import {
  AgentComponentInvocationSyncService,
  type AgentComponentInvocationSyncSource,
} from "../../src/main/agent-sync/agent-component-invocation-sync-service.js";
import {
  classifyInvocationSyncOutboxIntegrity,
  type InvocationSyncOutboxIntegrityResult,
} from "../../src/main/database/invocation-sync-outbox-integrity.js";
import { openSqliteAgentDatabase } from "../../src/main/database/sqlite.js";
import type { StoreIntegrityIssue } from "../../src/main/telemetry/telemetry-protocol.js";
import { makeSession } from "../normalized-session-test-utils.js";

export const NOW = "2026-07-22T17:00:00.000Z";
export const SKILL_CONTENT_V1 = "---\nname: review\n---\nReview carefully.\n";
export const SKILL_CONTENT_V2 =
  "---\nname: review\n---\nReview adversarially.\n";

export type Db = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

export function makeInvocationSyncDir(prefix: string): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), prefix));
}

export function openDb(
  dir: string,
  log?: (message: string) => void
): Promise<Db> {
  return openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.sqlite"),
    detectBillingMode: () => "metered_api",
    now: () => NOW,
    ...(log ? { log } : {}),
  });
}

export function skillSession(
  sessionId: string,
  contents: readonly string[]
): ReturnType<typeof makeSession> {
  const skills = contents.map((content, index) => {
    const providerToolUseId = `toolu_skill_${index}`;
    const timestamp = `2026-07-22T17:00:0${index}.000Z`;
    const definitionSnapshot = {
      kind: "skill" as const,
      rawName: "review",
      normalizedName: "review",
      content,
      capturedAt: timestamp,
    };
    return {
      name: "review",
      rawName: "review",
      normalizedName: "review",
      timestamp,
      providerToolUseId,
      definitionSnapshot,
    };
  });
  return makeSession({
    sessionId,
    startedAt: NOW,
    endedAt: "2026-07-22T17:05:00.000Z",
    skills,
    toolUses: skills.map((skill) => ({
      name: "Skill",
      kind: "harness" as const,
      timestamp: skill.timestamp,
      id: skill.providerToolUseId,
      providerToolUseId: skill.providerToolUseId,
      skillName: skill.name,
      definitionSnapshot: skill.definitionSnapshot,
    })),
  });
}

export function deliveryRows(
  db: Db,
  targetSourceKey: string,
  sessionId: string
): Promise<
  {
    external_generation_id: string;
    status: string;
    last_error: string | null;
    created_at: string;
    updated_at: string;
  }[]
> {
  return db.prisma.client.$queryRawUnsafe(
    `SELECT external_generation_id, status, last_error, created_at, updated_at
       FROM agent_component_invocation_sync_outbox
      WHERE source_key = $1 AND external_session_id = $2
      ORDER BY part_index`,
    targetSourceKey,
    sessionId
  );
}

export function sessionMissingService(
  db: Db,
  computeTargetId: string
): AgentComponentInvocationSyncService {
  return new AgentComponentInvocationSyncService({
    isReady: () => true,
    getSource: () => realInvocationSyncSource(db),
    getComputeTargetId: () => computeTargetId,
    sendPart: (pending) =>
      Promise.resolve({
        kind: "ack" as const,
        ack: {
          accepted: false as const,
          protocolVersion: AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION,
          externalGenerationId: pending.externalGenerationId,
          partIndex: pending.partIndex,
          partHash: pending.partHash,
          reason: AgentComponentInvocationSyncRejectReason.SessionMissing,
        },
      }),
    now: () => new Date(NOW),
  });
}

export function realInvocationSyncSource(
  db: Db
): AgentComponentInvocationSyncSource {
  const prepare = db.syncSource.prepareInvocationSyncTarget;
  const load = db.syncSource.loadReadyInvocationSyncParts;
  const retry = db.syncSource.recordInvocationSyncRetry;
  const clear = db.syncSource.clearAcknowledgedInvocationSyncPart;
  const deadLetter = db.syncSource.deadLetterInvocationSyncPart;
  const recover = db.syncSource.recoverInvocationSyncDeadLetters;
  if (!(prepare && load && retry && clear && deadLetter && recover)) {
    throw new Error(
      "the on-disk sync source does not implement the invocation lane contract"
    );
  }
  return {
    prepareInvocationSyncTarget: prepare,
    loadReadyInvocationSyncParts: load,
    recoverInvocationSyncDeadLetters: recover,
    recordInvocationSyncRetry: retry,
    clearAcknowledgedInvocationSyncPart: clear,
    deadLetterInvocationSyncPart: deadLetter,
  };
}

export function collectInvocationSyncOutboxIssues(
  result: InvocationSyncOutboxIntegrityResult
): StoreIntegrityIssue[] {
  const issues: StoreIntegrityIssue[] = [];
  classifyInvocationSyncOutboxIntegrity(result, issues);
  return issues;
}

export async function seedReviewRevision(
  db: Db,
  body: string
): Promise<string> {
  const file = `---\nname: review\n---\n${body}`;
  const contentHash = createHash("sha256").update(file).digest("hex");
  await db.prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO agent_component_versions
         (id, component_kind, component_key, source, content_hash, content,
          format, first_seen_at, last_seen_at)
       VALUES ($1, 'skill', 'review', '', $2, $3, 'md', $4, $4)`,
      `review-${contentHash.slice(0, 16)}`,
      contentHash,
      file,
      NOW
    )
  );
  return file;
}

export function revisionDigest(file: string): string {
  return computeDefinitionHash({ frontmatter: "", body: file, kind: "skill" })
    .definitionHash;
}

import { z } from "zod";
import { AGENT_SESSION_NAME_MAX_CHARS } from "./agent-session-rename.ts";
import { claireInsightsValidator } from "./claire-insights.ts";
import { InsightsPeriod, InsightsScope } from "./insights.ts";
import { SessionMeshHarness } from "./session-mesh-harness.ts";
import { sessionMeshSavingsValidator } from "./session-mesh-savings.ts";

export const SESSION_MESH_MESSAGE_KIND = [
  "work_started",
  "claim",
  "conflict",
  "discovery",
  "decision",
  "blocker",
  "request",
  "reply",
  "handoff",
  "session_ended",
] as const;

export const SESSION_MESH_DELIVERY_STATUS = [
  "queued",
  "attempted",
  "delivered",
  "acknowledged",
  "held",
  "refused",
  "dismissed",
  "expired",
  "failed",
] as const;

export const SESSION_MESH_FEEDBACK_KIND = [
  "useful",
  "not_useful",
  "cant_tell",
  "conflict_resolved",
  "coordination_overhead",
] as const;
export type SessionMeshFeedbackKind =
  (typeof SESSION_MESH_FEEDBACK_KIND)[number];
export const SESSION_MESH_VALUE_JUDGEMENT_KIND = [
  "useful",
  "not_useful",
  "cant_tell",
] as const satisfies readonly SessionMeshFeedbackKind[];

export const SESSION_MESH_SCHEMA_VERSION = 1;

export const SessionMeshPublishOrigin = {
  Command: "command",
  Automatic: "automatic",
  Person: "person",
} as const;
export type SessionMeshPublishOrigin =
  (typeof SessionMeshPublishOrigin)[keyof typeof SessionMeshPublishOrigin];
const SESSION_MESH_PUBLISH_ORIGINS = [
  SessionMeshPublishOrigin.Command,
  SessionMeshPublishOrigin.Automatic,
  SessionMeshPublishOrigin.Person,
] as const;

export const SESSION_MESH_ROUTED_LIFETIME_SECONDS = 3600;
export const SESSION_MESH_DIRECT_LIFETIME_SECONDS = 86_400;

export const SESSION_MESH_NO_REPOSITORY = "unversioned";

export const sessionMeshWorkspaceValidator = z.object({
  repository: z.string().trim().min(1).max(500),
  revision: z.string().trim().min(1).max(256),
  dirtyStateHash: z.string().trim().min(1).max(256).optional(),
  configurationHash: z.string().trim().min(1).max(256).optional(),
  paths: z.array(z.string().trim().min(1).max(1000)).max(200).default([]),
  symbols: z.array(z.string().trim().min(1).max(500)).max(200).default([]),
});

const MAX_CONTEXT_BYTES = 32_768;
function fitsWireRecord(value: unknown): boolean {
  return (
    new TextEncoder().encode(JSON.stringify(value)).byteLength <= 128 * 1024
  );
}
function isBoundedJson(value: unknown, depth = 0): boolean {
  if (depth > 6) {
    return false;
  }
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return true;
  }
  if (Array.isArray(value)) {
    return (
      value.length <= 100 &&
      value.every((item) => isBoundedJson(item, depth + 1))
    );
  }
  if (typeof value === "object") {
    return (
      Object.keys(value as Record<string, unknown>).length <= 100 &&
      Object.values(value as Record<string, unknown>).every((item) =>
        isBoundedJson(item, depth + 1)
      )
    );
  }
  return false;
}
export const sessionMeshBoundedRecordValidator = z
  .record(z.string().max(200), z.unknown())
  .refine(
    (value) =>
      isBoundedJson(value) &&
      new TextEncoder().encode(JSON.stringify(value)).byteLength <=
        MAX_CONTEXT_BYTES,
    "Context must be JSON, at most six levels deep and 32 KiB"
  );
export const sessionMeshLineageValidator = z
  .object({
    sessionId: z.string().trim().min(1).max(500).optional(),
    threadId: z.string().trim().min(1).max(500).optional(),
    loopId: z.string().uuid().optional(),
    artifactIds: z.array(z.string().uuid()).max(100).default([]),
    blocksArtifactIds: z.array(z.string().uuid()).max(100).default([]),
    branch: z.string().trim().min(1).max(500).optional(),
    defaultBranch: z.string().trim().min(1).max(500).optional(),
    pullRequest: z.string().trim().min(1).max(500).optional(),
  })
  .default({ artifactIds: [], blocksArtifactIds: [] });

export const sessionMeshContextValidator = z
  .object({
    revision: z.string().trim().min(1).max(256).optional(),
    summary: z.string().trim().max(8000).optional(),
    artifactRefs: z
      .array(z.string().trim().min(1).max(500))
      .max(100)
      .default([]),
    sensitivity: z.enum(["normal", "restricted"]).default("normal"),
    betweenTurns: z.boolean().optional(),
    wakeable: z.boolean().optional(),
  })
  .default({ artifactRefs: [], sensitivity: "normal" });

export const sessionMeshLabelValidator = z
  .string()
  .trim()
  .min(1)
  .max(AGENT_SESSION_NAME_MAX_CHARS)
  .refine(
    (value) => !LABEL_FORBIDDEN_CHARACTER.test(value),
    "Label must not contain control characters"
  );

export const sessionMeshPresenceValidator = z
  .object({
    agentId: z.string().trim().min(1).max(500),
    label: z.unknown().optional(),
    workspace: sessionMeshWorkspaceValidator,
    harness: z
      .union([z.enum(SessionMeshHarness), z.literal("unknown")])
      .default("unknown"),
    capabilities: z
      .array(
        z.enum([
          "poll_inbox",
          "native_delivery",
          "steer_active_turn",
          "context_reply",
        ])
      )
      .max(20)
      .default(["poll_inbox"]),
    lineage: sessionMeshLineageValidator,
    context: sessionMeshContextValidator,
    expiresInSeconds: z.number().int().min(15).max(300).default(90),
  })
  .refine(fitsWireRecord, "Presence must fit the 128 KiB wire record budget")
  .transform(
    ({
      label,
      ...presence
    }): typeof presence & {
      label?: string;
      labelRejected?: true;
    } => {
      if (label === undefined) {
        return presence;
      }
      const usable = sessionMeshLabelValidator.safeParse(label);
      return usable.success
        ? { ...presence, label: usable.data }
        : { ...presence, labelRejected: true };
    }
  );
export const SESSION_MESH_WAKES_PER_AGENT = 20;
export const SESSION_MESH_PRESENCE_BATCH_MAX = 50;
export const sessionMeshPresenceBatchValidator = z.object({
  presences: z.array(z.unknown()).min(1).max(SESSION_MESH_PRESENCE_BATCH_MAX),
});
export const SESSION_MESH_PRESENCE_UNREADABLE_CODE =
  "session_mesh_presence_unreadable";
export const SESSION_MESH_PRESENCE_WRITE_FAILED_CODE =
  "session_mesh_presence_write_failed";
export const sessionMeshPresenceAgentIdValidator = z.object({
  agentId: z.string().trim().min(1).max(500),
});
export const sessionMeshPresenceBatchResponseValidator = z.object({
  results: z
    .array(
      z.object({
        agentId: z.string(),
        ok: z.boolean(),
        code: z.string().optional(),
      })
    )
    .max(SESSION_MESH_PRESENCE_BATCH_MAX),
  wakes: z
    .array(
      z.object({
        agentId: z.string(),
        messageIds: z
          .array(z.string().uuid())
          .max(SESSION_MESH_WAKES_PER_AGENT),
      })
    )
    .max(SESSION_MESH_PRESENCE_BATCH_MAX)
    .optional()
    .catch(undefined),
});
export const sessionMeshUnregisterValidator = z.object({
  agentId: z.string().trim().min(1).max(500),
});

export const sessionMeshPublishValidator = z
  .object({
    messageId: z.string().uuid().optional(),
    idempotencyKey: z.string().trim().min(1).max(500),
    authorAgentId: z.string().trim().min(1).max(500),
    recipientAgentIds: z
      .array(z.string().trim().min(1).max(500))
      .max(100)
      .default([]),
    replyToMessageId: z.string().uuid().optional(),
    kind: z.enum(SESSION_MESH_MESSAGE_KIND),
    workspace: sessionMeshWorkspaceValidator,
    lineage: sessionMeshLineageValidator,
    summary: z.string().trim().min(1).max(4000),
    context: sessionMeshBoundedRecordValidator.default({}),
    sensitivity: z.enum(["normal", "restricted"]).default("normal"),
    expiresInSeconds: z.number().int().min(60).max(86_400).optional(),
    strictReplay: z.boolean().optional(),
    origin: z.enum(SESSION_MESH_PUBLISH_ORIGINS).optional().catch(undefined),
  })
  .refine(fitsWireRecord, "Message must fit the 128 KiB wire record budget");

export const sessionMeshDeliveryAckValidator = z.object({
  agentId: z.string().trim().min(1).max(500),
  messageIds: z.array(z.string().uuid()).min(1).max(200),
});

export const sessionMeshDeliveryDispositionValidator = z.object({
  agentId: z.string().trim().min(1).max(500),
  messageId: z.string().uuid(),
  status: z.enum(["delivered", "acknowledged", "held", "refused", "dismissed"]),
  reason: z.string().trim().max(1000).optional(),
});
export const sessionMeshSubscriptionValidator = z.object({
  repository: z.string().trim().min(1).max(500),
  muted: z.boolean().default(false),
  digestOnly: z.boolean().default(false),
});
export const sessionMeshFeedbackValidator = z
  .object({
    idempotencyKey: z.string().trim().min(1).max(500),
    messageId: z.string().uuid().optional(),
    agentId: z.string().trim().min(1).max(500).optional(),
    kind: z.enum(SESSION_MESH_FEEDBACK_KIND),
    estimatedTimeSavedMinutes: z.number().nonnegative().max(10_000).optional(),
    estimatedCostSavedUsd: z.number().nonnegative().max(1_000_000).optional(),
    coordinationOverheadMs: z
      .number()
      .int()
      .nonnegative()
      .max(600_000)
      .optional(),
    rationale: z.string().trim().min(1).max(2000),
  })
  .superRefine((value, ctx) => {
    if (
      value.kind === "coordination_overhead" &&
      value.coordinationOverheadMs === undefined
    ) {
      ctx.addIssue({
        code: "custom",
        message: "coordinationOverheadMs is required",
      });
    }
    if (
      (value.kind === "not_useful" || value.kind === "cant_tell") &&
      value.messageId === undefined
    ) {
      ctx.addIssue({
        code: "custom",
        message: "messageId is required for a value verdict",
      });
    }
  });

export const sessionMeshInsightsQueryValidator = z
  .object({
    scope: z
      .enum([InsightsScope.Me, InsightsScope.Org])
      .default(InsightsScope.Me),
    period: z
      .enum([
        InsightsPeriod.Week,
        InsightsPeriod.Month,
        InsightsPeriod.Quarter,
        InsightsPeriod.All,
      ])
      .default(InsightsPeriod.Month),
    userId: z.string().uuid().optional(),
    from: z.string().optional(),
    to: z.string().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.scope === InsightsScope.Org && value.userId) {
      ctx.addIssue({
        code: "custom",
        message: "Organization scope cannot select an individual user",
      });
    }
  });

export const sessionMeshInsightsValidator = z.object({
  scope: z
    .object({
      kind: z.enum([InsightsScope.Me, InsightsScope.Org]).optional(),
      userId: z.string().uuid().optional(),
    })
    .optional(),
  window: z.object({ from: z.string(), to: z.string() }),
  trend: z
    .array(
      z.object({
        day: z.string(),
        published: z.number().int().nonnegative(),
        delivered: z.number().int().nonnegative(),
        acknowledged: z.number().int().nonnegative(),
      })
    )
    .max(100),
  participation: z.object({
    active: z.number().int().nonnegative(),
    eligible: z.number().int().nonnegative(),
  }),
  deliveries: z.object({
    attempted: z.number().int().nonnegative(),
    delivered: z.number().int().nonnegative(),
    acknowledged: z.number().int().nonnegative(),
    useful: z.number().int().nonnegative(),
    conflictsResolved: z.number().int().nonnegative(),
    judged: z.number().int().nonnegative().optional(),
    notUseful: z.number().int().nonnegative().optional(),
    cantTell: z.number().int().nonnegative().optional(),
    recipientActions: z.number().int().nonnegative().optional(),
  }),
  savings: sessionMeshSavingsValidator.optional(),
  claire: claireInsightsValidator.optional(),
  collisionDensity: z
    .array(
      z.object({
        day: z.string(),
        queued: z.number().int().nonnegative(),
        detected: z.number().int().nonnegative(),
        surfaced: z.number().int().nonnegative(),
        pathCollisions: z.number().int().nonnegative(),
        symbolCollisions: z.number().int().nonnegative(),
        branchCollisions: z.number().int().nonnegative(),
        pullRequestCollisions: z.number().int().nonnegative(),
        artifactCollisions: z.number().int().nonnegative(),
        blockingCollisions: z.number().int().nonnegative(),
        activeAgents: z.number().int().nonnegative(),
        pairs: z.number().int().nonnegative(),
        density: z.number().nonnegative().nullable(),
      })
    )
    .max(100)
    .optional(),
  requestResponseLatencyMs: z.number().nonnegative().nullable(),
  estimatedTimeSavedMinutes: z.number().nonnegative().nullable(),
  estimatedCostSavedUsd: z.number().nonnegative().nullable(),
  coordinationOverheadMs: z.number().nonnegative().nullable(),
  provenance: z.object({
    availability: z.enum(["measured", "partial", "unavailable"]),
    notes: z.array(z.string()).max(20),
  }),
});
export type SessionMeshInsights = z.infer<typeof sessionMeshInsightsValidator>;
export type SessionMeshSubscriptionInput = z.infer<
  typeof sessionMeshSubscriptionValidator
>;

export const sessionMeshPresenceViewValidator = z.object({
  agentId: z.string(),
  label: z.string().optional().catch(undefined),
  repository: z.string(),
  revision: z.string(),
  dirtyStateHash: z.string().nullable(),
  configurationHash: z.string().nullable(),
  harness: z.string(),
  capabilities: z.unknown().optional(),
  lineage: z.unknown().optional(),
  context: z.unknown().optional(),
  paths: z.unknown().optional(),
  symbols: z.unknown().optional(),
  expiresAt: z.string().or(z.date()),
  user: z.object({
    id: z.string(),
    firstName: z.string().nullable(),
    lastName: z.string().nullable(),
  }),
  subagents: z.number().int().positive().optional(),
});
export const sessionMeshRosterResponseValidator = z.object({
  agents: z.array(sessionMeshPresenceViewValidator).max(500),
  nextCursor: z.string().optional(),
});
const sessionMeshInboxRowValidator = z.object({
  id: z.string(),
  messageId: z.string().uuid(),
  recipientAgentId: z.string(),
  status: z.enum(SESSION_MESH_DELIVERY_STATUS),
  relevance: z.unknown().optional(),
  queuedAt: z.string().or(z.date()),
  deliveredAt: z.string().or(z.date()).nullable(),
  acknowledgedAt: z.string().or(z.date()).nullable(),
  failureReason: z.string().nullable(),
  message: z.object({
    id: z.string().uuid(),
    kind: z.enum(SESSION_MESH_MESSAGE_KIND),
    summary: z.string(),
    authorAgentId: z.string().nullable(),
    repository: z.string(),
    revision: z.string(),
    paths: z.unknown().optional(),
    symbols: z.unknown().optional(),
    context: z.unknown().optional(),
    sensitivity: z.string(),
    replyToMessageId: z.string().uuid().nullable(),
    expiresAt: z.string().or(z.date()).nullish(),
  }),
});
export const sessionMeshInboxResponseValidator = z.object({
  messages: z.array(sessionMeshInboxRowValidator).max(200),
  nextCursor: z.string().optional(),
});

export function parseSessionMeshInboxRows(page: unknown): {
  messages: z.infer<typeof sessionMeshInboxRowValidator>[];
  skipped: number;
  nextCursor?: string;
} {
  const { messages: rows, nextCursor } = z
    .object({
      messages: z.array(z.unknown()).max(200),
      nextCursor: z.string().optional().catch(undefined),
    })
    .parse(page);
  const messages: z.infer<typeof sessionMeshInboxRowValidator>[] = [];
  for (const row of rows) {
    const parsed = sessionMeshInboxRowValidator.safeParse(row);
    if (parsed.success) {
      messages.push(parsed.data);
    }
  }
  return {
    messages,
    skipped: rows.length - messages.length,
    ...(nextCursor ? { nextCursor } : {}),
  };
}
export type SessionMeshRosterResponse = z.infer<
  typeof sessionMeshRosterResponseValidator
>;
export type SessionMeshInboxResponse = z.infer<
  typeof sessionMeshInboxResponseValidator
>;
export const sessionMeshRelatedResponseValidator = z.object({
  currentAgentId: z.string(),
  currentWorkspace: z.object({ repository: z.string(), revision: z.string() }),
  roster: z.array(sessionMeshPresenceViewValidator),
  inbox: sessionMeshInboxResponseValidator.shape.messages,
  nextRosterCursor: z.string().optional(),
  nextInboxCursor: z.string().optional(),
  subscription: z
    .object({ muted: z.boolean(), digestOnly: z.boolean() })
    .optional(),
});
export type SessionMeshRelatedResponse = z.infer<
  typeof sessionMeshRelatedResponseValidator
>;

export type SessionMeshWorkspace = z.infer<
  typeof sessionMeshWorkspaceValidator
>;
export type SessionMeshPresenceInput = z.infer<
  typeof sessionMeshPresenceValidator
>;
export type SessionMeshPublishInput = z.infer<
  typeof sessionMeshPublishValidator
>;
export type SessionMeshDeliveryAckInput = z.infer<
  typeof sessionMeshDeliveryAckValidator
>;
export type SessionMeshDeliveryDispositionInput = z.infer<
  typeof sessionMeshDeliveryDispositionValidator
>;

export const SessionMeshForbiddenCode = {
  Disabled: "session_mesh_disabled",
  AgentForbidden: "session_mesh_agent_forbidden",
  PublishForbidden: "session_mesh_publish_forbidden",
  FeedbackForbidden: "session_mesh_feedback_forbidden",
} as const;
export type SessionMeshForbiddenCode =
  (typeof SessionMeshForbiddenCode)[keyof typeof SessionMeshForbiddenCode];

const SESSION_MESH_FORBIDDEN_CODE_IS_ITEM_SCOPED: Record<
  SessionMeshForbiddenCode,
  boolean
> = {
  [SessionMeshForbiddenCode.Disabled]: false,
  [SessionMeshForbiddenCode.AgentForbidden]: true,
  [SessionMeshForbiddenCode.PublishForbidden]: true,
  [SessionMeshForbiddenCode.FeedbackForbidden]: true,
};

export function isItemScopedSessionMeshForbiddenCode(
  code: string | null
): boolean {
  if (!code) {
    return false;
  }
  return (
    SESSION_MESH_FORBIDDEN_CODE_IS_ITEM_SCOPED[
      code as SessionMeshForbiddenCode
    ] === true
  );
}

export const sessionMeshForbiddenBodyValidator = z.object({
  success: z.literal(false),
  code: z.string(),
});

export const sessionMeshClaimWithdrawalValidator = z.object({
  agentId: z.string().trim().min(1).max(500),
  messageIds: z.array(z.string().uuid()).min(1).max(100),
});
export type SessionMeshClaimWithdrawalInput = z.infer<
  typeof sessionMeshClaimWithdrawalValidator
>;

export const SessionMeshRecipientOutcome = {
  Queued: "queued",
  Held: "held",
  UnknownAgent: "unknown_agent",
  Author: "author",
} as const;
export type SessionMeshRecipientOutcome =
  (typeof SessionMeshRecipientOutcome)[keyof typeof SessionMeshRecipientOutcome];

export const SessionMeshRecipientPresence = {
  Live: "live",
  Expired: "expired",
} as const;
export type SessionMeshRecipientPresence =
  (typeof SessionMeshRecipientPresence)[keyof typeof SessionMeshRecipientPresence];

export const SessionMeshRecipientWake = {
  IdleWake: "idle_wake",
  NextTurn: "next_turn",
} as const;
export type SessionMeshRecipientWake =
  (typeof SessionMeshRecipientWake)[keyof typeof SessionMeshRecipientWake];

export const SESSION_MESH_DELIVERED_RECIPIENT_OUTCOMES: readonly string[] = [
  SessionMeshRecipientOutcome.Queued,
  SessionMeshRecipientOutcome.Held,
];

export const sessionMeshRecipientOutcomeValidator = z.object({
  agentId: z.string(),
  outcome: z.string(),
  presence: z.string().optional(),
  expiresAt: z.string().optional(),
  lastSeenAt: z.string().optional(),
  wake: z.string().optional(),
});
export type SessionMeshRecipientOutcomeView = z.infer<
  typeof sessionMeshRecipientOutcomeValidator
>;

export const sessionMeshPublishResponseValidator = z.object({
  message: z.object({ id: z.string().uuid() }),
  deliveries: z.number().int().nonnegative().optional(),
  idempotent: z.boolean().optional(),
  recipients: z.array(sessionMeshRecipientOutcomeValidator).max(100).optional(),
});
export type SessionMeshPublishResponse = z.infer<
  typeof sessionMeshPublishResponseValidator
>;

export const SESSION_MESH_PUBLISH_KEY_REUSED_CODE =
  "session_mesh_publish_key_reused";
export const SESSION_MESH_PUBLISH_KEY_REUSED_MESSAGE =
  "Session Mesh idempotency key was already used for a different message";

export const SESSION_MESH_FALLBACK_DEFAULT_BRANCHES: readonly string[] = [
  "main",
  "master",
];

const LABEL_FORBIDDEN_CHARACTER =
  /[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]/u;

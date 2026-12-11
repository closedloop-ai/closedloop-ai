import { z } from "zod";
import {
  TOOL_CALL_DETAIL_STATES,
  type ToolItem,
} from "./agent-session-tool-call.ts";
import { BranchViewerScope } from "./branch.ts";
import type { BranchTracePageResult } from "./branch-trace-paging.ts";

export const BranchTraceCompletenessState = {
  Complete: "complete",
  Incomplete: "incomplete",
  Unavailable: "unavailable",
} as const;
export type BranchTraceCompletenessState =
  (typeof BranchTraceCompletenessState)[keyof typeof BranchTraceCompletenessState];

export const BranchTraceSessionHydrationState = {
  Loaded: "loaded",
  Unavailable: "unavailable",
} as const;
export type BranchTraceSessionHydrationState =
  (typeof BranchTraceSessionHydrationState)[keyof typeof BranchTraceSessionHydrationState];

export const BranchTraceUnavailableReason = {
  NotFound: "not_found",
  Authentication: "authentication",
  Permission: "permission",
  Malformed: "malformed",
  Cancelled: "cancelled",
  PageFailure: "page_failure",
  LegacyResponse: "legacy_response",
  Unknown: "unknown",
} as const;
export type BranchTraceUnavailableReason =
  (typeof BranchTraceUnavailableReason)[keyof typeof BranchTraceUnavailableReason];

export type BranchTraceSessionIdentity = {
  artifactId: string;
  name: string | null;
  slug: string | null;
  navigableRef: string;
  externalSessionId?: string;
};

export type BranchTraceSessionHydration =
  | {
      identity: BranchTraceSessionIdentity;
      state: typeof BranchTraceSessionHydrationState.Loaded;
      unreadableItemCount?: number;
    }
  | {
      identity: BranchTraceSessionIdentity;
      state: typeof BranchTraceSessionHydrationState.Unavailable;
      reason: BranchTraceUnavailableReason;
    };

export type BranchTraceCompleteness = {
  state: BranchTraceCompletenessState;
  reason?: BranchTraceUnavailableReason;
  eventsTruncated?: true;
};

export type BranchTraceState = {
  sessions: BranchTraceSessionHydration[];
  qualifyingSessionCount: number | null;
  completeness: BranchTraceCompleteness;
  aggregateCompleteness: BranchTraceCompleteness;
};

export type BranchTraceResult = BranchTraceState & {
  items: MergedTraceItem[];
};

export type BranchTraceResponse = Pick<
  BranchTracePageResult,
  "nextCursor" | "overviewItems" | "reset"
> & {
  branchId: string;
  viewerScope: BranchViewerScope;
  items: MergedTraceItem[];
  hasMore: boolean;
  traceState?: BranchTraceState;
};

export type NormalizedBranchTracePage = {
  branchId: string;
  viewerScope: BranchViewerScope;
  items: MergedTraceItem[];
  hasMore: boolean;
  traceState: BranchTraceState | null;
  metadataReason?: BranchTraceUnavailableReason;
};

export type MergedTraceItem =
  | {
      type: "sessionstart";
      sessionId: string;
      t: string;
      actor: {
        name: string | null;
        harness: string | null;
        isResumed?: boolean;
        machine?: string | null;
        isNew?: boolean;
        ci?: boolean;
      };
    }
  | { type: "idle"; sessionId: string; t: string; gapMs: number }
  | {
      type: "prompt" | "say";
      sessionId: string;
      t: string;
      tMs: number;
      cumCostUsd: number | null;
      actorName: string | null;
      text: string;
    }
  | {
      type: "tools";
      sessionId: string;
      t: string;
      tMs: number;
      endMs: number;
      summary: string;
      hasFail: boolean;
      failN: number;
      items?: readonly ToolItem[];
    }
  | {
      type: "subagent";
      sessionId: string;
      t: string;
      tMs: number;
      sub: string;
      model: string | null;
      costUsd: number | null;
      costDeltaUsd?: number | null;
      cumCostUsd?: number | null;
    }
  | {
      type: "event";
      sessionId: string;
      t: string;
      dot: "g" | "b" | "r";
      text: string;
      tag?: string;
    }
  | { type: "end"; sessionId: string; text: string };

const branchTraceIdentityShape = {
  artifactId: z.string().min(1),
  name: z.string().nullable(),
  slug: z.string().min(1).nullable(),
  navigableRef: z.string().min(1),
  externalSessionId: z.string().min(1).optional(),
} satisfies Record<keyof BranchTraceSessionIdentity, z.ZodType>;

export const branchTraceSessionIdentitySchema = z.object(
  branchTraceIdentityShape
);

const loadedSessionSchema = z.object({
  identity: branchTraceSessionIdentitySchema,
  state: z.literal(BranchTraceSessionHydrationState.Loaded),
  unreadableItemCount: z.number().int().positive().optional(),
});

const unavailableSessionSchema = z.object({
  identity: branchTraceSessionIdentitySchema,
  state: z.literal(BranchTraceSessionHydrationState.Unavailable),
  reason: z.enum(BranchTraceUnavailableReason),
});

export const branchTraceSessionHydrationSchema = z.discriminatedUnion("state", [
  loadedSessionSchema,
  unavailableSessionSchema,
]);

export const branchTraceCompletenessSchema = z.object({
  state: z.enum(BranchTraceCompletenessState),
  reason: z.enum(BranchTraceUnavailableReason).optional(),
  eventsTruncated: z.literal(true).optional(),
} satisfies Record<keyof BranchTraceCompleteness, z.ZodType>);

const branchTraceStateShape = {
  sessions: z.array(branchTraceSessionHydrationSchema),
  qualifyingSessionCount: z.number().int().nonnegative().nullable(),
  completeness: branchTraceCompletenessSchema,
  aggregateCompleteness: branchTraceCompletenessSchema,
} satisfies Record<keyof BranchTraceState, z.ZodType>;

export const branchTraceStateSchema = z
  .object(branchTraceStateShape)
  .superRefine(validateTraceStateCount);

const traceSessionIdSchema = z.string().min(1);
const traceTimestampSchema = z
  .string()
  .min(1)
  .refine(isValidTraceTimestamp, "Trace timestamp must be parseable");
const traceActorSchema = z.object({
  name: z.string().nullable(),
  harness: z.string().nullable(),
  isResumed: z.boolean().optional(),
  machine: z.string().nullable().optional(),
  isNew: z.boolean().optional(),
  ci: z.boolean().optional(),
});
const traceToolItemSchema = z.object({
  label: z.string(),
  detail: z.string(),
  err: z.boolean(),
  id: z.string().optional(),
  callId: z.string().optional(),
  detailState: z.enum(TOOL_CALL_DETAIL_STATES).optional(),
  input: z.string().optional(),
  inputTruncated: z.boolean().optional(),
  output: z.string().optional(),
  outputTruncated: z.boolean().optional(),
  durationMs: z.number().optional(),
  status: z.string().optional(),
  transcriptIdentity: z
    .object({
      eventId: z.string().optional(),
      providerToolUseId: z.string().optional(),
      agentId: z.string().optional(),
      externalAgentId: z.string().optional(),
      userTurnId: z.string().optional(),
      timestamp: z.string().optional(),
      timestampOrdinal: z.number().optional(),
    })
    .optional(),
});
export const mergedTraceItemSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("sessionstart"),
    sessionId: traceSessionIdSchema,
    t: traceTimestampSchema,
    actor: traceActorSchema,
  }),
  z.object({
    type: z.literal("idle"),
    sessionId: traceSessionIdSchema,
    t: traceTimestampSchema,
    gapMs: z.number().nonnegative(),
  }),
  z.object({
    type: z.enum(["prompt", "say"]),
    sessionId: traceSessionIdSchema,
    t: traceTimestampSchema,
    tMs: z.number(),
    cumCostUsd: z.number().nullable(),
    actorName: z.string().nullable(),
    text: z.string(),
  }),
  z.object({
    type: z.literal("tools"),
    sessionId: traceSessionIdSchema,
    t: traceTimestampSchema,
    tMs: z.number(),
    endMs: z.number(),
    summary: z.string(),
    hasFail: z.boolean(),
    failN: z.number().int().nonnegative(),
    items: z.array(traceToolItemSchema).optional(),
  }),
  z.object({
    type: z.literal("subagent"),
    sessionId: traceSessionIdSchema,
    t: traceTimestampSchema,
    tMs: z.number(),
    sub: z.string(),
    model: z.string().nullable(),
    costUsd: z.number().nullable(),
    costDeltaUsd: z.number().nullable().optional(),
    cumCostUsd: z.number().nullable().optional(),
  }),
  z.object({
    type: z.literal("event"),
    sessionId: traceSessionIdSchema,
    t: traceTimestampSchema,
    dot: z.enum(["g", "b", "r"]),
    text: z.string(),
    tag: z.string().optional(),
  }),
  z.object({
    type: z.literal("end"),
    sessionId: traceSessionIdSchema,
    text: z.string(),
  }),
]) satisfies z.ZodType<MergedTraceItem>;

export const branchTraceResultSchema = z
  .object({
    items: z.array(mergedTraceItemSchema),
    ...branchTraceStateShape,
  })
  .superRefine(validateTraceResult);

const branchTracePageBaseSchema = z.object({
  branchId: z.string().min(1),
  viewerScope: z.enum(BranchViewerScope),
  items: z.array(z.unknown()),
  hasMore: z.boolean(),
  traceState: z.unknown().optional(),
});

export function normalizeBranchTracePage(
  input: unknown
): NormalizedBranchTracePage | null {
  const base = branchTracePageBaseSchema.safeParse(input);
  if (!base.success) {
    return null;
  }
  const parsedItems = parseMergedTraceItems(base.data.items);
  const parsedState =
    base.data.traceState === undefined
      ? null
      : branchTraceStateSchema.safeParse(base.data.traceState);
  const metadataReason = resolvePageMetadataReason(
    base.data.traceState,
    parsedState,
    parsedItems.malformed
  );
  return {
    branchId: base.data.branchId,
    viewerScope: base.data.viewerScope,
    items: parsedItems.items,
    hasMore: base.data.hasMore,
    traceState: parsedState?.success ? parsedState.data : null,
    ...(metadataReason ? { metadataReason } : {}),
  };
}

export function normalizeBranchTraceResult(input: unknown): BranchTraceResult {
  const current = branchTraceResultSchema.safeParse(input);
  if (current.success) {
    return current.data;
  }
  if (Array.isArray(input)) {
    const parsed = parseMergedTraceItems(input);
    return unavailableBranchTraceResult(
      parsed.items,
      parsed.malformed
        ? BranchTraceUnavailableReason.Malformed
        : BranchTraceUnavailableReason.LegacyResponse
    );
  }
  const items = extractValidItems(input);
  return unavailableBranchTraceResult(
    items,
    BranchTraceUnavailableReason.Malformed
  );
}

export function unavailableBranchTraceResult(
  items: MergedTraceItem[] = [],
  reason: BranchTraceUnavailableReason = BranchTraceUnavailableReason.Unknown
): BranchTraceResult {
  return {
    items,
    sessions: [],
    qualifyingSessionCount: null,
    completeness: {
      state: BranchTraceCompletenessState.Unavailable,
      reason,
    },
    aggregateCompleteness: {
      state: BranchTraceCompletenessState.Unavailable,
      reason,
    },
  };
}

function parseMergedTraceItems(input: readonly unknown[]): {
  items: MergedTraceItem[];
  malformed: boolean;
} {
  const items: MergedTraceItem[] = [];
  let malformed = false;
  for (const value of input) {
    const parsed = mergedTraceItemSchema.safeParse(value);
    if (parsed.success) {
      items.push(parsed.data);
    } else {
      malformed = true;
    }
  }
  return { items, malformed };
}

function extractValidItems(input: unknown): MergedTraceItem[] {
  const objectWithItems = z
    .object({ items: z.array(z.unknown()) })
    .loose()
    .safeParse(input);
  return objectWithItems.success
    ? parseMergedTraceItems(objectWithItems.data.items).items
    : [];
}

function resolvePageMetadataReason(
  rawState: unknown,
  parsedState: ReturnType<typeof branchTraceStateSchema.safeParse> | null,
  malformedItems: boolean
): BranchTraceUnavailableReason | undefined {
  if (malformedItems || (parsedState && !parsedState.success)) {
    return BranchTraceUnavailableReason.Malformed;
  }
  if (rawState === undefined) {
    return BranchTraceUnavailableReason.LegacyResponse;
  }
  return undefined;
}

function validateTraceStateCount(
  value: BranchTraceState,
  context: z.RefinementCtx
): void {
  if (
    value.qualifyingSessionCount !== null &&
    value.qualifyingSessionCount !== value.sessions.length
  ) {
    context.addIssue({
      code: "custom",
      path: ["qualifyingSessionCount"],
      message: "qualifyingSessionCount must match retained Session identities",
    });
  }
  const artifactIds = value.sessions.map(
    (session) => session.identity.artifactId
  );
  if (new Set(artifactIds).size !== artifactIds.length) {
    context.addIssue({
      code: "custom",
      path: ["sessions"],
      message: "Session identities must be unique by artifactId",
    });
  }
  const unavailableCount = value.sessions.filter(
    (session) => session.state === BranchTraceSessionHydrationState.Unavailable
  ).length;
  const loadedCount = value.sessions.length - unavailableCount;
  const anyItemUnreadable = value.sessions.some(
    (session) =>
      session.state === BranchTraceSessionHydrationState.Loaded &&
      (session.unreadableItemCount ?? 0) > 0
  );
  if (
    (value.completeness.state === BranchTraceCompletenessState.Complete ||
      value.aggregateCompleteness.state ===
        BranchTraceCompletenessState.Complete) &&
    (value.qualifyingSessionCount === null ||
      unavailableCount > 0 ||
      anyItemUnreadable)
  ) {
    context.addIssue({
      code: "custom",
      path: ["completeness"],
      message:
        "Complete trace evidence requires every retained Session to load whole",
    });
  }
  if (
    value.sessions.length > 0 &&
    loadedCount === 0 &&
    value.aggregateCompleteness.state !==
      BranchTraceCompletenessState.Unavailable
  ) {
    context.addIssue({
      code: "custom",
      path: ["aggregateCompleteness"],
      message:
        "An all-unavailable Session population has unavailable aggregates",
    });
  }
}

function validateTraceResult(
  value: BranchTraceResult,
  context: z.RefinementCtx
): void {
  validateTraceStateCount(value, context);
  const loadedSessionIds = new Set(
    value.sessions
      .filter(
        (session) => session.state === BranchTraceSessionHydrationState.Loaded
      )
      .map((session) => session.identity.artifactId)
  );
  for (const [index, item] of value.items.entries()) {
    if (!loadedSessionIds.has(item.sessionId)) {
      context.addIssue({
        code: "custom",
        path: ["items", index, "sessionId"],
        message: "Trace items must belong to a loaded retained Session",
      });
    }
  }
}

function isValidTraceTimestamp(value: string): boolean {
  return Number.isFinite(Date.parse(value));
}

export type ReadableTracePartition = {
  items: MergedTraceItem[];
  unreadableCountBySession: Map<string, number>;
};

export function partitionReadableTraceItems(
  built: readonly MergedTraceItem[],
  discardedBySession: ReadonlyMap<string, number> = new Map()
): ReadableTracePartition {
  const readable: MergedTraceItem[] = [];
  const unreadableCountBySession = new Map<string, number>(discardedBySession);
  for (const item of built) {
    const parsed = mergedTraceItemSchema.safeParse(item);
    if (parsed.success) {
      readable.push(parsed.data);
      continue;
    }
    const sessionId = item.sessionId;
    unreadableCountBySession.set(
      sessionId,
      (unreadableCountBySession.get(sessionId) ?? 0) + 1
    );
  }
  const items =
    unreadableCountBySession.size === 0
      ? readable
      : readable.filter((item) => item.type !== "idle");
  return { items, unreadableCountBySession };
}

export function withUnreadableItemCount(
  session: BranchTraceSessionHydration,
  unreadableCountBySession: ReadonlyMap<string, number>
): BranchTraceSessionHydration {
  if (session.state !== BranchTraceSessionHydrationState.Loaded) {
    return session;
  }
  const count = unreadableCountBySession.get(session.identity.artifactId) ?? 0;
  return count > 0 ? { ...session, unreadableItemCount: count } : session;
}

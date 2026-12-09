import {
  BranchCommentsBudget,
  BranchCommentsState,
  type BranchPrComment,
  BranchPrCommentKind,
  type BranchPrCommentsResponse,
  BranchViewerScope,
} from "@repo/api/src/types/branch";
import {
  BranchTraceCompletenessState,
  type BranchTraceResponse,
  BranchTraceSessionHydrationState,
  BranchTraceUnavailableReason,
} from "@repo/api/src/types/branch-trace";
import {
  CommentSurface,
  CommentTargetType,
  ThreadStatus,
  type TraceComment,
  TraceCommentKind,
} from "@repo/api/src/types/comment";
import type {
  TurnActor,
  TurnItem,
} from "@repo/api/src/types/session-transcript-turn";
import { buildMergedTrace } from "@repo/lib/branches/merged-trace";
import {
  BRANCH_ID,
  HISTORICAL_PR,
  REPOSITORY,
} from "./branch-details-comprehensive-data";

export const ACTIVE_COMMENT =
  "P1 Badge Only the active pull request says this beta";
export const HISTORICAL_COMMENT = "Only the historical pull request says this";
export const DETAILS_NATIVE_COMMENT = "Native Branch details comment";
export const TIMELINE_NATIVE_COMMENT = "Native Branch timeline comment";
export const SESSION_NATIVE_COMMENT = "Rendered Session native comment";
export const DETAILS_REPLY_DRAFT = "Draft survives a tab scope change";
export const DENSE_TIMELINE_EVENT_LABELS = [
  "Dense steering marker one",
  "Dense steering marker two",
  "Dense commit marker",
  "Dense failure marker",
] as const;

export function commentsFor(prNumber: number): BranchPrCommentsResponse {
  return {
    branchId: BRANCH_ID,
    repositoryFullName: REPOSITORY,
    state: BranchCommentsState.StaleMixed,
    comments: commentsForPullRequest(prNumber),
    budget: {
      maxComments: BranchCommentsBudget.MaxComments,
      pageSize: BranchCommentsBudget.PageSize,
      maxBodyBytes: BranchCommentsBudget.MaxBodyBytes,
      maxResponseBytes: BranchCommentsBudget.MaxResponseBytes,
      providerTruncated: true,
      responseTruncated: true,
      omittedComments: 3,
      bodyTruncatedCount: 2,
    },
    providerProofedAt: "2026-08-01T12:00:00.000Z",
    stale: true,
    mixedProjection: true,
    prNumber,
    prUrl: `https://github.com/${REPOSITORY}/pull/${prNumber}`,
  };
}

function commentsForPullRequest(prNumber: number): BranchPrComment[] {
  const isHistorical = prNumber === HISTORICAL_PR;
  const root = comment(
    prNumber,
    isHistorical ? HISTORICAL_COMMENT : "Review thread root"
  );
  if (isHistorical) {
    return [root];
  }
  return [
    {
      ...root,
      kind: BranchPrCommentKind.Review,
    },
    {
      ...root,
      id: `reply-${prNumber}`,
      providerNodeId: `provider-reply-node-${prNumber}`,
      providerCommentId: `provider-reply-comment-${prNumber}`,
      inReplyToId: root.id,
      kind: BranchPrCommentKind.ReviewReply,
      body: "<sub><sub>P1 Badge</sub></sub> Only the active pull request says this <sup>beta</sup>",
      author: {
        login: "reply-reviewer",
        displayName: null,
        avatarUrl: null,
        profileUrl: "https://github.com/reply-reviewer",
      },
      line: 43,
      providerUrl: `https://github.com/${REPOSITORY}/pull/${prNumber}#discussion_r${prNumber}2`,
      resolved: true,
    },
  ];
}

function comment(prNumber: number, body: string): BranchPrComment {
  return {
    id: `comment-${prNumber}`,
    providerNodeId: `provider-node-${prNumber}`,
    providerCommentId: `provider-comment-${prNumber}`,
    threadId: `thread-${prNumber}`,
    inReplyToId: null,
    kind: BranchPrCommentKind.Issue,
    body,
    author: {
      login: "reviewer",
      displayName: "Review User",
      avatarUrl: null,
      profileUrl: null,
    },
    createdAt: "2026-08-01T12:00:00.000Z",
    updatedAt: null,
    path: "packages/app/branches/components/comments/branch-comment-card.tsx",
    line: 42,
    resolved: false,
    providerUrl: `https://github.com/${REPOSITORY}/pull/${prNumber}#discussion_r${prNumber}1`,
    stale: true,
    bodyTruncated: true,
  };
}

export function nativeComment(surface: CommentSurface): TraceComment {
  const isTimeline = surface === CommentSurface.BranchTimeline;
  const anchorLabel = isTimeline ? "Timeline anchor" : "Details anchor";
  return {
    id: isTimeline ? "timeline-comment" : "details-comment",
    threadId: isTimeline ? "timeline-thread" : "details-thread",
    target: { type: CommentTargetType.Branch, id: BRANCH_ID },
    artifactId: BRANCH_ID,
    surface,
    kind: TraceCommentKind.Comment,
    status: ThreadStatus.Open,
    anchor: {
      traceId: BRANCH_ID,
      turnId: isTimeline ? "timeline-turn" : "details-turn",
      row: isTimeline ? 2 : 1,
      selectedText: anchorLabel,
      sourceText: anchorLabel,
      startOffset: 0,
      endOffset: anchorLabel.length,
    },
    body: isTimeline ? TIMELINE_NATIVE_COMMENT : DETAILS_NATIVE_COMMENT,
    createdAt: "2026-08-01T12:00:00.000Z",
    updatedAt: "2026-08-01T12:00:00.000Z",
    editedAt: null,
    resolvedAt: null,
    resolvedById: null,
    resolvedByName: null,
    resolvedByAvatarUrl: null,
    authorId: "native-author",
    authorName: "Native Reviewer",
    authorAvatarUrl: null,
    canEdit: true,
    canDelete: true,
    replies: [],
  };
}

export function sessionNativeComment(): TraceComment {
  return {
    ...nativeComment(CommentSurface.SessionDetail),
    id: "session-build-comment",
    threadId: "session-build-thread",
    target: {
      type: CommentTargetType.Session,
      id: "session-build",
    },
    artifactId: "session-build",
    body: SESSION_NATIVE_COMMENT,
  };
}
export function traceResponse(): BranchTraceResponse {
  const items: BranchTraceResponse["items"] = [
    {
      type: "sessionstart",
      sessionId: "session-build",
      t: "2026-08-01T10:00:00.000Z",
      actor: { name: "Ada Lovelace", harness: "codex" },
    },
    {
      type: "prompt",
      sessionId: "session-build",
      t: "2026-08-01T10:01:00.000Z",
      tMs: Date.parse("2026-08-01T10:01:00.000Z"),
      cumCostUsd: 2,
      actorName: "Ada Lovelace",
      text: "Implement selector propagation",
    },
    {
      type: "event",
      sessionId: "session-build",
      t: "2026-08-01T10:02:00.000Z",
      dot: "g",
      text: "Pull request merged",
    },
    ...scrollFillerTraceItems("2026-08-01T10:03:00.000Z"),
    { type: "end", sessionId: "session-build", text: "Session complete" },
  ];
  return {
    branchId: BRANCH_ID,
    viewerScope: BranchViewerScope.Organization,
    items,
    hasMore: false,
    traceState: {
      sessions: [
        {
          identity: {
            artifactId: "session-build",
            name: "Build session",
            slug: "session-build",
            navigableRef: "session-build",
          },
          state: BranchTraceSessionHydrationState.Loaded,
        },
      ],
      qualifyingSessionCount: 1,
      completeness: { state: BranchTraceCompletenessState.Complete },
      aggregateCompleteness: { state: BranchTraceCompletenessState.Complete },
    },
  };
}

export function partiallyLoadedMixedCostTraceResponse(
  branchId: string = BRANCH_ID
): BranchTraceResponse {
  return {
    branchId,
    viewerScope: BranchViewerScope.Organization,
    items: [],
    hasMore: false,
    traceState: {
      aggregateCompleteness: { state: BranchTraceCompletenessState.Incomplete },
      completeness: { state: BranchTraceCompletenessState.Incomplete },
      qualifyingSessionCount: 2,
      sessions: [
        {
          identity: {
            artifactId: "session-stamped",
            name: "session-stamped",
            navigableRef: "session-stamped",
            slug: "session-stamped",
          },
          reason: BranchTraceUnavailableReason.Permission,
          state: BranchTraceSessionHydrationState.Unavailable,
        },
        {
          identity: {
            artifactId: "session-unstamped",
            name: "session-unstamped",
            navigableRef: "session-unstamped",
            slug: "session-unstamped",
          },
          state: BranchTraceSessionHydrationState.Loaded,
        },
      ],
    },
  };
}

export function denseEventTraceResponse(): BranchTraceResponse {
  const response = traceResponse();
  return {
    ...response,
    items: [
      {
        type: "sessionstart",
        sessionId: "session-build",
        t: "2026-08-01T10:00:00.000Z",
        actor: { name: "Ada Lovelace", harness: "codex" },
      },
      {
        type: "prompt",
        sessionId: "session-build",
        t: "2026-08-01T10:44:00.000Z",
        tMs: Date.parse("2026-08-01T10:44:00.000Z"),
        cumCostUsd: 2,
        actorName: "Ada Lovelace",
        text: "Prepare dense marker packing",
      },
      {
        type: "event" as const,
        sessionId: "session-build",
        t: "2026-08-01T10:45:00.000Z",
        dot: "b" as const,
        text: DENSE_TIMELINE_EVENT_LABELS[0],
      },
      {
        type: "event" as const,
        sessionId: "session-build",
        t: "2026-08-01T10:45:00.000Z",
        dot: "b" as const,
        text: DENSE_TIMELINE_EVENT_LABELS[1],
      },
      {
        type: "event" as const,
        sessionId: "session-build",
        t: "2026-08-01T10:45:00.000Z",
        dot: "g" as const,
        text: DENSE_TIMELINE_EVENT_LABELS[2],
      },
      {
        type: "event" as const,
        sessionId: "session-build",
        t: "2026-08-01T10:45:00.000Z",
        dot: "r" as const,
        text: DENSE_TIMELINE_EVENT_LABELS[3],
      },
      ...scrollFillerTraceItems("2026-08-01T10:46:00.000Z"),
      { type: "end", sessionId: "session-build", text: "Session complete" },
    ],
  };
}

function scrollFillerTraceItems(
  startIso: string
): BranchTraceResponse["items"] {
  const startMs = Date.parse(startIso);
  return Array.from({ length: 18 }, (_, index) => {
    const tMs = startMs + index * 60_000;
    return {
      actorName: "Ada Lovelace",
      cumCostUsd: 2,
      sessionId: "session-build",
      t: new Date(tMs).toISOString(),
      tMs,
      text: `Trace filler row ${index + 1}`,
      type: "say" as const,
    };
  });
}

export function timingIncompleteTraceResponse(): BranchTraceResponse {
  const response = traceResponse();
  const traceState = response.traceState;
  if (!traceState) {
    throw new Error("Branch Details timing fixture requires trace state");
  }
  return {
    ...response,
    items: [
      {
        type: "end",
        sessionId: "session-build",
        text: "Build session complete",
      },
      {
        type: "end",
        sessionId: "session-review",
        text: "Review session complete",
      },
      {
        type: "end",
        sessionId: "session-rework",
        text: "Rework session complete",
      },
    ],
    traceState: {
      ...traceState,
      qualifyingSessionCount: 3,
      sessions: ["build", "review", "rework"].map((phase) => ({
        identity: {
          artifactId: `session-${phase}`,
          name: `${phase[0]!.toUpperCase()}${phase.slice(1)} session`,
          navigableRef: `session-${phase}`,
          slug: `session-${phase}`,
        },
        state: BranchTraceSessionHydrationState.Loaded,
      })),
    },
  };
}

export function unavailableTraceResponse(): BranchTraceResponse {
  return {
    branchId: BRANCH_ID,
    viewerScope: BranchViewerScope.Organization,
    items: [],
    hasMore: false,
    traceState: {
      sessions: ["build", "review", "rework"].map((phase) => ({
        identity: {
          artifactId: `session-${phase}`,
          name: `${phase[0]!.toUpperCase()}${phase.slice(1)} session`,
          navigableRef: `session-${phase}`,
          slug: `session-${phase}`,
        },
        reason: BranchTraceUnavailableReason.PageFailure,
        state: BranchTraceSessionHydrationState.Unavailable,
      })),
      qualifyingSessionCount: 3,
      completeness: {
        reason: BranchTraceUnavailableReason.PageFailure,
        state: BranchTraceCompletenessState.Unavailable,
      },
      aggregateCompleteness: {
        reason: BranchTraceUnavailableReason.PageFailure,
        state: BranchTraceCompletenessState.Unavailable,
      },
    },
  };
}

export const IDLE_TRACE_GAP_MS = 5 * 60_000;
export const IDLE_TRACE_ROW_TEXT = "Idle gap · 5m";
export const IDLE_TRACE_PROMPT_TEXT = "Start the branch migration";
export const IDLE_TRACE_REPLY_TEXT = "Migration applied after the pause";

const IDLE_TRACE_SESSION_ID = "session-build";
const IDLE_TRACE_ACTOR_NAME = "Ada Lovelace";
const IDLE_TRACE_HARNESS = "codex";
const IDLE_TRACE_START_MS = Date.parse("2026-08-01T10:00:00.000Z");
const IDLE_TRACE_FIRST_TURN_MS = IDLE_TRACE_START_MS + 60_000;

export function idleGapTraceResponse(
  gapMs: number = IDLE_TRACE_GAP_MS
): BranchTraceResponse {
  return {
    branchId: BRANCH_ID,
    viewerScope: BranchViewerScope.Organization,
    items: buildMergedTrace([
      {
        sessionId: IDLE_TRACE_SESSION_ID,
        startedAt: new Date(IDLE_TRACE_START_MS).toISOString(),
        actorName: IDLE_TRACE_ACTOR_NAME,
        harness: IDLE_TRACE_HARNESS,
        turnItems: [
          idleTracePromptTurn(IDLE_TRACE_FIRST_TURN_MS, IDLE_TRACE_PROMPT_TEXT),
          idleTraceReplyTurn(
            IDLE_TRACE_FIRST_TURN_MS + gapMs,
            IDLE_TRACE_REPLY_TEXT
          ),
        ],
      },
    ]),
    hasMore: false,
    traceState: {
      sessions: [
        {
          identity: {
            artifactId: IDLE_TRACE_SESSION_ID,
            name: "Build session",
            slug: IDLE_TRACE_SESSION_ID,
            navigableRef: IDLE_TRACE_SESSION_ID,
          },
          state: BranchTraceSessionHydrationState.Loaded,
        },
      ],
      qualifyingSessionCount: 1,
      completeness: { state: BranchTraceCompletenessState.Complete },
      aggregateCompleteness: { state: BranchTraceCompletenessState.Complete },
    },
  };
}

function idleTracePromptTurn(atMs: number, text: string): TurnItem {
  return {
    type: "prompt",
    _row: 0,
    t: new Date(atMs).toISOString(),
    tMs: atMs,
    cum: 0,
    actor: idleTraceActor(IDLE_TRACE_ACTOR_NAME),
    text,
  };
}

function idleTraceReplyTurn(atMs: number, text: string): TurnItem {
  return {
    type: "say",
    _row: 1,
    t: new Date(atMs).toISOString(),
    tMs: atMs,
    cum: 1,
    actor: idleTraceActor(IDLE_TRACE_ACTOR_NAME),
    text,
  };
}

function idleTraceActor(name: string): TurnActor {
  return {
    name,
    sessionId: IDLE_TRACE_SESSION_ID,
    human: name,
    color: "",
    harness: IDLE_TRACE_HARNESS,
  };
}

const TOOL_RUN_MS = 10 * 60_000;
const TOOL_RUN_PAUSE_MS = 6 * 60_000;
export const TOOL_RUN_IDLE_ROW_TEXT = "Idle gap · 6m";
export const TOOL_RUN_IDLE_UNCORRECTED_ROW_TEXT = "Idle gap · 16m";
export const TOOL_RUN_IDLE_PROMPT_TEXT = "Run the migration suite";
export const TOOL_RUN_IDLE_TOOL_SUMMARY = "12 migration tools";
export const TOOL_RUN_IDLE_REPLY_TEXT = "Suite finished, resuming after a wait";

export function toolRunIdleGapTraceResponse(): BranchTraceResponse {
  const toolStartMs = IDLE_TRACE_FIRST_TURN_MS + 60_000;
  return {
    ...idleGapTraceResponse(),
    items: buildMergedTrace([
      {
        sessionId: IDLE_TRACE_SESSION_ID,
        startedAt: new Date(IDLE_TRACE_START_MS).toISOString(),
        actorName: IDLE_TRACE_ACTOR_NAME,
        harness: IDLE_TRACE_HARNESS,
        turnItems: [
          idleTracePromptTurn(
            IDLE_TRACE_FIRST_TURN_MS,
            TOOL_RUN_IDLE_PROMPT_TEXT
          ),
          idleTraceToolsTurn(toolStartMs, toolStartMs + TOOL_RUN_MS),
          idleTraceReplyTurn(
            toolStartMs + TOOL_RUN_MS + TOOL_RUN_PAUSE_MS,
            TOOL_RUN_IDLE_REPLY_TEXT
          ),
        ],
      },
    ]),
  };
}

function idleTraceToolsTurn(atMs: number, endMs: number): TurnItem {
  return {
    type: "tools",
    _row: 1,
    t: new Date(atMs).toISOString(),
    tMs: atMs,
    endMs,
    cum: 1,
    actor: idleTraceActor(IDLE_TRACE_ACTOR_NAME),
    summary: TOOL_RUN_IDLE_TOOL_SUMMARY,
    items: [{ label: "bash", detail: "pnpm migrate", err: false }],
    hasFail: false,
    failN: 0,
    cats: { bash: 1 },
  };
}

const CORRUPT_EXTENT_TOOL_START_MS = IDLE_TRACE_FIRST_TURN_MS + 60_000;
const CORRUPT_EXTENT_PAUSE_MS = 5 * 60_000;
const CORRUPT_EXTENT_END_MS = CORRUPT_EXTENT_TOOL_START_MS * 1_000_000;

export const CORRUPT_EXTENT_PROMPT_TEXT = "Start the collector backfill";
export const CORRUPT_EXTENT_TOOL_SUMMARY = "9 collector tools";
export const CORRUPT_EXTENT_FIRST_REPLY_TEXT = "Backfill resumed after a wait";
export const CORRUPT_EXTENT_SECOND_REPLY_TEXT = "Backfill finished";
export const CORRUPT_EXTENT_IDLE_ROW_TEXT = "Idle gap · 5m";
export const CORRUPT_EXTENT_IDLE_ROW_COUNT = 2;

export function corruptExtentIdleGapTraceResponse(): BranchTraceResponse {
  const firstReplyMs = CORRUPT_EXTENT_TOOL_START_MS + CORRUPT_EXTENT_PAUSE_MS;
  return {
    ...idleGapTraceResponse(),
    items: buildMergedTrace([
      {
        sessionId: IDLE_TRACE_SESSION_ID,
        startedAt: new Date(IDLE_TRACE_START_MS).toISOString(),
        actorName: IDLE_TRACE_ACTOR_NAME,
        harness: IDLE_TRACE_HARNESS,
        turnItems: [
          corruptExtentPromptTurn(),
          corruptExtentToolsTurn(),
          corruptExtentReplyTurn(
            2,
            firstReplyMs,
            CORRUPT_EXTENT_FIRST_REPLY_TEXT
          ),
          corruptExtentReplyTurn(
            3,
            firstReplyMs + CORRUPT_EXTENT_PAUSE_MS,
            CORRUPT_EXTENT_SECOND_REPLY_TEXT
          ),
        ],
      },
    ]),
  };
}

function corruptExtentPromptTurn(): TurnItem {
  return {
    type: "prompt",
    _row: 0,
    t: new Date(IDLE_TRACE_FIRST_TURN_MS).toISOString(),
    tMs: IDLE_TRACE_FIRST_TURN_MS,
    cum: 0,
    actor: idleTraceActor(IDLE_TRACE_ACTOR_NAME),
    text: CORRUPT_EXTENT_PROMPT_TEXT,
  };
}

function corruptExtentToolsTurn(): TurnItem {
  return {
    type: "tools",
    _row: 1,
    t: new Date(CORRUPT_EXTENT_TOOL_START_MS).toISOString(),
    tMs: CORRUPT_EXTENT_TOOL_START_MS,
    endMs: CORRUPT_EXTENT_END_MS,
    cum: 1,
    actor: idleTraceActor(IDLE_TRACE_ACTOR_NAME),
    summary: CORRUPT_EXTENT_TOOL_SUMMARY,
    items: [{ label: "bash", detail: "pnpm collect", err: false }],
    hasFail: false,
    failN: 0,
    cats: { bash: 1 },
  };
}

function corruptExtentReplyTurn(
  row: number,
  atMs: number,
  text: string
): TurnItem {
  return {
    type: "say",
    _row: row,
    t: new Date(atMs).toISOString(),
    tMs: atMs,
    cum: 1,
    actor: idleTraceActor(IDLE_TRACE_ACTOR_NAME),
    text,
  };
}

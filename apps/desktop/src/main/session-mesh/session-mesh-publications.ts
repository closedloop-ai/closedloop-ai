import { createHash } from "node:crypto";
import {
  type SessionMeshPublishInput,
  type SessionMeshWorkspace,
  sessionMeshPublishValidator,
} from "@repo/api/src/types/session-mesh";
import {
  SessionMeshArtifactInteraction,
  type SessionMeshTraceSubjects,
} from "./session-mesh-artifact-trace.js";
import type { SessionMeshHookEvent } from "./session-mesh-hook-contract.js";
import type { messageKind } from "./session-mesh-hook-event-fields.js";
import {
  classifySessionMeshSendMessage,
  SESSION_MESH_SEND_MESSAGE_TOOL,
  SESSION_MESH_SUBJECT_JOINER,
  SessionMeshSendMessageKind,
} from "./session-mesh-send-message-relevance.js";

export type SessionMeshPublication = {
  idempotencyKey: string;
  publication: SessionMeshPublishInput;
};
type PublicationLineage = SessionMeshPublishInput["lineage"];
const MAX_PUBLISHED_PATHS = 200;
const MAX_PUBLISHED_SYMBOLS = 200;
const MAX_SUMMARY = 4000;

function idempotencyKeyFor(parts: readonly unknown[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export function sessionMeshLifecyclePublication(input: {
  agentId: string;
  kind: "work_started" | "claim" | "session_ended";
  event: SessionMeshHookEvent;
  file?: string;
  workspace: SessionMeshWorkspace;
  lineage: PublicationLineage;
}): SessionMeshPublication {
  const { agentId, kind, event, file, workspace, lineage } = input;
  const idempotencyKey = idempotencyKeyFor([
    agentId,
    kind,
    event.data.tool_use_id ?? event.data.turn_id ?? workspace.revision,
    file,
  ]);
  return {
    idempotencyKey,
    publication: sessionMeshPublishValidator.parse({
      authorAgentId: agentId,
      idempotencyKey,
      kind,
      workspace: { ...workspace, symbols: [] },
      lineage,
      summary:
        kind === "claim"
          ? `Editing ${workspace.paths.join(", ")}`
          : `${agentId} ${kind === "session_ended" ? "ended" : "started"}`,
    }),
  };
}

export function sessionMeshSendMessagePublication(input: {
  agentId: string;
  event: SessionMeshHookEvent;
  workspace: SessionMeshWorkspace;
  lineage: PublicationLineage;
  workspaceRoot?: string;
}): SessionMeshPublication | null {
  const { agentId, event, workspace, lineage, workspaceRoot } = input;
  if (
    event.hookType !== "PreToolUse" ||
    event.data.tool_name !== SESSION_MESH_SEND_MESSAGE_TOOL
  ) {
    return null;
  }
  const mirror = classifySessionMeshSendMessage(
    event.data.tool_input,
    workspaceRoot
  );
  if (!mirror) {
    return null;
  }
  const idempotencyKey = idempotencyKeyFor([
    "send_message",
    agentId,
    event.data.tool_use_id ?? [mirror.kind, mirror.headline, mirror.subjects],
  ]);
  return {
    idempotencyKey,
    publication: sessionMeshPublishValidator.parse({
      authorAgentId: agentId,
      idempotencyKey,
      kind: mirror.kind,
      workspace: {
        ...workspace,
        paths: [...new Set([...workspace.paths, ...mirror.paths])].slice(
          -MAX_PUBLISHED_PATHS
        ),
        symbols: [...new Set([...workspace.symbols, ...mirror.tickets])].slice(
          -MAX_PUBLISHED_SYMBOLS
        ),
      },
      lineage,
      summary: (mirror.subjects.length
        ? `${mirror.headline}${SESSION_MESH_SUBJECT_JOINER}${mirror.subjects.join(", ")}`
        : mirror.headline
      ).slice(0, MAX_SUMMARY),
      context: {
        origin: "native_send_message",
        harness: event.harness,
        ...(typeof event.data.tool_use_id === "string"
          ? { toolUseId: event.data.tool_use_id }
          : {}),
        ...(typeof event.data.session_id === "string"
          ? { originSessionId: event.data.session_id }
          : {}),
        ...(siblingRecipient(event.data.tool_input)
          ? { originSiblingRecipient: siblingRecipient(event.data.tool_input) }
          : {}),
        originSubjects: mirror.subjects,
      },
    }),
  };
}

function siblingRecipient(toolInput: unknown): string | undefined {
  if (!toolInput || typeof toolInput !== "object") {
    return undefined;
  }
  const to = (toolInput as Record<string, unknown>).to;
  return typeof to === "string" && to ? to.slice(0, 200) : undefined;
}

const INTERACTION_KIND = {
  [SessionMeshArtifactInteraction.Reviewing]: SessionMeshSendMessageKind.Claim,
  [SessionMeshArtifactInteraction.Implementing]:
    SessionMeshSendMessageKind.Claim,
  [SessionMeshArtifactInteraction.Planning]: SessionMeshSendMessageKind.Claim,
  [SessionMeshArtifactInteraction.DependencyFound]:
    SessionMeshSendMessageKind.Discovery,
} as const satisfies Record<
  SessionMeshArtifactInteraction,
  SessionMeshSendMessageKind
>;
const INTERACTION_SUMMARY = {
  [SessionMeshArtifactInteraction.Reviewing]: "Reviewing",
  [SessionMeshArtifactInteraction.Implementing]: "Implementing",
  [SessionMeshArtifactInteraction.Planning]: "Planning",
  [SessionMeshArtifactInteraction.DependencyFound]: "Found dependencies:",
} as const satisfies Record<SessionMeshArtifactInteraction, string>;

export function sessionMeshArtifactInteractionPublication(input: {
  agentId: string;
  interaction: SessionMeshArtifactInteraction;
  symbols: readonly string[];
  workspace: SessionMeshWorkspace;
  lineage: PublicationLineage;
}): SessionMeshPublication {
  const { agentId, interaction, symbols, workspace, lineage } = input;
  const subjects = [...symbols].sort();
  const idempotencyKey = idempotencyKeyFor([
    agentId,
    "artifact_interaction",
    interaction,
    subjects,
    lineage.artifactIds,
  ]);
  return {
    idempotencyKey,
    publication: sessionMeshPublishValidator.parse({
      authorAgentId: agentId,
      idempotencyKey,
      kind: INTERACTION_KIND[interaction],
      workspace: {
        ...workspace,
        symbols: [...symbols].slice(0, MAX_PUBLISHED_SYMBOLS),
      },
      lineage,
      context: { interaction },
      summary: `${INTERACTION_SUMMARY[interaction]} ${
        subjects.join(", ") || lineage.artifactIds.join(", ")
      }`.slice(0, MAX_SUMMARY),
    }),
  };
}

export function sessionMeshEventPublications(input: {
  agentId: string;
  event: SessionMeshHookEvent;
  file?: string;
  kind: ReturnType<typeof messageKind>;
  trace: SessionMeshTraceSubjects;
  workspace: SessionMeshWorkspace;
  retainedPaths: readonly string[];
  lineage: PublicationLineage;
  workspaceRoot?: string;
}): Array<SessionMeshPublication | null> {
  const { agentId, event, file, kind, trace, lineage, workspaceRoot } = input;
  const workspace = { ...input.workspace, paths: [...input.retainedPaths] };
  return [
    kind
      ? sessionMeshLifecyclePublication({
          agentId,
          kind,
          event,
          file,
          workspace,
          lineage,
        })
      : null,
    ...trace.claims.map((claim) =>
      sessionMeshArtifactInteractionPublication({
        agentId,
        interaction: claim.interaction,
        symbols: claim.symbols,
        workspace: input.workspace,
        lineage: claim.pullRequest
          ? { ...lineage, pullRequest: claim.pullRequest }
          : lineage,
      })
    ),
    sessionMeshSendMessagePublication({
      agentId,
      event,
      workspace,
      lineage,
      workspaceRoot,
    }),
  ];
}

export function enqueueSessionMeshEventPublications(
  input: Parameters<typeof sessionMeshEventPublications>[0],
  enqueue: (path: string, body: unknown, id: string) => unknown
): void {
  for (const published of sessionMeshEventPublications(input)) {
    if (published) {
      enqueue(
        "/session-mesh/messages",
        published.publication,
        published.idempotencyKey
      );
    }
  }
}

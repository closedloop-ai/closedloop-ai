import { extractSessionMeshTicketSlugs } from "./session-mesh-send-message-relevance.js";
import type { SessionMeshWorkEvidence } from "./session-mesh-work-evidence.js";

const DOCUMENT_WRITE_TOOL_NAME = String.raw`closedloop__(?:create|update|delete|move|tag|untag|upload)[-_][\w-]+`;
export const SESSION_MESH_DOCUMENT_WRITE_TOOL_PATTERN = `mcp__${DOCUMENT_WRITE_TOOL_NAME}`;
export const SESSION_MESH_ANY_DOCUMENT_WRITE_TOOL_PATTERN = `(?:mcp__)?${DOCUMENT_WRITE_TOOL_NAME}`;
const DOCUMENT_WRITE_TOOL = new RegExp(
  `^${SESSION_MESH_ANY_DOCUMENT_WRITE_TOOL_PATTERN}$`
);
const SUBJECT_ARGUMENTS = [
  "documentId",
  "artifactId",
  "entityId",
  "sourceId",
  "targetId",
] as const;

export function isSessionMeshDocumentWriteTool(toolName: unknown): boolean {
  return typeof toolName === "string" && DOCUMENT_WRITE_TOOL.test(toolName);
}

export function sessionMeshDocumentWork(
  toolInput: unknown
): SessionMeshWorkEvidence[] {
  if (!toolInput || typeof toolInput !== "object") {
    return [];
  }
  const input = toolInput as Record<string, unknown>;
  const subjects = [
    ...new Set(
      SUBJECT_ARGUMENTS.flatMap((key) => {
        const value = input[key];
        return typeof value === "string"
          ? extractSessionMeshTicketSlugs(value)
          : [];
      })
    ),
  ];
  return subjects.length > 0 ? [{ subjects }] : [];
}

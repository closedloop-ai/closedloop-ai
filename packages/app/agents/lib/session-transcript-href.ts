import {
  type AgentComponentInvocationAnchor,
  AgentComponentInvocationAnchorKind,
} from "@repo/api/src/types/agent-component-invocation";

export const TRANSCRIPT_FILE_PARAM = "file";

export const TRANSCRIPT_INVOCATION_ANCHOR_PARAM = "invocationAnchor";

export const MAIN_TRANSCRIPT_FILE_KEY = "main";

export const SUBAGENT_FILE_KEY_PREFIX = "subagent:";
const MAX_ANCHOR_PARAM_CHARS = 2048;
const MAX_ANCHOR_ID_CHARS = 512;
const MAX_TIMESTAMP_ORDINAL = 1_000_000;

export function transcriptFileLabel(fileKey: string): string {
  if (fileKey === MAIN_TRANSCRIPT_FILE_KEY) {
    return "Main";
  }
  if (fileKey.startsWith(SUBAGENT_FILE_KEY_PREFIX)) {
    return `Subagent ${fileKey.slice(SUBAGENT_FILE_KEY_PREFIX.length)}`;
  }
  return fileKey;
}

export function withTranscriptFileParam(
  sessionHref: string,
  fileKey: string
): string {
  if (!fileKey || fileKey === MAIN_TRANSCRIPT_FILE_KEY) {
    return sessionHref;
  }
  const [path, existingQuery] = sessionHref.split("?", 2);
  const params = new URLSearchParams(existingQuery);
  params.set(TRANSCRIPT_FILE_PARAM, fileKey);
  return `${path}?${params.toString()}`;
}

export function withTranscriptInvocationAnchorParam(
  sessionHref: string,
  anchor: AgentComponentInvocationAnchor | null | undefined
): string {
  if (!anchor || anchor.kind === AgentComponentInvocationAnchorKind.Session) {
    return sessionHref;
  }
  const [path, existingQuery] = sessionHref.split("?", 2);
  const params = new URLSearchParams(existingQuery);
  params.set(TRANSCRIPT_INVOCATION_ANCHOR_PARAM, JSON.stringify(anchor));
  return `${path}?${params.toString()}`;
}

export function withTranscriptInvocationParams(
  sessionHref: string,
  fileKey: string,
  anchor: AgentComponentInvocationAnchor | null | undefined
): string {
  return withTranscriptInvocationAnchorParam(
    withTranscriptFileParam(sessionHref, fileKey),
    anchor
  );
}

type SearchParamsGetter = Pick<URLSearchParams, "get">;

function hasGetter(params: object): params is SearchParamsGetter {
  return typeof (params as { get?: unknown }).get === "function";
}

export function readTranscriptFileKey(
  params:
    | SearchParamsGetter
    | Record<string, string | string[] | undefined>
    | null
    | undefined
): string {
  if (!params) {
    return MAIN_TRANSCRIPT_FILE_KEY;
  }
  if (hasGetter(params)) {
    const value = params.get(TRANSCRIPT_FILE_PARAM);
    return value && value.length > 0 ? value : MAIN_TRANSCRIPT_FILE_KEY;
  }
  const raw = params[TRANSCRIPT_FILE_PARAM];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value && value.length > 0 ? value : MAIN_TRANSCRIPT_FILE_KEY;
}

export function readTranscriptInvocationAnchor(
  params:
    | SearchParamsGetter
    | Record<string, string | string[] | undefined>
    | null
    | undefined
): AgentComponentInvocationAnchor | null {
  const raw = readSearchParam(params, TRANSCRIPT_INVOCATION_ANCHOR_PARAM);
  if (!(raw && raw.length <= MAX_ANCHOR_PARAM_CHARS)) {
    return null;
  }
  try {
    return parseInvocationAnchor(JSON.parse(raw));
  } catch {
    return null;
  }
}

function readSearchParam(
  params:
    | SearchParamsGetter
    | Record<string, string | string[] | undefined>
    | null
    | undefined,
  key: string
): string | null {
  if (!params) {
    return null;
  }
  if (hasGetter(params)) {
    return params.get(key);
  }
  const raw = params[key];
  return Array.isArray(raw) ? (raw[0] ?? null) : (raw ?? null);
}

function parseInvocationAnchor(
  value: unknown
): AgentComponentInvocationAnchor | null {
  if (!(value && typeof value === "object" && !Array.isArray(value))) {
    return null;
  }
  const record = value as Record<string, unknown>;
  switch (record.kind) {
    case AgentComponentInvocationAnchorKind.Event:
      return parseEventAnchor(record);
    case AgentComponentInvocationAnchorKind.Agent:
      return parseAgentAnchor(record);
    case AgentComponentInvocationAnchorKind.UserTurn:
      return parseUserTurnAnchor(record);
    case AgentComponentInvocationAnchorKind.Timestamp:
      return parseTimestampAnchor(record);
    case AgentComponentInvocationAnchorKind.Session:
      return { kind: AgentComponentInvocationAnchorKind.Session };
    default:
      return null;
  }
}

function anchorId(value: unknown): string | null {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_ANCHOR_ID_CHARS
    ? value
    : null;
}

function optionalAnchorId(value: unknown): {
  valid: boolean;
  value: string | null;
} {
  if (value === undefined) {
    return { valid: true, value: null };
  }
  const parsed = anchorId(value);
  return { valid: parsed !== null, value: parsed };
}

function parseEventAnchor(
  record: Record<string, unknown>
): AgentComponentInvocationAnchor | null {
  const eventId = anchorId(record.eventId);
  const providerToolUseId = optionalAnchorId(record.providerToolUseId);
  if (!(eventId && providerToolUseId.valid)) {
    return null;
  }
  return {
    kind: AgentComponentInvocationAnchorKind.Event,
    eventId,
    ...(providerToolUseId.value
      ? { providerToolUseId: providerToolUseId.value }
      : {}),
  };
}

function parseAgentAnchor(
  record: Record<string, unknown>
): AgentComponentInvocationAnchor | null {
  const agentId = anchorId(record.agentId);
  const externalAgentId = optionalAnchorId(record.externalAgentId);
  if (!(agentId && externalAgentId.valid)) {
    return null;
  }
  return {
    kind: AgentComponentInvocationAnchorKind.Agent,
    agentId,
    ...(externalAgentId.value
      ? { externalAgentId: externalAgentId.value }
      : {}),
  };
}

function parseUserTurnAnchor(
  record: Record<string, unknown>
): AgentComponentInvocationAnchor | null {
  const userTurnId = anchorId(record.userTurnId);
  return userTurnId
    ? { kind: AgentComponentInvocationAnchorKind.UserTurn, userTurnId }
    : null;
}

function parseTimestampAnchor(
  record: Record<string, unknown>
): AgentComponentInvocationAnchor | null {
  const timestamp = anchorId(record.timestamp);
  const ordinal = record.ordinal;
  return timestamp &&
    Number.isFinite(Date.parse(timestamp)) &&
    typeof ordinal === "number" &&
    Number.isInteger(ordinal) &&
    ordinal >= 0 &&
    ordinal <= MAX_TIMESTAMP_ORDINAL
    ? {
        kind: AgentComponentInvocationAnchorKind.Timestamp,
        timestamp,
        ordinal,
      }
    : null;
}

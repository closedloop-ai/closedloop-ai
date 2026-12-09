import {
  SESSION_MESH_FEEDBACK_KIND,
  SESSION_MESH_MESSAGE_KIND,
} from "@repo/api/src/types/session-mesh";
import { SessionMeshAvoidanceAction } from "@repo/api/src/types/session-mesh-avoidance";
import { SessionMeshCommandOperation } from "@repo/api/src/types/session-mesh-local";
import { z } from "zod";
import { MeshToolErrorCode } from "./exit-codes.js";

export class MeshUsageError extends Error {
  readonly code: MeshToolErrorCode;
  constructor(code: MeshToolErrorCode, detail?: string) {
    super(detail ?? code);
    this.code = code;
  }
}

type OptionSpec = { type: "string" | "boolean"; multiple?: boolean };
export type ParsedValues = Record<
  string,
  string | boolean | string[] | undefined
>;

export const MeshPaging = {
  Cursor: "cursor",
  Context: "context",
} as const;
export type MeshPaging = (typeof MeshPaging)[keyof typeof MeshPaging];

export type MeshCommandSpec = {
  operation: SessionMeshCommandOperation;
  options: Record<string, OptionSpec>;
  payload: (
    values: ParsedValues,
    positionals: string[]
  ) => Record<string, unknown>;
  publishes?: boolean;
  paging?: { kind: MeshPaging; items?: string };
};

type Disposition =
  | typeof SessionMeshCommandOperation.Ack
  | typeof SessionMeshCommandOperation.Hold
  | typeof SessionMeshCommandOperation.Refuse
  | typeof SessionMeshCommandOperation.Dismiss;
const messageKind = z.enum(SESSION_MESH_MESSAGE_KIND);
const feedbackKind = z.enum(SESSION_MESH_FEEDBACK_KIND);
const WAKE_SETTINGS: Readonly<Record<string, boolean>> = {
  on: true,
  off: false,
};

const send: MeshCommandSpec = {
  operation: SessionMeshCommandOperation.Publish,
  publishes: true,
  options: {
    kind: { type: "string" },
    summary: { type: "string" },
    to: { type: "string", multiple: true },
    "expires-in": { type: "string" },
  },
  payload: (values, positionals) => {
    noPositionals(positionals);
    const kind = requiredString(values.kind);
    if (!messageKind.safeParse(kind).success) {
      throw new MeshUsageError(MeshToolErrorCode.Usage, "--kind");
    }
    const to = stringList(values.to);
    const expires = values["expires-in"];
    return {
      kind,
      summary: requiredString(values.summary),
      ...(to.length > 0 ? { recipientAgentIds: to } : {}),
      ...(typeof expires === "string"
        ? { expiresInSeconds: positiveInteger(expires) }
        : {}),
    };
  },
};

const disposition = (operation: Disposition) =>
  ({
    operation,
    options: { reason: { type: "string" } },
    payload: (values, positionals) => {
      const reason = values.reason;
      return {
        messageId: onePositional(positionals),
        ...(typeof reason === "string" ? { reason } : {}),
      };
    },
  }) satisfies MeshCommandSpec;

const subscription = (
  operation:
    | typeof SessionMeshCommandOperation.Subscribe
    | typeof SessionMeshCommandOperation.Unsubscribe
) =>
  ({
    operation,
    options: { "digest-only": { type: "boolean" } },
    payload: (values, positionals) => {
      noPositionals(positionals);
      return values["digest-only"] === true ? { digestOnly: true } : {};
    },
  }) satisfies MeshCommandSpec;

export const MESH_COMMANDS: ReadonlyMap<string, MeshCommandSpec> = new Map(
  Object.entries<MeshCommandSpec>({
    list: {
      operation: SessionMeshCommandOperation.List,
      options: { repository: { type: "string" } },
      paging: { kind: MeshPaging.Cursor, items: "agents" },
      payload: (values, positionals) => {
        noPositionals(positionals);
        const repository = values.repository;
        return typeof repository === "string" ? { repository } : {};
      },
    },
    send,
    reply: {
      operation: SessionMeshCommandOperation.Reply,
      publishes: true,
      options: {
        to: { type: "string", multiple: true },
        summary: { type: "string" },
      },
      payload: (values, positionals) => {
        const to = stringList(values.to);
        if (to.length === 0) {
          throw new MeshUsageError(MeshToolErrorCode.Usage, "--to");
        }
        return {
          replyToMessageId: onePositional(positionals),
          recipientAgentIds: to,
          summary: requiredString(values.summary),
        };
      },
    },
    inbox: {
      operation: SessionMeshCommandOperation.Fetch,
      options: {},
      paging: { kind: MeshPaging.Cursor, items: "messages" },
      payload: (_values, positionals) => {
        noPositionals(positionals);
        return {};
      },
    },
    read: {
      operation: SessionMeshCommandOperation.Fetch,
      options: {},
      payload: (_values, positionals) => ({
        messageId: onePositional(positionals),
      }),
    },
    status: {
      operation: SessionMeshCommandOperation.Status,
      options: { key: { type: "string" } },
      payload: (values, positionals) => {
        const key = values.key;
        if (typeof key === "string") {
          noPositionals(positionals);
          return { idempotencyKey: key };
        }
        return { messageId: onePositional(positionals) };
      },
    },
    claims: {
      operation: SessionMeshCommandOperation.Claims,
      options: {},
      paging: { kind: MeshPaging.Cursor, items: "claims" },
      payload: (_values, positionals) => {
        noPositionals(positionals);
        return {};
      },
    },
    withdraw: {
      operation: SessionMeshCommandOperation.Withdraw,
      options: {},
      payload: (_values, positionals) => {
        if (positionals.length === 0) {
          throw new MeshUsageError(MeshToolErrorCode.Usage, "messageId");
        }
        return { messageIds: positionals };
      },
    },
    ack: disposition(SessionMeshCommandOperation.Ack),
    hold: disposition(SessionMeshCommandOperation.Hold),
    refuse: disposition(SessionMeshCommandOperation.Refuse),
    dismiss: disposition(SessionMeshCommandOperation.Dismiss),
    mute: {
      operation: SessionMeshCommandOperation.Mute,
      options: { off: { type: "boolean" }, "digest-only": { type: "boolean" } },
      payload: (values, positionals) => {
        noPositionals(positionals);
        return {
          muted: values.off !== true,
          ...(values["digest-only"] === true ? { digestOnly: true } : {}),
        };
      },
    },
    subscribe: subscription(SessionMeshCommandOperation.Subscribe),
    unsubscribe: subscription(SessionMeshCommandOperation.Unsubscribe),
    wake: {
      operation: SessionMeshCommandOperation.Wake,
      options: {},
      payload: (_values, positionals) => {
        if (positionals.length === 0) {
          return {};
        }
        const setting = WAKE_SETTINGS[onePositional(positionals)];
        if (setting === undefined) {
          throw new MeshUsageError(MeshToolErrorCode.Usage, "on|off");
        }
        return { enabled: setting };
      },
    },
    context: {
      operation: SessionMeshCommandOperation.Context,
      options: { "inbox-cursor": { type: "string" } },
      paging: { kind: MeshPaging.Context },
      payload: (values, positionals) => {
        noPositionals(positionals);
        const inboxCursor = values["inbox-cursor"];
        return typeof inboxCursor === "string" ? { inboxCursor } : {};
      },
    },
    feedback: {
      operation: SessionMeshCommandOperation.Feedback,
      publishes: true,
      options: {
        kind: { type: "string" },
        rationale: { type: "string" },
        "time-saved-minutes": { type: "string" },
        "cost-saved-usd": { type: "string" },
      },
      payload: (values, positionals) => {
        const kind = requiredString(values.kind);
        if (!feedbackKind.safeParse(kind).success) {
          throw new MeshUsageError(MeshToolErrorCode.Usage, "--kind");
        }
        const minutes = values["time-saved-minutes"];
        const usd = values["cost-saved-usd"];
        return {
          messageId: onePositional(positionals),
          kind,
          rationale: requiredString(values.rationale),
          ...(typeof minutes === "string"
            ? { estimatedTimeSavedMinutes: nonNegativeNumber(minutes) }
            : {}),
          ...(typeof usd === "string"
            ? { estimatedCostSavedUsd: nonNegativeNumber(usd) }
            : {}),
        };
      },
    },
    "avoidance-stop": {
      operation: SessionMeshCommandOperation.Avoidance,
      options: {
        "work-scope": { type: "string" },
        "completing-agent": { type: "string" },
        evidence: { type: "string" },
      },
      payload: (values, positionals) => ({
        action: SessionMeshAvoidanceAction.Stop,
        messageId: onePositional(positionals),
        workScope: requiredString(values["work-scope"]),
        completingAgentId: requiredString(values["completing-agent"]),
        evidence: requiredString(values.evidence),
      }),
    },
    "avoidance-complete": {
      operation: SessionMeshCommandOperation.Avoidance,
      options: {
        "session-id": { type: "string" },
        outcome: { type: "string" },
        evidence: { type: "string" },
        "conflicts-prevented": { type: "string" },
      },
      payload: (values, positionals) => ({
        action: SessionMeshAvoidanceAction.Complete,
        incidentId: onePositional(positionals),
        ...(typeof values["session-id"] === "string"
          ? { completingSessionId: values["session-id"] }
          : {}),
        outcomeMessageId: requiredString(values.outcome),
        evidence: requiredString(values.evidence),
        ...(typeof values["conflicts-prevented"] === "string"
          ? {
              estimatedConflictsPrevented: nonNegativeNumber(
                values["conflicts-prevented"]
              ),
            }
          : {}),
      }),
    },
  })
);

export const MESH_COMMAND_ALIASES: Readonly<Record<string, string>> = {
  fetch: "inbox",
  publish: "send",
};

function requiredString(value: ParsedValues[string]): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new MeshUsageError(MeshToolErrorCode.Usage);
  }
  return value;
}

function stringList(value: ParsedValues[string]): string[] {
  return Array.isArray(value) ? value : [];
}

function onePositional(positionals: string[]): string {
  const [only, ...rest] = positionals;
  if (only === undefined || rest.length > 0) {
    throw new MeshUsageError(MeshToolErrorCode.Usage);
  }
  return only;
}

function noPositionals(positionals: string[]): void {
  if (positionals.length > 0) {
    throw new MeshUsageError(MeshToolErrorCode.Usage, positionals[0]);
  }
}

function positiveInteger(value: string): number {
  const number = Number(value);
  if (!(Number.isSafeInteger(number) && number > 0)) {
    throw new MeshUsageError(MeshToolErrorCode.Usage, value);
  }
  return number;
}

function nonNegativeNumber(value: string): number {
  const number = Number(value);
  if (value.trim() === "" || !Number.isFinite(number) || number < 0) {
    throw new MeshUsageError(MeshToolErrorCode.Usage, value);
  }
  return number;
}

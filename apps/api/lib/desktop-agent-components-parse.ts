import { isAgentComponentSyncSchemaVersionSkew } from "@repo/api/src/types/agent-component-sync-schema-version";
import {
  type RedactedDefinitionBody,
  redactDefinitionBody,
} from "@repo/lib/security/redact-definition-content";
import {
  PostgresJsonDepthExceededError,
  sanitizePostgresJson,
} from "./agent-sessions-text-sanitizer";
import { summarizeParseIssues } from "./desktop-agent-sessions-parse-guards";
import {
  type DesktopAgentComponentsPayload,
  desktopAgentComponentsPayloadSchema,
} from "./desktop-agent-sessions-schema";
import { isRecord } from "./type-guards";

export type DesktopAgentComponentsParseResult =
  | { ok: true; payload: DesktopAgentComponentsPayload }
  | { ok: false; reason: string; schemaVersionSkew: boolean };

export function parseDesktopAgentComponentsPayload(
  payload: unknown
): DesktopAgentComponentsParseResult {
  let sanitizedPayload: unknown;
  try {
    sanitizedPayload = sanitizePostgresJson(payload);
  } catch (error) {
    if (error instanceof PostgresJsonDepthExceededError) {
      return {
        ok: false,
        reason: "payload_nested_too_deeply",
        schemaVersionSkew: false,
      };
    }
    throw error;
  }
  const parsed =
    desktopAgentComponentsPayloadSchema.safeParse(sanitizedPayload);
  if (!parsed.success) {
    const schemaVersionOnly = parsed.error.issues.every(
      (issue) => issue.path[0] === "schemaVersion"
    );
    return {
      ok: false,
      reason: summarizeParseIssues(parsed.error.issues),
      schemaVersionSkew:
        schemaVersionOnly &&
        isRecord(sanitizedPayload) &&
        Object.hasOwn(sanitizedPayload, "schemaVersion") &&
        isAgentComponentSyncSchemaVersionSkew(sanitizedPayload.schemaVersion),
    };
  }
  return { ok: true, payload: redactComponentContent(parsed.data) };
}

function redactComponentContent(
  payload: DesktopAgentComponentsPayload
): DesktopAgentComponentsPayload {
  return {
    ...payload,
    components: payload.components.map((component) => ({
      ...component,
      ...(typeof component.content === "string"
        ? redactBody(
            component.content,
            component.componentKind,
            component.usageScopeHash
          )
        : {}),
      ...(component.variants
        ? {
            variants: component.variants.map((variant) => ({
              ...variant,
              ...redactBody(
                variant.content,
                component.componentKind,
                variant.usageScopeHash
              ),
            })),
          }
        : {}),
    })),
  };
}

function redactBody(
  content: string,
  componentKind: string,
  sentUsageScopeHash: string | undefined
): RedactedDefinitionBody {
  const body = redactDefinitionBody(content, componentKind);
  return sentUsageScopeHash
    ? { ...body, usageScopeHash: sentUsageScopeHash }
    : body;
}

import type { AgentComponentProperties } from "./agent-component.js";

export function inferComponentFormat(
  kind: string,
  path: string | null | undefined
): string {
  const p = path ?? "";
  const dot = p.lastIndexOf(".");
  if (dot > 0 && dot < p.length - 1) {
    return p.slice(dot + 1).toLowerCase();
  }
  switch (kind) {
    case "mcp":
      return "json";
    case "workflow":
      return "yml";
    case "hook":
      return "bash";
    default:
      return "md";
  }
}

function asStringArray(value: unknown): readonly string[] | undefined {
  if (Array.isArray(value) && value.every((v) => typeof v === "string")) {
    return value as readonly string[];
  }
  return undefined;
}

function asServerInfo(
  value: unknown
): AgentComponentProperties["server"] | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const v = value as Record<string, unknown>;
  if (
    typeof v.url === "string" &&
    typeof v.auth === "string" &&
    typeof v.health === "string"
  ) {
    return { url: v.url, auth: v.auth, health: v.health };
  }
  return undefined;
}

export function buildComponentProperties(input: {
  kind: string;
  path: string;
  metadata?: Record<string, unknown> | null;
}): AgentComponentProperties {
  const properties: AgentComponentProperties = {
    path: input.path,
    format: inferComponentFormat(input.kind, input.path),
  };

  const md = input.metadata;
  if (!md) {
    return properties;
  }

  if (typeof md.model === "string") {
    properties.model = md.model;
  }
  const allowedTools = asStringArray(md.allowedTools);
  if (allowedTools) {
    properties.allowedTools = allowedTools;
  }
  if (input.kind === "mcp") {
    const server = asServerInfo(md.server);
    if (server) {
      properties.server = server;
    }
  }
  if (typeof md.maxConcurrency === "number") {
    properties.maxConcurrency = md.maxConcurrency;
  }
  const orchestrates = asStringArray(md.orchestrates);
  if (orchestrates) {
    properties.orchestrates = orchestrates;
  }
  return properties;
}

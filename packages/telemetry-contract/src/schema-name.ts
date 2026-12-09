export const TelemetrySchemaName = {
  App: "app",
  Resource: "resource",
  Span: "span",
  GenAi: "gen_ai",
  Sync: "sync",
  Permission: "permission",
  Ipc: "ipc",
} as const;

export type TelemetrySchemaName =
  (typeof TelemetrySchemaName)[keyof typeof TelemetrySchemaName];

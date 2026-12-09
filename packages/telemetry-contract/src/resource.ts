import { z } from "zod";
import { TelemetryAttribute } from "./attributes";
import { boundedText, TelemetryTextMaxLength } from "./schema-primitives";

export const TelemetryHarnessName = {
  Claude: "claude",
  Codex: "codex",
  Cursor: "cursor",
  Copilot: "copilot",
  OpenCode: "opencode",
  Grok: "grok",
} as const;

export type TelemetryHarnessName =
  (typeof TelemetryHarnessName)[keyof typeof TelemetryHarnessName];

export const ResourceTelemetrySchema = z
  .object({
    [TelemetryAttribute.ServiceName]: boundedText(
      TelemetryTextMaxLength.ServiceName
    ),
    [TelemetryAttribute.ServiceVersion]: boundedText(
      TelemetryTextMaxLength.ServiceVersion
    ).optional(),
    [TelemetryAttribute.DeviceId]: boundedText(
      TelemetryTextMaxLength.DeviceId
    ).optional(),
    [TelemetryAttribute.HarnessName]: z.enum(TelemetryHarnessName).optional(),
  })
  .strict();

export type ResourceTelemetry = z.infer<typeof ResourceTelemetrySchema>;

import { z } from "zod";
import { TelemetryAttribute } from "./src/attributes";

export const PermissionTelemetrySchema = z
  .object({
    [TelemetryAttribute.GenAiPermissionDecision]: z
      .enum(["allow", "deny"])
      .optional(),
    [TelemetryAttribute.GenAiPermissionSource]: z
      .enum(["config", "hook", "user_permanent", "user_reject"])
      .optional(),
  })
  .strict();

export type PermissionTelemetry = z.infer<typeof PermissionTelemetrySchema>;

import { z } from "zod";

export const desktopTelemetryReceiveResponseValidator = z.object({
  received: z.literal(true),
});
export type DesktopTelemetryReceiveResponse = z.infer<
  typeof desktopTelemetryReceiveResponseValidator
>;

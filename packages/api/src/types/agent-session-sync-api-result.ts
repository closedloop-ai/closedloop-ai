import { z } from "zod";
import { desktopAgentSessionsSyncResponseValidator } from "./agent-session";

export const desktopAgentSessionsSyncApiResultValidator = z.union([
  z
    .object({
      success: z.literal(true),
      data: desktopAgentSessionsSyncResponseValidator,
    })
    .strict(),
  z
    .object({
      success: z.literal(false),
      error: z.string(),
    })
    .passthrough(),
]);
export type DesktopAgentSessionsSyncApiResult = z.infer<
  typeof desktopAgentSessionsSyncApiResultValidator
>;

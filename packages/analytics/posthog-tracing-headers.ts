import { z } from "zod";

export const POSTHOG_TRACING_HEADERS = {
  SessionId: "X-POSTHOG-SESSION-ID",
  WindowId: "X-POSTHOG-WINDOW-ID",
  DistinctId: "X-POSTHOG-DISTINCT-ID",
} as const;

const POSTHOG_SESSION_ID = z.uuidv7();

export function parsePostHogSessionId(
  value: string | null | undefined
): string | undefined {
  const parsed = POSTHOG_SESSION_ID.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

import {
  SESSION_MESH_HANDLER_LISTENER_UNAVAILABLE_ERROR,
  SESSION_MESH_HANDLER_RESPONSE_LOST_ERRORS,
  SESSION_MESH_HANDLER_TIMEOUT_ERRORS,
} from "@repo/api/src/types/session-mesh-local";
import { z } from "zod";
import type { HandlerOutcome } from "./handler-process.js";

const PUBLISH_RETRIES = 2;
const PUBLISH_RETRY_PAUSE_MS = 500;

const unknownResult = z.object({ resultUnknown: z.literal(true) });

const PUBLISH_UNKNOWN_ERRORS: ReadonlySet<string> = new Set([
  ...SESSION_MESH_HANDLER_TIMEOUT_ERRORS,
  SESSION_MESH_HANDLER_LISTENER_UNAVAILABLE_ERROR,
  ...SESSION_MESH_HANDLER_RESPONSE_LOST_ERRORS,
]);

function outcomeIsUnknown(outcome: HandlerOutcome): boolean {
  if (outcome.kind === "result") {
    return unknownResult.safeParse(outcome.commandResult).success;
  }
  if (outcome.kind === "unavailable") {
    return outcome.spawned;
  }
  return (
    outcome.kind === "refused" &&
    outcome.error !== undefined &&
    PUBLISH_UNKNOWN_ERRORS.has(outcome.error)
  );
}

export async function publishWithRetries(
  attempt: () => Promise<HandlerOutcome>,
  pause: (ms: number) => Promise<void>
): Promise<{ outcome: HandlerOutcome; unknown: boolean }> {
  let outcome = await attempt();
  for (
    let retry = 0;
    retry < PUBLISH_RETRIES && outcomeIsUnknown(outcome);
    retry++
  ) {
    await pause(PUBLISH_RETRY_PAUSE_MS);
    outcome = await attempt();
  }
  return { outcome, unknown: outcomeIsUnknown(outcome) };
}

import type { NormalizedSession } from "../src/main/collectors/types.js";
import { makeSession as baseSession } from "./normalized-session-test-utils.js";

const SESSION_STARTED_AT = "2024-01-01T00:00:00.000Z";

export const NOW = "2024-01-01T12:00:00.000Z";

export function makeSession(
  overrides: Partial<NormalizedSession> & {
    messages?: NormalizedSession["messages"];
    toolUses?: NormalizedSession["toolUses"];
  } = {}
): NormalizedSession {
  return baseSession({
    sessionId: "test-session-1",
    name: "test",
    cwd: null,
    model: null,
    startedAt: SESSION_STARTED_AT,
    endedAt: null,
    ...overrides,
  });
}

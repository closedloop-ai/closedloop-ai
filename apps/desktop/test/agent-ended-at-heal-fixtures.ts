import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { DESKTOP_AGENT_STATUS } from "../src/main/database/db-constants.js";
import type { openTestPrisma } from "./prisma-test-utils.js";
import {
  getSession,
  type Store,
  seedAgent,
  seedAgentEvent,
  seedSession,
} from "./session-sweep-fixtures.js";

export const AGENT_STARTED_AT = "2026-06-22T05:00:00.000Z";
export const OLD_UPDATED_AT = "2026-06-20T00:00:00.000Z";

export const LATER_OFFSET_EVENT = "2026-06-22T09:30:00-05:00";
export const EARLIER_CANONICAL_EVENT = "2026-06-22T10:00:00.000Z";
export const BYTE_WISE_ENDED_AT = EARLIER_CANONICAL_EVENT;
export const CHRONOLOGICAL_ENDED_AT = "2026-06-22T14:30:00.000Z";

export const OFFSET_STORED_ENDED_AT = "2026-06-22T20:00:00+05:30";
export const LATER_CANONICAL_EVENT = "2026-06-22T18:00:00.000Z";

export const UNCANONICALIZABLE = "2026-06-22T21:00:00.000+0530";

export const UNREADABLE_LOG_RE = /un-canonicalizable stored ended_at/;
export const LEGACY_LOG_RE = /fold in legacy mode and could not be judged/;
export const FAILED_CHUNK_LOG_RE = /agent ended_at heal failed for chunk/;
export const RETRY_NEXT_BOOT_LOG_RE = /chunk\(s\) failed, will retry next boot/;

export const noopLog = () => {};

export type TestPrisma = Awaited<ReturnType<typeof openTestPrisma>>["prisma"];

export async function seedInactiveSession(
  store: Store,
  id: string
): Promise<void> {
  await seedSession(
    store,
    id,
    SESSION_STATUS.INACTIVE,
    OLD_UPDATED_AT,
    OLD_UPDATED_AT,
    AGENT_STARTED_AT
  );
}

export async function seedSweptRun(store: Store): Promise<void> {
  await seedInactiveSession(store, "run");
  for (const [agentId, type] of [
    ["main-agent", "main"],
    ["sub-agent", "subagent"],
  ] as const) {
    await seedAgent(
      store,
      agentId,
      "run",
      DESKTOP_AGENT_STATUS.COMPLETED,
      AGENT_STARTED_AT,
      type,
      BYTE_WISE_ENDED_AT
    );
    await seedMixedEncodingEvents(store, "run", agentId);
  }
}

export async function seedSweptSoloAgents(
  store: Store,
  suffixes: readonly string[]
): Promise<void> {
  for (const suffix of suffixes) {
    await seedInactiveSession(store, `run-${suffix}`);
    await seedSweptAgentIn(
      store,
      `run-${suffix}`,
      `worker-${suffix}`,
      DESKTOP_AGENT_STATUS.COMPLETED,
      BYTE_WISE_ENDED_AT,
      false
    );
  }
}

export async function seedSweptAgentIn(
  store: Store,
  sessionId: string,
  agentId: string,
  status: string,
  endedAt: string,
  withSession = true
): Promise<void> {
  if (withSession && !(await getSession(store, sessionId))) {
    await seedInactiveSession(store, sessionId);
  }
  await seedAgent(
    store,
    agentId,
    sessionId,
    status,
    AGENT_STARTED_AT,
    "main",
    endedAt
  );
  await seedMixedEncodingEvents(store, sessionId, agentId);
}

export async function seedMixedEncodingEvents(
  store: Store,
  sessionId: string,
  agentId: string
): Promise<void> {
  await seedAgentEvent(
    store,
    `${agentId}-ev-0`,
    sessionId,
    agentId,
    EARLIER_CANONICAL_EVENT
  );
  await seedAgentEvent(
    store,
    `${agentId}-ev-1`,
    sessionId,
    agentId,
    LATER_OFFSET_EVENT
  );
}

export function failWriteOnCall(
  prisma: TestPrisma,
  failOn: number
): TestPrisma {
  let calls = 0;
  return proxyWrite(prisma, (target, run) => {
    calls += 1;
    return calls === failOn
      ? Promise.reject(new Error("forced chunk failure"))
      : target.write(run);
  });
}

export function mutateBeforeWrite(
  prisma: TestPrisma,
  mutate: () => Promise<void>
): TestPrisma {
  let mutated = false;
  return proxyWrite(prisma, async (target, run) => {
    if (!mutated) {
      mutated = true;
      await mutate();
    }
    return target.write(run);
  });
}

type WriteRun = Parameters<TestPrisma["write"]>[0];

function proxyWrite(
  prisma: TestPrisma,
  onWrite: (target: TestPrisma, run: WriteRun) => Promise<unknown>
): TestPrisma {
  return new Proxy(prisma, {
    get(target, property) {
      if (property === "write") {
        return (run: WriteRun) => onWrite(target, run);
      }
      const value = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

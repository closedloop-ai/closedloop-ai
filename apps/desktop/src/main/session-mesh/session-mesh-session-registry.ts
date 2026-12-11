import {
  parseSessionMeshInboxRows,
  type SessionMeshPresenceInput,
} from "@repo/api/src/types/session-mesh";
import { SessionMeshHarness } from "@repo/api/src/types/session-mesh-harness";
import { z } from "zod";
import { isSessionMeshHarnessAdmitted } from "./session-mesh-harness-gate.js";
import {
  parkContextWaiter,
  type SessionMeshHookEvent,
} from "./session-mesh-hook-contract.js";
import { SESSION_MESH_TRANSCRIPT_PATH_MAX } from "./session-mesh-hook-event-fields.js";

export const SESSION_MESH_OPEN_SESSION_BACKSTOP_MS = 24 * 60 * 60 * 1000;

export const SESSION_MESH_FAILING_SESSION_RETRY_MS = 60_000;

const PERSISTED_TOUCH_GRANULARITY_MS = 5 * 60 * 1000;

export const SESSION_MESH_LEDGER_SESSIONS_MAX = 500;

export type SessionMeshLiveSession = {
  presence: SessionMeshPresenceInput;
  sourceKey: string;
  touched: number;
  cwd: string;
  betweenTurns?: boolean;
  failing?: { retryAt: number };
};

export const sessionMeshPersistedSessionValidator = z.object({
  agentId: z.string().min(1).max(500),
  sessionId: z.string().min(1).max(500),
  harness: z.enum(SessionMeshHarness),
  sourceKey: z.string(),
  cwd: z.string().min(1).max(4096),
  touched: z.number().finite(),
  wakeArmed: z.boolean().optional(),
  betweenTurns: z.boolean().optional(),
  transcriptPath: z
    .string()
    .min(1)
    .max(SESSION_MESH_TRANSCRIPT_PATH_MAX)
    .optional(),
  wakeStreak: z.number().int().min(0).max(1000).optional(),
  lastWakeAt: z.number().int().nonnegative().optional(),
  lastWokenMessageId: z.string().uuid().optional(),
});
export type SessionMeshPersistedWakeBudget = Pick<
  z.infer<typeof sessionMeshPersistedSessionValidator>,
  "wakeStreak" | "lastWakeAt" | "lastWokenMessageId"
>;
export type SessionMeshPersistedSession = z.infer<
  typeof sessionMeshPersistedSessionValidator
>;

export function isSessionMeshSessionPastBackstop(
  touched: number,
  now: number
): boolean {
  return now - touched > SESSION_MESH_OPEN_SESSION_BACKSTOP_MS;
}

export function sessionMeshBetweenTurnsPresence(
  presence: SessionMeshPresenceInput
): SessionMeshPresenceInput {
  return { ...presence, context: { ...presence.context, betweenTurns: true } };
}

function sessionMeshPersistableSessions(
  sessions: ReadonlyMap<string, SessionMeshLiveSession>,
  wake: { isArmed(key: string): boolean },
  labels: SessionMeshTranscripts
): SessionMeshPersistedSession[] {
  const rows: SessionMeshPersistedSession[] = [];
  for (const agentId of [...sessions.keys()].sort()) {
    const session = sessions.get(agentId);
    if (!session) {
      continue;
    }
    const { harness, lineage } = session.presence;
    if (harness === "unknown" || !lineage.sessionId) {
      continue;
    }
    rows.push({
      agentId,
      sessionId: lineage.sessionId,
      harness,
      sourceKey: session.sourceKey,
      cwd: session.cwd,
      touched:
        Math.floor(session.touched / PERSISTED_TOUCH_GRANULARITY_MS) *
        PERSISTED_TOUCH_GRANULARITY_MS,
      ...(wake.isArmed(`${session.sourceKey}:${agentId}`)
        ? { wakeArmed: true }
        : {}),
      ...(session.betweenTurns ? { betweenTurns: true } : {}),
      ...optionalTranscriptPath(labels.transcriptPath(agentId)),
    });
  }
  return rows;
}

function sessionMeshRestoreEvent(
  session: SessionMeshPersistedSession,
  localToken: string
): SessionMeshHookEvent {
  const own = `${session.harness}:${session.sessionId}`;
  return {
    harness: session.harness,
    hookType: "MeshCommand",
    localToken,
    data: {
      session_id: session.sessionId,
      cwd: session.cwd,
      ...(session.transcriptPath
        ? { transcript_path: session.transcriptPath }
        : {}),
      ...(session.agentId === own
        ? {}
        : { agent_id: session.agentId.slice(session.harness.length + 1) }),
    },
  };
}

const rosterLineage = z.object({ sessionId: z.string() });

export function isSessionMeshOwnSessionAgent(
  lineage: unknown,
  ownSessionId: string | undefined
): boolean {
  if (!ownSessionId) {
    return false;
  }
  const parsed = rosterLineage.safeParse(lineage);
  return parsed.success && parsed.data.sessionId === ownSessionId;
}

export async function restoreSessionMeshSessions(input: {
  persisted: SessionMeshPersistedSession[];
  sessions: Map<string, SessionMeshLiveSession>;
  sourceKey: string;
  now: number;
  localToken: string;
  log: (message: string) => void;
  register: (
    event: SessionMeshHookEvent,
    sessionId: string,
    cwd: string
  ) => Promise<unknown>;
}): Promise<void> {
  for (const session of input.persisted) {
    if (
      session.sourceKey !== input.sourceKey ||
      input.sessions.has(session.agentId) ||
      !isSessionMeshHarnessAdmitted(session.harness) ||
      isSessionMeshSessionPastBackstop(session.touched, input.now)
    ) {
      continue;
    }
    try {
      await input.register(
        sessionMeshRestoreEvent(session, input.localToken),
        session.sessionId,
        session.cwd
      );
      const restored = input.sessions.get(session.agentId);
      if (restored) {
        restored.touched = session.touched;
        if (session.betweenTurns) {
          restored.betweenTurns = true;
          restored.presence = sessionMeshBetweenTurnsPresence(
            restored.presence
          );
        }
      }
    } catch (error) {
      input.log(
        `Session Mesh could not restore ${session.agentId}: ${String(error)}`
      );
    }
  }
}

export function reportSessionMeshSkippedInboxRows(
  reported: Map<string, number>,
  key: string,
  skipped: number,
  log: (message: string) => void
): void {
  if ((reported.get(key) ?? 0) === skipped) {
    return;
  }
  if (skipped === 0) {
    reported.delete(key);
    return;
  }
  if (reported.size >= 500 && !reported.has(key)) {
    reported.delete(reported.keys().next().value ?? "");
  }
  reported.set(key, skipped);
  log(`Session Mesh skipped ${skipped} inbox row(s) this build cannot read`);
}

export const SESSION_MESH_INBOX_PAGES_PER_POLL = 5;

export async function readSessionMeshInbox(
  request: (endpoint: string) => Promise<unknown>,
  agentId: string
): Promise<{
  messages: ReturnType<typeof parseSessionMeshInboxRows>["messages"];
  skipped: number;
}> {
  const endpoint = `/session-mesh/inbox?agentId=${encodeURIComponent(agentId)}`;
  let skipped = 0;
  let cursor: string | undefined;
  for (let page = 0; page < SESSION_MESH_INBOX_PAGES_PER_POLL; page += 1) {
    const parsed = parseSessionMeshInboxRows(
      await request(
        cursor ? `${endpoint}&cursor=${encodeURIComponent(cursor)}` : endpoint
      )
    );
    skipped += parsed.skipped;
    if (parsed.messages.length > 0 || !parsed.nextCursor) {
      return { messages: parsed.messages, skipped };
    }
    cursor = parsed.nextCursor;
  }
  return { messages: [], skipped };
}

const SESSION_MESH_READY_CONTEXT_MS = 60_000;

export function takeSessionMeshReadyContext<R extends object>(
  ready: Map<string, SessionMeshReadyEntry<R>>,
  lastRoster: Map<string, string>,
  input: {
    key: string;
    now: number;
    wokenTurn: boolean;
    release: (result: R) => void;
  }
): R | Record<string, never> {
  const cached = ready.get(input.key);
  const fresh =
    cached && input.now - cached.createdAt < SESSION_MESH_READY_CONTEXT_MS;
  if (
    !(
      fresh &&
      !input.wokenTurn &&
      carriesReceipt.safeParse(cached.result).success
    )
  ) {
    ready.delete(input.key);
  }
  if (cached && (input.wokenTurn || !fresh)) {
    lastRoster.delete(input.key);
    input.release(cached.result);
  }
  if (fresh && !input.wokenTurn) {
    cached.delivered = true;
    return cached.result;
  }
  return {};
}

function takeFreshContext<R>(
  ready: Map<string, SessionMeshReadyEntry<R>>,
  key: string,
  now: number
): R | undefined {
  const cached = ready.get(key);
  if (!cached || now - cached.createdAt >= SESSION_MESH_READY_CONTEXT_MS) {
    return undefined;
  }
  if (!carriesReceipt.safeParse(cached.result).success) {
    ready.delete(key);
  }
  cached.delivered = true;
  return cached.result;
}

function sessionMeshLedgerSessions(
  ledger: { sessions?: SessionMeshPersistedSession[] },
  sessions: ReadonlyMap<string, SessionMeshLiveSession>,
  wake: Parameters<typeof sessionMeshPersistableSessions>[1] & {
    savedBeforeRestore(
      saved: readonly SessionMeshPersistedSession[],
      listed: ReadonlySet<string>
    ): SessionMeshPersistedSession[];
    hasRestored(): boolean;
  },
  labels: SessionMeshTranscripts
): SessionMeshPersistedSession[] {
  const restored = wake.hasRestored();
  const before = new Map(
    (restored ? [] : (ledger.sessions ?? [])).map((row) => [row.agentId, row])
  );
  const rows = sessionMeshPersistableSessions(sessions, wake, labels).map(
    (row) => ({
      ...savedWakeOf(before.get(row.agentId)),
      ...row,
    })
  );
  const saved = wake.savedBeforeRestore(
    ledger.sessions ?? [],
    new Set(sessions.keys())
  );
  if (saved.length === 0) {
    return rows;
  }
  return [...rows, ...saved].slice(0, SESSION_MESH_LEDGER_SESSIONS_MAX);
}

function savedWakeOf(
  row: SessionMeshPersistedSession | undefined
): Partial<SessionMeshPersistedSession> {
  return row?.wakeArmed ? { wakeArmed: true } : {};
}

export function setSessionMeshLedgerSessions(
  ledger: { sessions?: SessionMeshPersistedSession[] },
  sessions: ReadonlyMap<string, SessionMeshLiveSession>,
  wake: Parameters<typeof sessionMeshLedgerSessions>[2],
  labels: SessionMeshTranscripts
): boolean {
  const next = sessionMeshLedgerSessions(ledger, sessions, wake, labels);
  if (JSON.stringify(next) === JSON.stringify(ledger.sessions ?? [])) {
    return false;
  }
  ledger.sessions = next;
  return true;
}

type ContextWaiters<R> = Map<string, Set<(result: R) => void>>;

export function publishSessionMeshContext<R extends object>(
  ready: Map<string, SessionMeshReadyEntry<R>>,
  waiters: ContextWaiters<R | Record<string, never>>,
  input: {
    key: string;
    result: R;
    now: number;
    keepCached?: boolean;
    release?: (replaced: R) => void;
  }
): void {
  const waiting = waiters.get(input.key);
  const previous = ready.get(input.key);
  let delivered = previous?.result === input.result && !!previous.delivered;
  if (waiting?.size) {
    delivered = true;
    waiters.delete(input.key);
    let first = true;
    for (const finish of waiting) {
      finish(first ? input.result : {});
      first = false;
    }
    if (!carriesReceipt.safeParse(input.result).success) {
      return;
    }
  } else if (input.keepCached && ready.has(input.key)) {
    return;
  }
  if (ready.size >= 500 && !ready.has(input.key)) {
    const evicted = ready.keys().next().value ?? "";
    releaseUnread(ready.get(evicted), input);
    ready.delete(evicted);
  }
  releaseUnread(previous, input);
  ready.set(input.key, {
    result: input.result,
    createdAt: input.now,
    ...(delivered ? { delivered } : {}),
  });
}

export function awaitSessionMeshContext<R extends object>(
  ready: Map<string, SessionMeshReadyEntry<R>>,
  waiters: Parameters<typeof parkContextWaiter>[0],
  input: { key: string; now: number; isCurrent: () => boolean }
) {
  const cached = takeFreshContext(ready, input.key, input.now);
  return cached
    ? Promise.resolve(cached)
    : parkContextWaiter(waiters, input.key, input.isCurrent);
}

export function forgetSessionMeshReceiptContext(
  ready: Map<string, { result: object }>,
  receipt: unknown
): void {
  for (const [key, value] of ready) {
    const cached = carriesReceipt.safeParse(value.result);
    if (cached.success && cached.data.receipt === receipt) {
      ready.delete(key);
    }
  }
}

const carriesReceipt = z.object({ receipt: z.string().min(1) });

type SessionMeshTranscripts = {
  transcriptPath(agentId: string): string | undefined;
};

function optionalTranscriptPath(transcriptPath: string | undefined): {
  transcriptPath?: string;
} {
  return transcriptPath ? { transcriptPath } : {};
}

export type SessionMeshReadyEntry<R> = {
  result: R;
  createdAt: number;
  delivered?: boolean;
};

function releaseUnread<R>(
  replaced: SessionMeshReadyEntry<R> | undefined,
  input: { result: R; release?: (replaced: R) => void }
): void {
  if (replaced && !replaced.delivered && replaced.result !== input.result) {
    input.release?.(replaced.result);
  }
}

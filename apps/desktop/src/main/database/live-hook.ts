import { randomUUID } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import path from "node:path";
import {
  SESSION_STATUS,
  type SessionStatus,
} from "@repo/api/src/types/session-status";
import { effectiveDataRevision } from "../collectors/engine/effective-data-revision.js";
import { isImportableSourcePath } from "../collectors/engine/source-admission.js";
import { coldReadGate } from "../collectors/parsing/cold-read-gate.js";
import { scanSubagentTranscriptStream } from "../collectors/parsing/subagent-scanner.js";
import { InvalidTokenCountError } from "../cost/token-counts.js";
import type {
  HookData,
  HookHarness,
} from "../dashboard/agent-dashboard-db-types.js";
import { reportCollectorRecordsDropped } from "../telemetry/collector-records-dropped-telemetry.js";
import { CollectorRecordsDroppedReason } from "../telemetry/telemetry-protocol.js";
import {
  CLAUDE_NATIVE_SUBAGENT_STEM_PATTERN,
  COMPACTION_RE,
  DESKTOP_AGENT_STATUS,
  TERMINAL_STATUS_SET,
  WAITING_INPUT_RE,
} from "./db-constants.js";
import { safe, safeJsonParse, strOf } from "./db-helpers.js";
import { deterministicEventId } from "./deterministic-event-id.js";
import type { Prisma } from "./generated/client.js";
import { importEventData } from "./import-metadata-builders.js";
import { closeNonTerminalAgents } from "./live-hook-agent-close.js";
import { claudeProjectsRoots, forkSkipFor } from "./live-hook-fork-lineage.js";
import { reconcileLiveHookSidecarEvents } from "./live-hook-sidecar-events.js";
import type { DesktopPrisma } from "./prisma-client.js";
import type { createSqliteTokenUsageStore } from "./read-stores.js";
import {
  DEFAULT_STALE_SESSION_MINUTES,
  type StaleSessionSweepResult,
  sweepStaleActiveSessions,
} from "./session-maintenance.js";
import {
  buildSessionIdentityInsert,
  type SessionIdentityProvider,
} from "./session-owner-identity.js";
import { persistImportedTokenCosts } from "./token-cost-writes.js";
import {
  appendTokenEvents,
  type PersistedTokenEventRecord,
} from "./token-event-contract.js";
import {
  createTranscriptCache,
  type TranscriptExtract,
  type TranscriptForkSkip,
} from "./transcript.js";
import { recomputeSessionLastActivityAt } from "./write-core.js";
import { mainAgentId } from "./write-core-main-agent-spine.js";

const defaultTranscriptExtract = createTranscriptCache();

export function createSqliteLifecycle(
  prisma: DesktopPrisma,
  tokenUsage: ReturnType<typeof createSqliteTokenUsageStore>,
  deps: {
    detectBillingMode: (harness: string, model?: string | null) => string;
    emit?: (sessionId: string) => void;
    onSessionTerminal?: (notice: { sessionId: string; status: string }) => void;
    extractTranscript?: (
      path: string,
      forkSkip?: TranscriptForkSkip
    ) => TranscriptExtract | null;
    getUserIdentity?: SessionIdentityProvider;
    log: (message: string) => void;
    now: () => string;
    staleMinutes?: number;
  }
) {
  const staleMinutes = deps.staleMinutes ?? DEFAULT_STALE_SESSION_MINUTES;
  const extract = deps.extractTranscript ?? defaultTranscriptExtract;

  return {
    async processEvent(
      hookType: string,
      data: HookData,
      harness: HookHarness
    ): Promise<boolean> {
      const sessionId = data.session_id;
      if (typeof sessionId !== "string" || sessionId.length === 0) {
        return false;
      }
      let transcript: TranscriptExtract | null = null;
      if (data.transcript_path) {
        const transcriptPath = data.transcript_path;
        try {
          transcript = await coldReadGate.run(async () =>
            extract(transcriptPath, await forkSkipFor(transcriptPath, deps.log))
          );
        } catch (error) {
          if (error instanceof InvalidTokenCountError) {
            deps.log(
              `sqlite lifecycle: failed to process ${hookType}: ${error.message}`
            );
            return false;
          }
          transcript = null;
        }
      }
      const now = deps.now();
      let processed = false;
      let terminalNotice: { sessionId: string; status: string } | null = null;
      const staleSweep = { heldBack: 0 };
      const unplaceable: {
        count: number;
        agentId: string;
        transcriptPath: string;
      }[] = [];
      try {
        await prisma.write((client) =>
          client.$transaction(async (tx) => {
            terminalNotice = await handleHook(tx, {
              data,
              hookType,
              harness,
              now,
              sessionId,
              staleMinutes,
              tokenUsage,
              transcript,
              detectBillingMode: deps.detectBillingMode,
              getUserIdentity: deps.getUserIdentity,
              onStaleSweep: (result) => {
                staleSweep.heldBack = result.heldBack;
              },
              onUnplaceableToolUses: (report) => {
                unplaceable.push(report);
              },
            });
          })
        );
        processed = true;
      } catch (error) {
        deps.log(
          `sqlite lifecycle: failed to process ${hookType}: ${error instanceof Error ? error.message : String(error)}`
        );
      }
      if (processed) {
        if (staleSweep.heldBack > 0) {
          deps.log(
            `live sweep: held back ${staleSweep.heldBack} stale session(s) whose stored timestamps are not canonical UTC; they stay active until that text is repaired`
          );
        }
        let droppedToolUses = 0;
        for (const report of unplaceable) {
          droppedToolUses += report.count;
          deps.log(
            `live subagent scan: dropped ${report.count} tool-use record(s) with an unreadable timestamp; session=${sessionId} agent=${report.agentId} transcript=${report.transcriptPath}`
          );
        }
        reportCollectorRecordsDropped({
          reason: CollectorRecordsDroppedReason.UnreadableTimestamp,
          count: droppedToolUses,
        });
        try {
          deps.emit?.(sessionId);
        } catch {}
        if (terminalNotice) {
          try {
            deps.onSessionTerminal?.(terminalNotice);
          } catch {}
        }
      }
      return processed;
    },
  };
}

async function handleHook(
  tx: Prisma.TransactionClient,
  options: {
    data: HookData;
    hookType: string;
    harness: HookHarness;
    now: string;
    sessionId: string;
    staleMinutes: number;
    tokenUsage: ReturnType<typeof createSqliteTokenUsageStore>;
    transcript: TranscriptExtract | null;
    detectBillingMode: (harness: string, model?: string | null) => string;
    getUserIdentity?: SessionIdentityProvider;
    onStaleSweep: (result: StaleSessionSweepResult) => void;
    onUnplaceableToolUses: (report: {
      count: number;
      agentId: string;
      transcriptPath: string;
    }) => void;
  }
): Promise<{ sessionId: string; status: string } | null> {
  const { data, hookType, harness, now, sessionId } = options;
  const main = mainAgentId(sessionId);
  let terminalNotice: { sessionId: string; status: string } | null = null;
  await ensureSession(
    tx,
    sessionId,
    data,
    harness,
    now,
    options.detectBillingMode,
    options.getUserIdentity
  );
  const session = await getSession(tx, sessionId);
  if (!session) {
    return null;
  }
  await maybeReactivate(tx, session, hookType, now);
  await tx.$executeRawUnsafe(
    "UPDATE sessions SET updated_at = $1 WHERE id = $2",
    now,
    sessionId
  );

  switch (hookType) {
    case "SessionStart":
      await setMainWaiting(tx, sessionId, now);
      options.onStaleSweep(
        await sweepStaleActiveSessions(tx, {
          excludeSessionId: sessionId,
          now,
          staleMinutes: options.staleMinutes,
        })
      );
      await insertEvent(
        tx,
        sessionId,
        main,
        "SessionStart",
        data,
        now,
        data.source === "resume" ? "Resumed session" : "Started session"
      );
      break;
    case "UserPromptSubmit":
      await clearAwaitingInput(tx, sessionId, now);
      await promoteMain(tx, main, now);
      await insertEvent(tx, sessionId, main, "UserPromptSubmit", data, now);
      break;
    case "PreToolUse":
      await clearAwaitingInput(tx, sessionId, now);
      if (data.tool_name === "Agent" || data.tool_name === "Task") {
        const agentId = await spawnSubagent(tx, sessionId, data, now);
        await insertEvent(
          tx,
          sessionId,
          agentId,
          "PreToolUse",
          data,
          now,
          "Spawned subagent"
        );
      } else {
        await setAgentTool(tx, main, data.tool_name ?? null, now);
        await insertEvent(tx, sessionId, main, "PreToolUse", data, now);
      }
      break;
    case "PostToolUse": {
      await clearAwaitingInput(tx, sessionId, now);
      const mainAgent = await getAgent(tx, main);
      if (mainAgent && mainAgent.status === DESKTOP_AGENT_STATUS.WORKING) {
        await setAgentTool(tx, main, null, now);
      }
      await insertEvent(tx, sessionId, main, "PostToolUse", data, now);
      break;
    }
    case "Stop":
      if (data.stop_reason === "error") {
        const wasTerminal = TERMINAL_STATUS_SET.has(session.status);
        await setAgentStatus(tx, main, DESKTOP_AGENT_STATUS.ERROR, now);
        await closeNonTerminalAgents(
          tx,
          sessionId,
          DESKTOP_AGENT_STATUS.ERROR,
          now
        );
        await setSessionStatus(tx, sessionId, SESSION_STATUS.ERROR, now, 1);
        await clearAwaitingInput(tx, sessionId, now);
        if (!wasTerminal) {
          terminalNotice = { sessionId, status: SESSION_STATUS.ERROR };
        }
      } else {
        await setMainWaiting(tx, sessionId, now);
      }
      await insertEvent(tx, sessionId, main, "Stop", data, now);
      break;
    case "SubagentStop": {
      const agentId = await matchSubagent(tx, sessionId, data);
      if (agentId) {
        await setAgentStatus(tx, agentId, DESKTOP_AGENT_STATUS.COMPLETED, now);
      }
      await insertEvent(tx, sessionId, agentId, "SubagentStop", data, now);
      if (agentId && data.transcript_path) {
        const subPath = await resolveNativeSubagentTranscriptPath(
          tx,
          agentId,
          sessionId,
          data.transcript_path
        );
        if (subPath) {
          const subagentResult = await scanSubagentTranscriptStream(
            subPath,
            sessionId,
            agentId
          ).catch(() => null);
          if (subagentResult) {
            const { unplaceableToolUses } =
              await reconcileLiveHookSidecarEvents(tx, {
                sessionId,
                agentId,
                scan: subagentResult,
              });
            if (unplaceableToolUses > 0) {
              options.onUnplaceableToolUses({
                count: unplaceableToolUses,
                agentId,
                transcriptPath: subPath,
              });
            }
          }
        }
      }
      break;
    }
    case "Notification": {
      const message = strOf(data.message) ?? "";
      if (COMPACTION_RE.test(message)) {
        await insertEvent(
          tx,
          sessionId,
          main,
          "Compaction",
          data,
          now,
          "Context compaction"
        );
      } else if (WAITING_INPUT_RE.test(message)) {
        await setMainWaiting(tx, sessionId, now);
        await insertEvent(
          tx,
          sessionId,
          main,
          "Notification",
          data,
          now,
          message.slice(0, 200)
        );
      } else {
        await insertEvent(
          tx,
          sessionId,
          main,
          "Notification",
          data,
          now,
          message.slice(0, 200) || undefined
        );
      }
      break;
    }
    case "SessionEnd": {
      await clearAwaitingInput(tx, sessionId, now);
      const wasTerminal = TERMINAL_STATUS_SET.has(session.status);
      const hasTrailingError = options.transcript?.hasTrailingApiError === true;
      const finalStatus =
        session.status === SESSION_STATUS.ERROR ||
        (hasTrailingError && !wasTerminal)
          ? SESSION_STATUS.ERROR
          : SESSION_STATUS.INACTIVE;
      const finalEndsWithError = finalStatus === SESSION_STATUS.ERROR ? 1 : 0;
      if (!wasTerminal) {
        terminalNotice = { sessionId, status: finalStatus };
      }
      await closeNonTerminalAgents(
        tx,
        sessionId,
        finalStatus === SESSION_STATUS.ERROR
          ? DESKTOP_AGENT_STATUS.ERROR
          : DESKTOP_AGENT_STATUS.COMPLETED,
        now
      );
      await setSessionStatus(
        tx,
        sessionId,
        finalStatus,
        now,
        finalEndsWithError
      );
      await insertEvent(tx, sessionId, main, "SessionEnd", data, now);
      break;
    }
    default:
      await insertEvent(tx, sessionId, main, hookType, data, now);
      break;
  }

  if (options.transcript) {
    if (options.transcript.latestModel) {
      await tx.$executeRawUnsafe(
        "UPDATE sessions SET model = $1, updated_at = $2 WHERE id = $3 AND COALESCE(model, '') != $1",
        options.transcript.latestModel,
        now,
        sessionId
      );
    }
    for (const [model, counts] of options.transcript.tokensByModel) {
      await options.tokenUsage.replace(sessionId, model, counts, now, tx);
    }
    let appendedTokenEvents: PersistedTokenEventRecord[] = [];
    if (options.transcript.records.length > 0) {
      appendedTokenEvents = await appendTokenEvents(
        tx,
        sessionId,
        options.transcript.records
      );
    }
    if (appendedTokenEvents.length > 0) {
      const appendedTokenUsageModels = [
        ...new Set(appendedTokenEvents.map((event) => event.model)),
      ];
      await persistImportedTokenCosts(tx, {
        sessionId,
        harness,
        tokenUsageObservedAt: now,
        tokenUsageModels: appendedTokenUsageModels,
        tokenEvents: appendedTokenEvents,
        tokenEventObservedAtFallback: now,
      });
    }
  }

  await recomputeSessionLastActivityAt(tx, sessionId);
  return terminalNotice;
}

function getSession(tx: Prisma.TransactionClient, sessionId: string) {
  return tx.session.findUnique({
    where: { id: sessionId },
    select: {
      id: true,
      status: true,
      harness: true,
      billingMode: true,
      model: true,
    },
  });
}

function getAgent(tx: Prisma.TransactionClient, agentId: string) {
  return tx.agent.findUnique({
    where: { id: agentId },
    select: { id: true, status: true, type: true, parentAgentId: true },
  });
}

async function ensureSession(
  tx: Prisma.TransactionClient,
  sessionId: string,
  data: HookData,
  harness: string,
  now: string,
  detectBillingMode: (harness: string, model?: string | null) => string,
  getUserIdentity?: SessionIdentityProvider
): Promise<void> {
  if (await getSession(tx, sessionId)) {
    return;
  }
  const billingMode =
    safe(() => detectBillingMode(harness, data.model ?? null)) ?? "unknown";
  const identity = buildSessionIdentityInsert(getUserIdentity, 8);
  await tx.$executeRawUnsafe(
    `INSERT INTO sessions (
       id, name, status, cwd, model, started_at, updated_at, harness,
       billing_mode, data_revision, ${identity.columns}
     )
     VALUES ($1, $2, '${SESSION_STATUS.ACTIVE}', $3, $4, $5, $5, $6, $7, $8, ${identity.placeholders})`,
    sessionId,
    data.session_name ?? null,
    data.cwd ?? null,
    data.model ?? null,
    now,
    harness,
    billingMode,
    effectiveDataRevision(),
    ...identity.values
  );
  await tx.$executeRawUnsafe(
    `INSERT INTO agents (id, session_id, name, type, subagent_type, status, task, current_tool, started_at, updated_at, parent_agent_id, metadata)
     VALUES ($1, $2, 'main', 'main', NULL, 'working', NULL, NULL, $3, $3, NULL, NULL)`,
    mainAgentId(sessionId),
    sessionId,
    now
  );
}

async function clearAwaitingInput(
  tx: Prisma.TransactionClient,
  sessionId: string,
  now: string
): Promise<void> {
  await tx.$executeRawUnsafe(
    "UPDATE sessions SET awaiting_input_since = NULL, updated_at = $1 WHERE id = $2",
    now,
    sessionId
  );
  await tx.$executeRawUnsafe(
    "UPDATE agents SET awaiting_input_since = NULL, updated_at = $1 WHERE session_id = $2 AND awaiting_input_since IS NOT NULL",
    now,
    sessionId
  );
}

async function setMainWaiting(
  tx: Prisma.TransactionClient,
  sessionId: string,
  now: string
): Promise<void> {
  await tx.$executeRawUnsafe(
    "UPDATE sessions SET awaiting_input_since = $1, updated_at = $1 WHERE id = $2",
    now,
    sessionId
  );
  await tx.$executeRawUnsafe(
    "UPDATE agents SET awaiting_input_since = $1, status = 'waiting', updated_at = $1 WHERE id = $2",
    now,
    mainAgentId(sessionId)
  );
}

async function promoteMain(
  tx: Prisma.TransactionClient,
  main: string,
  now: string
): Promise<void> {
  await tx.$executeRawUnsafe(
    "UPDATE agents SET status = 'working', awaiting_input_since = NULL, updated_at = $1 WHERE id = $2 AND status != 'working'",
    now,
    main
  );
}

async function setAgentTool(
  tx: Prisma.TransactionClient,
  agentId: string,
  toolName: string | null,
  now: string
): Promise<void> {
  await tx.$executeRawUnsafe(
    "UPDATE agents SET current_tool = $1, status = 'working', updated_at = $2 WHERE id = $3",
    toolName,
    now,
    agentId
  );
}

async function setAgentStatus(
  tx: Prisma.TransactionClient,
  agentId: string,
  status: string,
  now: string
): Promise<void> {
  await tx.$executeRawUnsafe(
    "UPDATE agents SET status = $1, updated_at = $2, ended_at = $2 WHERE id = $3",
    status,
    now,
    agentId
  );
}

async function setSessionStatus(
  tx: Prisma.TransactionClient,
  sessionId: string,
  status: SessionStatus,
  now: string,
  endsWithError: number
): Promise<void> {
  await tx.$executeRawUnsafe(
    "UPDATE sessions SET status = $1, updated_at = $2, ended_at = $2, ends_with_error = $4 WHERE id = $3",
    status,
    now,
    sessionId,
    endsWithError
  );
}

async function insertEvent(
  tx: Prisma.TransactionClient,
  sessionId: string,
  agentId: string | null,
  eventType: string,
  data: HookData,
  now: string,
  summary?: string
): Promise<void> {
  const toolName = data.tool_name ?? null;
  const discriminator =
    typeof data.tool_use_id === "string" ? data.tool_use_id : null;
  await tx.$executeRawUnsafe(
    "INSERT INTO events (id, session_id, agent_id, event_type, tool_name, summary, data, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (id) DO NOTHING",
    deterministicEventId(sessionId, eventType, now, toolName, discriminator),
    sessionId,
    agentId,
    eventType,
    toolName,
    summary ?? null,
    importEventData(data),
    now
  );
}

async function maybeReactivate(
  tx: Prisma.TransactionClient,
  session: { id: string; status: string },
  hookType: string,
  now: string
): Promise<void> {
  if (session.status === SESSION_STATUS.ACTIVE || hookType === "SessionEnd") {
    return;
  }
  const isUserActivity =
    hookType === "UserPromptSubmit" || hookType === "PreToolUse";
  const isStopLike = hookType === "Stop" || hookType === "SubagentStop";
  const reactivate =
    isUserActivity ||
    (!isStopLike && session.status !== SESSION_STATUS.ERROR) ||
    (isStopLike && session.status === SESSION_STATUS.INACTIVE);
  if (reactivate) {
    await tx.$executeRawUnsafe(
      `UPDATE sessions SET status = '${SESSION_STATUS.ACTIVE}', updated_at = $1, ended_at = NULL, ends_with_error = 0 WHERE id = $2`,
      now,
      session.id
    );
    await promoteMain(tx, mainAgentId(session.id), now);
    session.status = SESSION_STATUS.ACTIVE;
  }
}

async function spawnSubagent(
  tx: Prisma.TransactionClient,
  sessionId: string,
  data: HookData,
  now: string
): Promise<string> {
  const input = (data.tool_input as Record<string, unknown> | undefined) ?? {};
  const description = strOf(input.description) ?? strOf(data.description);
  const subagentType = strOf(input.subagent_type) ?? strOf(data.subagent_type);
  const prompt = strOf(input.prompt) ?? strOf(data.prompt);
  const nativeSubagentId = extractNativeSubagentId(data);
  const metadata = nativeSubagentId
    ? JSON.stringify({ nativeSubagentId })
    : null;
  const name =
    description ??
    subagentType ??
    (prompt ? prompt.split("\n")[0].slice(0, 60) : undefined) ??
    "Subagent";
  let parentId = mainAgentId(sessionId);
  const main = await getAgent(tx, parentId);
  if (main?.status !== DESKTOP_AGENT_STATUS.WORKING) {
    const deepest = await tx.$queryRawUnsafe<{ id: string }[]>(
      `
      WITH RECURSIVE chain(id, depth) AS (
        SELECT id, 0 FROM agents WHERE session_id = $1 AND parent_agent_id IS NULL
        UNION ALL
        SELECT a.id, c.depth + 1 FROM agents a JOIN chain c ON a.parent_agent_id = c.id
      )
      SELECT a.id AS id FROM chain c JOIN agents a ON a.id = c.id
      WHERE a.status = 'working' AND a.type = 'subagent'
      ORDER BY c.depth DESC, a.started_at DESC LIMIT 1
    `,
      sessionId
    );
    if (deepest[0]) {
      parentId = deepest[0].id;
    }
  }
  const agentId = `${sessionId}-sub-${randomUUID().slice(0, 8)}`;
  await tx.$executeRawUnsafe(
    `INSERT INTO agents (id, session_id, name, type, subagent_type, status, task, current_tool, started_at, updated_at, parent_agent_id, metadata)
     VALUES ($1, $2, $3, 'subagent', $4, 'working', $5, NULL, $6, $6, $7, $8)`,
    agentId,
    sessionId,
    name,
    subagentType ?? null,
    prompt || null,
    now,
    parentId,
    metadata
  );
  return agentId;
}

async function matchSubagent(
  tx: Prisma.TransactionClient,
  sessionId: string,
  data: HookData
): Promise<string | null> {
  const nativeSubagentId = extractNativeSubagentId(data);
  const candidates = await tx.agent.findMany({
    where: {
      sessionId,
      type: "subagent",
      status: {
        in: [DESKTOP_AGENT_STATUS.WORKING, DESKTOP_AGENT_STATUS.COMPLETED],
      },
    },
    select: {
      id: true,
      metadata: true,
      name: true,
      status: true,
      subagentType: true,
      task: true,
    },
    orderBy: { startedAt: "desc" },
  });
  if (candidates.length === 0) {
    return null;
  }
  if (nativeSubagentId) {
    return (
      candidates.find((candidate) => {
        const metadata = candidate.metadata
          ? safeJsonParse(candidate.metadata)
          : null;
        return metadata?.nativeSubagentId === nativeSubagentId;
      })?.id ?? null
    );
  }
  const working = candidates.filter(
    (candidate) => candidate.status === DESKTOP_AGENT_STATUS.WORKING
  );
  const identified =
    matchSubagentByIdentifier(working, data) ??
    matchSubagentByIdentifier(candidates, data);
  if (identified) {
    return identified;
  }
  return working[0]?.id ?? null;
}

async function resolveNativeSubagentTranscriptPath(
  tx: Prisma.TransactionClient,
  agentId: string,
  _sessionId: string,
  transcriptPath: unknown
): Promise<string | null> {
  if (typeof transcriptPath !== "string" || transcriptPath.length === 0) {
    return null;
  }
  if (transcriptPath.includes(`${path.sep}subagents${path.sep}`)) {
    return null;
  }
  const row = await tx.agent.findUnique({
    where: { id: agentId },
    select: { metadata: true },
  });
  const metadata = row?.metadata ? safeJsonParse(row.metadata) : null;
  const nativeSubagentId =
    metadata && typeof metadata.nativeSubagentId === "string"
      ? normalizeNativeSubagentId(metadata.nativeSubagentId)
      : null;
  if (!nativeSubagentId) {
    return null;
  }
  const parentPath = path.resolve(transcriptPath);
  if (parentPath.includes(`${path.sep}subagents${path.sep}`)) {
    return null;
  }
  const roots = claudeProjectsRoots();
  if (!isImportableSourcePath(parentPath, roots)) {
    return null;
  }
  const parentStat = await lstat(parentPath).catch(() => null);
  if (!parentStat?.isFile() || parentStat.isSymbolicLink()) {
    return null;
  }
  const subagentsDir = path.join(
    path.dirname(parentPath),
    path.basename(parentPath, ".jsonl"),
    "subagents"
  );
  const candidate = path.join(subagentsDir, `${nativeSubagentId}.jsonl`);
  const candidateStat = await lstat(candidate).catch(() => null);
  if (!candidateStat?.isFile() || candidateStat.isSymbolicLink()) {
    return null;
  }
  const [realSubagentsDir, realCandidate] = await Promise.all([
    realpath(subagentsDir).catch(() => null),
    realpath(candidate).catch(() => null),
  ]);
  if (!(realSubagentsDir && realCandidate)) {
    return null;
  }
  if (!isImportableSourcePath(realCandidate, roots)) {
    return null;
  }
  const relative = path.relative(realSubagentsDir, realCandidate);
  if (
    relative === "" ||
    relative.startsWith("..") ||
    path.isAbsolute(relative)
  ) {
    return null;
  }
  return realCandidate;
}

function extractNativeSubagentId(data: HookData): string | null {
  const input = (data.tool_input as Record<string, unknown> | undefined) ?? {};
  return (
    normalizeNativeSubagentId(data.nativeSubagentId) ??
    normalizeNativeSubagentId(data.native_subagent_id) ??
    normalizeNativeSubagentId(data.subagentId) ??
    normalizeNativeSubagentId(data.subagent_id) ??
    normalizeNativeSubagentId(data.agentId) ??
    normalizeNativeSubagentId(data.agent_id) ??
    normalizeNativeSubagentId(input.nativeSubagentId) ??
    normalizeNativeSubagentId(input.native_subagent_id) ??
    normalizeNativeSubagentId(input.subagentId) ??
    normalizeNativeSubagentId(input.subagent_id) ??
    normalizeNativeSubagentId(input.agentId) ??
    normalizeNativeSubagentId(input.agent_id)
  );
}

function normalizeNativeSubagentId(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0) {
    return null;
  }
  const stem = value.endsWith(".jsonl") ? value.slice(0, -6) : value;
  return CLAUDE_NATIVE_SUBAGENT_STEM_PATTERN.test(stem) ? stem : null;
}

type SubagentMatchCandidate = {
  id: string;
  name: string | null;
  subagentType: string | null;
  task: string | null;
};

function matchSubagentByIdentifier(
  candidates: SubagentMatchCandidate[],
  data: HookData
): string | null {
  const prefix =
    strOf(data.description) ??
    strOf(data.agent_type) ??
    strOf(data.subagent_type);
  if (prefix) {
    const byName = candidates.find((a) => a.name?.startsWith(prefix));
    if (byName) {
      return byName.id;
    }
  }
  if (data.agent_type) {
    const byType = candidates.find((a) => a.subagentType === data.agent_type);
    if (byType) {
      return byType.id;
    }
  }
  if (data.prompt) {
    const task = String(data.prompt);
    // A row spawned before ISS-14597 stored its task cut at 500 characters.
    const legacyTask = task.slice(0, LEGACY_SUBAGENT_TASK_CHARS);
    const byTask =
      candidates.find((a) => a.task === task) ??
      candidates.find((a) => a.task === legacyTask);
    if (byTask) {
      return byTask.id;
    }
  }
  return null;
}

const LEGACY_SUBAGENT_TASK_CHARS = 500;

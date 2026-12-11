import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { SessionMeshHarness } from "@repo/api/src/types/session-mesh-harness";
import { z } from "zod";
import { OutboxStatus } from "../../shared/sync-lane-contract.js";
import {
  SESSION_MESH_LEDGER_SESSIONS_MAX,
  type SessionMeshPersistedSession,
  sessionMeshPersistedSessionValidator,
} from "./session-mesh-session-registry.js";
import { sessionMeshWakeBudgetValidator } from "./session-mesh-wake-budget.js";

const operation = z.object({
  id: z.string(),
  sourceKey: z.string(),
  path: z.string(),
  method: z.enum(["POST", "DELETE"]).default("POST"),
  body: z.unknown().optional(),
  status: z.enum(OutboxStatus),
  attemptCount: z.number().int().nonnegative(),
  nextAttemptAt: z.string().nullable(),
  lastError: z.string().nullable(),
  updatedAt: z.string(),
});
export const sessionMeshDenialValidator = z.object({
  sourceKey: z.string(),
  step: z.number().int().nonnegative(),
  retryAt: z.number().finite(),
});
export type SessionMeshDenial = z.infer<typeof sessionMeshDenialValidator>;

const receipt = z.object({
  sourceKey: z.string(),
  agentId: z.string(),
  messageIds: z.array(z.string()),
  createdAt: z.number(),
  summaries: z.record(z.string(), z.string().max(4000)).optional(),
  paths: z
    .record(z.string(), z.array(z.string().max(1000)).max(200))
    .optional(),
  promptedMessageIds: z.array(z.string()).max(200).optional(),
  evidence: z
    .record(
      z.string(),
      z.object({
        subject: z.string().max(1000),
        placebo: z.string().max(1000).nullable(),
        intentBeforeDelivery: z.boolean(),
        claimExpiresAt: z.number().finite().nullable(),
      })
    )
    .optional(),
});
const ledgerSchema = z.object({
  version: z.literal(1),
  operations: z.array(operation).max(2000),
  receipts: z.record(z.string(), receipt),
  denial: sessionMeshDenialValidator.optional(),
  sessions: z
    .array(
      sessionMeshPersistedSessionValidator.extend({
        harness: z.enum([SessionMeshHarness.Claude, SessionMeshHarness.Codex]),
      })
    )
    .max(SESSION_MESH_LEDGER_SESSIONS_MAX)
    .optional(),
  grokSessions: z
    .array(
      sessionMeshPersistedSessionValidator.extend({
        harness: z.literal(SessionMeshHarness.Grok),
      })
    )
    .max(SESSION_MESH_LEDGER_SESSIONS_MAX)
    .optional(),
  wakeDisabled: z.boolean().optional(),
  wakeBudgets: z.record(z.string(), sessionMeshWakeBudgetValidator).optional(),
});
export type Ledger = Omit<
  z.infer<typeof ledgerSchema>,
  "sessions" | "grokSessions"
> & { sessions?: SessionMeshPersistedSession[] };
export function readLedger(
  file: string,
  log: (message: string) => void
): Ledger {
  if (existsSync(file)) {
    try {
      const { sessions, grokSessions, ...ledger } = ledgerSchema.parse(
        JSON.parse(readFileSync(file, "utf8"))
      );
      return sessions || grokSessions
        ? {
            ...ledger,
            sessions: [...(sessions ?? []), ...(grokSessions ?? [])],
          }
        : ledger;
    } catch (error) {
      const quarantine = `${file}.corrupt-${randomUUID()}`;
      renameSync(file, quarantine);
      log(
        `Session Mesh invalid delivery ledger preserved at ${quarantine}: ${String(error)}`
      );
    }
  }
  return { version: 1, operations: [], receipts: {} };
}

export function sessionMeshSourceKey(
  identity: {
    userId: string;
    organizationId: string;
    computeTargetId: string;
  } | null
): string | null {
  return identity
    ? JSON.stringify([
        identity.organizationId,
        identity.userId,
        identity.computeTargetId,
      ])
    : null;
}

export class SessionMeshSource {
  private generation = 0;
  private last: string | null | undefined;

  key(identity: Parameters<typeof sessionMeshSourceKey>[0]): string | null {
    const key = sessionMeshSourceKey(identity);
    if (key !== this.last) {
      this.last = key;
      this.generation += 1;
    }
    return key;
  }

  mark(): () => boolean {
    const generation = this.generation;
    return () => this.generation === generation;
  }
}

export function writeLedger(file: string, ledger: Ledger): void {
  const { sessions, ...rest } = ledger;
  const legacy: SessionMeshPersistedSession[] = [];
  const grok: SessionMeshPersistedSession[] = [];
  for (const row of sessions ?? []) {
    (row.harness === SessionMeshHarness.Grok ? grok : legacy).push(row);
  }
  const written = {
    ...rest,
    ...(sessions ? { sessions: legacy } : {}),
    ...(grok.length > 0 ? { grokSessions: grok } : {}),
  };
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(written), { mode: 0o600 });
  renameSync(temp, file);
}

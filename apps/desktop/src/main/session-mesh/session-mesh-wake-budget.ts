import { z } from "zod";
import {
  SESSION_MESH_LEDGER_SESSIONS_MAX,
  type SessionMeshPersistedWakeBudget,
} from "./session-mesh-session-registry.js";

export const SESSION_MESH_WAKE_STREAK_MAX = 3;
export const SESSION_MESH_WAKE_FLOOR_MS = 60_000;
export const SESSION_MESH_WAKE_BUDGETS_MAX = SESSION_MESH_LEDGER_SESSIONS_MAX;

export const sessionMeshWakeBudgetValidator = z.object({
  streak: z.number().int().min(0).max(1000),
  lastWakeAt: z.number().int().nonnegative(),
  lastWokenMessageId: z.string().uuid().optional(),
});
export type SessionMeshWakeBudget = z.infer<
  typeof sessionMeshWakeBudgetValidator
>;

type BudgetLedger = {
  wakeBudgets?: Record<string, SessionMeshWakeBudget>;
  sessions?: ({
    agentId: string;
    sourceKey: string;
  } & SessionMeshPersistedWakeBudget)[];
};

export class SessionMeshWakeBudgets {
  private readonly ledger: BudgetLedger;
  private readonly persist: () => void;
  private readonly now: () => number;

  constructor(ledger: BudgetLedger, persist: () => void, now: () => number) {
    this.ledger = ledger;
    this.persist = persist;
    this.now = now;
    this.load();
  }

  get(key: string): Readonly<SessionMeshWakeBudget> | undefined {
    return this.ledger.wakeBudgets?.[key];
  }

  isSpent(key: string): boolean {
    return (this.get(key)?.streak ?? 0) >= SESSION_MESH_WAKE_STREAK_MAX;
  }

  allows(key: string): boolean {
    const record = this.get(key);
    return (
      record === undefined ||
      (record.streak < SESSION_MESH_WAKE_STREAK_MAX &&
        this.now() - record.lastWakeAt >= SESSION_MESH_WAKE_FLOOR_MS)
    );
  }

  tryCount(key: string, messageId: string): boolean {
    if (!this.allows(key)) {
      return false;
    }
    const records = this.records();
    const streak = records[key]?.streak ?? 0;
    if (records[key] === undefined) {
      this.makeRoom(SESSION_MESH_WAKE_BUDGETS_MAX - 1);
    }
    records[key] = {
      streak: streak + 1,
      lastWakeAt: this.now(),
      lastWokenMessageId: messageId,
    };
    this.persist();
    return true;
  }

  reset(key: string): void {
    const record = this.get(key);
    if (record && record.streak > 0) {
      this.records()[key] = { ...record, streak: 0 };
      this.persist();
    }
  }

  delete(...keys: string[]): boolean {
    const held = keys.filter((key) => this.get(key));
    if (held.length === 0) {
      return false;
    }
    const records = this.records();
    for (const key of held) {
      delete records[key];
    }
    this.persist();
    return true;
  }

  private records(): Record<string, SessionMeshWakeBudget> {
    this.ledger.wakeBudgets ??= {};
    return this.ledger.wakeBudgets;
  }

  private load(): void {
    const records = this.ledger.wakeBudgets ?? {};
    const rows = this.ledger.sessions;
    if (rows) {
      this.ledger.sessions = rows.map(
        ({ wakeStreak, lastWakeAt, lastWokenMessageId, ...row }) => {
          const key = `${row.sourceKey}:${row.agentId}`;
          if (lastWakeAt !== undefined && records[key] === undefined) {
            records[key] = {
              streak: wakeStreak ?? 0,
              lastWakeAt,
              ...(lastWokenMessageId ? { lastWokenMessageId } : {}),
            };
          }
          return row;
        }
      );
    }
    if (Object.keys(records).length === 0) {
      return;
    }
    this.ledger.wakeBudgets = records;
    const now = this.now();
    for (const record of Object.values(records)) {
      record.lastWakeAt = Math.min(record.lastWakeAt, now);
    }
    this.makeRoom(SESSION_MESH_WAKE_BUDGETS_MAX);
  }

  private makeRoom(size: number): void {
    const records = this.records();
    const keys = Object.keys(records);
    if (keys.length <= size) {
      return;
    }
    keys.sort(
      (a, b) =>
        (records[a]?.lastWakeAt ?? 0) - (records[b]?.lastWakeAt ?? 0) ||
        a.localeCompare(b)
    );
    for (const key of keys.slice(0, keys.length - size)) {
      delete records[key];
    }
  }
}

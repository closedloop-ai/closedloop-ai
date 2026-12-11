/**
 * @file agent-component-unreadable-row-sweep.ts
 * @description ISS-11446: the component lane's reachability sweep for rows whose
 * stored `last_seen_at` carries no readable instant.
 *
 * ISS-11327 ranks such a row to the keyset FLOOR, which is right for the walk:
 * it is delivered once and re-enters when its value becomes readable. A row whose
 * value becomes unreadable AFTER the cursor has advanced past the floor is never
 * selected again — the keyset predicate excludes it and the batch report only
 * sees rows the query already selected — so a later change to it never reaches
 * the cloud. This sweep finds those rows without the cursor and hands them to
 * the dead-letter tracker, whose drained-cursor recovery re-drives them
 * (`src/main/sync/AGENTS.md` invariant 3).
 *
 * It does NOT widen the keyset predicate: re-admitting floor rows there would
 * re-select them on every batch and the cursor would stop advancing. Bounded
 * instead: at most one page per {@link UNREADABLE_ROW_SWEEP_INTERVAL_MS}, and a
 * row is handed over again when its stored signature changed or
 * {@link UNREADABLE_ROW_REFRESH_MS} passed (in-memory, so a restart re-drives
 * each such row once). A refresh does not release a quarantine the row earned.
 */

import { COMPONENT_CURSOR_RANK_FLOOR } from "../../shared/component-cursor-rank-floor.js";
import {
  errorMessage,
  type TransitionLogger,
} from "../diagnostics/component-sync-diagnostics.js";
import type { ComponentSyncDeadLetterTracker } from "./agent-component-sync-dead-letter.js";
import type { AgentComponentSyncLaneOptions } from "./agent-component-sync-lane-contract.js";
import type {
  AgentComponentCursorRow,
  AgentComponentUnreadableRow,
} from "./agent-session-sync-source.js";

/** One sweep page per minute, the burn-down reader's cadence for the same rank. */
export const UNREADABLE_ROW_SWEEP_INTERVAL_MS = 60_000;

/**
 * How long an unchanged row waits before it is handed over again. Its signature
 * cannot see every synced column, so this bounds how late a change it missed
 * reaches the cloud.
 */
export const UNREADABLE_ROW_REFRESH_MS = 60 * 60 * 1000;

/** Rows read per sweep page. */
export const UNREADABLE_ROW_SWEEP_PAGE_SIZE = 100;

/** Cap on the remembered hand-overs; the oldest is forgotten first. */
export const UNREADABLE_ROW_SWEEP_MEMORY_CAP = 5000;

export type UnreadableRowSweepInput = {
  nowMs: number;
  listRows: AgentComponentSyncLaneOptions["listUnreadableComponentCursorRows"];
  deadLetters: ComponentSyncDeadLetterTracker;
  diag: TransitionLogger;
  isCurrent: () => boolean;
};

type HandOver = { signature: string; atMs: number };

export class AgentComponentUnreadableRowSweep {
  private nextDueMs = 0;
  private afterId = "";
  private readonly handedOver = new Map<string, HandOver>();

  /**
   * Run one sweep page when due. Called only on a drained cursor, where no
   * floor row is left ahead of the keyset, so every row this reads is one the
   * walk can no longer reach.
   */
  async sweep(input: UnreadableRowSweepInput): Promise<void> {
    const { nowMs, listRows } = input;
    if (!listRows || nowMs < this.nextDueMs) {
      return;
    }
    this.nextDueMs = nowMs + UNREADABLE_ROW_SWEEP_INTERVAL_MS;
    let rows: AgentComponentUnreadableRow[];
    try {
      rows = await listRows(this.afterId, UNREADABLE_ROW_SWEEP_PAGE_SIZE);
    } catch (error) {
      input.diag.note(
        "warn",
        "unreadable-row-sweep-failed",
        `unreadable-row sweep read failed: ${errorMessage(error)}`
      );
      return;
    }
    if (!input.isCurrent()) {
      return;
    }
    this.afterId =
      rows.length < UNREADABLE_ROW_SWEEP_PAGE_SIZE
        ? ""
        : (rows.at(-1)?.id ?? "");
    const due = rows.filter((row) => this.isDue(row, nowMs));
    if (due.length === 0) {
      return;
    }
    reportUnreadableOrderingKeys(input.diag, due);
    const changed = new Set(
      due.filter((row) => !this.isRefreshOnly(row)).map((row) => row.id)
    );
    const admitted = new Set(
      input.deadLetters.admitForRedrive(
        due.map((row) => row.id),
        nowMs,
        changed
      )
    );
    for (const row of due) {
      if (admitted.has(row.id)) {
        this.remember(row.id, { signature: signatureOf(row), atMs: nowMs });
      }
    }
  }

  reset(): void {
    this.nextDueMs = 0;
    this.afterId = "";
    this.handedOver.clear();
  }

  private isDue(row: AgentComponentUnreadableRow, nowMs: number): boolean {
    const last = this.handedOver.get(row.id);
    return (
      last === undefined ||
      last.signature !== signatureOf(row) ||
      nowMs - last.atMs >= UNREADABLE_ROW_REFRESH_MS
    );
  }

  /** Due only because its refresh came round: handed over before, unchanged since. */
  private isRefreshOnly(row: AgentComponentUnreadableRow): boolean {
    return this.handedOver.get(row.id)?.signature === signatureOf(row);
  }

  private remember(id: string, handOver: HandOver): void {
    this.handedOver.delete(id);
    this.handedOver.set(id, handOver);
    if (this.handedOver.size > UNREADABLE_ROW_SWEEP_MEMORY_CAP) {
      const oldest = this.handedOver.keys().next().value;
      if (oldest !== undefined) {
        this.handedOver.delete(oldest);
      }
    }
  }
}

/**
 * ISS-11327: name the rows whose stored `last_seen_at` is present but carries no
 * readable instant. Such a row is corrupt rather than absent, so it is surfaced
 * instead of being coerced away silently, through the lane's transition logger,
 * which dedupes, so a persistent bad row does not reprint on every tick.
 *
 * Read off the SQL-PROJECTED `cursor_key` rather than re-ranking `last_seen_at`
 * (tamsinb review): the JS mirror lives under `src/main/database/**`, which this
 * boot-reachable file may not import, and the projection is the fold the
 * predicate itself used. A source that projects no key (an injected test fake)
 * reports nothing.
 */
export function reportUnreadableOrderingKeys(
  diag: TransitionLogger,
  rows: readonly AgentComponentCursorRow[]
): void {
  const unreadable = rows.filter(
    (row) =>
      row.last_seen_at !== null &&
      row.cursor_key === COMPONENT_CURSOR_RANK_FLOOR
  );
  const first = unreadable[0];
  if (first === undefined) {
    return;
  }
  diag.note(
    "warn",
    "unreadable-ordering-key",
    `${unreadable.length} component row(s) carry a last_seen_at with no readable instant (first: ${first.id} = ${JSON.stringify(first.last_seen_at)}); they rank at the keyset floor and re-enter the lane only once the value becomes readable`
  );
}

/** The stored columns a hand-over is compared on. */
function signatureOf(row: AgentComponentUnreadableRow): string {
  return JSON.stringify([
    row.last_seen_at,
    row.content_hash ?? null,
    row.uninstalled_at ?? null,
  ]);
}

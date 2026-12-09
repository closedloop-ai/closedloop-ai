/**
 * @file component-unreadable-row-sweep.test.ts
 * @description ISS-11446: a component row whose `last_seen_at` becomes unreadable
 * AFTER the keyset cursor advanced past the floor is never selected by the cursor
 * again. The sweep finds it without the cursor and hands it to the dead-letter
 * re-drive, so the row still reaches the cloud.
 *
 * The SQL cases drive the REAL reader against a migrated SQLite store; the lane
 * case drives the real service tick with injected readers.
 */
import assert from "node:assert/strict";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { test, vi } from "vitest";
import {
  COMPONENT_DEAD_LETTER_FAILURE_THRESHOLD,
  COMPONENT_DEAD_LETTER_MAX_ATTEMPTS,
  COMPONENT_MAX_DEAD_LETTERED_IDS,
  ComponentSyncDeadLetterTracker,
  type ComponentSyncSendResult,
} from "../src/main/agent-sync/agent-component-sync-dead-letter.js";
import {
  AgentComponentUnreadableRowSweep,
  UNREADABLE_ROW_REFRESH_MS,
  UNREADABLE_ROW_SWEEP_INTERVAL_MS,
  UNREADABLE_ROW_SWEEP_PAGE_SIZE,
  type UnreadableRowSweepInput,
} from "../src/main/agent-sync/agent-component-unreadable-row-sweep.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import type {
  AgentComponentCursorRow,
  AgentComponentUnreadableRow,
} from "../src/main/agent-sync/agent-session-sync-source.js";
import {
  listAgentComponentCursorRows,
  loadSyncedComponentRows,
} from "../src/main/database/component-sync-source.js";
import { listUnreadableAgentComponentCursorRows } from "../src/main/database/component-unreadable-rows-source.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import { createTransitionLogger } from "../src/main/diagnostics/component-sync-diagnostics.js";
import {
  acceptedResult,
  flush,
  syncedFor,
} from "./agent-session-sync-component-test-utils.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const Z_0900 = "2026-06-22T09:00:00.000Z";
const Z_1000 = "2026-06-22T10:00:00.000Z";
const PAGE = 50;

const INSERT_SQL = `INSERT INTO agent_components
     (id, component_kind, external_id, component_key, name, resolved_state, last_seen_at, uninstalled_at)
   VALUES ($1, $2, $1, $1, $1, 'resolved', $3, $4)`;

async function seed(
  prisma: DesktopPrisma,
  rows: readonly {
    id: string;
    lastSeenAt: string | null;
    uninstalledAt?: string;
  }[]
): Promise<void> {
  for (const row of rows) {
    await prisma.write((client) =>
      client.$executeRawUnsafe(
        INSERT_SQL,
        row.id,
        AgentComponentKind.Skill,
        row.lastSeenAt,
        row.uninstalledAt ?? null
      )
    );
  }
}

async function restamp(
  prisma: DesktopPrisma,
  id: string,
  lastSeenAt: string
): Promise<void> {
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      "UPDATE agent_components SET last_seen_at = $1 WHERE id = $2",
      lastSeenAt,
      id
    )
  );
}

function sweepInput(
  overrides: Partial<UnreadableRowSweepInput> & {
    deadLetters: ComponentSyncDeadLetterTracker;
  }
): UnreadableRowSweepInput {
  return {
    nowMs: 1_000_000,
    listRows: () => Promise.resolve([]),
    diag: createTransitionLogger("component-unreadable-row-sweep-test"),
    isCurrent: () => true,
    ...overrides,
  };
}

test("the reader returns only present values with no readable instant, paged by id", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seed(prisma, [
      { id: "a-readable", lastSeenAt: Z_0900 },
      { id: "b-null", lastSeenAt: null },
      { id: "c-banana", lastSeenAt: "banana" },
      { id: "d-basic-offset", lastSeenAt: "2026-06-22T10:00:00+0100" },
      { id: "e-impossible", lastSeenAt: "2026-06-22T10:60:00.000Z" },
      { id: "f-empty", lastSeenAt: "" },
    ]);

    const all = await listUnreadableAgentComponentCursorRows(prisma, "", PAGE);
    assert.deepEqual(
      all.map((row) => row.id),
      ["c-banana", "d-basic-offset", "e-impossible", "f-empty"]
    );
    assert.ok(all.every((row) => row.cursor_key === ""));
    assert.equal(all[0]?.content_hash, null, "content_hash is selected");

    const firstPage = await listUnreadableAgentComponentCursorRows(
      prisma,
      "",
      2
    );
    assert.deepEqual(
      firstPage.map((row) => row.id),
      ["c-banana", "d-basic-offset"]
    );
    const nextPage = await listUnreadableAgentComponentCursorRows(
      prisma,
      "d-basic-offset",
      2
    );
    assert.deepEqual(
      nextPage.map((row) => row.id),
      ["e-impossible", "f-empty"]
    );
  } finally {
    await close();
  }
});

test("a row corrupted behind the cursor is invisible to the keyset and handed to the re-drive", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seed(prisma, [
      { id: "comp-a", lastSeenAt: Z_0900 },
      { id: "comp-b", lastSeenAt: Z_1000 },
      { id: "comp-gone", lastSeenAt: Z_0900, uninstalledAt: Z_1000 },
    ]);
    // The lane has delivered everything and rests on the last row.
    await restamp(prisma, "comp-a", "banana");
    await restamp(prisma, "comp-gone", "banana");
    assert.deepEqual(
      await listAgentComponentCursorRows(prisma, Z_1000, "comp-b", PAGE),
      [],
      "premise: the keyset can no longer select the corrupted rows"
    );

    const deadLetters = new ComponentSyncDeadLetterTracker();
    const sweep = new AgentComponentUnreadableRowSweep();
    await sweep.sweep(
      sweepInput({
        deadLetters,
        listRows: (afterId, limit) =>
          listUnreadableAgentComponentCursorRows(prisma, afterId, limit),
      })
    );

    assert.deepEqual(deadLetters.takeDueDeadLetters(1_000_000, PAGE), [
      "comp-a",
      "comp-gone",
    ]);
  } finally {
    await close();
  }
});

test("a swept row ships an unreadable last_seen_at as null, not the raw text", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seed(prisma, [
      { id: "a-readable", lastSeenAt: Z_0900 },
      { id: "b-banana", lastSeenAt: "banana" },
      { id: "c-empty", lastSeenAt: "" },
      { id: "d-impossible", lastSeenAt: "2026-06-22T10:60:00.000Z" },
      { id: "e-invalid-date", lastSeenAt: "Invalid Date" },
    ]);

    const shipped = await loadSyncedComponentRows(prisma, [
      "a-readable",
      "b-banana",
      "c-empty",
      "d-impossible",
      "e-invalid-date",
    ]);

    assert.deepEqual(
      shipped
        .map((component) => [component.externalId, component.lastSeenAt])
        .sort(([left], [right]) => String(left).localeCompare(String(right))),
      [
        ["a-readable", Z_0900],
        ["b-banana", null],
        ["c-empty", null],
        ["d-impossible", null],
        ["e-invalid-date", null],
      ]
    );
  } finally {
    await close();
  }
});

/** One sweep's worth of rows whose fields the test mutates between sweeps. */
function mutableRow(): {
  row: AgentComponentUnreadableRow;
  listRows: () => Promise<AgentComponentUnreadableRow[]>;
} {
  const row: AgentComponentUnreadableRow = {
    id: "comp-a",
    last_seen_at: "Invalid Date",
    cursor_key: "",
    content_hash: "hash-1",
  };
  return { row, listRows: () => Promise.resolve([{ ...row }]) };
}

const STEP = UNREADABLE_ROW_SWEEP_INTERVAL_MS;

test("an unchanged row is not handed over again until its refresh is due", async () => {
  const deadLetters = new ComponentSyncDeadLetterTracker();
  const sweep = new AgentComponentUnreadableRowSweep();
  const { listRows } = mutableRow();

  await sweep.sweep(sweepInput({ deadLetters, listRows, nowMs: 0 }));
  deadLetters.noteReattemptResult(["comp-a"], true, 0);
  await sweep.sweep(sweepInput({ deadLetters, listRows, nowMs: STEP }));
  assert.equal(deadLetters.size, 0);

  await sweep.sweep(
    sweepInput({ deadLetters, listRows, nowMs: UNREADABLE_ROW_REFRESH_MS })
  );
  assert.deepEqual(
    deadLetters.takeDueDeadLetters(UNREADABLE_ROW_REFRESH_MS, PAGE),
    ["comp-a"]
  );
});

test("a content change under the SAME unreadable last_seen_at is handed over again", async () => {
  const deadLetters = new ComponentSyncDeadLetterTracker();
  const sweep = new AgentComponentUnreadableRowSweep();
  const { row, listRows } = mutableRow();

  await sweep.sweep(sweepInput({ deadLetters, listRows, nowMs: 0 }));
  deadLetters.noteReattemptResult(["comp-a"], true, 0);
  row.content_hash = "hash-2";
  await sweep.sweep(sweepInput({ deadLetters, listRows, nowMs: STEP }));

  assert.deepEqual(deadLetters.takeDueDeadLetters(STEP, PAGE), ["comp-a"]);
});

test("a changed row releases its quarantined dead letter", async () => {
  const deadLetters = new ComponentSyncDeadLetterTracker();
  const sweep = new AgentComponentUnreadableRowSweep();
  const { row, listRows } = mutableRow();

  await sweep.sweep(sweepInput({ deadLetters, listRows, nowMs: 0 }));
  for (
    let attempt = 0;
    attempt < COMPONENT_DEAD_LETTER_MAX_ATTEMPTS;
    attempt += 1
  ) {
    deadLetters.noteReattemptResult(["comp-a"], false, 0);
  }
  assert.deepEqual(
    deadLetters.takeDueDeadLetters(Number.MAX_SAFE_INTEGER, PAGE),
    [],
    "premise: the entry is quarantined"
  );

  row.last_seen_at = "banana";
  await sweep.sweep(sweepInput({ deadLetters, listRows, nowMs: STEP }));
  assert.deepEqual(deadLetters.takeDueDeadLetters(STEP, PAGE), ["comp-a"]);
});

test("a refresh of an unchanged row keeps the quarantine it earned", async () => {
  const deadLetters = new ComponentSyncDeadLetterTracker();
  const sweep = new AgentComponentUnreadableRowSweep();
  const { listRows } = mutableRow();

  await sweep.sweep(sweepInput({ deadLetters, listRows, nowMs: 0 }));
  quarantine(deadLetters, ["comp-a"]);
  await sweep.sweep(
    sweepInput({ deadLetters, listRows, nowMs: UNREADABLE_ROW_REFRESH_MS })
  );

  assert.deepEqual(
    deadLetters.takeDueDeadLetters(Number.MAX_SAFE_INTEGER, PAGE),
    []
  );
});

test("quarantined swept rows filling the cap yield their slots instead of stalling the lane", () => {
  const deadLetters = new ComponentSyncDeadLetterTracker();
  const swept = Array.from(
    { length: COMPONENT_MAX_DEAD_LETTERED_IDS },
    (_, index) => `swept-${index}`
  );
  deadLetters.admitForRedrive(swept, 0, new Set(swept));
  quarantine(deadLetters, swept);

  let advanced = false;
  for (
    let failure = 0;
    failure < COMPONENT_DEAD_LETTER_FAILURE_THRESHOLD;
    failure += 1
  ) {
    advanced = deadLetters.recordBatchFailure(
      "boundary",
      ["tombstone"],
      0,
      new Set(["tombstone"])
    );
  }

  assert.equal(advanced, true);
  assert.equal(deadLetters.refusedAdmissions, 0);
});

test("the sweep reads at most one page per interval", async () => {
  const deadLetters = new ComponentSyncDeadLetterTracker();
  const sweep = new AgentComponentUnreadableRowSweep();
  const listRows = vi.fn(() =>
    Promise.resolve<AgentComponentUnreadableRow[]>([])
  );

  await sweep.sweep(sweepInput({ deadLetters, listRows, nowMs: 0 }));
  await sweep.sweep(sweepInput({ deadLetters, listRows, nowMs: 1 }));
  assert.equal(listRows.mock.calls.length, 1);
});

test("a full page resumes after its last id, a short one wraps to the start", async () => {
  const deadLetters = new ComponentSyncDeadLetterTracker();
  const sweep = new AgentComponentUnreadableRowSweep();
  const fullPage = Array.from(
    { length: UNREADABLE_ROW_SWEEP_PAGE_SIZE },
    (_, index): AgentComponentCursorRow => ({
      id: `comp-${String(index).padStart(3, "0")}`,
      last_seen_at: "banana",
      cursor_key: "",
    })
  );
  const listRows = vi
    .fn<
      (afterId: string, limit: number) => Promise<AgentComponentCursorRow[]>
    >()
    .mockResolvedValueOnce(fullPage)
    .mockResolvedValue([]);
  const step = UNREADABLE_ROW_SWEEP_INTERVAL_MS;

  for (const nowMs of [0, step, step * 2]) {
    await sweep.sweep(sweepInput({ deadLetters, listRows, nowMs }));
  }

  assert.deepEqual(
    listRows.mock.calls.map(([afterId]) => afterId),
    ["", fullPage.at(-1)?.id, ""]
  );
});

test("a failed read or a superseded identity admits nothing and does not throw", async () => {
  const deadLetters = new ComponentSyncDeadLetterTracker();
  await new AgentComponentUnreadableRowSweep().sweep(
    sweepInput({
      deadLetters,
      listRows: () => Promise.reject(new Error("db host gone")),
    })
  );
  await new AgentComponentUnreadableRowSweep().sweep(
    sweepInput({
      deadLetters,
      isCurrent: () => false,
      listRows: () =>
        Promise.resolve([
          { id: "comp-a", last_seen_at: "banana", cursor_key: "" },
        ]),
    })
  );
  assert.equal(deadLetters.size, 0);
});

test("the lane re-drives a row the sweep found once its cursor is drained", async () => {
  const sent: string[][] = [];
  const cursorPages: AgentComponentCursorRow[][] = [
    [{ id: "comp-b", last_seen_at: Z_1000, cursor_key: Z_1000 }],
  ];
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => null,
    getSyncComputeTargetId: () => "target-unreadable-sweep",
    sendBatch: async () => ({ accepted: true }),
    listComponentCursorRows: () => Promise.resolve(cursorPages.shift() ?? []),
    listUnreadableComponentCursorRows: () =>
      Promise.resolve([
        { id: "comp-a", last_seen_at: "banana", cursor_key: "" },
      ]),
    loadComponentRows: (ids) =>
      Promise.resolve(ids.map((id) => syncedFor(id, Z_1000))),
    sendComponents: (payload): Promise<ComponentSyncSendResult> => {
      sent.push(payload.components.map((component) => component.externalId));
      return Promise.resolve(acceptedResult());
    },
  });

  service.start();
  await flush();
  service.refresh();
  await flush();
  service.stop();

  assert.deepEqual(sent, [["comp-b"], ["comp-a"]]);
});

function quarantine(
  deadLetters: ComponentSyncDeadLetterTracker,
  ids: readonly string[]
): void {
  for (
    let attempt = 0;
    attempt < COMPONENT_DEAD_LETTER_MAX_ATTEMPTS;
    attempt += 1
  ) {
    deadLetters.noteReattemptResult(ids, false, 0);
  }
}

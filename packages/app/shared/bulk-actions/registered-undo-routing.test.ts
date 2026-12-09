import {
  ArtifactBulkAction,
  ArtifactBulkKind,
} from "@repo/api/src/types/artifact-bulk-action";
import { Priority } from "@repo/api/src/types/common";
import {
  UndoApiMethod,
  UndoMutationKind,
} from "@repo/api/src/types/undo-command";
import { describe, expect, it, vi } from "vitest";
import { registeredUndoCalls } from "./registered-action-completion";
import type { ArtifactBulkRow } from "./registry";

const FIRST = "11111111-1111-4111-8111-111111111111";
const SECOND = "22222222-2222-4222-8222-222222222222";
const THIRD = "33333333-3333-4333-8333-333333333333";

describe("registered bulk Undo routing", () => {
  it("routes a mixed Document, Session and Branch priority edit to each owning endpoint", () => {
    const rows = [
      row(FIRST, ArtifactBulkKind.Document, Priority.Low),
      row(SECOND, ArtifactBulkKind.Session, null),
      row(THIRD, ArtifactBulkKind.Branch, Priority.Medium),
    ];
    const calls = undo(rows, [FIRST, SECOND, THIRD]);
    expect(
      calls?.map(({ method, path, body }) => ({ method, path, body }))
    ).toEqual([
      {
        method: UndoApiMethod.Put,
        path: `/documents/${FIRST}`,
        body: { priority: Priority.Low, expectedPriority: Priority.High },
      },
      {
        method: UndoApiMethod.Patch,
        path: `/agent-sessions/${SECOND}`,
        body: { priority: null, expectedPriority: Priority.High },
      },
      {
        method: UndoApiMethod.Patch,
        path: `/branches/${THIRD}`,
        body: { priority: Priority.Medium, expectedPriority: Priority.High },
      },
    ]);
  });

  it("only reverses applied rows that changed", () => {
    const rows = [
      row(FIRST, ArtifactBulkKind.Session, Priority.Low),
      row(SECOND, ArtifactBulkKind.Branch, Priority.High),
      row(THIRD, ArtifactBulkKind.Document, null),
    ];
    expect(undo(rows, [FIRST, SECOND])?.map((call) => call.path)).toEqual([
      `/agent-sessions/${FIRST}`,
    ]);
  });

  it("refuses an incomplete capture instead of offering partial Undo", () => {
    expect(
      undo([{ id: FIRST, kind: ArtifactBulkKind.Session }], [FIRST])
    ).toBeUndefined();
  });
});

function row(
  id: string,
  kind: ArtifactBulkKind,
  prior: Priority | null
): ArtifactBulkRow {
  return { id, kind, prior: { [ArtifactBulkAction.ChangePriority]: prior } };
}

function undo(rows: ArtifactBulkRow[], appliedIds: string[]) {
  return registeredUndoCalls({
    entry: {
      id: ArtifactBulkAction.ChangePriority,
      supportedIds: rows.map((item) => item.id),
      partition: {
        selectedRows: rows,
        applicableRows: rows,
        inapplicableRows: [],
      },
      execute: vi.fn(),
    },
    action: ArtifactBulkAction.ChangePriority,
    undoKind: UndoMutationKind.ArtifactPriorityChange,
    appliedIds,
    value: Priority.High,
    transactionIds: [],
  });
}

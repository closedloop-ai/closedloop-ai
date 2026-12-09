import {
  ArtifactBulkAction,
  ArtifactBulkKind,
} from "@repo/api/src/types/artifact-bulk-action";
import {
  BatchItemAppliedOutcome,
  BatchItemFailureCode,
  batchItemApplied,
  batchItemAppliedWithOutcome,
  batchItemFailed,
} from "@repo/api/src/types/batch-mutation-result";
import { DocumentStatus } from "@repo/api/src/types/document";
import { BULK_UNDO_LABEL } from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import { lastToastAction } from "@repo/app/shared/test-fixtures/toast-action";
import { toast } from "@repo/design-system/components/ui/sonner";
import { TableBulkActionUndo } from "@repo/design-system/components/ui/table-bulk-actions";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { UNASSIGNED_ASSIGNEE_LABEL } from "../lib/user-utils";
import type { BulkUndo } from "./bulk-undo";
import { registeredArtifactDescriptors } from "./registered-artifact-actions";
import type { ArtifactBulkActionEntry, ArtifactBulkRow } from "./registry";

const FIRST = "11111111-1111-4111-8111-111111111111";
const SECOND = "22222222-2222-4222-8222-222222222222";
const OWNER = "33333333-3333-4333-8333-333333333333";
const PRIOR_OWNER = "44444444-4444-4444-8444-444444444444";

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

beforeEach(() => {
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.warning).mockClear();
});

describe("ISS-13808 registered action completion", () => {
  it.each([
    { favorite: true, sentence: "Added to favorites for 2 items" },
    { favorite: false, sentence: "Removed from favorites for 2 items" },
  ])(
    "reports a clean favorite run as $sentence without Undo when the host supplies no runner",
    async ({ favorite, sentence }) => {
      const favoriteAction = favoriteCommand(
        favorite ? new Set() : new Set([FIRST, SECOND]),
        [batchItemApplied(FIRST), batchItemApplied(SECOND)]
      );
      const clear = vi.fn();

      favoriteAction.onSelect([FIRST, SECOND], { clear, retain: vi.fn() });

      await vi.waitFor(() => expect(clear).toHaveBeenCalledOnce());
      expect(toast.success).toHaveBeenCalledExactlyOnceWith(sentence);
      expect(toast.warning).not.toHaveBeenCalled();
      expect(toast.error).not.toHaveBeenCalled();
    }
  );

  it("undoes only newly favorited applied rows from a mixed selection", async () => {
    const run = vi.fn();
    const action = favoriteCommand(
      new Set([FIRST]),
      [batchItemApplied(FIRST), batchItemApplied(SECOND)],
      { run, refresh: vi.fn() }
    );
    action.onSelect([FIRST, SECOND], { clear: vi.fn(), retain: vi.fn() });
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalled());
    lastToastAction(vi.mocked(toast.success)).onClick();
    expect(firstUndo(run).calls).toEqual([
      expect.objectContaining({
        path: "/artifacts/favorites/batch/v2",
        body: { artifactIds: [SECOND], favorite: false },
      }),
    ]);
  });

  it("leaves out of Undo a row the writer reported already favorited, though the snapshot said otherwise", async () => {
    const run = vi.fn();
    const action = favoriteCommand(
      new Set(),
      [
        batchItemApplied(FIRST),
        batchItemAppliedWithOutcome(SECOND, BatchItemAppliedOutcome.Unchanged),
      ],
      { run, refresh: vi.fn() }
    );
    action.onSelect([FIRST, SECOND], { clear: vi.fn(), retain: vi.fn() });
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalled());
    lastToastAction(vi.mocked(toast.success)).onClick();
    expect(firstUndo(run).calls).toEqual([
      expect.objectContaining({
        body: { artifactIds: [FIRST], favorite: false },
      }),
    ]);
  });

  it("offers Undo on a partial favorite result only for the row that applied", async () => {
    const run = vi.fn();
    const action = favoriteCommand(
      new Set(),
      [
        batchItemApplied(FIRST),
        batchItemFailed(SECOND, BatchItemFailureCode.ArtifactsNotFound),
      ],
      { run, refresh: vi.fn() }
    );
    action.onSelect([FIRST, SECOND], { clear: vi.fn(), retain: vi.fn() });
    await vi.waitFor(() => expect(toast.warning).toHaveBeenCalled());
    lastToastAction(vi.mocked(toast.warning)).onClick();
    expect(firstUndo(run).calls).toEqual([
      expect.objectContaining({
        body: { artifactIds: [FIRST], favorite: false },
      }),
    ]);
  });

  it("reports a landed run even after the selection moved, without clearing the new selection", async () => {
    let generation = 1;
    const execute = vi.fn(() => {
      generation = 2;
      return Promise.resolve({
        results: [batchItemApplied(FIRST), batchItemApplied(SECOND)],
        transactionIds: [],
      });
    });
    const favoriteAction = registeredArtifactDescriptors({
      entries: [
        entryWith(ArtifactBulkAction.ChangeFavorite, execute, [
          { id: FIRST, kind: ArtifactBulkKind.Document },
          { id: SECOND, kind: ArtifactBulkKind.Document },
        ]),
      ],
      presentations: {},
      favoriteIds: new Set(),
      users: [],
      onCommitted: vi.fn(),
    })[0];
    if (favoriteAction?.kind !== "command") {
      throw new Error("Expected favorite command");
    }
    const clear = vi.fn();
    const retain = vi.fn();

    favoriteAction.onSelect([FIRST, SECOND], {
      clear,
      retain,
      getGeneration: () => generation,
    });

    await vi.waitFor(() =>
      expect(toast.success).toHaveBeenCalledExactlyOnceWith(
        "Added to favorites for 2 items"
      )
    );
    expect(clear).not.toHaveBeenCalled();
    expect(retain).not.toHaveBeenCalled();
  });

  it("reports a partial favorite run in one warning and keeps the failed row selected", async () => {
    const favoriteAction = favoriteCommand(new Set(), [
      batchItemApplied(FIRST),
      batchItemFailed(SECOND, BatchItemFailureCode.ArtifactsNotFound),
    ]);
    const retain = vi.fn();

    favoriteAction.onSelect([FIRST, SECOND], { clear: vi.fn(), retain });

    await vi.waitFor(() => expect(retain).toHaveBeenCalledWith([SECOND]));
    expect(toast.warning).toHaveBeenCalledExactlyOnceWith(
      "Added to favorites for 1 of 2 items. 1 failed."
    );
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("reports a favorite run where nothing applied with Daveth's favorite error", async () => {
    const favoriteAction = favoriteCommand(new Set(), [
      batchItemFailed(FIRST, BatchItemFailureCode.ArtifactsNotFound),
      batchItemFailed(SECOND, BatchItemFailureCode.ArtifactsNotFound),
    ]);
    const retain = vi.fn();

    favoriteAction.onSelect([FIRST, SECOND], { clear: vi.fn(), retain });

    await vi.waitFor(() => expect(retain).toHaveBeenCalled());
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      "Couldn't update favorite items"
    );
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("reports an owner run with the owner's name and undoes each applied row to its own prior owner", async () => {
    const run = vi.fn();
    const refresh = vi.fn();
    const owner = ownerPicker(
      [batchItemApplied(FIRST), batchItemApplied(SECOND)],
      { run, refresh }
    );
    const option = owner.options.find((candidate) => candidate.id === OWNER);
    if (!option) {
      throw new Error("Expected owner option");
    }

    expect(
      await owner.onSelect([FIRST, SECOND], option, {
        clear: vi.fn(),
        retain: vi.fn(),
      })
    ).toBe(true);

    expect(toast.success).toHaveBeenCalledExactlyOnceWith(
      "Updated 2 items to Ada",
      { action: expect.objectContaining({ label: BULK_UNDO_LABEL }) }
    );
    lastToastAction(vi.mocked(toast.success)).onClick();
    expect(run).toHaveBeenCalledOnce();
    const undo = firstUndo(run);
    expect(undo.calls).toEqual([
      expect.objectContaining({
        method: "PUT",
        path: `/documents/${FIRST}`,
        body: { assigneeId: PRIOR_OWNER, expectedAssigneeId: OWNER },
      }),
      expect.objectContaining({
        method: "PUT",
        path: `/documents/${SECOND}`,
        body: { assigneeId: null, expectedAssigneeId: OWNER },
      }),
    ]);
    undo.refresh();
    expect(refresh).toHaveBeenCalledWith([FIRST, SECOND]);
  });

  it("reports a partial owner run once and undoes only the applied row", async () => {
    const run = vi.fn();
    const owner = ownerPicker(
      [
        batchItemApplied(FIRST),
        batchItemFailed(SECOND, BatchItemFailureCode.ArtifactsNotFound),
      ],
      { run, refresh: vi.fn() }
    );
    const retain = vi.fn();
    const option = owner.options.find((candidate) => candidate.id === "");
    if (!option) {
      throw new Error("Expected the no-owner option");
    }

    expect(
      await owner.onSelect([FIRST, SECOND], option, {
        clear: vi.fn(),
        retain,
      })
    ).toBe(false);

    expect(toast.warning).toHaveBeenCalledExactlyOnceWith(
      `Updated 1 of 2 items to ${UNASSIGNED_ASSIGNEE_LABEL}. 1 failed.`,
      { action: expect.objectContaining({ label: BULK_UNDO_LABEL }) }
    );
    expect(toast.error).not.toHaveBeenCalled();
    expect(retain).toHaveBeenCalledWith([SECOND]);
    lastToastAction(vi.mocked(toast.warning)).onClick();
    expect(firstUndo(run).calls).toEqual([
      expect.objectContaining({
        path: `/documents/${FIRST}`,
        body: { assigneeId: PRIOR_OWNER, expectedAssigneeId: null },
      }),
    ]);
  });

  it("offers no Undo when every applied row already held the picked owner", async () => {
    const owner = ownerPicker(
      [batchItemApplied(FIRST), batchItemApplied(SECOND)],
      { run: vi.fn(), refresh: vi.fn() },
      [FIRST, SECOND].map((id) => ({
        id,
        kind: ArtifactBulkKind.Document,
        prior: { [ArtifactBulkAction.ChangeOwner]: OWNER },
      }))
    );
    const option = owner.options.find((candidate) => candidate.id === OWNER);
    if (!option) {
      throw new Error("Expected owner option");
    }

    await owner.onSelect([FIRST, SECOND], option, {
      clear: vi.fn(),
      retain: vi.fn(),
    });

    expect(toast.success).toHaveBeenCalledExactlyOnceWith(
      "Updated 2 items to Ada"
    );
  });

  it("offers no Undo when an applied row has no captured prior value", async () => {
    const owner = ownerPicker(
      [batchItemApplied(FIRST), batchItemApplied(SECOND)],
      { run: vi.fn(), refresh: vi.fn() },
      [
        { id: FIRST, kind: ArtifactBulkKind.Project },
        { id: SECOND, kind: ArtifactBulkKind.Project },
      ]
    );
    const option = owner.options.find((candidate) => candidate.id === OWNER);
    if (!option) {
      throw new Error("Expected owner option");
    }

    await owner.onSelect([FIRST, SECOND], option, {
      clear: vi.fn(),
      retain: vi.fn(),
    });

    expect(owner.undo).toBe(TableBulkActionUndo.NotImplemented);
    expect(toast.success).toHaveBeenCalledExactlyOnceWith(
      "Updated 2 items to Ada"
    );
  });

  it("reports a partial registry status run once and undoes the applied row through the bulk status inverse", async () => {
    const run = vi.fn();
    const execute = vi.fn().mockResolvedValue({
      results: [
        batchItemApplied(FIRST),
        batchItemFailed(SECOND, BatchItemFailureCode.StaleStatus),
      ],
      transactionIds: ["forward-transaction"],
    });
    const status = registeredArtifactDescriptors({
      entries: [
        entryWith(ArtifactBulkAction.ChangeStatus, execute, [
          {
            id: FIRST,
            kind: ArtifactBulkKind.Document,
            prior: { [ArtifactBulkAction.ChangeStatus]: DocumentStatus.Draft },
          },
          {
            id: SECOND,
            kind: ArtifactBulkKind.Document,
            prior: { [ArtifactBulkAction.ChangeStatus]: DocumentStatus.Draft },
          },
        ]),
      ],
      presentations: {
        [ArtifactBulkAction.ChangeStatus]: {
          emptyLabel: "TEST ONLY: none",
          icon: null,
          id: ArtifactBulkAction.ChangeStatus,
          kind: "picker",
          label: "TEST ONLY: Status",
          onSelect: vi.fn(),
          options: [{ id: DocumentStatus.Approved, label: "Approved" }],
          undo: TableBulkActionUndo.Supported,
        },
      },
      favoriteIds: new Set(),
      users: [],
      onCommitted: vi.fn(),
      undo: { run, refresh: vi.fn() },
    })[0];
    if (status?.kind !== "picker") {
      throw new Error("Expected status picker");
    }
    const option = status.options[0];
    if (!option) {
      throw new Error("Expected status option");
    }

    await status.onSelect([FIRST, SECOND], option, {
      clear: vi.fn(),
      retain: vi.fn(),
    });

    expect(toast.warning).toHaveBeenCalledExactlyOnceWith(
      "Updated 1 of 2 items to Approved. 1 failed.",
      { action: expect.objectContaining({ label: BULK_UNDO_LABEL }) }
    );
    lastToastAction(vi.mocked(toast.warning)).onClick();
    expect(firstUndo(run).calls).toEqual([
      expect.objectContaining({
        method: "POST",
        path: "/documents/batch-update-status/v2",
        body: {
          documentIds: [FIRST],
          status: DocumentStatus.Draft,
          expectedStatusById: { [FIRST]: DocumentStatus.Approved },
          undoOfTransactionId: "forward-transaction",
        },
      }),
    ]);
  });
});

function entryWith(
  id: ArtifactBulkAction,
  execute: ArtifactBulkActionEntry["execute"],
  rows: readonly ArtifactBulkRow[]
): ArtifactBulkActionEntry {
  return {
    id,
    supportedIds: rows.map((row) => row.id),
    partition: {
      selectedRows: rows,
      applicableRows: rows,
      inapplicableRows: [],
    },
    execute,
  };
}

function favoriteCommand(
  favoriteIds: ReadonlySet<string>,
  results: ReturnType<typeof batchItemApplied | typeof batchItemFailed>[],
  undo?: {
    run: (undo: BulkUndo) => void;
    refresh: (ids: readonly string[]) => unknown;
  }
) {
  const action = registeredArtifactDescriptors({
    entries: [
      entryWith(
        ArtifactBulkAction.ChangeFavorite,
        vi.fn().mockResolvedValue({ results, transactionIds: [] }),
        [
          { id: FIRST, kind: ArtifactBulkKind.Document },
          { id: SECOND, kind: ArtifactBulkKind.Document },
        ]
      ),
    ],
    presentations: {},
    favoriteIds,
    users: [],
    onCommitted: vi.fn(),
    undo,
  })[0];
  if (action?.kind !== "command") {
    throw new Error("Expected favorite command");
  }
  return action;
}

function ownerPicker(
  results: ReturnType<typeof batchItemApplied | typeof batchItemFailed>[],
  undo: {
    run: (undo: BulkUndo) => void;
    refresh: (ids: readonly string[]) => unknown;
  },
  rows: readonly ArtifactBulkRow[] = [
    {
      id: FIRST,
      kind: ArtifactBulkKind.Document,
      prior: { [ArtifactBulkAction.ChangeOwner]: PRIOR_OWNER },
    },
    {
      id: SECOND,
      kind: ArtifactBulkKind.Issue,
      prior: { [ArtifactBulkAction.ChangeOwner]: null },
    },
  ]
) {
  const owner = registeredArtifactDescriptors({
    entries: [
      entryWith(
        ArtifactBulkAction.ChangeOwner,
        vi.fn().mockResolvedValue({ results, transactionIds: [] }),
        rows
      ),
    ],
    presentations: {},
    favoriteIds: new Set(),
    users: [{ id: OWNER, name: "Ada" }],
    onCommitted: vi.fn(),
    undo,
  })[0];
  if (owner?.kind !== "picker") {
    throw new Error("Expected owner picker");
  }
  return owner;
}

function firstUndo(run: { mock: { calls: BulkUndo[][] } }): BulkUndo {
  const undo = run.mock.calls[0]?.[0];
  if (!undo) {
    throw new Error("Expected Undo to run");
  }
  return undo;
}

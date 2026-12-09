// @vitest-environment jsdom

import { ArtifactBulkKind } from "@repo/api/src/types/artifact-bulk-action";
import { toast } from "@repo/design-system/components/ui/sonner";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BULK_PRIORITY_ACTION_LABEL,
  bulkFieldPartialMessage,
  bulkFieldUpdatedMessage,
} from "./bulk-selection-copy";
import {
  approvedMixedBulkActionCopy,
  type MixedBulkActionRequest,
  useMixedBulkActionConfirmation,
} from "./mixed-action-confirmation";
import { confirmMixedDrop } from "./mixed-drop";

type Row = { id: string; locked?: boolean; fails?: boolean; held?: boolean };

const VALUE_LABEL = "TEST ONLY: value";
const OPEN = "TEST ONLY: drop";

function Harness({
  moved,
  onFailure,
  onResult,
  write,
}: {
  moved: readonly Row[];
  onFailure: (error: unknown) => void;
  onResult: (handled: boolean) => void;
  write: (row: Row) => Promise<unknown> | null;
}) {
  const mixed = useMixedBulkActionConfirmation();
  return (
    <>
      <button
        onClick={() =>
          onResult(
            confirmMixedDrop<Row>({
              actionLabel: BULK_PRIORITY_ACTION_LABEL,
              changes: (row) => !row.held,
              confirm: mixed.requestConfirmation,
              isEligible: (row) => !row.locked,
              moved,
              onFailure,
              toBulkRow: (row) => ({
                id: row.id,
                kind: ArtifactBulkKind.Session,
                label: `TEST ONLY: ${row.id}`,
              }),
              valueLabel: VALUE_LABEL,
              write,
            })
          )
        }
        type="button"
      >
        {OPEN}
      </button>
      {mixed.confirmationDialog}
    </>
  );
}

function drop(moved: readonly Row[]) {
  const write = vi.fn((row: Row): Promise<unknown> | null => {
    if (row.held) {
      return null;
    }
    return row.fails
      ? Promise.reject(new Error("TEST ONLY: write failed"))
      : Promise.resolve();
  });
  const onFailure = vi.fn();
  const onResult = vi.fn();
  render(
    <Harness
      moved={moved}
      onFailure={onFailure}
      onResult={onResult}
      write={write}
    />
  );
  fireEvent.click(screen.getByRole("button", { name: OPEN }));
  return { onFailure, onResult, write };
}

function copyFor(moved: readonly Row[]) {
  const bulk = (row: Row) => ({
    id: row.id,
    kind: ArtifactBulkKind.Session,
    label: `TEST ONLY: ${row.id}`,
  });
  const request: MixedBulkActionRequest = {
    actionLabel: BULK_PRIORITY_ACTION_LABEL,
    applicableRows: moved.filter((row) => !row.locked).map(bulk),
    execute: () => Promise.resolve(true),
    inapplicableRows: moved.filter((row) => row.locked).map(bulk),
    selectedRows: moved.map(bulk),
  };
  return approvedMixedBulkActionCopy(request);
}

const OPEN_ROW: Row = { id: "open" };
const SECOND_ROW: Row = { id: "second" };
const LOCKED_ROW: Row = { id: "locked", locked: true };

describe("confirmMixedDrop", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("does nothing and leaves the drop to the caller when every row is eligible", () => {
    const { onResult, write } = drop([OPEN_ROW, SECOND_ROW]);
    expect(onResult).toHaveBeenCalledExactlyOnceWith(false);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(write).not.toHaveBeenCalled();
  });

  it("names the action and lists only the rows that cannot take it, writing nothing yet", () => {
    const moved = [OPEN_ROW, LOCKED_ROW, SECOND_ROW];
    const { onResult, write } = drop(moved);
    const copy = copyFor(moved);
    expect(onResult).toHaveBeenCalledExactlyOnceWith(true);
    expect(screen.getByRole("heading", { name: copy.title })).toBeVisible();
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent(`TEST ONLY: ${LOCKED_ROW.id}`);
    expect(write).not.toHaveBeenCalled();
  });

  it("writes only the eligible rows on confirm and reports the count with the value", async () => {
    const success = vi.spyOn(toast, "success").mockReturnValue("ok");
    const moved = [OPEN_ROW, LOCKED_ROW, SECOND_ROW];
    const { onFailure, write } = drop(moved);
    fireEvent.click(
      screen.getByRole("button", { name: copyFor(moved).proceedLabel })
    );
    await waitFor(() =>
      expect(success).toHaveBeenCalledExactlyOnceWith(
        bulkFieldUpdatedMessage(2, VALUE_LABEL)
      )
    );
    expect(write.mock.calls.map(([row]) => row.id)).toEqual([
      OPEN_ROW.id,
      SECOND_ROW.id,
    ]);
    expect(onFailure).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("counts a row that already holds the value as neither written nor failed", async () => {
    const success = vi.spyOn(toast, "success").mockReturnValue("ok");
    const moved = [OPEN_ROW, { id: "held", held: true }, LOCKED_ROW];
    drop(moved);
    fireEvent.click(
      screen.getByRole("button", { name: copyFor(moved).proceedLabel })
    );
    await waitFor(() =>
      expect(success).toHaveBeenCalledExactlyOnceWith(
        bulkFieldUpdatedMessage(1, VALUE_LABEL)
      )
    );
  });

  it("reports a partial result when some eligible writes fail", async () => {
    const warning = vi.spyOn(toast, "warning").mockReturnValue("warn");
    const success = vi.spyOn(toast, "success").mockReturnValue("ok");
    const partial = [OPEN_ROW, { id: "broken", fails: true }, LOCKED_ROW];
    const first = drop(partial);
    fireEvent.click(
      screen.getByRole("button", { name: copyFor(partial).proceedLabel })
    );
    await waitFor(() =>
      expect(warning).toHaveBeenCalledExactlyOnceWith(
        bulkFieldPartialMessage(1, 1, VALUE_LABEL)
      )
    );
    expect(first.onFailure).not.toHaveBeenCalled();
    expect(success).not.toHaveBeenCalled();
  });

  it("reports the drop's own failure, and no completion, when every eligible write fails", async () => {
    const warning = vi.spyOn(toast, "warning").mockReturnValue("warn");
    const success = vi.spyOn(toast, "success").mockReturnValue("ok");
    const allFail = [{ id: "broken", fails: true }, LOCKED_ROW];
    const second = drop(allFail);
    fireEvent.click(
      screen.getByRole("button", { name: copyFor(allFail).proceedLabel })
    );
    await waitFor(() => expect(second.onFailure).toHaveBeenCalledTimes(1));
    expect(success).not.toHaveBeenCalled();
    expect(warning).not.toHaveBeenCalled();
  });

  it("opens no dialog and writes nothing when no eligible row would change", () => {
    const success = vi.spyOn(toast, "success").mockReturnValue("ok");
    const { onResult, write } = drop([{ id: "held", held: true }, LOCKED_ROW]);
    expect(onResult).toHaveBeenCalledExactlyOnceWith(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(write).not.toHaveBeenCalled();
    expect(success).not.toHaveBeenCalled();
  });

  it("writes nothing and reports nothing when the dialog is dismissed", () => {
    const success = vi.spyOn(toast, "success").mockReturnValue("ok");
    const { onFailure, write } = drop([OPEN_ROW, LOCKED_ROW]);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(write).not.toHaveBeenCalled();
    expect(success).not.toHaveBeenCalled();
    expect(onFailure).not.toHaveBeenCalled();
  });
});

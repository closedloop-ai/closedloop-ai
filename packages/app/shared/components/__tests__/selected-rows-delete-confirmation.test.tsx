import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  observeSignedInIdentity,
  resetObservedSignedInIdentityForTests,
} from "../../auth/signed-in-identity";
import { reportRowBulkDelete } from "../../bulk-actions/bulk-delete-merge-copy";
import { createDeferred } from "../../test-fixtures/deferred";
import { SelectedRowsDeleteDialog } from "../use-selected-rows-delete-confirmation";

vi.mock(
  "../../bulk-actions/bulk-delete-merge-copy",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("../../bulk-actions/bulk-delete-merge-copy")
    >()),
    reportRowBulkDelete: vi.fn(),
  })
);

afterEach(() => {
  resetObservedSignedInIdentityForTests();
  vi.mocked(reportRowBulkDelete).mockClear();
});

describe("selected row deletion", () => {
  it.each([true, false])(
    "leaves a newer selection intact after deletion resolves %j",
    async (deleted) => {
      const pending = createDeferred<boolean>();
      const remove = vi
        .fn<(id: string) => Promise<boolean>>()
        .mockReturnValueOnce(pending.promise)
        .mockResolvedValue(true);
      let generation = 1;
      const selection = {
        clear: vi.fn(),
        getGeneration: () => generation,
        retain: vi.fn(),
      };
      const onClose = vi.fn();
      render(
        <SelectedRowsDeleteDialog
          onClose={onClose}
          request={{ ids: ["original"], remove, selection }}
        />
      );

      const confirm = screen.getByRole("button", { name: "Delete" });
      fireEvent.click(confirm);
      await waitFor(() => expect(remove).toHaveBeenCalledWith("original"));
      generation += 1;
      await act(async () => pending.resolve(deleted));

      expect(selection.clear).not.toHaveBeenCalled();
      expect(selection.retain).not.toHaveBeenCalled();
      expect(reportRowBulkDelete).toHaveBeenCalledTimes(1);
      if (!deleted) {
        fireEvent.click(screen.getByRole("button", { name: "Delete" }));
        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(remove).toHaveBeenNthCalledWith(2, "original");
        expect(selection.clear).not.toHaveBeenCalled();
        expect(selection.retain).not.toHaveBeenCalled();
      }
    }
  );

  it("does not publish an old organization's deletion receipt or selection settlement", async () => {
    observeSignedInIdentity({ userId: "person", organizationId: "before" });
    const pending = createDeferred<boolean>();
    const remove = vi.fn(() => pending.promise);
    const selection = { clear: vi.fn(), retain: vi.fn() };
    render(
      <SelectedRowsDeleteDialog
        onClose={vi.fn()}
        request={{ ids: ["original"], remove, selection }}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith("original"));
    observeSignedInIdentity({ userId: "person", organizationId: "after" });
    await act(async () => pending.resolve(true));

    expect(reportRowBulkDelete).not.toHaveBeenCalled();
    expect(selection.clear).not.toHaveBeenCalled();
    expect(selection.retain).not.toHaveBeenCalled();
  });

  it("settles its own retained rows on retry after their generation advances", async () => {
    const remove = vi
      .fn<(id: string) => Promise<boolean>>()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    let generation = 0;
    const clear = vi.fn();
    const retain = vi.fn(() => {
      generation += 1;
    });
    const selection = { clear, getGeneration: () => generation, retain };
    render(
      <SelectedRowsDeleteDialog
        onClose={vi.fn()}
        request={{ ids: ["deleted", "failed"], remove, selection }}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(retain).toHaveBeenCalledWith(["failed"]));
    expect(clear).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(clear).toHaveBeenCalledTimes(1));
    expect(remove.mock.calls).toEqual([["deleted"], ["failed"], ["failed"]]);
  });
});

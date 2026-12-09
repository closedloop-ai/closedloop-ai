import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { toast } from "@repo/design-system/components/ui/sonner";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import {
  type SessionsBulkActionOption,
  type SessionsBulkUndo,
  sessionsBulkPickerAction,
} from "../sessions-bulk-picker-action";
import { SessionsBulkRail } from "./sessions-selection.test-helpers";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);
vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

const ROWS = [
  createSessionTableRowFixture({ id: "session-1", name: "session/one" }),
  createSessionTableRowFixture({ id: "session-2", name: "session/two" }),
];
const OPTIONS: readonly SessionsBulkActionOption[] = [
  { id: "platform", label: "Platform" },
];
const NOOP_UNDO: SessionsBulkUndo = () => undefined;
const CREATE_ROW_NAME = /^Create “Brand new”$/;
const OPTION_NAME = /^Platform$/;
const SEARCH_NAME = /^Search add to project$/;
const TRIGGER_NAME = /^Add to project$/;

function renderRail(
  onCreateOption?: (label: string) => SessionsBulkActionOption,
  onApply: () => SessionsBulkUndo = () => NOOP_UNDO
) {
  render(
    <SessionsBulkRail
      actions={[
        sessionsBulkPickerAction({
          command: {
            onApply,
            onCreateOption,
            options: OPTIONS,
          },
          icon: null,
          id: "projects",
          label: "Add to project",
        }),
      ]}
      onClear={() => undefined}
      onRetainSelection={() => undefined}
      selectedRows={ROWS}
    />
  );
}

describe("the Sessions picker bulk action", () => {
  it("offers the create row for a command that can create an option", async () => {
    const user = userEvent.setup();
    renderRail((label) => ({ id: label.toLowerCase(), label }));

    await user.click(screen.getByRole("button", { name: TRIGGER_NAME }));
    await user.type(
      screen.getByRole("textbox", { name: SEARCH_NAME }),
      "Brand new"
    );

    expect(screen.getByRole("button", { name: CREATE_ROW_NAME })).toBeVisible();
  });

  it("offers NO create row for a command that cannot", async () => {
    const user = userEvent.setup();
    renderRail(undefined);

    await user.click(screen.getByRole("button", { name: TRIGGER_NAME }));
    await user.type(
      screen.getByRole("textbox", { name: SEARCH_NAME }),
      "Brand new"
    );

    expect(screen.queryByRole("button", { name: CREATE_ROW_NAME })).toBe(null);
    expect(screen.getByText("No matches")).toBeVisible();
  });

  it("offers the Undo its descriptor advertises on the applied toast", async () => {
    const user = userEvent.setup();
    renderRail();

    await user.click(screen.getByRole("button", { name: TRIGGER_NAME }));
    await user.click(screen.getByRole("button", { name: OPTION_NAME }));

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Add to project applied to 2 sessions",
        { action: { label: "Undo", onClick: expect.any(Function) } }
      )
    );
  });

  it("retains only refused rows from a per-item command", async () => {
    const retain = vi.fn();
    const clear = vi.fn();
    const descriptor = sessionsBulkPickerAction({
      command: {
        options: OPTIONS,
        onApply: () => ({
          succeededIds: [ROWS[0]!.id],
          failedIds: [ROWS[1]!.id],
          undo: NOOP_UNDO,
        }),
      },
      icon: null,
      id: "projects",
      label: "Add to project",
    });
    if (descriptor.kind !== "picker") {
      throw new Error("Expected picker command");
    }
    await descriptor.onSelect(
      ROWS.map((row) => row.id),
      OPTIONS[0]!,
      { clear, retain }
    );
    expect(retain).toHaveBeenCalledWith([ROWS[1]!.id]);
    expect(clear).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith(
      "Add to project applied to 1 sessions",
      { action: { label: "Undo", onClick: expect.any(Function) } }
    );
    expect(toast.error).toHaveBeenCalledWith("Couldn't add to project");
  });

  it("names the picked option with the command's failure label when the write rejects", async () => {
    const option = { id: "platform", label: "Platform" };
    const failureLabel = vi.fn(() => "Platform project");
    const descriptor = sessionsBulkPickerAction({
      command: {
        failureLabel,
        onApply: () => Promise.reject(new Error("Write refused")),
        options: [option],
      },
      icon: null,
      id: "projects",
      label: "Move to Project",
    });
    if (descriptor.kind !== "picker") {
      throw new Error("Expected picker command");
    }
    vi.mocked(toast.error).mockClear();

    const applied = await descriptor.onSelect([ROWS[0]!.id], option, {
      clear: vi.fn(),
      retain: vi.fn(),
    });

    expect(applied).toBe(false);
    expect(failureLabel).toHaveBeenCalledWith(option);
    expect(toast.error).toHaveBeenCalledWith("Couldn't platform project");
    expect(toast.error).not.toHaveBeenCalledWith("Couldn't move to project");
  });
});

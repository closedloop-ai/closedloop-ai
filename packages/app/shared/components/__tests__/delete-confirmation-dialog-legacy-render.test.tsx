import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DeleteConfirmationDialog } from "../delete-confirmation-dialog";

function renderLegacy(description?: string) {
  return render(
    <DeleteConfirmationDialog
      description={description}
      itemName="Editor refresh"
      onConfirm={vi.fn(async () => true)}
      onOpenChange={vi.fn()}
      open
      title="Project"
    />
  );
}

describe("DeleteConfirmationDialog legacy render (no scope review)", () => {
  it("renders the title, default description and two buttons, nothing more", () => {
    renderLegacy();
    const dialog = screen.getByRole("dialog", { name: "Delete Project" });
    expect(dialog).toHaveAccessibleDescription(
      'Are you sure you want to delete "Editor refresh"? This action cannot be undone.'
    );
    expect(
      within(dialog)
        .getAllByRole("button")
        .map((button) => button.textContent)
    ).toEqual(["Cancel", "Delete", "Close"]);
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    expect(within(dialog).queryByRole("group")).toBeNull();
    expect(within(dialog).queryByRole("list")).toBeNull();
    expect(
      within(dialog).getByRole("button", { name: "Delete" })
    ).toBeEnabled();
  });

  it("keeps a caller's description override verbatim", () => {
    const override = "fixture-description-override";
    renderLegacy(override);
    expect(
      screen.getByRole("dialog", { name: "Delete Project" })
    ).toHaveAccessibleDescription(override);
  });
});

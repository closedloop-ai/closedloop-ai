import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DiscardDraftConfirmCopy } from "../discard-draft-confirm-dialog";
import { VersionActionsToolbar } from "../version-actions-toolbar";

const RESTORE_LABEL = "Restore Version";

function renderToolbar(confirmRestore: boolean) {
  const onRestoreVersion = vi.fn();
  render(
    <VersionActionsToolbar
      canRestoreVersion
      confirmRestore={confirmRestore}
      onRestoreVersion={onRestoreVersion}
      onSaveVersion={vi.fn()}
    />
  );
  fireEvent.click(screen.getByRole("button", { name: RESTORE_LABEL }));
  return onRestoreVersion;
}

describe("VersionActionsToolbar restore", () => {
  it("restores only after the discard is confirmed", () => {
    const onRestoreVersion = renderToolbar(true);
    expect(onRestoreVersion).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: DiscardDraftConfirmCopy.confirm })
    );

    expect(onRestoreVersion).toHaveBeenCalledOnce();
  });

  it("does not restore when the discard is cancelled", () => {
    const onRestoreVersion = renderToolbar(true);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onRestoreVersion).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("alertdialog", { name: DiscardDraftConfirmCopy.title })
    ).not.toBeInTheDocument();
  });

  it("restores at once when no confirmation is asked for", () => {
    const onRestoreVersion = renderToolbar(false);

    expect(onRestoreVersion).toHaveBeenCalledOnce();
    expect(
      screen.queryByRole("alertdialog", { name: DiscardDraftConfirmCopy.title })
    ).not.toBeInTheDocument();
  });
});

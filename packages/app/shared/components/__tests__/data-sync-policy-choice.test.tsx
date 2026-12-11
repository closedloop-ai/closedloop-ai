import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { DATA_SYNC_LEVEL_COPY } from "../../lib/data-sync-copy";
import { offeredDataSyncLevelsWithoutRedaction } from "../../lib/data-sync-level-options";
import { DataSyncPolicyChoice } from "../data-sync-policy-choice";

const unsetMessage = /This device has not saved a sync choice yet/;
const offName = DATA_SYNC_LEVEL_COPY[DataSyncLevel.Off].title;

describe("ISS-12523 sync policy choice", () => {
  it("leaves every option unchecked and save disabled while unset", () => {
    render(<StatefulDataSyncPolicyChoice />);
    expect(screen.getByText(unsetMessage)).toBeVisible();
    for (const radio of screen.getAllByRole("radio")) {
      expect(radio).toHaveAttribute("aria-checked", "false");
    }
    expect(
      screen.getByRole("button", { name: "Save sync choice" })
    ).toBeDisabled();
  });

  it("distinguishes a pending Off selection from a saved explicit Off choice", () => {
    render(<StatefulDataSyncPolicyChoice />);
    fireEvent.click(screen.getByRole("radio", { name: offName }));
    expect(screen.getByText(unsetMessage)).toBeVisible();
    const save = screen.getByRole("button", { name: "Save sync choice" });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    expect(screen.queryByText(unsetMessage)).not.toBeInTheDocument();
    expect(screen.getByText("Current level").parentElement).toHaveTextContent(
      DATA_SYNC_LEVEL_COPY[DataSyncLevel.Off].badgeLabel
    );
    expect(screen.getByRole("radio", { name: offName })).toHaveAttribute(
      "aria-checked",
      "true"
    );
    expect(save).toBeDisabled();
  });

  it("returns to unset when a saved Off choice is cleared back to null", () => {
    const props = {
      isWriting: false,
      onSave: vi.fn(),
      onSelect: vi.fn(),
    };
    const { rerender } = render(
      <DataSyncPolicyChoice
        {...props}
        currentLevel={DataSyncLevel.Off}
        levels={offeredDataSyncLevelsWithoutRedaction(DataSyncLevel.Off)}
        selectedLevel={DataSyncLevel.Off}
      />
    );
    expect(screen.queryByText(unsetMessage)).not.toBeInTheDocument();
    rerender(
      <DataSyncPolicyChoice
        {...props}
        currentLevel={null}
        levels={offeredDataSyncLevelsWithoutRedaction(null)}
        selectedLevel={null}
      />
    );
    expect(screen.getByText(unsetMessage)).toBeVisible();
    expect(screen.getByRole("radio", { name: offName })).toHaveAttribute(
      "aria-checked",
      "false"
    );
  });

  it("keeps an in-flight first choice locked without claiming it was saved", () => {
    const onSelect = vi.fn();
    const onSave = vi.fn();
    render(
      <DataSyncPolicyChoice
        currentLevel={null}
        isWriting
        levels={offeredDataSyncLevelsWithoutRedaction(null)}
        onSave={onSave}
        onSelect={onSelect}
        selectedLevel={DataSyncLevel.Off}
      />
    );
    fireEvent.click(
      screen.getByRole("radio", {
        name: DATA_SYNC_LEVEL_COPY[DataSyncLevel.Full].title,
      })
    );
    fireEvent.click(screen.getByRole("button", { name: "Saving" }));
    expect(onSelect).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText(unsetMessage)).toBeVisible();
  });
});

function StatefulDataSyncPolicyChoice() {
  const [currentLevel, setCurrentLevel] = useState<DataSyncLevel | null>(null);
  const [selectedLevel, setSelectedLevel] = useState<DataSyncLevel | null>(
    null
  );
  return (
    <DataSyncPolicyChoice
      currentLevel={currentLevel}
      isWriting={false}
      levels={offeredDataSyncLevelsWithoutRedaction(currentLevel)}
      onSave={setCurrentLevel}
      onSelect={setSelectedLevel}
      selectedLevel={selectedLevel}
    />
  );
}

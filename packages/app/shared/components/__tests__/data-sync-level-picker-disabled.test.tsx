import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DATA_SYNC_LEVEL_COPY } from "../../lib/data-sync-copy";
import { DataSyncLevelPicker } from "../data-sync-level-picker";

const OFFERED = [DataSyncLevel.Off, DataSyncLevel.Metadata] as const;

function renderPicker(disabled: boolean) {
  const onSelect = vi.fn();
  render(
    <DataSyncLevelPicker
      disabled={disabled}
      label="Sync level for this device"
      levels={OFFERED}
      onSelect={onSelect}
      selected={DataSyncLevel.Off}
    />
  );
  return onSelect;
}

describe("DataSyncLevelPicker in-flight lock", () => {
  it("refuses a selection while disabled", () => {
    const onSelect = renderPicker(true);

    fireEvent.click(
      screen.getByRole("radio", {
        name: DATA_SYNC_LEVEL_COPY[DataSyncLevel.Metadata].title,
      })
    );

    expect(onSelect).not.toHaveBeenCalled();
  });

  it("accepts the same selection when it is not disabled", () => {
    const onSelect = renderPicker(false);

    fireEvent.click(
      screen.getByRole("radio", {
        name: DATA_SYNC_LEVEL_COPY[DataSyncLevel.Metadata].title,
      })
    );

    expect(onSelect).toHaveBeenCalledWith(DataSyncLevel.Metadata);
  });
});

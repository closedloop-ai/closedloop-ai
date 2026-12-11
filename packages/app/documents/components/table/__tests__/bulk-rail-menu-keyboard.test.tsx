// @vitest-environment jsdom

import { ArtifactBulkActionBar } from "@repo/app/shared/components/generic-artifact-surface/bulk-action-bar";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";
import { render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useBulkPriorityAction } from "../bulk-priority-picker";
import { useBulkStatusAction } from "../bulk-status-picker";

const mutations = vi.hoisted(() => ({
  priority: vi.fn(),
  status: vi.fn(),
}));

vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useBatchUpdatePriority: () => ({
    isPending: false,
    mutateAsync: mutations.priority,
  }),
  useBatchUpdateStatus: () => ({
    isPending: false,
    mutateAsync: mutations.status,
  }),
}));
vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: () => false,
  useFeatureFlagEnabledOptional: () => false,
}));

const ROWS = [makeArtifact({ id: "doc-1" }), makeArtifact({ id: "doc-2" })];

function renderBar(
  action:
    | ReturnType<typeof useBulkStatusAction>
    | ReturnType<typeof useBulkPriorityAction>
) {
  if (!action) {
    throw new Error("Expected a bulk action descriptor");
  }
  render(
    <ArtifactBulkActionBar
      actions={[action]}
      onClear={vi.fn()}
      onRetainSelection={vi.fn()}
      rowIds={["doc-1", "doc-2"]}
    />
  );
}

beforeEach(() => {
  for (const mutation of [mutations.priority, mutations.status]) {
    mutation.mockReset().mockResolvedValue({
      results: ROWS.map((row) => ({ id: row.id, status: 200 })),
    });
  }
});

describe.each([
  [
    "Change Status",
    () =>
      renderHook(() => useBulkStatusAction(ROWS, ["doc-1", "doc-2"])).result
        .current,
    mutations.status,
  ],
  [
    "Change Priority",
    () => renderHook(() => useBulkPriorityAction()).result.current,
    mutations.priority,
  ],
] as const)("%s in the shared bulk bar", (label, descriptor, mutate) => {
  it("opens on ArrowDown, walks its items with the arrow keys and applies on Enter", async () => {
    const user = userEvent.setup();
    renderBar(descriptor());
    const trigger = screen.getByRole("button", { name: label });
    expect(trigger.textContent?.trim()).toBe("");

    trigger.focus();
    await user.keyboard("{ArrowDown}");
    const items = await screen.findAllByRole("menuitem");
    expect(items.length).toBeGreaterThan(1);
    expect(items[0]).toHaveFocus();

    await user.keyboard("{ArrowDown}");
    expect(items[1]).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(items[0]).toHaveFocus();
    await user.keyboard("{ArrowDown}{Enter}");

    expect(mutate).toHaveBeenCalledTimes(1);
  });
});

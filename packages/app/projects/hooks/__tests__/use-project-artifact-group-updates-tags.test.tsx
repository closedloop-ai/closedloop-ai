import { TagEntityType } from "@repo/api/src/types/tag";
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useProjectArtifactGroupUpdates } from "../use-project-artifact-group-updates";

const tagWrites = vi.hoisted(() => ({
  apply: vi.fn(() => Promise.resolve()),
  remove: vi.fn(() => Promise.resolve()),
  options: vi.fn(),
}));

vi.mock("../../../tags/hooks/use-tags", () => ({
  useApplyTag: (options?: { suppressDefaultErrorToast?: boolean }) => {
    tagWrites.options(options);
    return { mutateAsync: tagWrites.apply };
  },
  useRemoveTag: (options?: { suppressDefaultErrorToast?: boolean }) => {
    tagWrites.options(options);
    return { mutateAsync: tagWrites.remove };
  },
}));
vi.mock("../../../documents/hooks/use-documents", () => ({
  useUpdateDocument: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
}));

const ARTIFACT_ID = "artifact-1";

function tagWrite(tagId: string) {
  return { entityId: ARTIFACT_ID, entityType: TagEntityType.Artifact, tagId };
}

describe("useProjectArtifactGroupUpdates setTags", () => {
  beforeEach(() => {
    tagWrites.apply.mockClear();
    tagWrites.remove.mockClear();
  });

  it("applies the group's tag and removes the row's other tags", async () => {
    const { result } = renderHook(() => useProjectArtifactGroupUpdates());

    result.current.setTags(ARTIFACT_ID, ["old-1", "old-2"], ["new"]);

    await vi.waitFor(() =>
      expect(tagWrites.remove.mock.calls).toEqual([
        [tagWrite("old-1")],
        [tagWrite("old-2")],
      ])
    );
    expect(tagWrites.apply.mock.calls).toEqual([[tagWrite("new")]]);
  });

  it("writes nothing for a tag the row already has, and only removes for the no-tags group", async () => {
    const { result } = renderHook(() => useProjectArtifactGroupUpdates());

    result.current.setTags(ARTIFACT_ID, ["kept"], []);
    await vi.waitFor(() =>
      expect(tagWrites.remove.mock.calls).toEqual([[tagWrite("kept")]])
    );
    expect(tagWrites.apply).not.toHaveBeenCalled();

    tagWrites.apply.mockClear();
    tagWrites.remove.mockClear();
    result.current.setTags(ARTIFACT_ID, ["kept"], ["kept"]);
    result.current.setTags(ARTIFACT_ID, ["other"], []);
    await vi.waitFor(() =>
      expect(tagWrites.remove.mock.calls).toEqual([[tagWrite("other")]])
    );
    expect(tagWrites.apply).not.toHaveBeenCalled();
  });

  it("writes a drop's tags without their own error toast and rejects when a tag write fails", async () => {
    tagWrites.apply.mockRejectedValueOnce(new Error("TEST ONLY: apply failed"));
    const { result } = renderHook(() => useProjectArtifactGroupUpdates());

    await expect(
      result.current.setTags(ARTIFACT_ID, [], ["new"])
    ).rejects.toThrow("TEST ONLY: apply failed");
    expect(
      tagWrites.options.mock.calls.filter(
        ([options]) => options?.suppressDefaultErrorToast === true
      )
    ).toHaveLength(2);
  });
});

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { Priority } from "@repo/api/src/types/common";
import { IssueStatus } from "@repo/api/src/types/document";
import { describe, expect, it, vi } from "vitest";
import { writeProjectGroupFields } from "../project-group-field-writes";

function writers() {
  return {
    onSetTags: vi.fn(),
    onUpdateAssignee: vi.fn(),
    onUpdatePriority: vi.fn(),
    onUpdateStatus: vi.fn(),
  };
}

describe("writeProjectGroupFields", () => {
  it("writes the group's status to every moved row through the cell write, and nothing else", () => {
    const cells = writers();

    writeProjectGroupFields(cells, ["first", "second"], {
      status: IssueStatus.Done,
    });

    expect(cells.onUpdateStatus.mock.calls).toEqual([
      ["first", IssueStatus.Done, ArtifactStatusEditSurface.InlineCell],
      ["second", IssueStatus.Done, ArtifactStatusEditSurface.InlineCell],
    ]);
    expect(cells.onUpdatePriority).not.toHaveBeenCalled();
    expect(cells.onUpdateAssignee).not.toHaveBeenCalled();
  });

  it("writes a primary and a secondary group's fields, and clears a field set to none", () => {
    const cells = writers();

    writeProjectGroupFields(cells, ["only"], {
      assigneeId: null,
      priority: Priority.High,
    });

    expect(cells.onUpdatePriority).toHaveBeenCalledExactlyOnceWith(
      "only",
      Priority.High
    );
    expect(cells.onUpdateAssignee).toHaveBeenCalledExactlyOnceWith(
      "only",
      null
    );
    expect(cells.onUpdateStatus).not.toHaveBeenCalled();
  });

  it("sets every moved row's tags to a tag group's tags", () => {
    const cells = writers();

    writeProjectGroupFields(cells, ["first", "second"], { tagIds: ["tag-1"] });

    expect(cells.onSetTags.mock.calls).toEqual([
      ["first", ["tag-1"]],
      ["second", ["tag-1"]],
    ]);
    expect(cells.onUpdateStatus).not.toHaveBeenCalled();
  });

  it("reports one failure for a drop whose settling writes fail, and none when they all land", async () => {
    const onFailure = vi.fn();
    const failing = {
      ...writers(),
      onUpdatePriority: vi.fn(() =>
        Promise.reject(new Error("TEST ONLY: write failed"))
      ),
    };
    writeProjectGroupFields(
      failing,
      ["first", "second", "third"],
      { priority: Priority.High },
      onFailure
    );
    await vi.waitFor(() => expect(onFailure).toHaveBeenCalledTimes(1));
    expect(failing.onUpdatePriority).toHaveBeenCalledTimes(3);

    const landed = vi.fn();
    writeProjectGroupFields(
      { ...writers(), onUpdatePriority: vi.fn(() => Promise.resolve()) },
      ["first", "second"],
      { priority: Priority.High },
      landed
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(landed).not.toHaveBeenCalled();
  });

  it("reports one failure for a tag group drop whose tag writes fail on several rows", async () => {
    const onFailure = vi.fn();
    const failing = {
      ...writers(),
      onSetTags: vi.fn(() =>
        Promise.reject(new Error("TEST ONLY: tag write failed"))
      ),
    };
    writeProjectGroupFields(
      failing,
      ["first", "second"],
      { tagIds: ["tag-1"] },
      onFailure
    );
    await vi.waitFor(() => expect(onFailure).toHaveBeenCalledTimes(1));
    expect(failing.onSetTags).toHaveBeenCalledTimes(2);
  });
});

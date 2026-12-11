import { composeStory } from "@storybook/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  deselectListRow,
  expectListRowTagMembership,
  failNextBulkTagWrite,
  resetBulkTagFixture,
  selectListRows,
} from "../stories/surfaces-v2/fixtures/bulk-tag-fixtures";
import meta, {
  RemoveTagNotPresent,
  RemoveTagPartialFailure,
} from "../stories/surfaces-v2/v2-branches-list.stories";
import {
  removeRemoveTagFailure,
  wireRemoveTagPartialFailure,
} from "./fixtures/v2-branches-list-remove-tag-harness";

vi.mock(
  "../stories/surfaces-v2/fixtures/branches-list-fixtures",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    branchesListRowsFixture: [],
  })
);
vi.mock(
  "../stories/surfaces-v2/fixtures/bulk-tag-fixtures",
  async (importOriginal) => {
    const { withBulkTagSpies } = await import(
      "./fixtures/v2-branches-list-bulk-tag-spies"
    );
    return withBulkTagSpies(await importOriginal<object>());
  }
);

const EMPTY_ARTIFACT_ID = "artifact-";
const CASE_TIMEOUT_MS = 20_000;

beforeEach(() => {
  vi.clearAllMocks();
});

let mountedCanvas: HTMLElement | null = null;

afterEach(() => {
  mountedCanvas?.remove();
  mountedCanvas = null;
  removeRemoveTagFailure();
});

describe("Branches list stories with an empty branch selection", () => {
  it("RemoveTagNotPresent seeds the fixture with the bare artifact prefix", () => {
    const setup = RemoveTagNotPresent.beforeEach;
    if (typeof setup !== "function") {
      throw new Error("Expected a single beforeEach hook");
    }
    setup({} as never);
    expect(resetBulkTagFixture).toHaveBeenCalledTimes(1);
    expect(resetBulkTagFixture).toHaveBeenCalledWith([], [EMPTY_ARTIFACT_ID]);
  });

  it(
    "RemoveTagPartialFailure falls back to the empty id for every missing selected row",
    async () => {
      wireRemoveTagPartialFailure({
        retryArtifactIds: [EMPTY_ARTIFACT_ID],
        selectedArtifactIds: [],
      });
      const canvas = document.createElement("div");
      document.body.append(canvas);
      mountedCanvas = canvas;
      const story = composeStory(RemoveTagPartialFailure, meta);

      await expect(
        story.play?.({ canvasElement: canvas })
      ).resolves.toBeUndefined();

      expect(vi.mocked(selectListRows).mock.calls).toEqual([
        [canvas, []],
        [canvas, []],
      ]);
      expect(vi.mocked(deselectListRow)).toHaveBeenCalledWith(canvas, "");
      expect(vi.mocked(failNextBulkTagWrite)).toHaveBeenCalledWith([
        EMPTY_ARTIFACT_ID,
      ]);
      expect(vi.mocked(expectListRowTagMembership).mock.calls).toEqual([
        [canvas, "", false],
        [canvas, "", true],
        [canvas, "", false],
        [canvas, "", false],
        [canvas, "", true],
      ]);
    },
    CASE_TIMEOUT_MS
  );
});

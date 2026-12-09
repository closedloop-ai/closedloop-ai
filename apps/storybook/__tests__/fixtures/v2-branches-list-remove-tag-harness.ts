import {
  BATCH_ITEM_FAILURE_MESSAGE,
  BatchItemFailureCode,
} from "@repo/api/src/types/batch-mutation-result";
import { TagEntityType } from "@repo/api/src/types/tag";
import { BRANCHES_NOUN } from "@repo/app/branches/lib/branches-noun";
import { selectionSentence } from "@repo/app/shared/components/generic-artifact-surface/bulk-action-bar";
import { vi } from "vitest";
import {
  addFixtureTag,
  bulkTagFixtureTag,
  bulkTaggedIds,
  bulkTagWrites,
  deselectListRow,
  expectListRowTagMembership,
  failNextBulkTagWrite,
  removeFixtureTag,
  resetBulkTagFixture,
  retryFixtureTag,
  selectListRows,
} from "../../stories/surfaces-v2/fixtures/bulk-tag-fixtures";

type BulkTagWrite = ReturnType<typeof bulkTagWrites>[number];

const FAILURE_ATTRIBUTE = "data-remove-tag-failure";

export const REMOVE_TAG_FAILURE_MESSAGE =
  BATCH_ITEM_FAILURE_MESSAGE[BatchItemFailureCode.ArtifactsNotFound];

/**
 * Answers the bulk-tag drivers the way the live page does for the Remove Tag
 * partial-failure story: a toolbar sized to the selection, a failure message
 * after a remove, and a cleared toolbar and message after the retry.
 */
export function wireRemoveTagPartialFailure({
  retryArtifactIds,
  selectedArtifactIds,
}: {
  retryArtifactIds: string[];
  selectedArtifactIds: string[];
}) {
  const writes: BulkTagWrite[] = [];
  let tagged: string[] = [];
  let canvas: HTMLElement | null = null;

  const pushWrite = (entityIds: string[]) => {
    writes.push({
      entityIds,
      entityType: TagEntityType.Artifact,
      tagId: bulkTagFixtureTag.id,
    });
  };

  vi.mocked(bulkTagWrites).mockImplementation(() => writes);
  vi.mocked(bulkTaggedIds).mockImplementation(() => tagged);
  vi.mocked(selectListRows).mockImplementation((root, rowIds) => {
    canvas = root;
    setToolbar(root, rowIds.length);
    return Promise.resolve();
  });
  vi.mocked(deselectListRow).mockImplementation((root) => {
    setToolbar(root, 1);
    return Promise.resolve();
  });
  vi.mocked(removeFixtureTag).mockImplementation(() => {
    pushWrite(selectedArtifactIds);
    tagged = retryArtifactIds;
    showFailure();
    return Promise.resolve();
  });
  vi.mocked(retryFixtureTag).mockImplementation(() => {
    pushWrite(retryArtifactIds);
    canvas?.querySelector('[role="toolbar"]')?.remove();
    removeRemoveTagFailure();
    return Promise.resolve();
  });
  vi.mocked(addFixtureTag).mockImplementation(() => {
    pushWrite(selectedArtifactIds);
    return Promise.resolve();
  });
  vi.mocked(expectListRowTagMembership).mockResolvedValue(undefined);
  vi.mocked(failNextBulkTagWrite).mockReturnValue(undefined);
  vi.mocked(resetBulkTagFixture).mockReturnValue(undefined);
}

export function removeRemoveTagFailure() {
  for (const failure of document.body.querySelectorAll(
    `[${FAILURE_ATTRIBUTE}]`
  )) {
    failure.remove();
  }
}

function setToolbar(root: HTMLElement, count: number) {
  root.querySelector('[role="toolbar"]')?.remove();
  const toolbar = document.createElement("div");
  toolbar.setAttribute("role", "toolbar");
  toolbar.setAttribute("aria-label", selectionSentence(count, BRANCHES_NOUN));
  root.append(toolbar);
}

function showFailure() {
  const failure = document.createElement("span");
  failure.setAttribute(FAILURE_ATTRIBUTE, "");
  failure.textContent = REMOVE_TAG_FAILURE_MESSAGE;
  document.body.append(failure);
}

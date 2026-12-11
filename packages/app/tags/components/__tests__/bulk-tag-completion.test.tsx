import {
  BatchItemAppliedOutcome,
  BatchItemFailureCode,
  type BatchItemResult,
  batchItemApplied,
  batchItemAppliedWithOutcome,
  batchItemFailed,
} from "@repo/api/src/types/batch-mutation-result";
import { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes";
import { TagColor, TagEntityType } from "@repo/api/src/types/tag";
import { BULK_UNDO_LABEL } from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import { lastToastAction } from "@repo/app/shared/test-fixtures/toast-action";
import { toast } from "@repo/design-system/components/ui/sonner";
import type { TableBulkSelectionControls } from "@repo/design-system/components/ui/table-bulk-actions";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetObservedSignedInIdentityForTests } from "../../../shared/auth/signed-in-identity";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import type { FixtureRoute } from "../../../shared/storybook/fixture-fetch";
import {
  BULK_REMOVE_TAG_ACTION_ID,
  BULK_TAG_ACTION_ID,
} from "../../lib/bulk-tag-labels";
import { useBulkTagFamilyActions } from "../bulk-tag-action";

const FIRST = "11111111-1111-4111-8111-111111111111";
const SECOND = "22222222-2222-4222-8222-222222222222";
const ROW_IDS = [FIRST, SECOND];
const TAG = { id: "tag-a", name: "backend", color: TagColor.Blue };
const NOUN = { one: "artifact", other: "artifacts" };

beforeEach(resetObservedSignedInIdentityForTests);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetObservedSignedInIdentityForTests();
});

describe("ISS-13808 bulk tag completion", () => {
  it("reports a clean Remove Tag run with Perrin's sentence and undoes only the rows the server removed", async () => {
    const fixture = mountTags({
      remove: [
        batchItemAppliedWithOutcome(FIRST, BatchItemAppliedOutcome.Removed),
        batchItemAppliedWithOutcome(SECOND, BatchItemAppliedOutcome.NotPresent),
      ],
    });

    expect(await fixture.select(BULK_REMOVE_TAG_ACTION_ID)).toBe(true);

    expect(fixture.success).toHaveBeenCalledExactlyOnceWith(
      `Removed "${TAG.name}" from 1 artifact`,
      { action: expect.objectContaining({ label: BULK_UNDO_LABEL }) }
    );
    act(() => lastToastAction(fixture.success).onClick());
    await waitFor(() =>
      expect(fixture.undoRequests).toEqual([
        {
          method: "POST",
          path: BatchMutationRoute.EntityTags,
          body: {
            tagId: TAG.id,
            entityType: TagEntityType.Artifact,
            entityIds: [FIRST],
          },
        },
      ])
    );
  });

  it("reports a landed Remove Tag run with its Undo after the selection moved, without settling the new selection", async () => {
    let generation = 1;
    const selection = {
      clear: vi.fn(),
      retain: vi.fn(),
      reportResult: vi.fn(),
      getGeneration: () => generation,
    };
    const fixture = mountTags({
      remove: ROW_IDS.map((id) =>
        batchItemAppliedWithOutcome(id, BatchItemAppliedOutcome.Removed)
      ),
      duringRequest: () => {
        generation = 2;
      },
    });

    expect(await fixture.select(BULK_REMOVE_TAG_ACTION_ID, selection)).toBe(
      false
    );

    expect(fixture.success).toHaveBeenCalledExactlyOnceWith(
      `Removed "${TAG.name}" from 2 artifacts`,
      { action: expect.objectContaining({ label: BULK_UNDO_LABEL }) }
    );
    expect(selection.reportResult).not.toHaveBeenCalled();
    act(() => lastToastAction(fixture.success).onClick());
    await waitFor(() =>
      expect(fixture.undoRequests).toEqual([
        {
          method: "POST",
          path: BatchMutationRoute.EntityTags,
          body: {
            tagId: TAG.id,
            entityType: TagEntityType.Artifact,
            entityIds: ROW_IDS,
          },
        },
      ])
    );
  });

  it("reports a partial Add Tag run in one warning and undoes only the newly tagged row", async () => {
    const fixture = mountTags({
      add: [
        batchItemApplied(FIRST),
        batchItemFailed(SECOND, BatchItemFailureCode.ArtifactsNotFound),
      ],
      appliedCount: 1,
    });

    expect(await fixture.select(BULK_TAG_ACTION_ID)).toBe(false);

    expect(fixture.warning).toHaveBeenCalledExactlyOnceWith(
      `Applied "${TAG.name}" to 1 of 2 artifacts. 1 failed.`,
      { action: expect.objectContaining({ label: BULK_UNDO_LABEL }) }
    );
    expect(fixture.success).not.toHaveBeenCalled();
    expect(fixture.error).not.toHaveBeenCalled();
    act(() => lastToastAction(fixture.warning).onClick());
    await waitFor(() =>
      expect(fixture.undoRequests).toEqual([
        {
          method: "DELETE",
          path: `/entity-tags?${new URLSearchParams({
            tagId: TAG.id,
            entityType: TagEntityType.Artifact,
            entityId: FIRST,
          })}`,
          body: undefined,
        },
      ])
    );
  });

  it("reports a partial Remove Tag run in one warning", async () => {
    const fixture = mountTags({
      remove: [
        batchItemAppliedWithOutcome(FIRST, BatchItemAppliedOutcome.Removed),
        batchItemFailed(SECOND, BatchItemFailureCode.ArtifactsNotFound),
      ],
    });

    expect(await fixture.select(BULK_REMOVE_TAG_ACTION_ID)).toBe(false);

    expect(fixture.warning).toHaveBeenCalledExactlyOnceWith(
      `Removed "${TAG.name}" from 1 of 2 artifacts. 1 failed.`,
      { action: expect.objectContaining({ label: BULK_UNDO_LABEL }) }
    );
  });

  it("undoes a mixed Add Tag run without removing the pre-existing tag", async () => {
    const fixture = mountTags({
      add: [
        batchItemAppliedWithOutcome(
          FIRST,
          BatchItemAppliedOutcome.AlreadyPresent
        ),
        batchItemAppliedWithOutcome(SECOND, BatchItemAppliedOutcome.Added),
      ],
      appliedCount: 1,
    });

    expect(await fixture.select(BULK_TAG_ACTION_ID)).toBe(true);
    expect(fixture.success).toHaveBeenCalledExactlyOnceWith(
      `Applied "${TAG.name}" to 1 artifact`,
      { action: expect.objectContaining({ label: BULK_UNDO_LABEL }) }
    );
    act(() => lastToastAction(fixture.success).onClick());
    await waitFor(() =>
      expect(fixture.undoRequests).toEqual([
        {
          method: "DELETE",
          path: `/entity-tags?${new URLSearchParams({
            tagId: TAG.id,
            entityType: TagEntityType.Artifact,
            entityId: SECOND,
          })}`,
          body: undefined,
        },
      ])
    );
  });

  it("offers no Undo when every selected artifact already carried the tag", async () => {
    const fixture = mountTags({
      add: [FIRST, SECOND].map((id) =>
        batchItemAppliedWithOutcome(id, BatchItemAppliedOutcome.AlreadyPresent)
      ),
      appliedCount: 0,
    });
    expect(await fixture.select(BULK_TAG_ACTION_ID)).toBe(true);
    expect(fixture.success).toHaveBeenCalledExactlyOnceWith(
      `Applied "${TAG.name}" to 0 artifacts`
    );
    expect(fixture.undoRequests).toEqual([]);
  });

  it("offers no Undo for an older response whose count cannot identify newly tagged rows", async () => {
    const fixture = mountTags({
      add: [batchItemApplied(FIRST), batchItemApplied(SECOND)],
      appliedCount: 1,
    });

    expect(await fixture.select(BULK_TAG_ACTION_ID)).toBe(true);

    expect(fixture.success).toHaveBeenCalledExactlyOnceWith(
      `Applied "${TAG.name}" to 1 artifact`
    );
  });
});

function mountTags(input: {
  add?: BatchItemResult[];
  appliedCount?: number;
  remove?: BatchItemResult[];
  duringRequest?: () => void;
}) {
  const success = vi.spyOn(toast, "success").mockReturnValue("success");
  const warning = vi.spyOn(toast, "warning").mockReturnValue("warning");
  const error = vi.spyOn(toast, "error").mockReturnValue("error");
  const undoRequests: { method: string; path: string; body: unknown }[] = [];
  const routes: FixtureRoute[] = [
    { method: "GET", path: "/tags", respond: () => [TAG] },
    {
      method: "POST",
      path: `${BatchMutationRoute.EntityTags}/v2`,
      respond: () => ({
        results: input.add ?? [],
        ...(input.appliedCount === undefined
          ? {}
          : { appliedCount: input.appliedCount }),
      }),
    },
    {
      method: "POST",
      path: `${BatchMutationRoute.EntityTagsRemove}/v2`,
      respond: () => {
        input.duringRequest?.();
        return { results: input.remove ?? [] };
      },
    },
    {
      method: "POST",
      path: BatchMutationRoute.EntityTags,
      respond: ({ body, pathname }) => {
        undoRequests.push({ method: "POST", path: pathname, body });
        return { appliedCount: 1 };
      },
    },
    {
      method: "DELETE",
      path: "/entity-tags",
      respond: ({ body, pathname, search }) => {
        undoRequests.push({
          method: "DELETE",
          path: `${pathname}${search}`,
          body,
        });
        return {};
      },
    },
  ];
  const targets = ROW_IDS.map((rowId) => ({
    artifactId: rowId,
    canApply: true,
    rowId,
  }));
  const view = renderHook(
    () =>
      useBulkTagFamilyActions({
        addTargets: targets,
        removeTargets: targets,
        noun: NOUN,
      }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <AppCoreStoryProviders apiRoutes={routes}>
          {children}
        </AppCoreStoryProviders>
      ),
    }
  );
  const select = async (
    id: string,
    selection: TableBulkSelectionControls = { clear: vi.fn(), retain: vi.fn() }
  ) => {
    const descriptor = view.result.current.find(
      (candidate) => candidate.id === id
    );
    if (descriptor?.kind !== "picker") {
      throw new Error(`Missing ${id}`);
    }
    let applied = false;
    await act(async () => {
      applied = await descriptor.onSelect(
        ROW_IDS,
        { id: TAG.id, label: TAG.name },
        selection
      );
    });
    return applied;
  };
  return { select, success, warning, error, undoRequests };
}

import { ArtifactBulkAction } from "@repo/api/src/types/artifact-bulk-action";
import {
  BatchItemFailureCode,
  type BatchItemResult,
  batchItemApplied,
  batchItemFailed,
} from "@repo/api/src/types/batch-mutation-result";
import { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes";
import { Priority } from "@repo/api/src/types/common";
import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import { UndoMutationKind } from "@repo/api/src/types/undo-command";
import { documentKeys } from "@repo/app/documents/hooks/document-keys";
import {
  observeSignedInIdentity,
  resetObservedSignedInIdentityForTests,
} from "@repo/app/shared/auth/signed-in-identity";
import { BULK_UNDO_LABEL } from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import { makeQueryClient } from "@repo/app/shared/query/query-client";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { createDeferred } from "@repo/app/shared/test-fixtures/deferred";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";
import { lastToastAction } from "@repo/app/shared/test-fixtures/toast-action";
import { createWrapperWithClient } from "@repo/app/shared/test-utils";
import { toast } from "@repo/design-system/components/ui/sonner";
import { useTableBulkSelectionControls } from "@repo/design-system/components/ui/table-bulk-actions";
import { useQuery } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  BULK_NO_PRIORITY_OPTION_ID,
  useBulkPriorityAction,
} from "../bulk-priority-picker";
import { useBulkStatusAction } from "../bulk-status-picker";
import { useBulkFieldCommit } from "../use-bulk-field-commit";

const IDS = ["issue-a", "issue-b"];
const undoBodySchema = z.object({
  documentIds: z.array(z.string()),
  surface: z.undefined().optional(),
});
const releaseFixtures: (() => void)[] = [];
beforeEach(resetObservedSignedInIdentityForTests);
afterEach(() => {
  cleanup();
  for (const release of releaseFixtures.splice(0)) {
    release();
  }
  resetObservedSignedInIdentityForTests();
  vi.restoreAllMocks();
});

describe("ISS-13629 field feedback through production mutation hooks", () => {
  it.each([ArtifactBulkAction.ChangeStatus, ArtifactBulkAction.ChangePriority])(
    "keeps %s pending until active row refetch converges, with one write and one confirmation",
    async (field) => {
      const test = mountFields();
      const picker = fieldPicker(test.view.result.current, field);
      const option = picker.options.find(
        (item) =>
          item.id ===
          (field === ArtifactBulkAction.ChangeStatus
            ? IssueStatus.Backlog
            : Priority.High)
      );
      if (!option) {
        throw new Error("Missing fixture option");
      }
      let settled: Promise<boolean> | boolean = false;
      let duplicate: Promise<boolean> | boolean = false;
      act(() => {
        settled = picker.onSelect(
          IDS,
          option,
          test.view.result.current.selection
        );
        duplicate = picker.onSelect(
          IDS,
          option,
          test.view.result.current.selection
        );
      });
      expect(await duplicate).toBe(false);
      await waitFor(() => expect(test.refetch).toHaveBeenCalledOnce());
      expect(test.requests).toHaveLength(1);
      expect(test.requests[0]).toMatchObject({ documentIds: IDS });
      expect(fieldPicker(test.view.result.current, field).isPending).toBe(true);
      expect(test.view.result.current.rows.data).toBe("before");
      expect(test.clear).not.toHaveBeenCalled();
      expect(test.success).not.toHaveBeenCalled();
      await act(async () => {
        test.barrier.resolve("after");
        expect(await settled).toBe(true);
      });
      await waitFor(() =>
        expect(test.view.result.current.rows.data).toBe("after")
      );
      expect(test.clear).toHaveBeenCalledOnce();
      expect(test.success).toHaveBeenCalledOnce();
      expect(test.error).not.toHaveBeenCalled();
    }
  );

  it("serializes No priority as null, never as its menu identifier (ISS-13635)", async () => {
    const test = mountFields(200, true);
    const picker = fieldPicker(
      test.view.result.current,
      ArtifactBulkAction.ChangePriority
    );
    const option = picker.options.find(
      (item) => item.id === BULK_NO_PRIORITY_OPTION_ID
    );
    if (!option) {
      throw new Error("Missing fixture option");
    }
    let settled: Promise<boolean> | boolean = false;
    act(() => {
      settled = picker.onSelect(
        IDS,
        option,
        test.view.result.current.selection
      );
    });
    await waitFor(() => expect(test.refetch).toHaveBeenCalledOnce());
    expect(test.requests).toEqual([
      expect.objectContaining({ documentIds: IDS, priority: null }),
    ]);
    await act(async () => {
      test.barrier.resolve("after");
      await settled;
    });
  });

  it("keeps the Issues-only No priority option off the default bulk picker", () => {
    const test = mountFields();
    const picker = fieldPicker(
      test.view.result.current,
      ArtifactBulkAction.ChangePriority
    );
    expect(picker.options.map((option) => option.id)).not.toContain(
      BULK_NO_PRIORITY_OPTION_ID
    );
  });

  it.each([
    {
      field: ArtifactBulkAction.ChangeStatus,
      target: IssueStatus.Backlog,
      undo: {
        method: "POST",
        path: "/documents/batch-update-status/v2",
        body: {
          documentIds: [IDS[0]],
          status: IssueStatus.Todo,
          expectedStatusById: { [IDS[0]]: IssueStatus.Backlog },
        },
      },
    },
    {
      field: ArtifactBulkAction.ChangePriority,
      target: Priority.High,
      undo: {
        method: "PUT",
        path: `/documents/${IDS[0]}`,
        body: { priority: Priority.Low, expectedPriority: Priority.High },
      },
    },
  ])(
    "reports a partial $field run in one warning and undoes only the applied row (ISS-13808)",
    async ({ field, target, undo }) => {
      const test = mountFields(200, false, [
        batchItemApplied(IDS[0]),
        batchItemFailed(IDS[1], BatchItemFailureCode.StaleStatus),
      ]);
      const picker = fieldPicker(test.view.result.current, field);
      const option = picker.options.find((item) => item.id === target);
      if (!option) {
        throw new Error("Missing fixture option");
      }
      test.barrier.resolve("after");
      await act(async () => {
        expect(
          await picker.onSelect(IDS, option, test.view.result.current.selection)
        ).toBe(false);
      });
      expect(test.warning).toHaveBeenCalledExactlyOnceWith(
        `Updated 1 of 2 items to ${option.label}. 1 failed.`,
        { action: expect.objectContaining({ label: BULK_UNDO_LABEL }) }
      );
      expect(test.error).not.toHaveBeenCalled();
      expect(test.success).not.toHaveBeenCalled();
      expect(test.retain).toHaveBeenCalledWith([IDS[1]]);

      act(() => lastToastAction(test.warning).onClick());

      await waitFor(() => expect(test.undoRequests).toEqual([undo]));
    }
  );

  it("offers Undo on a clean status run that restores every applied row (ISS-13808)", async () => {
    const test = mountFields();
    const picker = fieldPicker(
      test.view.result.current,
      ArtifactBulkAction.ChangeStatus
    );
    const option = picker.options.find(
      (item) => item.id === IssueStatus.Backlog
    );
    if (!option) {
      throw new Error("Missing fixture option");
    }
    test.barrier.resolve("after");
    await act(async () => {
      expect(
        await picker.onSelect(IDS, option, test.view.result.current.selection)
      ).toBe(true);
    });
    expect(test.success).toHaveBeenCalledExactlyOnceWith(
      `Updated 2 items to ${option.label}`,
      { action: expect.objectContaining({ label: BULK_UNDO_LABEL }) }
    );

    act(() => lastToastAction(test.success).onClick());

    await waitFor(() =>
      expect(test.undoRequests).toEqual([
        {
          method: "POST",
          path: "/documents/batch-update-status/v2",
          body: {
            documentIds: IDS,
            status: IssueStatus.Todo,
            expectedStatusById: {
              [IDS[0]]: IssueStatus.Backlog,
              [IDS[1]]: IssueStatus.Backlog,
            },
          },
        },
      ])
    );
  });

  it.each([ArtifactBulkAction.ChangeStatus, ArtifactBulkAction.ChangePriority])(
    "publishes exactly one %s failure on the production QueryClient and retains selection for retry",
    async (field) => {
      const test = mountFields(500);
      const picker = fieldPicker(test.view.result.current, field);
      await act(async () => {
        expect(
          await picker.onSelect(
            IDS,
            picker.options[0],
            test.view.result.current.selection
          )
        ).toBe(false);
      });
      expect(test.requests).toHaveLength(1);
      expect(test.error).toHaveBeenCalledOnce();
      expect(test.error).toHaveBeenCalledWith(
        expect.stringContaining(picker.options[0].label)
      );
      expect(test.success).not.toHaveBeenCalled();
      expect(test.clear).not.toHaveBeenCalled();
    }
  );

  it.each([
    { change: "selection", reported: true },
    { change: "identity", reported: false },
    { change: "unmount", reported: true },
  ] as const)(
    "reports the landed write ($reported) without clearing a new selection after $change changes",
    async ({ change, reported }) => {
      const test = mountFields();
      const picker = fieldPicker(
        test.view.result.current,
        ArtifactBulkAction.ChangePriority
      );
      let settled: Promise<boolean> | boolean = false;
      act(() => {
        settled = picker.onSelect(
          IDS,
          picker.options[0],
          test.view.result.current.selection
        );
      });
      await waitFor(() => expect(test.refetch).toHaveBeenCalledOnce());
      if (change === "selection") {
        test.view.rerender({ ids: ["new-issue"] });
      } else if (change === "identity") {
        act(() =>
          observeSignedInIdentity({
            userId: "other-user",
            organizationId: "other-org",
          })
        );
      } else {
        test.view.unmount();
      }
      await act(async () => {
        test.barrier.resolve("after");
        expect(await settled).toBe(false);
      });
      expect(test.clear).not.toHaveBeenCalled();
      expect(test.success).toHaveBeenCalledTimes(reported ? 1 : 0);
      expect(test.error).not.toHaveBeenCalled();
    }
  );

  it("sends nothing from an Undo offered before another user signed in", async () => {
    const test = mountFields();
    const { option, applied } = await runCleanPriority(test);
    expect(applied).toBe(true);
    expect(test.success).toHaveBeenCalledExactlyOnceWith(
      `Updated 2 items to ${option.label}`,
      { action: expect.objectContaining({ label: BULK_UNDO_LABEL }) }
    );
    act(() =>
      observeSignedInIdentity({
        userId: "user_other",
        organizationId: "org_test",
      })
    );

    act(() => lastToastAction(test.success).onClick());

    await waitFor(() => expect(test.client.isMutating()).toBe(0));
    expect(test.undoRequests).toEqual([]);
  });

  it("stops an Undo in flight before its next call once another user signs in", async () => {
    const gate = createDeferred<void>();
    const test = mountFields(
      200,
      false,
      IDS.map(batchItemApplied),
      gate.promise
    );
    expect((await runCleanPriority(test)).applied).toBe(true);
    act(() => lastToastAction(test.success).onClick());
    await waitFor(() => expect(test.undoRequests).toHaveLength(1));

    act(() =>
      observeSignedInIdentity({
        userId: "user_other",
        organizationId: "org_test",
      })
    );
    gate.resolve(undefined);

    await waitFor(() => expect(test.client.isMutating()).toBe(0));
    expect(test.undoRequests).toEqual([
      {
        method: "PUT",
        path: `/documents/${IDS[0]}`,
        body: { priority: Priority.Low, expectedPriority: Priority.High },
      },
    ]);
  });

  it.each(["selection", "unmount"] as const)(
    "reports a failed field write after %s changes without changing the selection",
    async (change) => {
      const barrier = createDeferred<void>();
      const error = vi.spyOn(toast, "error").mockReturnValue("error");
      const clear = vi.fn();
      const retain = vi.fn();
      let generation = 1;
      const view = renderHook(() => useBulkFieldCommit());
      const settled = view.result.current({
        rowIds: IDS,
        selection: { clear, retain, getGeneration: () => generation },
        mutation: async () => {
          await barrier.promise;
          throw new Error("TEST ONLY: batch failed");
        },
        successMessage: () => "TEST ONLY: updated",
        partialMessage: () => "TEST ONLY: partly updated",
        errorMessage: () => "TEST ONLY: batch failed",
        undo: {
          kind: UndoMutationKind.ArtifactPriorityChange,
          priorById: new Map(),
          value: null,
        },
      });
      if (change === "selection") {
        generation = 2;
      } else {
        view.unmount();
      }
      await act(async () => {
        barrier.resolve(undefined);
        expect(await settled).toBe(false);
      });
      expect(error).toHaveBeenCalledWith("TEST ONLY: batch failed");
      expect(clear).not.toHaveBeenCalled();
      expect(retain).not.toHaveBeenCalled();
    }
  );
});

function mountFields(
  status = 200,
  allowNoPriority = false,
  results: readonly BatchItemResult[] = IDS.map(batchItemApplied),
  undoGate: Promise<unknown> = Promise.resolve()
) {
  const barrier = createDeferred<string>();
  const clear = vi.fn();
  const retain = vi.fn();
  const requests: unknown[] = [];
  const undoRequests: { method: string; path: string; body: unknown }[] = [];
  const refetch = vi.fn(() => barrier.promise);
  const success = vi.spyOn(toast, "success").mockReturnValue("success");
  const warning = vi.spyOn(toast, "warning").mockReturnValue("warning");
  const error = vi.spyOn(toast, "error").mockReturnValue("error");
  const client = makeQueryClient();
  const QueryWrapper = createWrapperWithClient(client);
  const view = renderHook(
    ({ ids }) => {
      const selection = useTableBulkSelectionControls(ids, {
        clear,
        retain,
      });
      const selectedRows = ids.map((id: string) =>
        makeArtifact({
          id,
          type: DocumentType.Feature,
          status: IssueStatus.Todo,
          priority: id === IDS[0] ? Priority.Low : null,
        })
      );
      const priority = useBulkPriorityAction(allowNoPriority, selectedRows);
      const statusAction = useBulkStatusAction(selectedRows, ids);
      const rows = useQuery({
        queryKey: documentKeys.list({ test: "field-feedback" }),
        queryFn: refetch,
        initialData: "before",
        staleTime: Number.POSITIVE_INFINITY,
      });
      return { selection, priority, status: statusAction, rows };
    },
    {
      initialProps: { ids: IDS },
      wrapper: ({ children }: { children: ReactNode }) => (
        <AppCoreStoryProviders
          apiRoutes={[
            ...[
              BatchMutationRoute.DocumentsUpdateStatus,
              BatchMutationRoute.DocumentsUpdatePriority,
            ].map((path) => ({
              method: "POST",
              path: `${path}/v2`,
              status,
              respond: async ({
                body,
                pathname,
              }: {
                body: unknown;
                pathname: string;
              }) => {
                const undo = undoBodySchema.safeParse(body);
                if (undo.success) {
                  undoRequests.push({ method: "POST", path: pathname, body });
                  await undoGate;
                  return {
                    results: undo.data.documentIds.map(batchItemApplied),
                  };
                }
                requests.push(body);
                return { results };
              },
            })),
            ...["POST", "PUT"].map((method) => ({
              method,
              path: "/documents/*",
              respond: async ({
                body,
                pathname,
              }: {
                body: unknown;
                pathname: string;
              }) => {
                undoRequests.push({ method, path: pathname, body });
                await undoGate;
                return {};
              },
            })),
          ]}
        >
          <QueryWrapper>{children}</QueryWrapper>
        </AppCoreStoryProviders>
      ),
    }
  );
  releaseFixtures.push(() => {
    barrier.resolve("after");
    client.clear();
  });
  return {
    view,
    barrier,
    client,
    clear,
    retain,
    requests,
    undoRequests,
    refetch,
    success,
    warning,
    error,
  };
}

function fieldPicker(
  current: ReturnType<typeof mountFields>["view"]["result"]["current"],
  field: ArtifactBulkAction
) {
  const picker =
    field === ArtifactBulkAction.ChangeStatus
      ? current.status
      : current.priority;
  if (picker?.kind !== "picker") {
    throw new Error("Missing fixture picker");
  }
  return picker;
}

async function runCleanPriority(test: ReturnType<typeof mountFields>) {
  const picker = fieldPicker(
    test.view.result.current,
    ArtifactBulkAction.ChangePriority
  );
  const option = picker.options.find((item) => item.id === Priority.High);
  if (!option) {
    throw new Error("Missing fixture option");
  }
  test.barrier.resolve("after");
  let applied: boolean | undefined;
  await act(async () => {
    applied = await picker.onSelect(
      IDS,
      option,
      test.view.result.current.selection
    );
  });
  return { option, applied };
}

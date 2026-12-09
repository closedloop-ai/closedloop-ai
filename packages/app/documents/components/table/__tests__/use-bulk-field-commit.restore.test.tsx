import { batchItemApplied } from "@repo/api/src/types/batch-mutation-result";
import {
  observeSignedInIdentity,
  resetObservedSignedInIdentityForTests,
} from "@repo/app/shared/auth/signed-in-identity";
import { BULK_UNDO_LABEL } from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import { lastToastAction } from "@repo/app/shared/test-fixtures/toast-action";
import { toast } from "@repo/design-system/components/ui/sonner";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useBulkFieldCommit } from "../use-bulk-field-commit";

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

const IDS = ["row-a", "row-b"];

beforeEach(resetObservedSignedInIdentityForTests);
afterEach(() => {
  resetObservedSignedInIdentityForTests();
  vi.clearAllMocks();
});

describe("useBulkFieldCommit page restore", () => {
  it("offers the page's restore as the toast's Undo, for the rows that applied", async () => {
    const restore = vi.fn().mockResolvedValue(undefined);
    const offered = vi.fn((_appliedIds: readonly string[]) => restore);

    await run(offered);

    expect(offered).toHaveBeenCalledWith(IDS);
    expect(toast.success).toHaveBeenCalledExactlyOnceWith(
      "TEST ONLY: updated",
      { action: expect.objectContaining({ label: BULK_UNDO_LABEL }) }
    );
    act(() => lastToastAction(vi.mocked(toast.success)).onClick());
    expect(restore).toHaveBeenCalledOnce();
  });

  it("offers no Undo when the page has nothing to restore", async () => {
    await run(() => undefined);

    expect(toast.success).toHaveBeenCalledExactlyOnceWith("TEST ONLY: updated");
  });

  it("sends nothing from an Undo offered before another user signed in", async () => {
    const restore = vi.fn().mockResolvedValue(undefined);
    act(() =>
      observeSignedInIdentity({
        userId: "user_test",
        organizationId: "org_test",
      })
    );
    await run(() => restore);
    act(() =>
      observeSignedInIdentity({
        userId: "user_other",
        organizationId: "org_test",
      })
    );

    act(() => lastToastAction(vi.mocked(toast.success)).onClick());

    expect(restore).not.toHaveBeenCalled();
  });

  it("reports a failed restore once", async () => {
    await run(() => () => Promise.reject(new Error("TEST ONLY: refused")));

    act(() => lastToastAction(vi.mocked(toast.success)).onClick());

    await waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
  });
});

async function run(
  restore: (appliedIds: readonly string[]) => (() => Promise<void>) | undefined
): Promise<void> {
  const view = renderHook(() => useBulkFieldCommit());
  await act(async () => {
    await view.result.current({
      rowIds: IDS,
      selection: { clear: vi.fn(), retain: vi.fn() },
      mutation: () => Promise.resolve({ results: IDS.map(batchItemApplied) }),
      successMessage: () => "TEST ONLY: updated",
      partialMessage: () => "TEST ONLY: partly updated",
      errorMessage: () => "TEST ONLY: failed",
      undo: { restore },
    });
  });
}

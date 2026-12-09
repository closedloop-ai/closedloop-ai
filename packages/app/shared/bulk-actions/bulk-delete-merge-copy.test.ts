import {
  BATCH_ITEM_FAILURE_MESSAGE,
  BatchItemFailureCode,
} from "@repo/api/src/types/batch-mutation-result";
import { getFriendlyError } from "@repo/app/shared/api/api-error";
import { toast } from "@repo/design-system/components/ui/sonner";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  mergedMessage,
  reportBulkDelete,
  reportMerged,
  reportRowBulkDelete,
} from "./bulk-delete-merge-copy";

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

beforeEach(() => {
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.warning).mockClear();
});

describe("ISS-13808 delete and merge completion", () => {
  it.each([
    { deleted: 3, sentence: "Deleted 3 items" },
    { deleted: 1, sentence: "Deleted 1 item" },
  ])(
    "reports $deleted deleted rows as '$sentence'",
    ({ deleted, sentence }) => {
      reportBulkDelete(deleted, 0, "TEST ONLY: failure");

      expect(toast.success).toHaveBeenCalledExactlyOnceWith(sentence);
      expect(toast.warning).not.toHaveBeenCalled();
      expect(toast.error).not.toHaveBeenCalled();
    }
  );

  it("reports a partial delete in one warning counting only deleted rows", () => {
    reportBulkDelete(2, 1, "TEST ONLY: failure");

    expect(toast.warning).toHaveBeenCalledExactlyOnceWith(
      "Deleted 2 of 3 items. 1 failed."
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("keeps the existing failure text when nothing was deleted", () => {
    reportBulkDelete(0, 2, "TEST ONLY: failure");

    expect(toast.error).toHaveBeenCalledExactlyOnceWith("TEST ONLY: failure");
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("names the merged artifacts by slug, source into target", () => {
    expect(mergedMessage("ISS-2", "ISS-1")).toBe("Merged ISS-2 into ISS-1");
  });

  it("reports a merge by each id's slug, whatever order the candidates are in", () => {
    const candidates = [
      { id: "b", slug: "ISS-2" },
      { id: "a", slug: "ISS-1" },
    ];

    reportMerged(candidates, "a", "b");

    expect(toast.success).toHaveBeenCalledExactlyOnceWith(
      "Merged ISS-2 into ISS-1"
    );
  });

  it("names no artifact it cannot find", () => {
    reportMerged([{ id: "a", slug: "ISS-1" }], "a", "missing");

    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe("reportRowBulkDelete", () => {
  it("names a refused request through the shared mutation-error toast when nothing deleted", () => {
    const refusal = new Error("TEST ONLY: delete refused");

    reportRowBulkDelete({ deletedIds: [], failedIds: ["a"], error: refusal });

    const friendly = getFriendlyError(refusal);
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(friendly.title, {
      description: friendly.description,
    });
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("keeps the could-not-confirm text when nothing deleted and no request was refused", () => {
    reportRowBulkDelete({ deletedIds: [], failedIds: ["a"] });

    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      BATCH_ITEM_FAILURE_MESSAGE[BatchItemFailureCode.OutcomeUnknown]
    );
  });

  it("reports a partial run as one warning even when a request was refused", () => {
    reportRowBulkDelete({
      deletedIds: ["a"],
      failedIds: ["b"],
      error: new Error("TEST ONLY: delete refused"),
    });

    expect(toast.warning).toHaveBeenCalledExactlyOnceWith(
      "Deleted 1 of 2 items. 1 failed."
    );
    expect(toast.error).not.toHaveBeenCalled();
  });
});

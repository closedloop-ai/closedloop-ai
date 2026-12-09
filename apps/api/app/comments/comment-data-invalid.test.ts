import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/observability/log", () => ({
  log: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { log } from "@repo/observability/log";
import {
  CommentDataInvalidReason,
  reportCommentDataInvalid,
} from "./comment-data-invalid";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("reportCommentDataInvalid", () => {
  it("logs the monitored event at error level, with optional ids omitted when absent", () => {
    reportCommentDataInvalid({
      reason: CommentDataInvalidReason.AnchorMissing,
      organizationId: "org-1",
    });

    expect(log.error).toHaveBeenCalledWith("comments.data_invalid", {
      event: "comments.data_invalid",
      reason: CommentDataInvalidReason.AnchorMissing,
      organizationId: "org-1",
    });
  });
});

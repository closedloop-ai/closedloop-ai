import { BRANCH_NAME_MAX_LENGTH } from "@repo/api/src/types/artifact";
import { describe, expect, it } from "vitest";
import { PREVIEW_SCHEMA_REQUEST_MAX_BYTES } from "@/app/preview-schemas/constants";
import { EnsureTarget } from "@/app/preview-schemas/ensure/constants";

describe("preview schema request cap", () => {
  it("stays above the largest body a max-length branch can produce", () => {
    const worstCase = JSON.stringify({
      branch: "\u0001".repeat(BRANCH_NAME_MAX_LENGTH),
      target: EnsureTarget.Public,
    });

    expect(Buffer.byteLength(worstCase, "utf8")).toBeLessThanOrEqual(
      PREVIEW_SCHEMA_REQUEST_MAX_BYTES
    );
  });
});

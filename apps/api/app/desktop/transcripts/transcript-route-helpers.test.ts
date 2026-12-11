import { describe, expect, it } from "vitest";
import { transcriptErrorResponse } from "./transcript-route-helpers";
import { TranscriptSyncErrorReason } from "./transcript-sync-error-reason";

const WIRE_NOT_OWNED = "transcript_target_not_owned";
async function bodyOf(reason: TranscriptSyncErrorReason) {
  const response = transcriptErrorResponse(reason);
  return { status: response.status, body: await response.json() };
}

describe("transcriptErrorResponse — the ISS-8599 403 contract", () => {
  it("answers an ownership miss 403 with the NotOwned code", async () => {
    const { status, body } = await bodyOf(TranscriptSyncErrorReason.Forbidden);

    expect(status).toBe(403);
    expect(body.code).toBe(WIRE_NOT_OWNED);
  });

  it("keeps the ownership miss on status 403 so an uncoded client is unaffected", async () => {
    const ownership = await bodyOf(TranscriptSyncErrorReason.Forbidden);

    expect(ownership.status).toBe(403);
    expect(ownership.body.success).toBe(false);
  });

  it.each([
    [TranscriptSyncErrorReason.InvalidRequest, 400],
    [TranscriptSyncErrorReason.StaleUpload, 409],
    [TranscriptSyncErrorReason.RateLimited, 429],
    [TranscriptSyncErrorReason.UpstreamUnavailable, 503],
    [TranscriptSyncErrorReason.UpstreamNotConfigured, 503],
  ])("omits `code` for %s (status %i)", async (reason, status) => {
    const result = await bodyOf(reason);

    expect(result.status).toBe(status);
    expect(result.body.code).toBeUndefined();
  });
});

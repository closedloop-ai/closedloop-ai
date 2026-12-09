import { AgentSessionCloudSyncState } from "@repo/api/src/types/agent-session-cloud-sync-state-constants";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import { SessionUploadState } from "@repo/app/shared/lib/upload-state";
import { describe, expect, it } from "vitest";
import { resolveSessionUploadState } from "../session-sync-presentation";

describe("resolveSessionUploadState (ISS-12532)", () => {
  it("maps synced to shared", () => {
    expect(
      resolveSessionUploadState({
        cloudSyncState: AgentSessionCloudSyncState.Synced,
      })
    ).toBe(SessionUploadState.Shared);
  });

  it("maps a whole session still in the outbox to uploading", () => {
    expect(
      resolveSessionUploadState({
        cloudSyncState: AgentSessionCloudSyncState.Pending,
      })
    ).toBe(SessionUploadState.Uploading);
  });

  it.each(Object.values(TranscriptDisposition))(
    "maps pending with transcript disposition %s to uploading",
    (transcriptDisposition) => {
      expect(
        resolveSessionUploadState({
          cloudSyncState: AgentSessionCloudSyncState.Pending,
          transcriptDisposition,
        })
      ).toBe(SessionUploadState.Uploading);
    }
  );

  it("maps dead_letter to failed", () => {
    expect(
      resolveSessionUploadState({
        cloudSyncState: AgentSessionCloudSyncState.DeadLetter,
      })
    ).toBe(SessionUploadState.Failed);
  });

  it("maps abandoned to failed", () => {
    expect(
      resolveSessionUploadState({
        cloudSyncState: AgentSessionCloudSyncState.Abandoned,
      })
    ).toBe(SessionUploadState.Failed);
  });

  it("leaves an absent state unmapped (no badge)", () => {
    expect(resolveSessionUploadState({})).toBeNull();
  });

  it("never maps anything to local-only", () => {
    const mapped = [
      undefined,
      ...Object.values(AgentSessionCloudSyncState),
    ].map((cloudSyncState) => resolveSessionUploadState({ cloudSyncState }));
    expect(mapped).not.toContain(SessionUploadState.LocalOnly);
  });
});

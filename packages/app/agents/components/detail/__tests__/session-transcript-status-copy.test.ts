import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { CloudOffIcon, CloudUploadIcon } from "lucide-react";
import { describe, expect, it } from "vitest";
import {
  permanentUnavailableDescription,
  terminalUnavailablePresentation,
} from "../session-transcript-status-copy";

describe("terminalUnavailablePresentation", () => {
  it("gives an environmentally-abandoned transcript its own paused headline", () => {
    const paused = terminalUnavailablePresentation(
      TranscriptSkipReason.EnvironmentUnavailable
    );
    expect(paused.title).toBe("Transcript upload paused");
    expect(paused.icon).not.toBe(CloudUploadIcon);
    expect(paused.icon).not.toBe(CloudOffIcon);
  });

  it("leaves the hard and recoverable headlines exactly where they were", () => {
    for (const reason of [
      TranscriptSkipReason.TooLarge,
      TranscriptSkipReason.SourceGone,
      TranscriptSkipReason.RetriesExhausted,
    ]) {
      const presentation = terminalUnavailablePresentation(reason);
      expect(presentation.title).toBe("Transcript not archived");
      expect(presentation.icon).toBe(CloudOffIcon);
    }
    const materialized = terminalUnavailablePresentation(
      TranscriptSkipReason.MaterializedSourceUnavailable
    );
    expect(materialized.title).toBe("Transcript still syncing");
    expect(materialized.icon).toBe(CloudUploadIcon);
  });

  it("degrades an unknown/legacy reason to the hard headline", () => {
    const unknown = terminalUnavailablePresentation(null);
    expect(unknown.title).toBe("Transcript not archived");
    expect(unknown.icon).toBe(CloudOffIcon);
  });
});

describe("permanentUnavailableDescription", () => {
  it("tells an environmental give-up apart from the repeated-attempts sentence it replaces", () => {
    const paused = permanentUnavailableDescription(
      TranscriptSkipReason.EnvironmentUnavailable
    );
    expect(paused).toBe(
      "The machine stopped trying because this workspace’s transcript archive isn’t available. It resumes automatically once that’s restored."
    );
    expect(paused).not.toBe(
      permanentUnavailableDescription(TranscriptSkipReason.RetriesExhausted)
    );
  });

  it("words every reason in the enum, and the unknown fallback, non-emptily", () => {
    for (const reason of Object.values(TranscriptSkipReason)) {
      expect(permanentUnavailableDescription(reason).length).toBeGreaterThan(0);
    }
    expect(permanentUnavailableDescription(null).length).toBeGreaterThan(0);
  });
});

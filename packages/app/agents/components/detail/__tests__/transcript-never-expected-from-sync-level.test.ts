import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { describe, expect, it } from "vitest";
import { resolveTranscriptNeverExpected } from "../transcript-never-expected-from-sync-level";

describe("resolveTranscriptNeverExpected", () => {
  describe("when the server reports no level", () => {
    it("returns undefined — not false — so the panel renders today's copy", () => {
      expect(
        resolveTranscriptNeverExpected({ dataSyncLevel: undefined }, undefined)
      ).toBeUndefined();
    });

    it("falls back to the shell's own answer, preserving the desktop behaviour #5713 shipped", () => {
      expect(
        resolveTranscriptNeverExpected({ dataSyncLevel: undefined }, true)
      ).toBe(true);
      expect(
        resolveTranscriptNeverExpected({ dataSyncLevel: undefined }, false)
      ).toBe(false);
    });
  });

  describe("when the server reports the producing machine's level", () => {
    it("reports a never-expected transcript for every level that excludes them", () => {
      expect(
        resolveTranscriptNeverExpected(
          { dataSyncLevel: DataSyncLevel.Metadata },
          undefined
        )
      ).toBe(true);
      expect(
        resolveTranscriptNeverExpected(
          { dataSyncLevel: DataSyncLevel.Redacted },
          undefined
        )
      ).toBe(true);
      expect(
        resolveTranscriptNeverExpected(
          { dataSyncLevel: DataSyncLevel.Off },
          undefined
        )
      ).toBe(true);
    });

    it("reports NOT never-expected on the one level that does carry transcripts", () => {
      expect(
        resolveTranscriptNeverExpected(
          { dataSyncLevel: DataSyncLevel.Full },
          undefined
        )
      ).toBe(false);
    });
  });

  describe("precedence between the served level and the shell's answer", () => {
    it("lets the served level overrule a shell that answered false", () => {
      expect(
        resolveTranscriptNeverExpected(
          { dataSyncLevel: DataSyncLevel.Metadata },
          false
        )
      ).toBe(true);
    });

    it("lets the served level overrule a shell that answered true", () => {
      expect(
        resolveTranscriptNeverExpected(
          { dataSyncLevel: DataSyncLevel.Full },
          true
        )
      ).toBe(false);
    });
  });

  describe("an unrecognized served level is no evidence, not a verdict", () => {
    const UNKNOWN_SERVED_LEVEL = "quarantined" as DataSyncLevel;

    it("falls through to the shell's answer, exactly as an absent level does", () => {
      expect(
        resolveTranscriptNeverExpected(
          { dataSyncLevel: UNKNOWN_SERVED_LEVEL },
          true
        )
      ).toBe(true);
      expect(
        resolveTranscriptNeverExpected(
          { dataSyncLevel: UNKNOWN_SERVED_LEVEL },
          false
        )
      ).toBe(false);
    });

    it("stays undefined when the shell has no answer either", () => {
      expect(
        resolveTranscriptNeverExpected(
          { dataSyncLevel: UNKNOWN_SERVED_LEVEL },
          undefined
        )
      ).toBeUndefined();
    });

    it("still reads a level this build DOES know", () => {
      expect(
        resolveTranscriptNeverExpected(
          { dataSyncLevel: DataSyncLevel.Metadata },
          undefined
        )
      ).toBe(true);
    });
  });
});

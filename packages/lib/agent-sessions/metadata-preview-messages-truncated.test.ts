import { describe, expect, it } from "vitest";
import {
  METADATA_MESSAGES_TRUNCATED_KEY,
  sessionTranscriptMessagesTruncated,
} from "../session-trace/transcript";
import {
  compactMetadataForPreview,
  MAX_METADATA_MESSAGES,
} from "./metadata-preview";

describe("metadata.messagesTruncated (ISS-12667)", () => {
  it("marks a blob whose messages ran past the cap, and keeps the cap", () => {
    const compacted = compactMetadataForPreview({
      messages: turns(MAX_METADATA_MESSAGES + 1),
    });

    expect(compacted?.messages).toHaveLength(MAX_METADATA_MESSAGES);
    expect(compacted?.[METADATA_MESSAGES_TRUNCATED_KEY]).toBe(true);
    expect(sessionTranscriptMessagesTruncated(compacted)).toBe(true);
  });

  it("leaves the key absent when every message fit", () => {
    const compacted = compactMetadataForPreview({
      messages: turns(MAX_METADATA_MESSAGES),
    });

    expect(compacted?.messages).toHaveLength(MAX_METADATA_MESSAGES);
    expect(compacted).not.toHaveProperty(METADATA_MESSAGES_TRUNCATED_KEY);
    expect(sessionTranscriptMessagesTruncated(compacted)).toBe(false);
  });

  it("keeps the mark when an already-capped blob is compacted again", () => {
    const once = compactMetadataForPreview({
      messages: turns(MAX_METADATA_MESSAGES + 50),
    });

    expect(compactMetadataForPreview(once)).toEqual(once);
    expect(
      compactMetadataForPreview(once)?.[METADATA_MESSAGES_TRUNCATED_KEY]
    ).toBe(true);
  });

  it("reads a blob from a producer that never sets the key as not cut", () => {
    const oldPayload = {
      branch: "main",
      messages: turns(MAX_METADATA_MESSAGES),
    };

    expect(sessionTranscriptMessagesTruncated(oldPayload)).toBe(false);
    expect(
      sessionTranscriptMessagesTruncated(compactMetadataForPreview(oldPayload))
    ).toBe(false);
    expect(sessionTranscriptMessagesTruncated(null)).toBe(false);
  });

  it("drops an incoming key the messages it travels with cannot support", () => {
    const short = compactMetadataForPreview({
      messages: turns(3),
      [METADATA_MESSAGES_TRUNCATED_KEY]: true,
    });
    const notTrue = compactMetadataForPreview({
      messages: turns(MAX_METADATA_MESSAGES),
      [METADATA_MESSAGES_TRUNCATED_KEY]: "true",
    });
    const noMessages = compactMetadataForPreview({
      branch: "main",
      [METADATA_MESSAGES_TRUNCATED_KEY]: true,
    });
    const capped = compactMetadataForPreview({
      messages: turns(MAX_METADATA_MESSAGES),
      [METADATA_MESSAGES_TRUNCATED_KEY]: true,
    });

    expect(short).not.toHaveProperty(METADATA_MESSAGES_TRUNCATED_KEY);
    expect(notTrue).not.toHaveProperty(METADATA_MESSAGES_TRUNCATED_KEY);
    expect(noMessages).not.toHaveProperty(METADATA_MESSAGES_TRUNCATED_KEY);
    expect(capped?.[METADATA_MESSAGES_TRUNCATED_KEY]).toBe(true);
  });
});

function turns(count: number): Record<string, unknown>[] {
  return Array.from({ length: count }, (_, index) => ({
    role: index % 2 === 0 ? "human" : "assistant",
    timestamp: new Date(Date.UTC(2026, 10, 2, 12, 0, index)).toISOString(),
  }));
}

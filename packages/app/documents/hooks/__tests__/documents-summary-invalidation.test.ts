import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { documentKeys } from "../document-keys";
import { documentsSummaryQueryKey } from "../use-documents-summary";

describe("documents summary cache invalidation", () => {
  it("does not sit under the list prefix, which is why it needs naming", () => {
    const client = new QueryClient();
    const summaryKey = documentsSummaryQueryKey({});
    client.setQueryData(summaryKey, {
      total: 1,
      producedByAgentSessions: 0,
      updatedInWindow: 0,
      neverEdited: 0,
      windowDays: 7,
    });
    const cache = client.getQueryCache();

    expect(summaryKey.at(1)).not.toBe(documentKeys.lists().at(1));
    expect(summaryKey.at(1)).toBe(documentKeys.summaries().at(1));
    expect(cache.findAll({ queryKey: documentKeys.lists() })).toEqual([]);
    expect(
      cache
        .findAll({ queryKey: documentKeys.summaries() })
        .map((query) => query.queryKey)
    ).toEqual([summaryKey]);
  });

  it("is invalidated by the shared artifact-write invalidator", async () => {
    const { invalidateArtifactCaches } = await import("../use-documents");
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");

    invalidateArtifactCaches(client, { artifactId: "artifact-1" });

    expect(invalidate).toHaveBeenCalledWith({
      queryKey: documentKeys.summaries(),
    });
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("@repo/observability/log", () => ({
  log: { warn: mocks.warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock("@repo/database", () => ({
  withDb: (run: (db: unknown) => unknown) => run({ $queryRaw: mocks.queryRaw }),
}));

import { readDocumentListParentIds } from "../document-list-parent-ids";

const ORG_ID = "0190a3e1-0000-7000-8000-000000000001";
const PARENT = "0190a3e1-0000-7000-8000-0000000000a1";
const CHILD = "0190a3e1-0000-7000-8000-0000000000b1";
const ROOT = "0190a3e1-0000-7000-8000-0000000000c1";

describe("readDocumentListParentIds (ISS-14196)", () => {
  beforeEach(() => {
    mocks.queryRaw.mockResolvedValue([]);
  });

  it("issues no statement for an empty request", async () => {
    expect(await readDocumentListParentIds(ORG_ID, [])).toEqual(new Map());
    expect(mocks.queryRaw).not.toHaveBeenCalled();
  });

  it("reads the requested ids in one org-scoped statement and maps only children", async () => {
    mocks.queryRaw.mockResolvedValue([
      { artifactId: CHILD, parentArtifactId: PARENT },
    ]);

    const parents = await readDocumentListParentIds(ORG_ID, [
      PARENT,
      CHILD,
      ROOT,
      CHILD,
    ]);

    expect(mocks.queryRaw).toHaveBeenCalledTimes(1);
    const [, ...values] = mocks.queryRaw.mock.calls[0] ?? [];
    expect(values).toEqual([ORG_ID, [PARENT, CHILD, ROOT]]);
    expect(parents).toEqual(new Map([[CHILD, PARENT]]));
    expect(mocks.warn).not.toHaveBeenCalled();
  });

  it("drops a malformed row for its artifact and reports it once", async () => {
    mocks.queryRaw.mockResolvedValue([
      { artifactId: CHILD, parentArtifactId: "not-a-uuid" },
      { artifactId: ROOT, parentArtifactId: PARENT },
    ]);

    const parents = await readDocumentListParentIds(ORG_ID, [CHILD, ROOT]);

    expect(parents).toEqual(new Map([[ROOT, PARENT]]));
    expect(mocks.warn).toHaveBeenCalledTimes(1);
    expect(mocks.warn).toHaveBeenCalledWith(
      "telemetry.enrichment_failed",
      expect.objectContaining({
        enrichmentKind: "document_parent_ids",
        invalidRowCount: 1,
      })
    );
  });

  it("serves no parent when a bad row names no requested artifact", async () => {
    mocks.queryRaw.mockResolvedValue([
      { artifactId: CHILD, parentArtifactId: PARENT },
      { parentArtifactId: PARENT },
    ]);

    expect(await readDocumentListParentIds(ORG_ID, [CHILD])).toEqual(new Map());
  });

  it("serves no parent rather than failing the list when the read throws", async () => {
    mocks.queryRaw.mockRejectedValue(new Error("connection reset"));

    expect(await readDocumentListParentIds(ORG_ID, [CHILD])).toEqual(new Map());
    expect(mocks.warn).toHaveBeenCalledWith(
      "telemetry.enrichment_failed",
      expect.objectContaining({ enrichmentKind: "document_parent_ids" })
    );
  });
});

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

import { readDocumentListDependencyCounts } from "../document-list-dependency-counts";

const ORG_ID = "org-1";
const ISSUE_1 = "issue-1";
const ISSUE_2 = "issue-2";

describe("readDocumentListDependencyCounts", () => {
  beforeEach(() => {
    mocks.queryRaw.mockResolvedValue([]);
    mocks.warn.mockReset();
  });

  it("issues no statement for an empty request", async () => {
    expect(await readDocumentListDependencyCounts(ORG_ID, [])).toEqual(
      new Map()
    );
    expect(mocks.queryRaw).not.toHaveBeenCalled();
  });

  it("reads every requested id in one statement and fills absent ids with 0", async () => {
    mocks.queryRaw.mockResolvedValue([
      { artifactId: ISSUE_1, dependencyCount: 2 },
    ]);

    const counts = await readDocumentListDependencyCounts(ORG_ID, [
      ISSUE_1,
      ISSUE_2,
      ISSUE_1,
    ]);

    expect(mocks.queryRaw).toHaveBeenCalledTimes(1);
    expect(counts).toEqual(
      new Map([
        [ISSUE_1, 2],
        [ISSUE_2, 0],
      ])
    );
  });

  it.each([
    ["negative", -1],
    ["fractional", 1.5],
    ["non-finite", Number.NaN],
    ["past the safe-integer range", 2 ** 53],
    ["a string", "3"],
    ["absent", undefined],
  ])("never serves a %s count, and reports it once", async (_name, bad) => {
    mocks.queryRaw.mockResolvedValue([
      { artifactId: ISSUE_1, dependencyCount: bad },
      { artifactId: ISSUE_2, dependencyCount: 4 },
    ]);

    const counts = await readDocumentListDependencyCounts(ORG_ID, [
      ISSUE_1,
      ISSUE_2,
    ]);

    expect(counts).toEqual(new Map([[ISSUE_2, 4]]));
    expect(mocks.warn).toHaveBeenCalledTimes(1);
    expect(mocks.warn).toHaveBeenCalledWith("telemetry.enrichment_failed", {
      enrichmentKind: "document_dependency_counts",
      errorClass: "InvalidDependencyCount",
      organizationId: ORG_ID,
      invalidRowCount: 1,
      requestedCount: 2,
    });
  });

  it("ignores a valid row for an id it did not ask for, reported apart from bad counts", async () => {
    mocks.queryRaw.mockResolvedValue([
      { artifactId: "foreign", dependencyCount: 2 },
    ]);

    const counts = await readDocumentListDependencyCounts(ORG_ID, [ISSUE_1]);

    expect(counts).toEqual(new Map([[ISSUE_1, 0]]));
    expect(mocks.warn).toHaveBeenCalledTimes(1);
    expect(mocks.warn).toHaveBeenCalledWith(
      "telemetry.enrichment_failed",
      expect.objectContaining({ errorClass: "UnrequestedDependencyCount" })
    );
  });

  it.each([
    ["no id", { artifactId: null, dependencyCount: 3 }],
    ["an unrequested id", { artifactId: "foreign", dependencyCount: -1 }],
  ])("serves no count when a bad row names %s", async (_name, row) => {
    mocks.queryRaw.mockResolvedValue([
      row,
      { artifactId: ISSUE_2, dependencyCount: 4 },
    ]);

    const counts = await readDocumentListDependencyCounts(ORG_ID, [
      ISSUE_1,
      ISSUE_2,
    ]);

    expect(counts).toEqual(new Map());
    expect(mocks.warn).toHaveBeenCalledWith(
      "telemetry.enrichment_failed",
      expect.objectContaining({ errorClass: "InvalidDependencyCount" })
    );
  });

  it("reports nothing when every row is valid", async () => {
    mocks.queryRaw.mockResolvedValue([
      { artifactId: ISSUE_1, dependencyCount: 0 },
    ]);

    await readDocumentListDependencyCounts(ORG_ID, [ISSUE_1]);

    expect(mocks.warn).not.toHaveBeenCalled();
  });
});

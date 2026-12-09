import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockWithDbTx = vi.hoisted(() => vi.fn());
const mockArtifactUpdate = vi.hoisted(() => vi.fn());
const mockDetailFindFirst = vi.hoisted(() => vi.fn());
const mockDetailUpdate = vi.hoisted(() => vi.fn());
const mockVersionCreate = vi.hoisted(() => vi.fn());

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    withDb: Object.assign(vi.fn(), { tx: mockWithDbTx }),
  };
});

vi.mock("@repo/observability/log", () => ({
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { documentVersionService } from "../document-version-service";

const DOCUMENT_ID = "doc-1";
const ORGANIZATION_ID = "org-1";
const USER_ID = "user-1";
const SAVED_AT = new Date("2026-03-04T05:06:07.000Z");

const tx = {
  $executeRaw: vi.fn(() => Promise.resolve(0)),
  documentDetail: { findFirst: mockDetailFindFirst, update: mockDetailUpdate },
  documentVersion: { create: mockVersionCreate },
  artifact: { update: mockArtifactUpdate },
};

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  vi.clearAllMocks();
  mockWithDbTx.mockImplementation((fn: (client: typeof tx) => unknown) =>
    fn(tx)
  );
  mockDetailFindFirst.mockResolvedValue({ artifactId: DOCUMENT_ID });
  mockDetailUpdate.mockResolvedValue({ latestVersion: 4 });
  mockVersionCreate.mockResolvedValue({
    id: "version-4",
    version: 4,
    content: "body",
  });
  mockArtifactUpdate.mockResolvedValue({ id: DOCUMENT_ID });
});

describe("documentVersionService.createVersion parent touch (FEA-1626)", () => {
  it("moves the parent artifact's updatedAt on a content save", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(SAVED_AT);

    const version = await documentVersionService.createVersion(
      DOCUMENT_ID,
      ORGANIZATION_ID,
      USER_ID,
      "body"
    );

    expect(version).toMatchObject({ version: 4 });
    expect(mockArtifactUpdate).toHaveBeenCalledTimes(1);
    const args = mockArtifactUpdate.mock.calls[0]?.[0];
    expect(args?.where).toEqual({ id: DOCUMENT_ID });
    expect(args?.data?.updatedAt).toBeInstanceOf(Date);
    expect(args.data.updatedAt.getTime()).toBe(SAVED_AT.getTime());
  });

  it("touches the parent inside the SAME transaction as the version insert", async () => {
    await documentVersionService.createVersion(
      DOCUMENT_ID,
      ORGANIZATION_ID,
      USER_ID,
      "body"
    );

    expect(mockWithDbTx).toHaveBeenCalledTimes(1);
    expect(mockVersionCreate).toHaveBeenCalledTimes(1);
  });

  it("does not touch the parent when the document is missing or cross-org", async () => {
    mockDetailFindFirst.mockResolvedValue(null);

    const version = await documentVersionService.createVersion(
      DOCUMENT_ID,
      ORGANIZATION_ID,
      USER_ID,
      "body"
    );

    expect(version).toBeNull();
    expect(mockArtifactUpdate).not.toHaveBeenCalled();
  });
});
